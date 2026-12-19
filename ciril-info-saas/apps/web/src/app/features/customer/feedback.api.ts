import { HttpClient } from '@angular/common/http';
import { Injectable, inject } from '@angular/core';
import { firstValueFrom } from 'rxjs';
import { AuthService } from '../../core/auth/auth.service';

export interface FeedbackBody {
  rating: number;
  category: string;
  message: string;
  page: string;
  contactOk: boolean;
}

/** Customers can send feedback; there is no way to read it back. */
@Injectable()
export class FeedbackApi {
  private readonly http = inject(HttpClient);
  private readonly base = `${inject(AuthService).api}/feedback`;

  send = (body: FeedbackBody) => firstValueFrom(this.http.post<{ received: true }>(this.base, body)).then(() => undefined);
}
