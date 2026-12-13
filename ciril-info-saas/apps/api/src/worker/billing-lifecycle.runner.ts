import { Injectable, Logger, type OnApplicationBootstrap, type OnApplicationShutdown } from '@nestjs/common';
import { BillingLifecycleService } from '../modules/billing/billing-lifecycle.service.js';
import { ReferralRewardsService } from '../modules/referrals/referral-rewards.service.js';
import { RegistrarAutomationService } from '../modules/domains/registrar-automation.service.js';
import { AdminQuotesService } from '../modules/sales/admin-quotes.service.js';
import { FollowUpRemindersService } from '../modules/sales/follow-up-reminders.service.js';

const FIRST_RUN_MS = 15_000;
const EVERY_MS = 10 * 60_000;

/** Runs the billing lifecycle, the check for domain transfers that have arrived, quote expiry, referral credits and enquiry follow-up reminders, on a schedule. Overlapping runs are skipped; the service itself is safe across workers. */
@Injectable()
export class BillingLifecycleRunner implements OnApplicationBootstrap, OnApplicationShutdown {
  private readonly log = new Logger('BillingLifecycle');
  private timer?: NodeJS.Timeout;
  private first?: NodeJS.Timeout;
  private running = false;

  constructor(
    private readonly lifecycle: BillingLifecycleService,
    private readonly registrar: RegistrarAutomationService,
    private readonly quotes: AdminQuotesService,
    private readonly followUps: FollowUpRemindersService,
    private readonly referrals: ReferralRewardsService,
  ) {}

  onApplicationBootstrap() {
    this.first = setTimeout(() => void this.tick(), FIRST_RUN_MS);
    this.timer = setInterval(() => void this.tick(), EVERY_MS);
  }

  onApplicationShutdown() {
    clearTimeout(this.first);
    clearInterval(this.timer);
  }

  private async tick() {
    if (this.running) return;
    this.running = true;
    try {
      await this.lifecycle.run();
    } catch (e) {
      this.log.error(`run failed: ${(e as Error).message}`);
    }
    try {
      const arrived = await this.registrar.syncTransfers();
      if (arrived) this.log.log(`${arrived} domain transfer(s) arrived`);
    } catch (e) {
      this.log.error(`transfer check failed: ${(e as Error).message}`);
    }
    // Each step is independent: one failing never stops the others.
    try {
      const expired = await this.quotes.expire();
      if (expired) this.log.log(`${expired} quote(s) expired`);
    } catch (e) {
      this.log.error(`quote expiry failed: ${(e as Error).message}`);
    }
    try {
      const earned = await this.referrals.settle();
      if (earned) this.log.log(`${earned} referral credit(s) earned`);
    } catch (e) {
      this.log.error(`referral credits failed: ${(e as Error).message}`);
    }
    try {
      const reminded = await this.followUps.run();
      if (reminded) this.log.log(`${reminded} enquiry follow-up reminder(s) sent`);
    } catch (e) {
      this.log.error(`follow-up reminders failed: ${(e as Error).message}`);
    } finally {
      this.running = false;
    }
  }
}
