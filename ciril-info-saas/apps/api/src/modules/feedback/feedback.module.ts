import { Module } from '@nestjs/common';
import { NotificationsModule } from '../notifications/notifications.module.js';
import { FeedbackAdminController, FeedbackController } from './feedback.controller.js';
import { FeedbackService } from './feedback.service.js';

@Module({ imports: [NotificationsModule], controllers: [FeedbackController, FeedbackAdminController], providers: [FeedbackService] })
export class FeedbackModule {}
