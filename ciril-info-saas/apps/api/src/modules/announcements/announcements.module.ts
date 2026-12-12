import { Module } from '@nestjs/common';
import { AnnouncementsAdminController, AnnouncementsController } from './announcements.controller.js';
import { AnnouncementsService } from './announcements.service.js';

@Module({ controllers: [AnnouncementsAdminController, AnnouncementsController], providers: [AnnouncementsService] })
export class AnnouncementsModule {}
