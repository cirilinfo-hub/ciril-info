import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { Env } from '../../../config/env.js';
import type { DnsProvider } from './dns-provider.js';
import { PowerDnsProvider } from './powerdns-dns.provider.js';

/**
 * Our own nameservers (PowerDNS). Separate from DNS_PROVIDER, which says where the zones of domains we register live:
 * this one holds a zone for every hosting account, so a customer whose domain is registered or hosted elsewhere can still
 * point its nameservers at ours and have the website work with nothing else to set. Off (provider null) without PDNS_API_URL.
 */
@Injectable()
export class OwnDnsGateway {
  readonly provider: DnsProvider | null;
  /** The names a customer sets as their domain's nameservers. */
  readonly nameservers: string[];

  constructor(config: ConfigService<Env, true>) {
    const url = config.get('PDNS_API_URL', { infer: true });
    this.nameservers = config.get('PDNS_NAMESERVERS', { infer: true }).split(',').map((s) => s.trim().toLowerCase()).filter(Boolean);
    this.provider = url ? new PowerDnsProvider({ url: url.replace(/\/+$/, ''), apiKey: config.get('PDNS_API_KEY', { infer: true }), nameservers: this.nameservers }) : null;
  }
}
