import { Module } from '@nestjs/common';
import { DnsGateway } from '../domains/dns/dns.service.js';
import { OwnDnsGateway } from '../domains/dns/own-dns.gateway.js';
import { DomainDnsSetupService } from '../domains/dns/domain-dns-setup.service.js';
import { RegistrarGateway } from '../domains/registrar-gateway.js';
import { NotificationsModule } from '../notifications/notifications.module.js';
import { AdminHostingMoveService } from './admin-hosting-move.service.js';
import { AdminHostingService } from './admin-hosting.service.js';
import { HostingEventsHandler } from './hosting-events.handler.js';
import { HostingGateway } from './hosting-gateway.js';
import { HostingJobsService } from './hosting-jobs.service.js';
import { AdminHostingController, HostingController } from './hosting.controller.js';
import { HostingPanelService } from './hosting-panel.service.js';
import { HostingService } from './hosting.service.js';
import { AdminServersController, AdminServersService } from './admin-servers.service.js';

@Module({
  imports: [NotificationsModule],
  controllers: [HostingController, AdminHostingController, AdminServersController],
  // DNS setup is shared with the domains module: new hosting points a domain registered with us at its server.
  providers: [HostingService, HostingPanelService, AdminHostingService, AdminHostingMoveService, AdminServersService, HostingJobsService, HostingEventsHandler, HostingGateway, DnsGateway, OwnDnsGateway, RegistrarGateway, DomainDnsSetupService],
  exports: [HostingJobsService, HostingEventsHandler],
})
export class HostingModule {}
