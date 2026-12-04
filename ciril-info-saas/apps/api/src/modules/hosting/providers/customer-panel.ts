/**
 * What a customer can see and do with their own hosting account from the client area, without signing in to the hosting
 * panel. Each panel adapter answers acting as the customer's own panel user, so the panel itself keeps them inside their
 * account; our service checks first that the account belongs to the signed-in organisation.
 */

/** A count of things the plan limits. Limit null: no limit. */
export interface PanelUsage {
  key: 'sites' | 'databases' | 'mailboxes' | 'emailDomains' | 'ftpAccounts' | 'sftpAccounts' | 'cronJobs' | 'backupPlans';
  used: number;
  limit: number | null;
}

export interface PanelOverview {
  domain: string;
  website: {
    enabled: boolean;
    /** The panel's word for its state, e.g. "active". */
    status: string;
    ip: string | null;
    /** e.g. "8.3"; null when the site runs no PHP. */
    phpVersion: string | null;
    /** Where the website's files are, inside the account. */
    documentRoot: string | null;
    httpsRedirect: boolean;
    hasCertificate: boolean;
  };
  /** Disk space used by the whole account (files, mail, logs) and the plan's limit, both in MB. */
  disk: { usedMb: number | null; limitMb: number | null };
  usage: PanelUsage[];
  /** Sign-in pages the customer uses with a mailbox or database login made here. */
  links: { webmail: string; phpMyAdmin: string };
}

export interface CustomerPanel {
  overview(): Promise<PanelOverview>;
}
