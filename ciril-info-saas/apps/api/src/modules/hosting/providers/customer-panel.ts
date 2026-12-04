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
  /** The account's username on the server: the prefix of its database and user names. */
  username: string;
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

export interface PanelDatabase {
  id: number;
  name: string;
  sizeMb: number;
  /** The server is still creating, changing or removing it. */
  busy: boolean;
  users: { id: number; login: string }[];
}

/** A login made here, shown to the customer once. */
export interface PanelSecret {
  login: string;
  password: string;
}

export interface PanelSsl {
  /** The certificate on the website, if any. */
  certificate: { type: 'letsencrypt' | 'other'; expiresAt: string | null } | null;
  /** A certificate has been asked for and the server is still getting it. */
  issuing: boolean;
  httpsRedirect: boolean;
  /** Where the domain points now, and the address it has to point at for a free certificate. */
  dns: { serverIp: string | null; domainIps: string[]; pointsHere: boolean };
}

export interface PanelMailbox {
  id: number;
  address: string;
  login: string;
  quotaMb: number;
  usedMb: number;
  enabled: boolean;
  busy: boolean;
  /** Other addresses at the domain that deliver here (the part before @). */
  aliases: string[];
  /** Addresses every message is also sent to. */
  forwards: string[];
}

/** A DNS record email needs, to show the customer (or for us to add where we host their DNS). */
export interface PanelDnsRecord {
  type: 'A' | 'MX' | 'TXT';
  name: string;
  value: string;
  priority?: number;
}

export interface PanelEmail {
  domain: string;
  /** Email is switched on for the domain on the server. */
  enabled: boolean;
  mailboxes: PanelMailbox[];
  records: PanelDnsRecord[];
}

export interface MailboxChange {
  quotaMb?: number;
  aliases?: string[];
  forwards?: string[];
}

export interface CustomerPanel {
  overview(): Promise<PanelOverview>;

  databases(): Promise<PanelDatabase[]>;
  /** `name` is the customer's part; the panel adds the account's prefix. Makes a first user with a new password. */
  createDatabase(name: string): Promise<{ database: string; user: PanelSecret }>;
  addDatabaseUser(databaseId: number, login: string): Promise<PanelSecret>;
  resetDatabaseUserPassword(userId: number): Promise<PanelSecret>;
  deleteDatabase(databaseId: number): Promise<void>;
  deleteDatabaseUser(userId: number): Promise<void>;

  ssl(): Promise<PanelSsl>;
  /** A free Let's Encrypt certificate for the website. Refused while the domain does not point at the server. */
  issueCertificate(): Promise<void>;
  setHttpsRedirect(enabled: boolean): Promise<void>;

  email(): Promise<PanelEmail>;
  /** Switches email on for the account's domain (harmless when it is on). */
  enableEmail(): Promise<void>;
  createMailbox(login: string, quotaMb: number): Promise<PanelSecret>;
  resetMailboxPassword(id: number): Promise<PanelSecret>;
  updateMailbox(id: number, change: MailboxChange): Promise<void>;
  deleteMailbox(id: number): Promise<void>;
}

/** The part of an email address before @, as a mailbox or alias name. */
export const MAILBOX_LOGIN_RE = /^[a-z0-9](?:[a-z0-9._-]{0,62}[a-z0-9])?$/;

/** The customer's part of a database or user name: lower-case letters, digits and underscores. */
export const PANEL_NAME_RE = /^[a-z0-9_]{1,16}$/;
