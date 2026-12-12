import type { OpenAPIObject } from '@nestjs/swagger';

const METHODS = ['get', 'put', 'post', 'delete', 'options', 'head', 'patch', 'trace'] as const;
const PREFIX = '/api/v1/';

/**
 * Whether the AI assistant may call an operation, by the same rule the auth guard enforces: reads, unless marked
 * @NoAssistant (x-assistant: false), plus the writes marked @AssistantAllowed (x-assistant: true). Admin and webhook
 * routes are never listed, and of the sign-in routes only "who am I".
 */
export function assistantMayCall(path: string, method: string, op: Record<string, unknown>): boolean {
  if (!path.startsWith(PREFIX)) return false;
  const rest = path.slice(PREFIX.length);
  if (/^(admin|webhooks)(\/|$)/.test(rest)) return false;
  if (/^auth(\/|$)/.test(rest)) return method === 'get' && rest === 'auth/me';
  const flag = op['x-assistant'];
  return flag === true || (flag !== false && (method === 'get' || method === 'head'));
}

/** Every "#/components/schemas/X" referenced anywhere inside a value. */
function refsIn(value: unknown, into: Set<string>) {
  if (Array.isArray(value)) {
    for (const v of value) refsIn(v, into);
  } else if (value && typeof value === 'object') {
    for (const [k, v] of Object.entries(value)) {
      if (k === '$ref' && typeof v === 'string' && v.startsWith('#/components/schemas/')) into.add(v.slice('#/components/schemas/'.length));
      else refsIn(v, into);
    }
  }
}

/**
 * The API description the AI agent reads: only the customer-facing operations it may call, and only the schemas
 * those use, so the admin endpoints and their data shapes are not published.
 */
export function assistantDocument(full: OpenAPIObject, serverUrl: string): OpenAPIObject {
  const paths: OpenAPIObject['paths'] = {};
  for (const [path, item] of Object.entries(full.paths)) {
    const kept: Record<string, unknown> = {};
    for (const m of METHODS) {
      const op = (item as Record<string, unknown>)[m] as Record<string, unknown> | undefined;
      if (op && assistantMayCall(path, m, op)) kept[m] = op;
    }
    if (Object.keys(kept).length) {
      const shared = item.parameters ? { parameters: item.parameters } : {};
      paths[path] = { ...shared, ...kept };
    }
  }

  // Keep the schemas the kept operations use, following references between schemas.
  const all = full.components?.schemas ?? {};
  const needed = new Set<string>();
  refsIn(paths, needed);
  const queue = [...needed];
  while (queue.length) {
    const found = new Set<string>();
    refsIn(all[queue.pop()!], found);
    for (const n of found) {
      if (needed.has(n)) continue;
      needed.add(n);
      queue.push(n);
    }
  }
  const schemas = Object.fromEntries([...needed].filter((n) => n in all).sort().map((n) => [n, all[n]!]));

  return {
    openapi: full.openapi,
    info: {
      title: 'Ciril Info customer API (AI assistant)',
      version: full.info.version,
      description: [
        'What the Ciril Info assistant may do for a signed-in customer.',
        'Authenticate with an assistant token (ES256, verified against /.well-known/jwks.json) as a Bearer token.',
        'The token is tied to one organisation: X-Tenant-Id may be left out, and any other organisation is refused.',
        'Endpoints under /api/v1/public need no token.',
        'Anything not listed (payments, orders, cancellations, DNS, team members, security settings) the customer must do in the portal; such calls are refused with 403 ASSISTANT_NOT_ALLOWED.',
      ].join('\n\n'),
    },
    servers: [{ url: serverUrl.replace(/\/$/, '') }],
    tags: full.tags?.filter((t) => Object.values(paths).some((item) => METHODS.some((m) => ((item as Record<string, { tags?: string[] }>)[m]?.tags ?? []).includes(t.name)))),
    paths,
    components: { schemas, securitySchemes: { bearer: { type: 'http', scheme: 'bearer', bearerFormat: 'JWT' } } },
    security: [{ bearer: [] }],
  };
}
