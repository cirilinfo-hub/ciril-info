import { Component } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { FormControl, ReactiveFormsModule } from '@angular/forms';
import { Password } from './password';

@Component({
  imports: [ReactiveFormsModule, Password],
  template: `<form><ci-password><input id="pw" type="password" [formControl]="control" /></ci-password></form>`,
})
class Host {
  readonly control = new FormControl('s3cret-Pass', { nonNullable: true });
}

async function render() {
  const fixture = TestBed.createComponent(Host);
  await fixture.whenStable();
  const el = fixture.nativeElement as HTMLElement;
  return { fixture, input: el.querySelector('input')!, button: el.querySelector('button')! };
}

describe('Password', () => {
  it('shows the password on request and hides it again, keeping the value', async () => {
    const { fixture, input, button } = await render();
    expect(input.type).toBe('password');
    expect(button.getAttribute('aria-label')).toBe('Show characters');

    button.click();
    await fixture.whenStable();
    expect(input.type).toBe('text');
    expect(button.getAttribute('aria-label')).toBe('Hide characters');

    button.click();
    await fixture.whenStable();
    expect(input.type).toBe('password');
    expect(input.value).toBe('s3cret-Pass');
  });

  it('does not submit the form it sits in', async () => {
    const { button } = await render();
    expect(button.type).toBe('button');
  });
});
