import { HttpClient } from '@angular/common/http';
import { Injectable, inject } from '@angular/core';
import { firstValueFrom } from 'rxjs';
import { AuthService } from '../../core/auth/auth.service';

export interface ReportFigures {
  invoiced: string;
  credited: string;
  net: string;
}

export interface CurrencyReport extends ReportFigures {
  currency: string;
  due: string;
  tax: { total: string; cgst: string; sgst: string; igst: string; other: string };
  months: (ReportFigures & { month: string; tax: string })[];
  services: { name: string; invoiced: string }[];
}

export interface SpendingReport {
  year: number;
  from: string;
  to: string;
  /** Financial years that can have figures, newest first. */
  years: number[];
  currencies: CurrencyReport[];
}

/** The organisation's spending and tax figures. Needs billing:read. */
@Injectable()
export class ReportsApi {
  private readonly http = inject(HttpClient);
  private readonly base = `${inject(AuthService).api}/reports`;

  spending = (year?: number) => firstValueFrom(this.http.get<SpendingReport>(`${this.base}/spending`, { params: year ? { year } : {} }));
  csv = (year: number) => firstValueFrom(this.http.get(`${this.base}/transactions.csv`, { params: { year }, responseType: 'blob' }));
}
