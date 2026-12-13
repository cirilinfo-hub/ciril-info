import { addressForm, readAddress } from './address-fields';

const full = { line1: ' 12 MG Road ', line2: '', city: 'Bengaluru', stateCode: '29', postalCode: '560001' };

describe('optional address', () => {
  it('sends nothing when it is left empty', () => {
    expect(readAddress(addressForm(), 'IN')).toEqual({ ok: true, address: undefined });
  });

  it('sends a complete address, trimmed and without an empty second line', () => {
    const form = addressForm();
    form.setValue(full);
    expect(readAddress(form, 'IN')).toEqual({ ok: true, address: { line1: '12 MG Road', city: 'Bengaluru', stateCode: '29', postalCode: '560001' } });
  });

  it('asks for the rest once any part is filled in', () => {
    const form = addressForm();
    form.controls.line1.setValue('12 MG Road');
    expect(readAddress(form, 'IN')).toEqual({ ok: false });
    expect(form.controls.city.errors).toEqual({ required: true });
    expect(form.controls.stateCode.errors).toEqual({ required: true });
    expect(form.controls.postalCode.errors).toEqual({ required: true });
    expect(form.controls.line2.errors).toBeNull();
  });

  it("checks the postal code against the chosen country's format", () => {
    const form = addressForm();
    form.setValue(full);
    expect(readAddress(form, 'US')).toEqual({ ok: false });
    expect(form.controls.postalCode.errors).toEqual({ pattern: true });
  });
});
