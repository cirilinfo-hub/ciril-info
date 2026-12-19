import { Module } from '@nestjs/common';
import { PromotionsAdminController, PromotionsPublicController } from './promotions.controller.js';
import { PromotionsService } from './promotions.service.js';

@Module({ controllers: [PromotionsAdminController, PromotionsPublicController], providers: [PromotionsService] })
export class PromotionsModule {}
