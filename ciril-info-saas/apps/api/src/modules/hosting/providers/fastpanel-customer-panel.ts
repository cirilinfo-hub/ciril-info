import type { CustomerPanel, PanelOverview, PanelUsage } from './customer-panel.js';
import { ProvisioningError } from './hosting-provider.js';

/** One FASTPANEL API call made as the customer's own panel user. */
export type FpCall = (method: 'GET' | 'POST' | 'PUT' | 'DELETE', path: string, body?: unknown, opts?: { secret?: string; allowNotFound?: boolean }) => Promise<{ status: number; data: unknown }>;

interface FpLimitState { count?: number; limit?: number | null }
interface FpMe { id: number; username: string; home_dir: string; quota: number | null; state?: Record<string, FpLimitState> | null }
interface FpSiteRow {
  id: number;
  domain: string;
  enabled?: boolean;
  status?: string;
  index_dir?: string;
  https_redirect?: boolean;
  certificate?: unknown;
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
    private readonly opts: { domain: string; panelUrl: string },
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

/** FASTPANEL writes PHP versions without the dot: "83" → "8.3". */
function phpVersion(v: string | undefined): string | null {
  if (!v || !/^\d{2,3}$/.test(v)) return null;
  return `${v[0]}.${v.slice(1)}`;
}
