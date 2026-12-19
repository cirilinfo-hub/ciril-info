import { TestBed } from '@angular/core/testing';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Tour } from './tour';
import type { TourStep } from './tour-steps';

const STEPS: TourStep[] = [
  { target: '#t-one', title: 'First thing', body: 'About the first thing.' },
  { target: '#t-two', title: 'Second thing', body: 'About the second thing.' },
  { target: '#t-three', title: 'Third thing', body: 'About the third thing.' },
];

let opener: HTMLButtonElement;

function create(steps: TourStep[] = STEPS) {
  const f = TestBed.createComponent(Tour);
  f.componentRef.setInput('steps', steps);
  const finished = vi.fn();
  f.componentInstance.finished.subscribe(finished);
  f.detectChanges();
  return { f, finished, el: f.nativeElement as HTMLElement };
}
const key = (f: { detectChanges(): void }, el: HTMLElement, k: string, init: KeyboardEventInit = {}) => {
  el.querySelector('.ci-tour')!.dispatchEvent(new KeyboardEvent('keydown', { key: k, bubbles: true, cancelable: true, ...init }));
  f.detectChanges();
};
const click = (f: { detectChanges(): void }, el: HTMLElement, label: string) => {
  Array.from(el.querySelectorAll('button')).find((b) => b.textContent?.trim() === label)!.click();
  f.detectChanges();
};

describe('Tour', () => {
  beforeEach(() => {
    for (const id of ['t-one', 't-two', 't-three']) {
      const d = document.createElement('div');
      d.id = id;
      document.body.append(d);
    }
    opener = document.createElement('button');
    opener.textContent = 'opener';
    document.body.append(opener);
    opener.focus();
  });
  afterEach(() => {
    TestBed.resetTestingModule();
    document.body.querySelectorAll('#t-one, #t-two, #t-three').forEach((e) => e.remove());
    opener.remove();
    vi.unstubAllGlobals();
  });

  it('is a labelled modal dialog showing the first step and its count', () => {
    const { el } = create();
    const dlg = el.querySelector('[role="dialog"]')!;
    expect(dlg.getAttribute('aria-modal')).toBe('true');
    expect(el.querySelector(`#${dlg.getAttribute('aria-labelledby')}`)?.textContent).toBe('First thing');
    expect(el.textContent).toContain('1 of 3');
    expect(el.textContent).toContain('About the first thing.');
  });

  it('moves with Next and Back, and Back is off on the first step', () => {
    const { f, el } = create();
    const back = () => Array.from(el.querySelectorAll('button')).find((b) => b.textContent?.trim() === 'Back')!;
    expect(back().disabled).toBe(true);
    click(f, el, 'Next');
    expect(el.querySelector('h2')?.textContent).toBe('Second thing');
    expect(el.textContent).toContain('2 of 3');
    click(f, el, 'Back');
    expect(el.querySelector('h2')?.textContent).toBe('First thing');
  });

  it('moves with the arrow keys, and announces each step', () => {
    const { f, el } = create();
    key(f, el, 'ArrowRight');
    expect(el.querySelector('h2')?.textContent).toBe('Second thing');
    expect(el.querySelector('[aria-live="polite"]')?.textContent).toContain('Step 2 of 3: Second thing');
    key(f, el, 'ArrowLeft');
    expect(el.querySelector('h2')?.textContent).toBe('First thing');
    key(f, el, 'ArrowLeft');
    expect(el.querySelector('h2')?.textContent).toBe('First thing');
  });

  it('the last step says Done, and Done finishes', () => {
    const { f, el, finished } = create();
    click(f, el, 'Next');
    click(f, el, 'Next');
    expect(el.textContent).toContain('3 of 3');
    expect(Array.from(el.querySelectorAll('button')).some((b) => b.textContent?.trim() === 'Next')).toBe(false);
    click(f, el, 'Done');
    expect(finished).toHaveBeenCalledTimes(1);
  });

  it('Skip and Escape each finish it once', () => {
    const a = create();
    click(a.f, a.el, 'Skip tour');
    click(a.f, a.el, 'Skip tour');
    expect(a.finished).toHaveBeenCalledTimes(1);
    TestBed.resetTestingModule();
    const b = create();
    key(b.f, b.el, 'Escape');
    key(b.f, b.el, 'Escape');
    expect(b.finished).toHaveBeenCalledTimes(1);
  });

  it('starts with focus on Next and gives focus back when it ends', async () => {
    const { f, el } = create();
    await f.whenStable();
    expect(document.activeElement?.textContent?.trim()).toBe('Next');
    key(f, el, 'Escape');
    expect(document.activeElement).toBe(opener);
  });

  it('keeps Tab inside the card', async () => {
    const { f, el } = create();
    await f.whenStable();
    const buttons = Array.from(el.querySelectorAll<HTMLButtonElement>('.ci-tour-card button:not([disabled])'));
    buttons[buttons.length - 1]!.focus();
    key(f, el, 'Tab');
    expect(document.activeElement).toBe(buttons[0]);
    key(f, el, 'Tab', { shiftKey: true });
    expect(document.activeElement).toBe(buttons[buttons.length - 1]);
  });

  it('lights up the target on a wide screen and not on a narrow one', () => {
    vi.stubGlobal('matchMedia', () => ({ matches: false }));
    const wide = create();
    expect(wide.el.querySelector('.ci-tour-spot')).not.toBeNull();
    expect(wide.el.querySelector('.ci-tour-card.is-sheet')).toBeNull();
    TestBed.resetTestingModule();
    vi.stubGlobal('matchMedia', () => ({ matches: true }));
    const narrow = create();
    expect(narrow.el.querySelector('.ci-tour-spot')).toBeNull();
    expect(narrow.el.querySelector('.ci-tour-card.is-sheet')).not.toBeNull();
  });

  it('shows plain text', () => {
    const { el } = create([{ target: '#t-one', title: '<b>Hi</b>', body: '<i>there</i>' }]);
    expect(el.querySelector('h2 b')).toBeNull();
    expect(el.textContent).toContain('<i>there</i>');
  });
});
