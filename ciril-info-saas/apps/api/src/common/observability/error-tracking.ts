import * as Sentry from '@sentry/node';

/**
 * Sends every error the API or the worker logs to Sentry (or any service that accepts a Sentry DSN). Off when
 * SENTRY_DSN is empty. Nothing about the request is sent except its method and path, and anything that looks like an
 * email address or a token is removed from the message.
 */
const SECRETS: [RegExp, string][] = [
  [/[\w.+-]+@[\w-]+(\.[\w-]+)+/g, '[email]'],
  [/\bBearer\s+[\w.~+/=-]+/gi, 'Bearer [redacted]'],
  [/\b(?:sk|rk|pk|rzp|whsec)_[A-Za-z0-9_]{8,}/g, '[key]'],
  [/([?&](?:token|code|key|secret|signature)=)[^&\s]+/gi, '$1[redacted]'],
];

export const scrub = (text: string) => SECRETS.reduce((t, [pattern, to]) => t.replace(pattern, to), text);

export interface LoggedError {
  error: Error | null;
  message: string;
  extra: Record<string, string>;
}

/** What a pino error-level call was about. Null for lines that are only a second report of the same failure. */
export function loggedError(args: unknown[]): LoggedError | null {
  const [first, second] = args;
  const fields = typeof first === 'object' && first !== null && !(first instanceof Error) ? (first as Record<string, unknown>) : {};
  // pino-http's "request errored" line repeats what the exception filter has already logged.
  if ('res' in fields) return null;
  const error = [first, fields['err'], fields['error']].find((x): x is Error => x instanceof Error) ?? null;
  const message = [first, second, fields['msg']].find((x): x is string => typeof x === 'string') ?? error?.message ?? 'Error';
  const extra: Record<string, string> = {};
  for (const key of ['context', 'requestId', 'method', 'path', 'template', 'eventId'] as const) {
    const value = fields[key];
    if (typeof value === 'string') extra[key] = scrub(key === 'path' ? value.split('?')[0]! : value);
  }
  return { error, message: scrub(message), extra };
}

let enabled = false;

export function initErrorTracking(dsn: string, service: 'api' | 'worker', environment: string) {
  if (!dsn || enabled) return;
  Sentry.init({
    dsn,
    environment,
    // The SDK collects all of these unless told not to.
    dataCollection: {
      userInfo: false,
      cookies: false,
      httpHeaders: false,
      httpBodies: [],
      urlQueryParams: false,
      graphQL: { document: false, variables: false },
      genAI: { inputs: false, outputs: false },
      mcp: { inputs: false, outputs: false },
      databaseQueryData: false,
      queues: false,
      stackFrameVariables: false,
    },
    tracesSampleRate: 0,
    initialScope: { tags: { service } },
    beforeBreadcrumb: () => null,
    beforeSend(event) {
      delete event.request;
      delete event.user;
      if (event.message) event.message = scrub(event.message);
      for (const value of event.exception?.values ?? []) if (value.value) value.value = scrub(value.value);
      return event;
    },
  });
  enabled = true;
}

/** pino `hooks`: everything logged at error level or above is also reported. */
export const errorTrackingHooks = {
  logMethod(this: unknown, args: Parameters<(...a: unknown[]) => void>, method: (...a: never[]) => void, level: number) {
    const found = enabled && level >= 50 ? loggedError(args) : null;
    if (found) {
      const hint = { extra: { ...found.extra, message: found.message } };
      if (found.error) Sentry.captureException(found.error, hint);
      else Sentry.captureMessage(found.message, { level: 'error', ...hint });
    }
    method.apply(this, args as never);
  },
};
