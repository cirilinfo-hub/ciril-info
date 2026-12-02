import { ApiThrottlerGuard } from './api-throttler.guard.js';

describe('ApiThrottlerGuard', () => {
  // Only getTracker is under test; the guard's other dependencies are not needed for it.
  const guard = Object.create(ApiThrottlerGuard.prototype) as ApiThrottlerGuard & { getTracker(req: object): Promise<string> };
  Object.assign(guard, { assistantTokens: { verify: (t: string) => (t === 'good' ? { sid: 'session-1' } : null) } });

  it('counts assistant requests per customer session, everything else per IP', async () => {
    expect(await guard.getTracker({ ip: '10.0.0.5', headers: { authorization: 'Bearer good' } })).toBe('assistant:session-1');
    expect(await guard.getTracker({ ip: '10.0.0.5', headers: { authorization: 'Bearer forged' } })).toBe('10.0.0.5');
    expect(await guard.getTracker({ ip: '10.0.0.5', headers: {} })).toBe('10.0.0.5');
  });
});
