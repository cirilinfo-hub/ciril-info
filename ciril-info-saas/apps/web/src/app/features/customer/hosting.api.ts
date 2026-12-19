import { HttpClient } from '@angular/common/http';
import { Injectable, inject } from '@angular/core';
import { firstValueFrom } from 'rxjs';
import { AuthService } from '../../core/auth/auth.service';

export type HostingStatus = 'PENDING' | 'PROVISIONING' | 'ACTIVE' | 'SUSPENDED' | 'CANCELLED' | 'FAILED' | 'TERMINATED';

export interface HostingAccount {
  id: string;
  primaryDomain: string;
  status: HostingStatus;
  provisionedAt: string | null;
  suspendedAt: string | null;
  suspendReason: string | null;
  createdAt: string;
  subscriptionId: string | null;
  plan: { id: string; name: string };
  /** True when this account is run from the client area (its server's panel supports it). */
  manageable: boolean;
}

export type PanelUsageKey = 'sites' | 'databases' | 'mailboxes' | 'emailDomains' | 'ftpAccounts' | 'sftpAccounts' | 'cronJobs' | 'backupPlans';

/** The account at a glance, read live from its server. */
export interface PanelOverview {
  domain: string;
  username: string;
  website: { enabled: boolean; status: string; ip: string | null; phpVersion: string | null; documentRoot: string | null; httpsRedirect: boolean; hasCertificate: boolean };
  disk: { usedMb: number | null; limitMb: number | null };
  usage: { key: PanelUsageKey; used: number; limit: number | null }[];
  links: { webmail: string; phpMyAdmin: string };
}

export interface AwaitingSetup {
  subscriptionId: string;
  description: string;
  paidOn: string;
}

export interface PanelDatabase {
  id: number;
  name: string;
  sizeMb: number;
  busy: boolean;
  users: { id: number; login: string }[];
}

/** A login made on the server, shown once. */
export interface PanelSecret {
  login: string;
  password: string;
}

export interface PanelSsl {
  certificate: { type: 'letsencrypt' | 'other'; expiresAt: string | null } | null;
  issuing: boolean;
  httpsRedirect: boolean;
  dns: { serverIp: string | null; domainIps: string[]; pointsHere: boolean };
  www: { host: string; ips: string[]; pointsHere: boolean } | null;
  /** Our own nameservers, when we offer them: the names to set at the domain’s registrar, and whether the domain already uses them. */
  nameservers: { ours: string[]; usingOurs: boolean } | null;
}

export interface PanelMailbox {
  id: number;
  address: string;
  login: string;
  quotaMb: number;
  usedMb: number;
  enabled: boolean;
  busy: boolean;
  aliases: string[];
  forwards: string[];
}

export interface PanelEmail {
  domain: string;
  enabled: boolean;
  mailboxes: PanelMailbox[];
  records: { type: 'A' | 'MX' | 'TXT'; name: string; value: string; priority?: number }[];
}

export interface PanelFile {
  name: string;
  dir: boolean;
  size: number | null;
  modified: string | null;
  perms: string;
}

export interface PanelFtpAccount {
  id: number;
  kind: 'ftp' | 'sftp';
  login: string;
  folder: string;
  enabled: boolean;
  busy: boolean;
}

export type PhpSetting = 'memory_limit' | 'upload_max_filesize' | 'post_max_size' | 'max_execution_time' | 'max_input_vars' | 'display_errors';

export interface PanelPhp {
  version: string | null;
  settings: { name: PhpSetting; value: string; serverDefault: string }[];
}

/** What a customer is shown for each state, in plain words. Panel and server details never reach the browser. */
export const HOSTING_STATUS: Record<HostingStatus, { label: string; cls: string; hint: string }> = {
  PENDING: { label: 'Setting up', cls: 'cf-badge-info', hint: 'We are creating your hosting. This usually takes a minute or two.' },
  PROVISIONING: { label: 'Setting up', cls: 'cf-badge-info', hint: 'We are creating your hosting. This usually takes a minute or two.' },
  ACTIVE: { label: 'Active', cls: 'cf-badge-success', hint: 'Your hosting is ready.' },
  SUSPENDED: { label: 'Suspended', cls: 'cf-badge-warning', hint: 'This hosting is paused.' },
  FAILED: { label: 'Needs attention', cls: 'cf-badge-danger', hint: 'We hit a problem. Our team has been told and will sort it out. You do not need to do anything.' },
  CANCELLED: { label: 'Cancelled', cls: 'cf-badge-neutral', hint: 'This hosting was cancelled.' },
  TERMINATED: { label: 'Removed', cls: 'cf-badge-neutral', hint: 'This hosting has been removed.' },
};

/** Customer-portal hosting. */
@Injectable()
export class HostingApi {
  private readonly http = inject(HttpClient);
  private readonly base = `${inject(AuthService).api}/hosting`;

  list() {
    return firstValueFrom(this.http.get<{ manualSetup: boolean; accounts: HostingAccount[]; awaitingSetup: AwaitingSetup[] }>(this.base));
  }
  get(id: string) {
    return firstValueFrom(this.http.get<HostingAccount>(`${this.base}/${id}`));
  }
  setUp(subscriptionId: string, domain: string) {
    return firstValueFrom(this.http.post<HostingAccount>(this.base, { subscriptionId, domain }));
  }
  overview(id: string) {
    return firstValueFrom(this.http.get<PanelOverview>(`${this.base}/${id}/panel`));
  }
  databases(id: string) {
    return firstValueFrom(this.http.get<PanelDatabase[]>(`${this.base}/${id}/panel/databases`));
  }
  createDatabase(id: string, name: string, password?: string) {
    return firstValueFrom(this.http.post<{ database: string; user: PanelSecret }>(`${this.base}/${id}/panel/databases`, { name, password }));
  }
  addDatabaseUser(id: string, databaseId: number, name: string, password?: string) {
    return firstValueFrom(this.http.post<PanelSecret>(`${this.base}/${id}/panel/databases/${databaseId}/users`, { name, password }));
  }
  resetDatabasePassword(id: string, userId: number, password?: string) {
    return firstValueFrom(this.http.post<PanelSecret>(`${this.base}/${id}/panel/database-users/${userId}/password`, { password }));
  }
  deleteDatabase(id: string, databaseId: number) {
    return firstValueFrom(this.http.delete<void>(`${this.base}/${id}/panel/databases/${databaseId}`));
  }
  deleteDatabaseUser(id: string, userId: number) {
    return firstValueFrom(this.http.delete<void>(`${this.base}/${id}/panel/database-users/${userId}`));
  }
  ssl(id: string) {
    return firstValueFrom(this.http.get<PanelSsl>(`${this.base}/${id}/panel/ssl`));
  }
  issueCertificate(id: string) {
    return firstValueFrom(this.http.post<void>(`${this.base}/${id}/panel/ssl`, {}));
  }
  setHttpsRedirect(id: string, enabled: boolean) {
    return firstValueFrom(this.http.put<void>(`${this.base}/${id}/panel/ssl/redirect`, { enabled }));
  }
  email(id: string) {
    return firstValueFrom(this.http.get<PanelEmail>(`${this.base}/${id}/panel/email`));
  }
  enableEmail(id: string) {
    return firstValueFrom(this.http.post<void>(`${this.base}/${id}/panel/email`, {}));
  }
  createMailbox(id: string, login: string, quotaMb: number, password?: string) {
    return firstValueFrom(this.http.post<PanelSecret>(`${this.base}/${id}/panel/mailboxes`, { login, quotaMb, password }));
  }
  updateMailbox(id: string, mailboxId: number, change: { quotaMb?: number; aliases?: string[]; forwards?: string[] }) {
    return firstValueFrom(this.http.put<void>(`${this.base}/${id}/panel/mailboxes/${mailboxId}`, change));
  }
  resetMailboxPassword(id: string, mailboxId: number, password?: string) {
    return firstValueFrom(this.http.post<PanelSecret>(`${this.base}/${id}/panel/mailboxes/${mailboxId}/password`, { password }));
  }
  deleteMailbox(id: string, mailboxId: number) {
    return firstValueFrom(this.http.delete<void>(`${this.base}/${id}/panel/mailboxes/${mailboxId}`));
  }
  listFiles(id: string, path: string) {
    return firstValueFrom(this.http.get<{ path: string; entries: PanelFile[] }>(`${this.base}/${id}/panel/files`, { params: { path } }));
  }
  readFile(id: string, path: string) {
    return firstValueFrom(this.http.get<{ path: string; content: string }>(`${this.base}/${id}/panel/files/content`, { params: { path } }));
  }
  writeFile(id: string, path: string, content: string) {
    return firstValueFrom(this.http.put<void>(`${this.base}/${id}/panel/files/content`, { path, content }));
  }
  uploadFile(id: string, folder: string, file: File) {
    const form = new FormData();
    form.append('folder', folder);
    form.append('file', file, file.name);
    return firstValueFrom(this.http.post<void>(`${this.base}/${id}/panel/files/upload`, form));
  }
  downloadFile(id: string, path: string) {
    return firstValueFrom(this.http.get(`${this.base}/${id}/panel/files/download`, { params: { path }, responseType: 'blob' }));
  }
  createFolder(id: string, folder: string, name: string) {
    return firstValueFrom(this.http.post<void>(`${this.base}/${id}/panel/files/folders`, { folder, name }));
  }
  deleteFiles(id: string, paths: string[]) {
    return firstValueFrom(this.http.post<void>(`${this.base}/${id}/panel/files/delete`, { paths }));
  }
  renameFile(id: string, path: string, name: string) {
    return firstValueFrom(this.http.post<void>(`${this.base}/${id}/panel/files/rename`, { path, name }));
  }
  ftpAccounts(id: string) {
    return firstValueFrom(this.http.get<PanelFtpAccount[]>(`${this.base}/${id}/panel/ftp`));
  }
  createFtpAccount(id: string, kind: 'ftp' | 'sftp', name: string, folder: string, password?: string) {
    return firstValueFrom(this.http.post<PanelSecret>(`${this.base}/${id}/panel/ftp`, { kind, name, folder, password }));
  }
  resetFtpPassword(id: string, kind: 'ftp' | 'sftp', ftpId: number, password?: string) {
    return firstValueFrom(this.http.post<PanelSecret>(`${this.base}/${id}/panel/ftp/${kind}/${ftpId}/password`, { password }));
  }
  deleteFtpAccount(id: string, kind: 'ftp' | 'sftp', ftpId: number) {
    return firstValueFrom(this.http.delete<void>(`${this.base}/${id}/panel/ftp/${kind}/${ftpId}`));
  }
  php(id: string) {
    return firstValueFrom(this.http.get<PanelPhp>(`${this.base}/${id}/panel/php`));
  }
  setPhp(id: string, settings: Partial<Record<PhpSetting, string>>) {
    return firstValueFrom(this.http.put<void>(`${this.base}/${id}/panel/php`, { settings }));
  }
  /** Where to sign in to the control panel and as whom. Changes nothing. */
  panelAddress(id: string) {
    return firstValueFrom(this.http.get<PanelAddress>(`${this.base}/${id}/panel-address`));
  }
  /** Sets a new control panel password (the customer's own, or a generated one). The previous one stops working. */
  panelLogin(id: string, password?: string) {
    return firstValueFrom(this.http.post<PanelLogin>(`${this.base}/${id}/panel-login`, { password }));
  }
}

export interface PanelAddress {
  url: string;
  username: string;
  canReset: boolean;
}

export interface PanelLogin {
  url: string;
  username: string;
  password: string;
}
