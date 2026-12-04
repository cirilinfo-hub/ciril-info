import { HttpClient } from '@angular/common/http';
import { Injectable, inject } from '@angular/core';
import { firstValueFrom } from 'rxjs';
import { AuthService } from '../../core/auth/auth.service';

export interface Organisation {
  id: string;
  name: string;
  slug: string;
  status: string;
  createdAt: string;
  role: string;
  permissions: string[];
  customerAccount: { accountNo: string; companyName: string | null; billingEmail: string; phone: string | null; gstin: string | null; taxId: string | null; country: string; currency: string } | null;
  _count: { memberships: number };
}

export interface Member {
  id: string;
  createdAt: string;
  isYou: boolean;
  role: { key: string; name: string };
  user: { id: string; email: string; firstName: string; lastName: string; lastLoginAt: string | null };
}

export interface PendingInvitation {
  id: string;
  email: string;
  expiresAt: string;
  createdAt: string;
  role: { key: string; name: string };
}

export interface ActivityItem {
  id: string;
  action: string;
  entityType: string | null;
  createdAt: string;
  ipAddress: string | null;
  actor: { firstName: string; lastName: string; email: string } | null;
}

export interface Address {
  id: string;
  label: string;
  line1: string;
  line2: string | null;
  city: string;
  state: string;
  stateCode: string | null;
  postalCode: string;
  country: string;
  isDefault: boolean;
}
export type AddressInput = { label?: string; line1: string; line2?: string; city: string; stateCode: string; postalCode: string; isDefault?: boolean };

/** Customer-portal organisation endpoints (X-Tenant-Id is added by the interceptor). */
@Injectable()
export class OrganisationApi {
  private readonly http = inject(HttpClient);
  private readonly base = `${inject(AuthService).api}/organisation`;

  get() {
    return firstValueFrom(this.http.get<Organisation>(this.base));
  }
  update(body: Partial<{ name: string; companyName: string | null; billingEmail: string; phone: string | null; gstin: string | null; taxId: string | null; country: string }>) {
    return firstValueFrom(this.http.patch<Organisation>(this.base, body));
  }
  members() {
    return firstValueFrom(this.http.get<{ data: Member[] }>(`${this.base}/members`));
  }
  changeRole(id: string, roleKey: string) {
    return firstValueFrom(this.http.patch<void>(`${this.base}/members/${id}`, { roleKey }));
  }
  removeMember(id: string) {
    return firstValueFrom(this.http.delete<void>(`${this.base}/members/${id}`));
  }
  invitations() {
    return firstValueFrom(this.http.get<{ data: PendingInvitation[] }>(`${this.base}/invitations`));
  }
  invite(email: string, roleKey: string) {
    return firstValueFrom(this.http.post<void>(`${this.base}/invitations`, { email, roleKey }));
  }
  revokeInvitation(id: string) {
    return firstValueFrom(this.http.delete<void>(`${this.base}/invitations/${id}`));
  }
  addresses() {
    return firstValueFrom(this.http.get<Address[]>(`${this.base}/addresses`));
  }
  states() {
    return firstValueFrom(this.http.get<{ code: string; name: string }[]>(`${this.base}/addresses/states`));
  }
  createAddress(body: AddressInput) {
    return firstValueFrom(this.http.post<Address>(`${this.base}/addresses`, body));
  }
  updateAddress(id: string, body: Partial<AddressInput>) {
    return firstValueFrom(this.http.patch<Address>(`${this.base}/addresses/${id}`, body));
  }
  deleteAddress(id: string) {
    return firstValueFrom(this.http.delete<void>(`${this.base}/addresses/${id}`));
  }
  activity(page = 1) {
    return firstValueFrom(
      this.http.get<{ data: ActivityItem[]; meta: { page: number; pageCount: number; total: number } }>(`${this.base}/activity`, { params: { page, pageSize: 20 } }),
    );
  }
}

/** Plain-language labels for audit actions shown to customers. */
export const ACTIVITY_LABELS: Record<string, string> = {
  'auth.register': 'Account created',
  'organisation.update': 'Organisation details updated',
  'member.invited': 'Team member invited',
  'member.invitation_revoked': 'Invitation cancelled',
  'member.joined': 'Team member joined',
  'member.role_changed': 'Team member role changed',
  'member.removed': 'Team member removed',
  'member.left': 'Team member left',
  'tenant.create': 'Organisation created',
  'tenant.update': 'Organisation updated by Ciril Info',
  'tenant.suspend': 'Organisation suspended',
  'tenant.activate': 'Organisation reactivated',
  'auth.login': 'Signed in',
  'auth.logout': 'Signed out',
  'auth.email_verified': 'Email address verified',
  'auth.password_changed': 'Password changed',
  'auth.password_reset': 'Password reset',
  'auth.mfa_enabled': 'Two-step verification turned on',
  'auth.mfa_disabled': 'Two-step verification turned off',
  'auth.password_ok_mfa_pending': 'Password accepted, awaiting two-step code',
  'auth.login_failed': 'Failed sign-in attempt',
  'auth.mfa_failed': 'Wrong two-step code entered',
  'auth.mfa_recovery_code_used': 'Recovery code used',
  'auth.password_reset_requested': 'Password reset requested',
  'auth.refresh_reuse_detected': 'Session ended after token reuse',
  'auth.register_existing_email': 'Sign-up tried with an existing email',
  'address.create': 'Address added',
  'address.update': 'Address updated',
  'order.create': 'Order placed',
  'payment.succeeded': 'Payment received',
  'payment.failed': 'Payment failed',
  'payment.manual_recorded': 'Payment recorded by Ciril Info',
  'invoice.renewal_issued': 'Renewal invoice issued',
  'invoice.void': 'Invoice cancelled',
  'refund.issue': 'Refund issued',
  'card.removed': 'Saved card removed',
  'subscription.cancel': 'Service cancelled',
  'subscription.expire': 'Service ended',
  'subscription.past_due': 'Service payment overdue',
  'subscription.plan_change_scheduled': 'Plan change scheduled',
  'subscription.plan_change_cancelled': 'Plan change cancelled',
  'domain.order': 'Domain ordered',
  'domain.registered': 'Domain registered',
  'domain.renewed': 'Domain renewed',
  'domain.renewal_requested': 'Domain renewal requested',
  'domain.transfer_requested': 'Domain transfer requested',
  'domain.transferred_in': 'Domain transferred in',
  'domain.nameservers_changed': 'Nameservers changed',
  'domain.contacts_changed': 'Domain contacts changed',
  'hosting.setup': 'Hosting set up',
  'hosting.suspend': 'Hosting suspended',
  'hosting.unsuspend': 'Hosting restored',
  'quote.accept': 'Quote accepted',
  'quote.decline': 'Quote declined',
  'quote.send': 'Quote received',
  'ticket.open': 'Support ticket opened',
  'ticket.reply': 'Support ticket reply',
  'ticket.close': 'Support ticket closed',
};

/** A label for any audit action: the plain-language one when there is one, else the action made readable. */
export function activityLabel(action: string): string {
  if (ACTIVITY_LABELS[action]) return ACTIVITY_LABELS[action]!;
  const words = action.replace(/[._]+/g, ' ').trim();
  return words.charAt(0).toUpperCase() + words.slice(1);
}
