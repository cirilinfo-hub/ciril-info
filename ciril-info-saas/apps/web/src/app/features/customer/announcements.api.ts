import { HttpClient } from '@angular/common/http';
import { Injectable, inject } from '@angular/core';
import { firstValueFrom } from 'rxjs';
import { AuthService } from '../../core/auth/auth.service';

export type AnnouncementBlock =
  | { type: 'heading'; text: string }
  | { type: 'paragraph'; text: string }
  | { type: 'bullets'; items: string[] }
  | { type: 'steps'; items: string[] };

export interface CustomerAnnouncement {
  id: string;
  title: string;
  blocks: AnnouncementBlock[];
  publishedAt: string;
}

/** Current service announcements, the same for every customer. */
@Injectable()
export class AnnouncementsApi {
  private readonly http = inject(HttpClient);
  private readonly base = `${inject(AuthService).api}/announcements`;

  list = (page = 1, pageSize = 10) =>
    firstValueFrom(this.http.get<{ data: CustomerAnnouncement[]; meta: { page: number; pageCount: number } }>(this.base, { params: { page, pageSize } }));
}
