import { Injectable, Logger } from '@nestjs/common';
import { PlatformPrisma } from '../../../database/prisma-clients.js';
import { StaffNotifier } from '../../notifications/staff-notifier.service.js';
import { RegistrarGateway } from '../registrar-gateway.js';
import { DnsGateway } from './dns.service.js';
import { OwnDnsGateway } from './own-dns.gateway.js';
import { RESELLERCLUB_MIN_TTL } from './resellerclub-dns.provider.js';

/** Names pointed at the hosting server when a domain and its hosting are both ready. */
const POINTED = ['@', 'www'] as const;
/** Short, so a customer who corrects the hosting address sees it soon. */
const OWN_ZONE_TTL = 600;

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
    private readonly own: OwnDnsGateway,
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

  /**
   * For a hosting account's domain, whoever registered it: makes its zone on our own nameservers and points the domain and www at
   * the hosting server. The zone does nothing until the customer sets the domain's nameservers to ours, and then the website
   * and its certificate work with no other DNS step. A record already there for a name is left alone. Never fails the hosting:
   * a problem goes to staff.
   */
  async setUpOwnZone(name: string): Promise<'done' | 'skipped' | 'failed'> {
    const provider = this.own.provider;
    if (!provider?.ensureZone) return 'skipped';
    const domain = name.toLowerCase();
    try {
      const hosting = await this.db.hostingAccount.findFirst({
        where: { primaryDomain: domain, status: 'ACTIVE', serverId: { not: null } },
        select: { server: { select: { ipAddress: true } } },
      });
      const ip = hosting?.server?.ipAddress;
      if (!ip) return 'skipped';
      await provider.ensureZone(domain);
      const zone = await provider.list(domain);
      for (const host of POINTED) {
        if (zone.some((r) => r.name === host && (r.type === 'A' || r.type === 'AAAA' || r.type === 'CNAME'))) continue;
        await provider.add(domain, { type: ip.includes(':') ? 'AAAA' : 'A', name: host, content: ip, ttl: OWN_ZONE_TTL });
      }
      return 'done';
    } catch (e) {
      const why = e instanceof Error ? e.message : String(e);
      this.log.warn(`Own DNS zone for ${domain} failed: ${why}`);
      await this.staff
        .notify('domains:write', {
          type: 'domain.task',
          title: `Make the DNS zone for ${domain}`.slice(0, 190),
          body: `The zone on our nameservers could not be made: ${why}`.slice(0, 500) + ' The website works if the domain points at the server by other DNS; fix the cause and run it again.',
          link: '/domains',
        })
        .catch(() => undefined);
      return 'failed';
    }
  }
}
