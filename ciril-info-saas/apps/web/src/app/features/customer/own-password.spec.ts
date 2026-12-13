import { Component, signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { PasswordDialog } from './own-password';

@Component({
  imports: [PasswordDialog],
  template: `<ci-password-dialog heading="New password" description="For hello@asha.in." (save)="saved.push($event)" />`,
})
class Host {
  readonly saved: (string | undefined)[] = [];
}

async function render() {
  const fixture = TestBed.createComponent(Host);
  await fixture.whenStable();
  const input = document.querySelector<HTMLInputElement>('ci-dialog input')!;
  const submit = () => document.querySelector<HTMLButtonElement>('ci-dialog button[type="submit"]')!.click();
  const type = (v: string) => {
    input.value = v;
    input.dispatchEvent(new Event('input'));
  };
  return { fixture, input, submit, type, saved: fixture.componentInstance.saved };
}

describe('PasswordDialog', () => {
  afterEach(() => TestBed.resetTestingModule());

  it('asks for a generated password when the field is left empty', async () => {
    const t = await render();
    t.submit();
    await t.fixture.whenStable();
    expect(t.saved).toEqual([undefined]);
  });

  it("sends the customer's own password", async () => {
    const t = await render();
    t.type('My-own-Pass-1');
    t.submit();
    await t.fixture.whenStable();
    expect(t.saved).toEqual(['My-own-Pass-1']);
  });

  it('refuses a weak password and says what is needed', async () => {
    const t = await render();
    t.type('password');
    t.submit();
    await t.fixture.whenStable();
    expect(t.saved).toEqual([]);
    expect(document.querySelector('ci-dialog [role="alert"]')!.textContent).toContain('10 to 64 characters');
  });
});
