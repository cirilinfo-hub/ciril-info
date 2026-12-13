import { HttpClient } from '@angular/common/http';
import { ChangeDetectionStrategy, Component, type OnInit, computed, effect, inject, input, signal, untracked } from '@angular/core';
import { FormControl, FormGroup, ReactiveFormsModule } from '@angular/forms';
import { firstValueFrom } from 'rxjs';
import { AuthService } from '../../core/auth/auth.service';
import { countryOf } from '../../core/markets/markets';
import { Field, describedBy } from '../../design-system/forms/field';

const text = () => new FormControl('', { nonNullable: true });

export const addressForm = () => new FormGroup({ line1: text(), line2: text(), city: text(), stateCode: text(), postalCode: text() });
export type AddressForm = ReturnType<typeof addressForm>;

export interface AddressInput {
  line1: string;
  line2?: string;
  city: string;
  stateCode: string;
  postalCode: string;
}

/**
 * The address is optional, but once any part is filled in the rest is needed. Marks what is missing or wrong on the
 * controls; `address` is what to send, or undefined when the fields were left empty.
 */
export function readAddress(form: AddressForm, country: string): { ok: false } | { ok: true; address: AddressInput | undefined } {
  const v = Object.fromEntries(Object.entries(form.getRawValue()).map(([k, x]) => [k, x.trim()])) as Required<AddressInput>;
  if (!v.line1 && !v.line2 && !v.city && !v.stateCode && !v.postalCode) return { ok: true, address: undefined };

  let ok = true;
  const fail = (control: FormControl<string>, errors: Record<string, unknown>) => {
    control.setErrors(errors);
    control.markAsTouched();
    ok = false;
  };
  for (const key of ['line1', 'city', 'stateCode', 'postalCode'] as const) {
    if (!v[key]) fail(form.controls[key], { required: true });
  }
  if (v.postalCode && !countryOf(country).postal.test(v.postalCode)) fail(form.controls.postalCode, { pattern: true });
  if (!ok) return { ok: false };

  const { line2, ...rest } = v;
  return { ok: true, address: line2 ? { ...rest, line2 } : rest };
}

/** Optional billing address fields for the sign-up form and Add Customer. */
@Component({
  selector: 'ci-address-fields',
  imports: [ReactiveFormsModule, Field],
  changeDetection: ChangeDetectionStrategy.OnPush,
  styles: `
    fieldset { border: 0; margin: 0; padding: 0; display: grid; gap: var(--space-4); min-width: 0; }
    legend { padding: 0; margin-bottom: var(--space-2); font-weight: 600; }
    legend span { font-weight: 400; color: var(--color-text-secondary); }
    .two { display: grid; gap: var(--space-4); grid-template-columns: 1fr; }
    @media (min-width: 520px) { .two { grid-template-columns: 1fr 1fr; } }
  `,
  template: `
    <fieldset [formGroup]="form()">
      <legend>Billing address <span>(optional)</span></legend>
      <ci-field label="Address line 1" [for]="prefix() + '-line1'" [control]="form().controls.line1" errorLabel="the street address">
        <input [id]="prefix() + '-line1'" class="cf-input" autocomplete="address-line1" maxlength="200" formControlName="line1" />
      </ci-field>
      <ci-field label="Address line 2" [for]="prefix() + '-line2'" [control]="form().controls.line2">
        <input [id]="prefix() + '-line2'" class="cf-input" autocomplete="address-line2" maxlength="200" formControlName="line2" />
      </ci-field>
      <div class="two">
        <ci-field label="City" [for]="prefix() + '-city'" [control]="form().controls.city" errorLabel="the city">
          <input [id]="prefix() + '-city'" class="cf-input" autocomplete="address-level2" maxlength="80" formControlName="city" />
        </ci-field>
        <ci-field [label]="info().postalLabel" [for]="prefix() + '-postal'" [control]="form().controls.postalCode" [errorLabel]="info().postalHint">
          <input [id]="prefix() + '-postal'" class="cf-input" autocomplete="postal-code" [maxlength]="info().postalMax" formControlName="postalCode" [attr.aria-describedby]="describedBy(prefix() + '-postal', form().controls.postalCode)" />
        </ci-field>
      </div>
      <ci-field [label]="info().regionLabel" [for]="prefix() + '-state'" [control]="form().controls.stateCode" [errorLabel]="'a ' + info().regionLabel.toLowerCase()">
        <select [id]="prefix() + '-state'" class="cf-input" formControlName="stateCode">
          <option value="">Choose…</option>
          @for (s of regions(); track s.code) { <option [value]="s.code">{{ s.name }}</option> }
        </select>
      </ci-field>
    </fieldset>
  `,
})
export class AddressFields implements OnInit {
  readonly form = input.required<AddressForm>();
  readonly country = input.required<string>();
  /** Keeps the input ids unique on the page. */
  readonly prefix = input('addr');
  protected readonly describedBy = describedBy;
  protected readonly info = computed(() => countryOf(this.country()));
  private readonly markets = signal<{ country: string; regions: { code: string; name: string }[] }[]>([]);
  protected readonly regions = computed(() => this.markets().find((m) => m.country === this.country())?.regions ?? []);
  private readonly http = inject(HttpClient);
  private readonly auth = inject(AuthService);

  constructor() {
    // Another country has other states, so the chosen one no longer applies.
    effect(() => {
      this.country();
      untracked(() => this.form().controls.stateCode.setValue(''));
    });
  }

  async ngOnInit() {
    try {
      this.markets.set(await firstValueFrom(this.http.get<{ country: string; regions: { code: string; name: string }[] }[]>(`${this.auth.api}/public/markets`)));
    } catch {
      // The rest of the form still works; the address can be added later in the customer portal.
    }
  }
}
