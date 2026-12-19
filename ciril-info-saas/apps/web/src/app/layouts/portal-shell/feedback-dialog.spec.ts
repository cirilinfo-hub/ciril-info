import { TestBed } from '@angular/core/testing';
import { HttpErrorResponse } from '@angular/common/http';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { FeedbackApi } from '../../features/customer/feedback.api';
import { FeedbackDialog } from './feedback-dialog';

// The dialog moves itself to <body> once rendered, so look there.
const q = <T extends Element>(s: string) => document.body.querySelector<T>(s)!;

async function open(send = vi.fn(async () => undefined)) {
  TestBed.configureTestingModule({ providers: [{ provide: FeedbackApi, useValue: { send } }] });
  const f = TestBed.createComponent(FeedbackDialog);
  f.componentRef.setInput('page', '/hosting/abc');
  f.detectChanges();
  await f.whenStable();
  return { f, send };
}
async function type(f: { detectChanges(): void; whenStable(): Promise<unknown> }, sel: string, value: string) {
  const el = q<HTMLInputElement | HTMLTextAreaElement>(sel);
  el.value = value;
  el.dispatchEvent(new Event('input'));
  f.detectChanges();
  await f.whenStable();
}
async function rate(f: { detectChanges(): void; whenStable(): Promise<unknown> }, n: number) {
  document.body.querySelectorAll<HTMLInputElement>('input[name="fb-rating"]')[n - 1]!.click();
  f.detectChanges();
  await f.whenStable();
}
const submit = (f: { detectChanges(): void }) => {
  q<HTMLFormElement>('#fb-form').dispatchEvent(new Event('submit'));
  f.detectChanges();
};

describe('FeedbackDialog', () => {
  afterEach(() => TestBed.resetTestingModule());

  it('will not send without a rating, or without a message', async () => {
    const { f, send } = await open();
    submit(f);
    expect(send).not.toHaveBeenCalled();
    expect(q('[role="alert"]').textContent).toContain('rating');
    await rate(f, 4);
    submit(f);
    await f.whenStable();
    f.detectChanges();
    expect(send).not.toHaveBeenCalled();
    expect(q('[role="alert"]').textContent).toContain('Write your feedback');
  });

  it('sends the rating, topic, trimmed message, contact choice and page, then says thank you', async () => {
    const { f, send } = await open();
    await rate(f, 4);
    await type(f, '#fb-msg', '  SSL was confusing  ');
    submit(f);
    await f.whenStable();
    f.detectChanges();
    expect(send).toHaveBeenCalledWith({ rating: 4, category: 'PORTAL', message: 'SSL was confusing', page: '/hosting/abc', contactOk: true });
    expect(document.body.textContent).toContain('Thank you');
    expect(q<HTMLButtonElement>('.cf-dialog-foot button').textContent).toContain('Close');
  });

  it('keeps what was typed when sending fails', async () => {
    const send = vi.fn(async () => { throw new HttpErrorResponse({ status: 429, error: { error: { code: 'FEEDBACK_LIMIT', message: 'You have sent a lot of feedback today. Please try again tomorrow.' } } }); });
    const { f } = await open(send);
    await rate(f, 2);
    await type(f, '#fb-msg', 'Slow');
    submit(f);
    await f.whenStable();
    f.detectChanges();
    expect(q('[role="alert"]').textContent).toContain('try again tomorrow');
    expect(q<HTMLTextAreaElement>('#fb-msg').value).toBe('Slow');
    expect(document.body.querySelectorAll<HTMLInputElement>('input[name="fb-rating"]')[1]!.checked).toBe(true);
  });

  it('counts the characters left', async () => {
    const { f } = await open();
    await type(f, '#fb-msg', 'hello');
    expect(document.body.textContent).toContain('1995 characters left');
  });
});
