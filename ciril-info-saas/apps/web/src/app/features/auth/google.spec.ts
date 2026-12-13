import { googleMessage, googleStartUrl, readGoogleSignup } from './google';

const token = (claims: object) => `x.${btoa(String.fromCharCode(...new TextEncoder().encode(JSON.stringify(claims)))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')}.y`;

describe('Sign in with Google', () => {
  it('starts at the API, remembering where the customer was going', () => {
    expect(googleStartUrl('https://api.example/api/v1')).toBe('https://api.example/api/v1/auth/google/start');
    expect(googleStartUrl('https://api.example/api/v1', '/order?plan=a/b')).toBe('https://api.example/api/v1/auth/google/start?returnUrl=%2Forder%3Fplan%3Da%2Fb');
  });

  it("reads a new person's name and address to show on the sign-up form, accents included", () => {
    expect(readGoogleSignup(token({ email: 'asha@example.in', firstName: 'Ásha', lastName: 'Rao' }))).toEqual({ email: 'asha@example.in', firstName: 'Ásha', lastName: 'Rao' });
    expect(readGoogleSignup('nonsense')).toBeNull();
    expect(readGoogleSignup(token({ firstName: 'No address' }))).toBeNull();
  });

  it('says what to do when Google sign-in was not possible', () => {
    expect(googleMessage('use_password')).toContain('password');
    expect(googleMessage('cancelled')).toContain('cancelled');
    expect(googleMessage('anything-else')).toBe(googleMessage('failed'));
    expect(googleMessage(null)).toBeNull();
  });
});
