import { describe, expect, it } from 'vitest';
import { loggedError, scrub } from './error-tracking.js';

describe('scrub', () => {
  it('removes emails, bearer tokens, keys and secret query values', () => {
    const out = scrub('asha@example.com sent Bearer abc.def to /verify?token=xyz123&a=1 with rzp_live_AbCd12345');
    expect(out).toBe('[email] sent Bearer [redacted] to /verify?token=[redacted]&a=1 with [key]');
  });
});

describe('loggedError', () => {
  it('takes the error and where it happened', () => {
    const err = new Error('boom');
    expect(loggedError([{ err, path: '/api/v1/x?token=1', method: 'GET' }, 'Unhandled error'])).toEqual({
      error: err,
      message: 'Unhandled error',
      extra: { path: '/api/v1/x', method: 'GET' },
    });
  });

  it('reports a plain message', () => {
    expect(loggedError(['Could not send to asha@example.com'])).toMatchObject({ error: null, message: 'Could not send to [email]' });
  });

  it('skips the request log line that repeats a failure', () => {
    expect(loggedError([{ res: {}, err: new Error('x') }, 'request errored'])).toBeNull();
  });
});
