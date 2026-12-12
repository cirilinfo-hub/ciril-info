import { numberFormat } from './motion';

describe('numberFormat', () => {
  it('writes counted numbers in the style of the original', () => {
    expect(numberFormat('1,250')(980)).toBe('980');
    expect(numberFormat('1,250')(1250)).toBe('1,250');
    expect(numberFormat('4,50,000')(450000)).toBe('4,50,000');
    expect(numberFormat('99.9')(42.5)).toBe('42.5');
    expect(numberFormat('120')(7)).toBe('7');
  });
});
