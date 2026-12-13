import { HttpClient } from '@angular/common/http';
import { ChangeDetectionStrategy, Component, inject, signal } from '@angular/core';
import { NonNullableFormBuilder, ReactiveFormsModule, Validators } from '@angular/forms';
import { ActivatedRoute, RouterLink } from '@angular/router';
import { firstValueFrom } from 'rxjs';
import { toApiError } from '../../core/api/api-error';
import { AuthService } from '../../core/auth/auth.service';
import { RUNTIME_CONFIG } from '../../core/config/runtime-config';
import { COUNTRIES, type CountryCode, countryOf, guessCountry } from '../../core/markets/markets';
import { Field, describedBy } from '../../design-system/forms/field';
import { Password } from '../../design-system/forms/password';
import { applyServerErrors, clearServerErrors } from '../../design-system/forms/server-errors';
import { Icon } from '../../design-system/icon/icon';
import { AuthLayout } from '../../layouts/auth-layout/auth-layout';
import { AddressFields, addressForm, readAddress } from '../../shared/components/address-fields';
import { GoogleButton, readGoogleSignup } from './google';

/** localStorage key for a plan picked on the website before the account existed. */
export const PENDING_PLAN_KEY = 'ci.pending-plan';
/** A referral link's code, remembered in this browser until the person creates their account. */
const REFERRAL_KEY = 'ci.referral';
/** A domain name as the website's domain search offers it (e.g. example.co.in). */
export const DOMAIN_NAME = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9-]{2,63}){1,2}$/;

@Component({
  selector: 'ci-register-page',
  imports: [ReactiveFormsModule, RouterLink, AuthLayout, Field, Icon, Password, AddressFields, GoogleButton],
  changeDetection: ChangeDetectionStrategy.OnPush,
  styles: `
    form { display: grid; gap: var(--space-4); }
    .two { display: grid; gap: var(--space-4); grid-template-columns: 1fr; }
    @media (min-width: 520px) { .two { grid-template-columns: 1fr 1fr; } }
    .center { text-align: center; font-size: 14px; }
    .center a { color: var(--color-text-brand); font-weight: 600; }
    .cf-check { align-items: flex-start; font-size: 14px; line-height: 22px; }
    .cf-check input { margin-top: 1px; }
    .cf-check a { color: var(--color-text-brand); }
  `,
  template: `
    @if (!done()) {
      <ci-auth-layout heading="Create Your Account" subheading="Manage hosting, domains, billing and support in one place." [wide]="true">
        @if (error(); as e) {
          <div class="cf-alert cf-alert-error" role="alert"><ci-icon name="error" /><span>{{ e }}</span></div>
        }
        @if (google) {
          <div class="cf-alert cf-alert-info" role="status"><ci-icon name="info" /><span>Signing up with Google as {{ google.email }}. Add your business details to finish.</span></div>
        } @else {
          <ci-google-button [returnUrl]="returnTo().returnUrl" />
        }
        <form [formGroup]="form" (ngSubmit)="submit()" (input)="clear()" novalidate>
          <div class="two">
            <ci-field label="First name" for="firstName" [control]="form.controls.firstName">
              <input id="firstName" class="cf-input" autocomplete="given-name" formControlName="firstName" [attr.aria-describedby]="describedBy('firstName', form.controls.firstName)" />
            </ci-field>
            <ci-field label="Last name" for="lastName" [control]="form.controls.lastName">
              <input id="lastName" class="cf-input" autocomplete="family-name" formControlName="lastName" [attr.aria-describedby]="describedBy('lastName', form.controls.lastName)" />
            </ci-field>
          </div>
          <ci-field label="Business name" for="organisationName" [control]="form.controls.organisationName" hint="Your company or brand. You can change it later.">
            <input id="organisationName" class="cf-input" autocomplete="organization" formControlName="organisationName" [attr.aria-describedby]="describedBy('organisationName', form.controls.organisationName, true)" />
          </ci-field>
          <ci-field label="Country" for="country" [control]="form.controls.country" [hint]="'You will be billed in ' + currencyOf(form.controls.country.value) + '. Where your business is based.'">
            <select id="country" class="cf-input" autocomplete="country" formControlName="country" [attr.aria-describedby]="describedBy('country', form.controls.country, true)">
              @for (c of countries; track c.code) { <option [value]="c.code">{{ c.name }}</option> }
            </select>
          </ci-field>
          <ci-field label="Email address" for="email" [control]="form.controls.email" [hint]="google ? 'From your Google account.' : 'We’ll send a verification link here.'">
            <input id="email" class="cf-input" type="email" autocomplete="email" formControlName="email" [readonly]="!!google" [attr.aria-describedby]="describedBy('email', form.controls.email, true)" />
          </ci-field>
          <ci-field label="Phone" for="phone" [control]="form.controls.phone" [optional]="true">
            <input id="phone" class="cf-input" type="tel" autocomplete="tel" formControlName="phone" [attr.aria-describedby]="describedBy('phone', form.controls.phone)" />
          </ci-field>
          <ci-address-fields [form]="address" [country]="form.controls.country.value" />
          @if (!google) {
            <ci-field label="Password" for="password" [control]="form.controls.password" hint="At least 10 characters. A short phrase is easy to remember.">
              <ci-password>
                <input id="password" class="cf-input" type="password" autocomplete="new-password" formControlName="password" [attr.aria-describedby]="describedBy('password', form.controls.password, true)" />
              </ci-password>
            </ci-field>
          }
          <label class="cf-check">
            <input type="checkbox" formControlName="acceptTerms" />
            <span>I agree to the <a [href]="site + '/terms-and-conditions'" target="_blank" rel="noopener">Terms and Conditions</a> and <a [href]="site + '/privacy-policy'" target="_blank" rel="noopener">Privacy Policy</a>.</span>
          </label>
          @if (form.controls.acceptTerms.invalid && form.controls.acceptTerms.touched) {
            <span class="cf-help cf-help-error" role="alert">Please accept the terms to continue.</span>
          }
          <button class="cf-btn cf-btn-accent cf-btn-lg cf-btn-block" type="submit" [disabled]="busy()">{{ busy() ? 'Creating account…' : 'Create Account' }}</button>
        </form>
        <p class="center">Already have an account? <a [routerLink]="auth.link('/login')" [queryParams]="returnTo()">Sign in</a></p>
      </ci-auth-layout>
    } @else if (google) {
      <ci-auth-layout heading="Your account is ready" subheading="Sign in with Google to continue.">
        <ci-google-button [returnUrl]="returnTo().returnUrl" [divider]="false" />
      </ci-auth-layout>
    } @else {
      <ci-auth-layout heading="Check Your Email" [subheading]="'We sent a verification link to ' + form.controls.email.value + '. Open it to finish setting up your account.'">
        <div class="cf-alert cf-alert-info" role="status"><ci-icon name="mail" /><span>The link expires in 48 hours. Check your spam folder if you can’t find it.</span></div>
        <a class="cf-btn cf-btn-secondary cf-btn-block" [routerLink]="auth.link('/login')" [queryParams]="returnTo()">Back to Sign In</a>
      </ci-auth-layout>
    }
  `,
})
export class RegisterPage {
  protected readonly auth = inject(AuthService);
  private readonly http = inject(HttpClient);
  protected readonly describedBy = describedBy;
  private readonly route = inject(ActivatedRoute);
  /** A plan or domain picked on the website survives sign-in: after login the customer lands on the order review or the domain order. */
  protected readonly returnTo = () => {
    const q = this.route.snapshot.queryParamMap;
    const domain = q.get('domain')?.toLowerCase();
    if (domain && DOMAIN_NAME.test(domain)) return { returnUrl: `${this.auth.link('/domains')}?register=${domain}` };
    const plan = q.get('plan');
    const cycle = q.get('cycle');
    if (!plan || !/^[a-z0-9-]+\/[a-z0-9-]+$/.test(plan)) return {};
    return { returnUrl: `${this.auth.link('/order')}?plan=${encodeURIComponent(plan)}${cycle && /^[a-z_]+$/.test(cycle) ? `&cycle=${cycle}` : ''}` };
  };
  protected readonly site = RUNTIME_CONFIG.publicUrl;
  private readonly referralCode = this.rememberReferral();

  private rememberReferral(): string | undefined {
    const code = this.route.snapshot.queryParamMap.get('ref');
    const valid = code && /^[A-Za-z0-9]{6,16}$/.test(code) ? code : null;
    try {
      if (valid) localStorage.setItem(REFERRAL_KEY, valid);
      return valid ?? localStorage.getItem(REFERRAL_KEY) ?? undefined;
    } catch {
      return valid ?? undefined;
    }
  }
  protected readonly form = inject(NonNullableFormBuilder).group({
    firstName: ['', [Validators.required, Validators.maxLength(80)]],
    lastName: ['', [Validators.required, Validators.maxLength(80)]],
    organisationName: ['', [Validators.required, Validators.minLength(2), Validators.maxLength(160)]],
    // From the website's price currency when they came from it, otherwise a guess from the browser.
    country: [this.initialCountry(), [Validators.required]],
    email: ['', [Validators.required, Validators.email]],
    phone: ['', [Validators.pattern(/^\+?[0-9 ()-]{6,24}$/)]],
    password: ['', [Validators.required, Validators.minLength(10), Validators.maxLength(128)]],
    acceptTerms: [false, [Validators.requiredTrue]],
  });
  protected readonly address = addressForm();
  /** Set when "Continue with Google" sent a new person here to finish signing up. */
  private readonly googleToken = this.route.snapshot.fragment?.startsWith('google=') ? this.route.snapshot.fragment.slice(7) : undefined;
  protected readonly google = this.googleToken ? readGoogleSignup(this.googleToken) : null;

  constructor() {
    if (this.google) {
      this.form.patchValue(this.google);
      // Google vouches for them, so there is no password to choose.
      this.form.controls.password.disable();
    }
  }
  protected readonly countries = COUNTRIES;
  protected readonly currencyOf = (c: string) => countryOf(c).currency;
  private initialCountry(): CountryCode {
    const q = inject(ActivatedRoute).snapshot.queryParamMap.get('country');
    return COUNTRIES.some((c) => c.code === q) ? (q as CountryCode) : guessCountry();
  }
  protected readonly busy = signal(false);
  protected readonly error = signal<string | null>(null);
  protected readonly done = signal(false);

  /** Keep a plan chosen on the website so the dashboard can offer to continue the order after sign-in. */
  private rememberPlan() {
    const ret = this.returnTo().returnUrl;
    if (!ret) return;
    try { localStorage.setItem(PENDING_PLAN_KEY, JSON.stringify({ url: ret, at: Date.now() })); } catch { /* storage unavailable: the plan can be chosen again */ }
  }

  clear() {
    clearServerErrors(this.form);
  }

  async submit() {
    this.form.markAllAsTouched();
    const address = readAddress(this.address, this.form.controls.country.value);
    if (this.form.invalid || !address.ok) return;
    this.busy.set(true);
    this.error.set(null);
    const v = this.form.getRawValue();
    try {
      await firstValueFrom(this.http.post(`${this.auth.api}/auth/register`, { ...v, phone: v.phone || undefined, referralCode: this.referralCode, address: address.address, password: this.google ? undefined : v.password, googleToken: this.google ? this.googleToken : undefined }));
      try { localStorage.removeItem(REFERRAL_KEY); } catch { /* storage unavailable */ }
      this.rememberPlan();
      this.done.set(true);
    } catch (e) {
      const err = toApiError(e);
      if (err.code === 'WEAK_PASSWORD') {
        this.form.controls.password.setErrors({ server: err.message });
        this.form.controls.password.markAsTouched();
      } else this.error.set(applyServerErrors(this.form, err));
    } finally {
      this.busy.set(false);
    }
  }
}
