import { describe, expect, it } from 'vitest';
import { type TourStep, clampIndex, visibleSteps } from './tour-steps';

const step = (target: string, permission?: string): TourStep => ({ target, title: target, body: 'b', ...(permission ? { permission } : {}) });
const all = { can: () => true, present: () => true };

describe('visibleSteps', () => {
  it('keeps the order', () => expect(visibleSteps([step('a'), step('b'), step('c')], all).map((s) => s.target)).toEqual(['a', 'b', 'c']));
  it('leaves out a step the person may not use', () => {
    const out = visibleSteps([step('a'), step('b', 'billing:read')], { ...all, can: (p) => p !== 'billing:read' });
    expect(out.map((s) => s.target)).toEqual(['a']);
  });
  it('leaves out a step whose target is not on screen', () => {
    const out = visibleSteps([step('a'), step('b')], { ...all, present: (s) => s !== 'b' });
    expect(out.map((s) => s.target)).toEqual(['a']);
  });
  it('needs no permission when none is named', () => {
    expect(visibleSteps([step('a')], { can: () => false, present: () => true })).toHaveLength(1);
  });
  it('is empty when nothing can be shown', () => expect(visibleSteps([step('a', 'x')], { can: () => false, present: () => true })).toEqual([]));
});

describe('clampIndex', () => {
  it.each([[-1, 3, 0], [5, 3, 2], [1, 3, 1], [0, 0, 0]])('clampIndex(%i, %i) = %i', (i, n, want) => expect(clampIndex(i, n)).toBe(want));
});
