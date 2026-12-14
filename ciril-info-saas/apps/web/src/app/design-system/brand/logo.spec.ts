import { TestBed } from '@angular/core/testing';
import { Logo } from './logo';

async function render(inputs: Record<string, unknown> = {}) {
  const fixture = TestBed.createComponent(Logo);
  for (const [k, v] of Object.entries(inputs)) fixture.componentRef.setInput(k, v);
  await fixture.whenStable();
  return fixture.nativeElement.querySelector('img') as HTMLImageElement;
}

describe('Logo', () => {
  it('shows the colour wordmark, named Ciril Info, by default', async () => {
    const img = await render();
    expect(img.getAttribute('src')).toBe('/brand/logo.png');
    expect(img.alt).toBe('Ciril Info');
  });

  it('uses the white version on dark backgrounds', async () => {
    expect((await render({ onDark: true })).getAttribute('src')).toBe('/brand/logo-on-dark.png');
  });

  it('can show the cube mark alone', async () => {
    expect((await render({ mark: true })).getAttribute('src')).toBe('/brand/mark.png');
    expect((await render({ mark: true, onDark: true })).getAttribute('src')).toBe('/brand/mark-on-dark.png');
  });
});
