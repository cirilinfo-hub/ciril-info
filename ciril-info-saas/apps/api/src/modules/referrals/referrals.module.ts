import { Module } from '@nestjs/common';
import { ReferralRewardsService } from './referral-rewards.service.js';
import { ReferralsAdminController, ReferralsController } from './referrals.controller.js';
import { ReferralsService } from './referrals.service.js';

@Module({ controllers: [ReferralsController, ReferralsAdminController], providers: [ReferralsService, ReferralRewardsService] })
export class ReferralsModule {}
