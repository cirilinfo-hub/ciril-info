import { describe, expect, it } from 'vitest';
import { averageText, categoryLabel, stars } from './feedback-view';

describe('feedback view helpers', () => {
  it('draws stars', () => {
    expect(stars(4)).toBe('★★★★☆');
    expect(stars(1)).toBe('★☆☆☆☆');
    expect(stars(5)).toBe('★★★★★');
    expect(stars(9)).toBe('★★★★★');
  });
  it('names categories, and passes unknown ones through', () => {
    expect(categoryLabel('HOSTING')).toBe('Hosting');
    expect(categoryLabel('NEW_THING')).toBe('NEW_THING');
  });
  it('writes the average', () => {
    expect(averageText(4.3)).toBe('4.3 / 5');
    expect(averageText(4)).toBe('4.0 / 5');
    expect(averageText(null)).toBe('No ratings yet');
  });
});
