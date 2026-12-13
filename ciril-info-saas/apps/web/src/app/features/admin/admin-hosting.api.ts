import { HttpClient } from '@angular/common/http';
import { Injectable, inject } from '@angular/core';
import { firstValueFrom } from 'rxjs';
import { AuthService } from '../../core/auth/auth.service';
import type { HostingStatus } from '../customer/hosting.api';
import type { Paged } from './admin-content.api';

export interface AdminHostingRow {
  id: string;
  primaryDomain: string;
  status: HostingStatus;
  panelUsername: string | null;
  provisionedAt: string | null;
  suspendedAt: string | null;
  suspendReason: string | null;
  createdAt: string;
  tenant: { id: string; name: string };
  plan: { id: string; name: string };
  lastJob: { action: string; status: AdminJob['status']; errorMessage: string | null } | null;
}

export interface AdminJob {
  id: string;
  action: string;
  status: 'QUEUED' | 'RUNNING' | 'AWAITING_STAFF' | 'SUCCEEDED' | 'FAILED' | 'CANCELLED';
  attempts: number;
  errorMessage: string | null;
  queuedAt: string;
  startedAt: string | null;
  finishedAt: string | null;
  availableAt: string;
}

export interface AdminHostingDetail extends Omit<AdminHostingRow, 'lastJob'> {
  plan: { id: string; name: string; panelPackage: string | null };
  server: { id: string; name: string; hostname: string } | null;
  jobs: AdminJob[];
  /** The latest move to another server, if there has been one. */
  move: AdminHostingMoveInfo | null;
}

export interface AdminHostingMoveInfo {
  id: string;
  status: 'CREATING' | 'COPYING' | 'COMPLETED' | 'CANCELLED';
  errorMessage: string | null;
  oldUsername: string;
  newUsername: string;
  createdAt: string;
  finishedAt: string | null;
  fromServer: { id: string; name: string };
  toServer: { id: string; name: string; ipAddress: string };
}

export interface AdminServerOption {
  id: string;
  name: string;
  status: string;
  credentialsSet: boolean;
  accounts: number;
  maxAccounts: number;
}

/** Admin-portal hosting. */
@Injectable()
export class AdminHostingApi {
  private readonly http = inject(HttpClient);
  private readonly base = `${inject(AuthService).api}/admin/hosting`;

  list(page: number, status: string, search: string, needsAction = false) {
    return firstValueFrom(this.http.get<Paged<AdminHostingRow>>(this.base, { params: { page, pageSize: 20, ...(status ? { status } : {}), ...(search ? { search } : {}), ...(needsAction ? { needsAction: 'true' } : {}) } }));
  }
  get(id: string) {
    return firstValueFrom(this.http.get<AdminHostingDetail>(`${this.base}/${id}`));
  }
  retry(id: string, jobId: string) {
    return firstValueFrom(this.http.post<AdminHostingDetail>(`${this.base}/${id}/jobs/${jobId}/retry`, {}));
  }
  completeTask(id: string, jobId: string, body: { panelUsername?: string; note?: string }) {
    return firstValueFrom(this.http.post<AdminHostingDetail>(`${this.base}/${id}/jobs/${jobId}/complete`, body));
  }
  cannotComplete(id: string, jobId: string, reason: string) {
    return firstValueFrom(this.http.post<AdminHostingDetail>(`${this.base}/${id}/jobs/${jobId}/cannot-complete`, { reason }));
  }
  servers() {
    return firstValueFrom(this.http.get<{ inUse: boolean; data: AdminServerOption[] }>(`${this.base}-servers`));
  }
  startMove(id: string, serverId: string) {
    return firstValueFrom(this.http.post<AdminHostingDetail>(`${this.base}/${id}/move`, { serverId }));
  }
  retryMove(id: string) {
    return firstValueFrom(this.http.post<AdminHostingDetail>(`${this.base}/${id}/move/retry`, {}));
  }
  confirmMove(id: string) {
    return firstValueFrom(this.http.post<AdminHostingDetail>(`${this.base}/${id}/move/confirm`, {}));
  }
  cancelMove(id: string) {
    return firstValueFrom(this.http.post<AdminHostingDetail>(`${this.base}/${id}/move/cancel`, {}));
  }
  suspend(id: string, reason: string) {
    return firstValueFrom(this.http.post<AdminHostingDetail>(`${this.base}/${id}/suspend`, { reason }));
  }
  unsuspend(id: string) {
    return firstValueFrom(this.http.post<AdminHostingDetail>(`${this.base}/${id}/unsuspend`, {}));
  }
}
