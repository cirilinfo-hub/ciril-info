import { Injectable, Logger } from '@nestjs/common';
import { PlatformPrisma } from '../../../database/prisma-clients.js';
import { StaffNotifier } from '../../notifications/staff-notifier.service.js';
import { RegistrarGateway } from '../registrar-gateway.js';
import { DnsGateway } from './dns.service.js';
import { RESELLERCLUB_MIN_TTL } from './resellerclub-dns.provider.js';

/** Names pointed at the hosting server when a domain and its hosting are both ready. */
const POINTED = ['@', 'www'] as const;

/**
 * Gets a domain we registered ready to use, where the DNS provider needs it (ResellerClub): switches its DNS zone on, delegates the
 * domain to that zone unless the customer chose their own nameservers, and, when the organisation has active hosting for the
 * domain, points the domain and www at the hosting server. Runs when a domain is registered and when hosting becomes active,
 * in either order. Safe to run again: a record already there for a name is left alone, so a customer's own setting is never
 * overwritten. A failure is told to staff and never undoes the registration or the hosting.
 */
@Injectable()
export class DomainDnsSetupService {
  private readonly log = new Logger(DomainDnsSetupService.name);

  constructor(
    private readonly db: PlatformPrisma,
    private readonly dns: DnsGateway,
    private readonly registrar: RegistrarGateway,
    private readonly staff: StaffNotifier,
  ) {}

  /** For a domain name; does nothing unless it is an active domain of ours and the DNS provider needs setting up. */
  async setUp(name: string): Promise<'done' | 'skipped' | 'failed'> {
    const provider = this.dns.provider;
    if (!provider.ensureZone) return 'skipped';
    const domain = await this.db.domain.findFirst({ where: { name: name.toLowerCase(), status: 'ACTIVE' }, select: { id: true, name: true, tenantId: true, nameservers: true } });
    if (!domain) return 'skipped';
    try {
      const zoneNs = await provider.ensureZone(domain.name);
      // No nameservers recorded: still on the registrar's parking defaults, so delegate to the zone. A customer's own choice stays.
      if (zoneNs.length && domain.nameservers.length === 0) {
        const auto = this.registrar.provider.automation;
        if (auto) await auto.setNameservers(domain.name, zoneNs);
        await this.db.domain.update({ where: { id: domain.id }, data: { nameservers: zoneNs } });
      }
      const hosting = await this.db.hostingAccount.findFirst({
        where: { tenantId: domain.tenantId, primaryDomain: domain.name, status: 'ACTIVE', serverId: { not: null } },
        select: { server: { select: { ipAddress: true } } },
      });
      const ip = hosting?.server?.ipAddress;
      if (ip) {
        const zone = await provider.list(domain.name);
        for (const host of POINTED) {
          if (zone.some((r) => r.name === host && (r.type === 'A' || r.type === 'AAAA' || r.type === 'CNAME'))) continue;
          await provider.add(domain.name, { type: ip.includes(':') ? 'AAAA' : 'A', name: host, content: ip, ttl: RESELLERCLUB_MIN_TTL });
        }
      }
      return 'done';
    } catch (e) {
      const why = e instanceof Error ? e.message : String(e);
      this.log.warn(`DNS setup for ${domain.name} failed: ${why}`);
      await this.staff
        .notify('domains:write', {
          type: 'domain.task',
          title: `Set up DNS for ${domain.name}`.slice(0, 190),
          body: `Automatic DNS setup failed: ${why}`.slice(0, 500) + ' Switch on DNS for it in the ResellerClub panel and point it at the hosting, or fix the cause.',
          link: '/domains',
        })
        .catch(() => undefined);
      return 'failed';
    }
  }
}
