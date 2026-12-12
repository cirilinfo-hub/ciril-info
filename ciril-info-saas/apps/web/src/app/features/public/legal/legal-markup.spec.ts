import { describe, expect, it } from 'vitest';
import { boldRuns, parseTable } from './legal-markup';

describe('boldRuns', () => {
  it('splits **bold** from the text around it', () => {
    expect(boldRuns('**Website:** https://cirilinfo.com')).toEqual([
      { text: 'Website:', bold: true },
      { text: ' https://cirilinfo.com', bold: false },
    ]);
  });

  it('leaves unpaired asterisks as they are', () => {
    expect(boldRuns('5 ** 2')).toEqual([{ text: '5 ** 2', bold: false }]);
  });
});

describe('parseTable', () => {
  it('reads a table that the editor saved on one line', () => {
    expect(parseTable('| Priority | Target | |---|---| | Critical | 4 hours | | Low | 2 days |')).toEqual({
      head: ['Priority', 'Target'],
      rows: [['Critical', '4 hours'], ['Low', '2 days']],
    });
  });

  it('keeps an empty cell in its column', () => {
    expect(parseTable('| A | B | |---|---| | | x |')?.rows).toEqual([['', 'x']]);
  });

  it('is null for ordinary text, including text with a pipe in it', () => {
    expect(parseTable('Call us | email us')).toBeNull();
    expect(parseTable('| not a table')).toBeNull();
  });
});
