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
  createDatabase(id: string, name: string) {
    return firstValueFrom(this.http.post<{ database: string; user: PanelSecret }>(`${this.base}/${id}/panel/databases`, { name }));
  }
  addDatabaseUser(id: string, databaseId: number, name: string) {
    return firstValueFrom(this.http.post<PanelSecret>(`${this.base}/${id}/panel/databases/${databaseId}/users`, { name }));
  }
  resetDatabasePassword(id: string, userId: number) {
    return firstValueFrom(this.http.post<PanelSecret>(`${this.base}/${id}/panel/database-users/${userId}/password`, {}));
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
  createMailbox(id: string, login: string, quotaMb: number) {
    return firstValueFrom(this.http.post<PanelSecret>(`${this.base}/${id}/panel/mailboxes`, { login, quotaMb }));
  }
  updateMailbox(id: string, mailboxId: number, change: { quotaMb?: number; aliases?: string[]; forwards?: string[] }) {
    return firstValueFrom(this.http.put<void>(`${this.base}/${id}/panel/mailboxes/${mailboxId}`, change));
  }
  resetMailboxPassword(id: string, mailboxId: number) {
    return firstValueFrom(this.http.post<PanelSecret>(`${this.base}/${id}/panel/mailboxes/${mailboxId}/password`, {}));
  }
  deleteMailbox(id: string, mailboxId: number) {
    return firstValueFrom(this.http.delete<void>(`${this.base}/${id}/panel/mailboxes/${mailboxId}`));
  }
  /** A new control panel password, shown once. The previous one stops working. */
  panelLogin(id: string) {
    return firstValueFrom(this.http.post<PanelLogin>(`${this.base}/${id}/panel-login`, {}));
  }
}

export interface PanelLogin {
  url: string;
  username: string;
  password: string;
}
