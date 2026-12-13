import { HttpClient } from '@angular/common/http';
import { Injectable, inject } from '@angular/core';
import { firstValueFrom } from 'rxjs';
import { AuthService } from '../../core/auth/auth.service';
import type { Paged } from './admin-content.api';

export interface Announcement {
  id: string;
  title: string;
  body: string;
  status: 'DRAFT' | 'PUBLISHED' | 'ARCHIVED';
  publishedAt: string | null;
  /** YYYY-MM-DD, the last day it is shown. */
  expiresOn: string | null;
  /** Set once the bell notices or emails have gone out. */
  notifiedAt: string | null;
  createdAt: string;
}

/** Admin announcements API. Reading needs content:read, changing content:write. */
@Injectable()
export class AdminAnnouncementsApi {
  private readonly http = inject(HttpClient);
  private readonly base = `${inject(AuthService).api}/admin/announcements`;

  list = (page = 1) => firstValueFrom(this.http.get<Paged<Announcement>>(this.base, { params: { page, pageSize: 20 } }));
  create = (body: object) => firstValueFrom(this.http.post<Announcement>(this.base, body));
  update = (id: string, body: object) => firstValueFrom(this.http.patch<Announcement>(`${this.base}/${id}`, body));
  publish = (id: string, send: { bell: boolean; email: boolean }) =>
    firstValueFrom(this.http.post<Announcement & { sent: { bell: number; email: number } }>(`${this.base}/${id}/publish`, send));
  archive = (id: string) => firstValueFrom(this.http.post<Announcement>(`${this.base}/${id}/archive`, {}));
  remove = (id: string) => firstValueFrom(this.http.delete<void>(`${this.base}/${id}`));
}
