import { ChangeDetectionStrategy, Component, input, output } from '@angular/core';
import { type AbstractControl, FormControl, ReactiveFormsModule, type ValidationErrors } from '@angular/forms';
import { Dialog } from '../../design-system/dialogs/dialog';
import { Field, describedBy } from '../../design-system/forms/field';
import { Password } from '../../design-system/forms/password';

/** The same rule the API applies (hosting.dto.ts). */
const PANEL_PASSWORD = /^(?=.*[a-z])(?=.*[A-Z])(?=.*\d)(?=.*[^A-Za-z0-9])[\x21-\x7E]{10,64}$/;

/** Empty is allowed: the server then generates a password. */
export function panelPassword(c: AbstractControl<string>): ValidationErrors | null {
  return !c.value || PANEL_PASSWORD.test(c.value) ? null : { panelPassword: true };
}

export const ownPasswordControl = () => new FormControl('', { nonNullable: true, validators: [panelPassword] });

/** "Type your own, or leave empty" password field for mail, FTP, database and control panel logins. */
@Component({
  selector: 'ci-own-password',
  imports: [ReactiveFormsModule, Field, Password],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <ci-field label="Your own password" [for]="inputId()" [control]="control()" [optional]="true" hint="Leave empty to have one generated. Own password: 10 or more characters with a capital letter, a small letter, a number and a symbol.">
      <ci-password><input [id]="inputId()" class="cf-input" type="password" autocomplete="new-password" spellcheck="false" maxlength="64" [formControl]="control()" [attr.aria-describedby]="describedBy(inputId(), control(), true)" /></ci-password>
    </ci-field>
  `,
})
export class OwnPasswordField {
  readonly control = input.required<FormControl<string>>();
  readonly inputId = input.required<string>();
  protected readonly describedBy = describedBy;
}

/** Changes a password: emits the typed one, or undefined to have one generated. */
@Component({
  selector: 'ci-password-dialog',
  imports: [ReactiveFormsModule, Dialog, OwnPasswordField],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <ci-dialog [heading]="heading()" [description]="description()" icon="key" size="md" [dismissable]="false" (closed)="closed.emit()">
      <form id="pw-form" (submit)="submit($event)" novalidate>
        @if (error(); as e) { <div class="cf-alert cf-alert-error" role="alert"><span>{{ e }}</span></div> }
        <ci-own-password inputId="pw-own" [control]="password" />
      </form>
      <ng-container actions>
        <button type="button" class="cf-btn cf-btn-secondary" (click)="closed.emit()">Cancel</button>
        <button type="submit" form="pw-form" class="cf-btn cf-btn-primary" [disabled]="busy()">{{ busy() ? 'Saving…' : 'Set password' }}</button>
      </ng-container>
    </ci-dialog>
  `,
})
export class PasswordDialog {
  readonly heading = input.required<string>();
  readonly description = input.required<string>();
  readonly busy = input(false);
  readonly error = input<string | null>(null);
  readonly save = output<string | undefined>();
  readonly closed = output<void>();
  protected readonly password = ownPasswordControl();

  protected submit(event: Event) {
    event.preventDefault();
    this.password.markAsTouched();
    if (this.password.valid) this.save.emit(this.password.value || undefined);
  }
}
