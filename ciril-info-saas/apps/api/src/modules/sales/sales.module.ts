import { Module } from '@nestjs/common';
import { NotificationsModule } from '../notifications/notifications.module.js';
import { TenantsModule } from '../tenants/tenants.module.js';
import { AdminQuotesService } from './admin-quotes.service.js';
import { FollowUpRemindersService } from './follow-up-reminders.service.js';
import { InquiriesService } from './inquiries.service.js';
import { QuotesService } from './quotes.service.js';
import { AdminInquiriesController, AdminQuotesController, QuotesController } from './sales.controller.js';

/** From enquiry to paid work: enquiry follow-up, converting to a customer, and quotes that become invoices. */
@Module({
  imports: [NotificationsModule, TenantsModule],
  controllers: [AdminInquiriesController, AdminQuotesController, QuotesController],
  // The reminders and quote expiry run in the worker; they are provided here too so tests can drive them.
  providers: [InquiriesService, AdminQuotesService, QuotesService, FollowUpRemindersService],
})
export class SalesModule {}
