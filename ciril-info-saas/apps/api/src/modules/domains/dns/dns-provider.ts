import type { DnsRecordInput, DnsType } from './dns-rules.js';

export type DnsProviderId = 'MOCK' | 'CPANEL' | 'PLESK' | 'NONE' | 'RESELLERCLUB' | 'POWERDNS';

/**
 * Where a domain's DNS zone lives. The zone itself is the source of truth: we read it, and change it one record at a time.
 * Names are relative to the domain ("@", "www"), host names carry no trailing dot, and the zone's start-of-authority record
 * is never returned. Errors are ProvisioningErrors; `notFound` means this domain has no zone here.
 */
export interface DnsProvider {
  readonly id: DnsProviderId;
  /** The shortest TTL the DNS service accepts, when longer than our own minimum; shorter ones are raised to it. */
  readonly minTtl?: number;
  /** Set when the service keeps one TTL for a whole zone: every record has this one, and it cannot be changed. */
  readonly fixedTtl?: number;
  /** The record types the DNS service supports, when not all of ours. */
  readonly types?: readonly DnsType[];
  list(domain: string): Promise<DnsRecordInput[]>;
  add(domain: string, record: DnsRecordInput): Promise<void>;
  /** Replaces `current` with `next`. Fails if `current` is no longer in the zone (someone else changed it). */
  update(domain: string, current: DnsRecordInput, next: DnsRecordInput): Promise<void>;
  remove(domain: string, record: DnsRecordInput): Promise<void>;
  /**
   * Only where a zone has to be switched on per domain (ResellerClub): switches it on if needed and returns the nameservers
   * the domain must be delegated to. Providers whose zones appear by themselves (a cPanel account creates its own) leave it out.
   */
  ensureZone?(domain: string): Promise<string[]>;
}
