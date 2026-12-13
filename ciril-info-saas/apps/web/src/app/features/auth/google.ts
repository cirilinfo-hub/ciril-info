import { HttpClient } from '@angular/common/http';
import { ChangeDetectionStrategy, Component, type OnInit, computed, inject, input, signal } from '@angular/core';
import { firstValueFrom } from 'rxjs';
import { AuthService } from '../../core/auth/auth.service';

/** A full page visit, not a background request: the browser goes to Google and comes back signed in. */
export function googleStartUrl(api: string, returnUrl?: string) {
  return `${api}/auth/google/start${returnUrl ? `?returnUrl=${encodeURIComponent(returnUrl)}` : ''}`;
}

/** Who Google says is signing up. Only for showing on the form: the server checks the token itself. */
export function readGoogleSignup(token: string): { email: string; firstName: string; lastName: string } | null {
  try {
    const bytes = Uint8Array.from(atob(token.split('.')[1]!.replace(/-/g, '+').replace(/_/g, '/')), (c) => c.charCodeAt(0));
    const c = JSON.parse(new TextDecoder().decode(bytes)) as { email?: string; firstName?: string; lastName?: string };
    return c.email ? { email: c.email, firstName: c.firstName ?? '', lastName: c.lastName ?? '' } : null;
  } catch {
    return null;
  }
}

const MESSAGES: Record<string, string> = {
  use_password: 'This account signs in with its password. Enter your email address and password below, or use “Forgot password?” to set one.',
  email_unverified: 'Google has not verified that email address. Sign in with your password, or create an account with your email.',
  disabled: 'This account is disabled. Contact support if you think this is a mistake.',
  cancelled: 'Google sign-in was cancelled.',
  failed: 'Google sign-in did not work. Please try again.',
};

export function googleMessage(code: string | null) {
  return code ? (MESSAGES[code] ?? MESSAGES['failed']!) : null;
}

/** "Continue with Google", shown only when the server has Google sign-in switched on. */
@Component({
  selector: 'ci-google-button',
  changeDetection: ChangeDetectionStrategy.OnPush,
  styles: `
    a { gap: var(--space-2); }
    .or { display: flex; align-items: center; gap: var(--space-3); margin: var(--space-4) 0 0; color: var(--color-text-secondary); font-size: 14px; }
    .or::before, .or::after { content: ''; flex: 1; border-top: 1px solid var(--color-border-subtle); }
  `,
  template: `
    @if (on()) {
      <a class="cf-btn cf-btn-secondary cf-btn-lg cf-btn-block" [href]="href()">
        <svg viewBox="0 0 48 48" width="18" height="18" aria-hidden="true" focusable="false">
          <path fill="#EA4335" d="M24 9.5c3.5 0 6.6 1.2 9.100 3.600l6.800-6.800C35.700 2.400 30.200 0 24 0 14.600 0 6.500 5.400 2.600 13.200l7.900 6.200C12.400 13.700 17.700 9.500 24 9.500z"/>
          <path fill="#4285F4" d="M46.100 24.600c0-1.600-.1-3.100-.4-4.600H24v9.100h12.400c-.5 2.900-2.200 5.300-4.700 7l7.600 5.900c4.500-4.100 6.800-10.200 6.800-17.400z"/>
          <path fill="#FBBC05" d="M10.500 28.600c-.5-1.400-.8-3-.8-4.600s.3-3.100.8-4.600l-7.900-6.200C1 16.500 0 20.100 0 24s1 7.500 2.600 10.800l7.900-6.2z"/>
          <path fill="#34A853" d="M24 48c6.5 0 11.900-2.100 15.900-5.8l-7.600-5.9c-2.1 1.400-4.9 2.300-8.3 2.3-6.3 0-11.600-4.2-13.5-10.1l-7.900 6.2C6.500 42.600 14.600 48 24 48z"/>
        </svg>
        Continue with Google
      </a>
      @if (divider()) { <p class="or">or</p> }
    }
  `,
})
export class GoogleButton implements OnInit {
  readonly returnUrl = input<string | undefined>();
  readonly divider = input(true);
  private readonly auth = inject(AuthService);
  private readonly http = inject(HttpClient);
  protected readonly on = signal(false);
  protected readonly href = computed(() => googleStartUrl(this.auth.api, this.returnUrl()));

  async ngOnInit() {
    try {
      this.on.set((await firstValueFrom(this.http.get<{ google: boolean }>(`${this.auth.api}/auth/providers`))).google);
    } catch {
      // No button: email and password still work.
    }
  }
}
