import { randomBytes } from 'node:crypto';
import { resolve4 } from 'node:dns/promises';
import { type CustomerPanel, PANEL_NAME_RE, type PanelDatabase, type PanelOverview, type PanelSecret, type PanelSsl, type PanelUsage } from './customer-panel.js';
import { ProvisioningError } from './hosting-provider.js';

/** One FASTPANEL API call made as the customer's own panel user. */
export type FpCall = (method: 'GET' | 'POST' | 'PUT' | 'DELETE', path: string, body?: unknown, opts?: { secret?: string; allowNotFound?: boolean }) => Promise<{ status: number; data: unknown }>;

interface FpLimitState { count?: number; limit?: number | null }
interface FpMe { id: number; username: string; home_dir: string; quota: number | null; state?: Record<string, FpLimitState> | null }
interface FpDatabase { id: number; name: string; size?: number; action?: string | null; server_id?: number }
interface FpDbUser { id: number; login: string; action?: string | null }
interface FpCertificate { id: number; common_name?: string; action?: string | null; type?: string; expired_at?: string }
interface FpSiteRow {
  id: number;
  domain: string;
  admin_email?: string;
  aliases?: { name: string }[];
  enabled?: boolean;
  status?: string;
  index_dir?: string;
  https_redirect?: boolean;
  certificate?: { id?: number; type?: string; expired_at?: string } | null;
  ips?: { ip: string }[];
  main_backend?: { handler?: string; handler_version?: string } | null;
}

/** FASTPANEL's names for what a plan limits → ours. */
const USAGE: [PanelUsage['key'], string][] = [
  ['sites', 'sites'], ['databases', 'databases'], ['mailboxes', 'boxes'], ['emailDomains', 'email_domains'],
  ['ftpAccounts', 'ftp_accounts'], ['sftpAccounts', 'sftp_accounts'], ['cronJobs', 'cron_tasks'], ['backupPlans', 'backup_plans'],
];

/**
 * A customer's account on a FASTPANEL server, reached with a token for their own panel user (made by the admin token with
 * /api/switch). FASTPANEL then shows only what that user owns, refuses paths outside their home directory, and applies
 * their plan's limits to anything they create, which is what makes it safe to drive from the client area.
 */
export class FastpanelCustomerPanel implements CustomerPanel {
  constructor(
    private readonly call: FpCall,
    private readonly opts: { domain: string; panelUrl: string; resolve?: (host: string) => Promise<string[]> },
  ) {}

  async overview(): Promise<PanelOverview> {
    const me = await this.me();
    const site = await this.site();
    const usedBytes = await this.diskUsed(me).catch(() => null);
    const version = site?.main_backend?.handler === 'php_fpm' || site?.main_backend?.handler === 'php_cgi' || site?.main_backend?.handler === 'mod_php'
      ? phpVersion(site.main_backend.handler_version)
      : null;
    return {
      domain: this.opts.domain,
      username: me.username,
      website: {
        enabled: site?.enabled ?? false,
        status: site ? (site.status ?? 'active') : 'missing',
        ip: site?.ips?.[0]?.ip ?? null,
        phpVersion: version,
        documentRoot: site?.index_dir ? site.index_dir.replace(`${me.home_dir}/`, '') : null,
        httpsRedirect: site?.https_redirect ?? false,
        hasCertificate: Boolean(site?.certificate),
      },
      disk: { usedMb: usedBytes === null ? null : Math.round((usedBytes / 1024 / 1024) * 10) / 10, limitMb: me.quota ? Math.round(me.quota / 1024) : null },
      usage: USAGE.map(([key, fp]) => ({ key, used: me.state?.[fp]?.count ?? 0, limit: me.state?.[fp]?.limit ?? null })),
      links: { webmail: `${this.opts.panelUrl}/webmail/`, phpMyAdmin: `${this.opts.panelUrl}/phpmyadmin/` },
    };
  }

  // ─── Databases ───

  async databases(): Promise<PanelDatabase[]> {
    const dbs = await this.listDatabases();
    const out: PanelDatabase[] = [];
    for (const d of dbs) {
      const users = ((await this.call('GET', `/api/databases/${d.id}/users`)).data as FpDbUser[] | null) ?? [];
      out.push({ id: d.id, name: d.name, sizeMb: Math.round(((d.size ?? 0) / 1024 / 1024) * 10) / 10, busy: Boolean(d.action), users: users.map((u) => ({ id: u.id, login: u.login })) });
    }
    return out;
  }

  async createDatabase(name: string): Promise<{ database: string; user: PanelSecret }> {
    const me = await this.me();
    const database = this.prefixed(me, name);
    const user = { login: database, password: newPassword() };
    const server = await this.mysqlServer();
    await this.call('POST', '/api/databases', { name: database, server_id: server, charset: 'utf8mb4', owner_id: me.id, user }, { secret: user.password });
    return { database, user };
  }

  async addDatabaseUser(databaseId: number, login: string): Promise<PanelSecret> {
    await this.ownDatabase(databaseId);
    const user = { login: this.prefixed(await this.me(), login), password: newPassword() };
    // FASTPANEL takes the new user wrapped in "user"; flat fields are refused.
    await this.call('POST', `/api/databases/${databaseId}/users`, { user }, { secret: user.password });
    return user;
  }

  async resetDatabaseUserPassword(userId: number): Promise<PanelSecret> {
    const u = await this.ownDatabaseUser(userId);
    const password = newPassword();
    // Wrapped in "user": a flat {password} is answered with 200 but changes nothing.
    await this.call('PUT', `/api/databases/users/${u.id}`, { user: { password } }, { secret: password });
    return { login: u.login, password };
  }

  async deleteDatabase(databaseId: number): Promise<void> {
    await this.ownDatabase(databaseId);
    // Removes the database's users with it.
    await this.call('DELETE', `/api/databases/${databaseId}`, undefined, { allowNotFound: true });
  }

  async deleteDatabaseUser(userId: number): Promise<void> {
    const u = await this.ownDatabaseUser(userId);
    await this.call('DELETE', `/api/databases/users/${u.id}`, undefined, { allowNotFound: true });
  }

  private async listDatabases(): Promise<FpDatabase[]> {
    return ((await this.call('GET', '/api/databases')).data as FpDatabase[] | null) ?? [];
  }

  /** The id must be one of the customer's own databases (FASTPANEL checks too; this makes the answer plain). */
  private async ownDatabase(id: number): Promise<FpDatabase> {
    const d = (await this.listDatabases()).find((x) => x.id === id);
    if (!d) throw notFound('That database was not found in this hosting account.');
    return d;
  }

  private async ownDatabaseUser(id: number): Promise<FpDbUser> {
    for (const d of await this.listDatabases()) {
      const users = ((await this.call('GET', `/api/databases/${d.id}/users`)).data as FpDbUser[] | null) ?? [];
      const u = users.find((x) => x.id === id);
      if (u) return u;
    }
    throw notFound('That database user was not found in this hosting account.');
  }

  private async mysqlServer(): Promise<number> {
    const servers = ((await this.call('GET', '/api/databases/servers')).data as { id: number; type?: string; avail?: boolean; local?: boolean }[] | null) ?? [];
    const s = servers.find((x) => x.type === 'mysql' && x.avail !== false && x.local) ?? servers.find((x) => x.type === 'mysql' && x.avail !== false);
    if (!s) throw new ProvisioningError('There is no MySQL server on this hosting server.', false);
    return s.id;
  }

  /** Names are the account's username, an underscore and the customer's part, as on most hosting (MySQL names are server-wide). */
  private prefixed(me: FpMe, part: string): string {
    if (!PANEL_NAME_RE.test(part)) throw refusal('Use up to 16 lower-case letters, digits and underscores.');
    const name = `${me.username}_${part}`;
    if (name.length > 32) throw refusal(`That name is too long: ${name} is over 32 characters. Choose a shorter one.`);
    return name;
  }

  // ─── SSL ───

  async ssl(): Promise<PanelSsl> {
    // Certificates first: one that has just been issued is then already on the site read next.
    const certs = ((await this.call('GET', '/api/certificates')).data as FpCertificate[] | null) ?? [];
    const site = await this.requireSite();
    const issuing = certs.some((c) => c.common_name === site.domain && Boolean(c.action));
    const c = site.certificate;
    return {
      certificate: c ? { type: c.type === 'letsencrypt' || c.type === 'letsencrypt_wildcard' ? 'letsencrypt' : 'other', expiresAt: c.expired_at ?? null } : null,
      issuing,
      httpsRedirect: site.https_redirect ?? false,
      dns: await this.dnsFor(site),
    };
  }

  async issueCertificate(): Promise<void> {
    const site = await this.requireSite();
    const dns = await this.dnsFor(site);
    if (!dns.pointsHere) {
      throw refusal(dns.domainIps.length
        ? `${site.domain} points to ${dns.domainIps.join(', ')}, not to your hosting (${dns.serverIp}). Change its A record to ${dns.serverIp}, wait for the change to spread, then try again.`
        : `${site.domain} does not point anywhere yet. Add an A record for it to ${dns.serverIp}, wait for the change to spread, then try again.`);
    }
    await this.call('POST', '/api/certificates', { type: 'letsencrypt', virtualhost: site.id, email: site.admin_email || `admin@${site.domain}`, length: 2048 });
  }

  async setHttpsRedirect(enabled: boolean): Promise<void> {
    const site = await this.requireSite();
    if (enabled && !site.certificate) throw refusal('Install a certificate first, or visitors would be sent to a page their browser warns about.');
    await this.call('PUT', `/api/sites/${site.id}`, { https_redirect: enabled });
  }

  private async requireSite(): Promise<FpSiteRow> {
    const site = await this.site();
    if (!site) throw new ProvisioningError(`The website ${this.opts.domain} is missing on the server.`, false);
    return site;
  }

  /** The domain's addresses as the world sees them, against the website's own. */
  private async dnsFor(site: FpSiteRow): Promise<PanelSsl['dns']> {
    const serverIp = site.ips?.[0]?.ip ?? null;
    const resolve = this.opts.resolve ?? ((h: string) => resolve4(h));
    const domainIps = await resolve(site.domain).catch(() => [] as string[]);
    return { serverIp, domainIps, pointsHere: Boolean(serverIp) && domainIps.length > 0 && domainIps.every((ip) => ip === serverIp) };
  }

  private async me(): Promise<FpMe> {
    const me = (await this.call('GET', '/api/me')).data as FpMe | null;
    if (!me?.home_dir) throw new ProvisioningError('FASTPANEL did not describe this account.', true);
    return me;
  }

  /** The account's website for its domain: only the customer's own sites are listed to them. */
  private async site(): Promise<FpSiteRow | null> {
    const q = `${encodeURIComponent('filter[limit]')}=500&${encodeURIComponent('filter[type]')}=all`;
    const sites = ((await this.call('GET', `/api/sites/list?${q}`)).data as FpSiteRow[] | null) ?? [];
    return sites.find((s) => s.domain === this.opts.domain) ?? null;
  }

  private async diskUsed(me: FpMe): Promise<number | null> {
    const r = await this.call('GET', `/api/files/du?user=${me.id}&path=${encodeURIComponent(me.home_dir)}`);
    const size = (r.data as { dir_node?: { size?: number } } | null)?.dir_node?.size;
    return typeof size === 'number' ? size : null;
  }
}

/** A refusal the customer can act on: shown to them as it is. */
function refusal(message: string): ProvisioningError {
  const e = new ProvisioningError(message, false);
  e.forCustomer = true;
  return e;
}

function notFound(message: string): ProvisioningError {
  const e = refusal(message);
  e.notFound = true;
  return e;
}

/** Long, random, with every character class (FASTPANEL and MySQL policies). */
function newPassword(): string {
  return `${randomBytes(18).toString('base64url')}-Aa9`;
}

/** FASTPANEL writes PHP versions without the dot: "83" → "8.3". */
function phpVersion(v: string | undefined): string | null {
  if (!v || !/^\d{2,3}$/.test(v)) return null;
  return `${v[0]}.${v.slice(1)}`;
}
