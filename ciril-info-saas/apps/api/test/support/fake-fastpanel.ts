import { type IncomingMessage, type Server, type ServerResponse, createServer } from 'node:http';

export interface FpUserRow { id: number; username: string; password: string; roles: string[]; enabled: boolean; action: string | null; quota: number | null; templateId: number | null }
export interface FpSiteRow { id: number; domain: string; ownerId: number; httpsRedirect?: boolean; certificate?: { id: number; type: string; expired_at: string } | null }
export interface FpMailDomainRow { id: number; name: string; ownerId: number }
export interface FpMailboxRow { id: number; domainId: number; login: string; password: string; quota: number; aliases: string[]; redirects: string[] }
export interface FpDbRow { id: number; name: string; ownerId: number; users: { id: number; login: string; password: string }[] }

/**
 * A stand-in for FASTPANEL's HTTP API, built from what a real FASTPANEL 8.0 server answered: Bearer tokens, replies wrapped
 * in {data} or {errors}, users that finish changes in the background ("action" CREATING/UPDATING... then null), limit
 * templates applied with PUT /api/limits/{userId}, websites made with PUT /api/master, and DELETE /api/users/{id} taking the
 * user's websites with it. It can be made busy, slow to settle, or have limits switched off.
 */
export class FakeFastpanel {
  server!: Server;
  calls: { method: string; path: string; body: unknown }[] = [];
  users = new Map<number, FpUserRow>();
  sites = new Map<number, FpSiteRow>();
  templates = new Map<number, string>([[1, 'unlimited'], [2, 'simple'], [10, 'Starter'], [11, 'Premium']]);
  limitsEnabled = true;
  /** Requests to answer with 503 before behaving. */
  busy = 0;
  /** How many reads of a user still show it busy after a change. */
  settleReads = 1;
  private nextUser = 2;
  private nextSite = 1;
  private pending = new Map<number, number>();

  constructor(private readonly port: number, private readonly token: string) {}

  async start() {
    this.server = createServer((req, res) => void this.route(req, res));
    await new Promise<void>((r) => this.server.listen(this.port, '127.0.0.1', r));
  }
  stop() {
    this.server.closeAllConnections();
    this.server.close();
  }
  reset() {
    this.calls = [];
    this.users = new Map([[1, { id: 1, username: 'fastuser', password: 'admin-pass', roles: ['ROLE_SUPER_ADMIN'], enabled: true, action: null, quota: null, templateId: null }]]);
    this.sites = new Map();
    this.limitsEnabled = true;
    this.busy = 0;
    this.settleReads = 1;
    this.pending = new Map();
    this.diskUsed = new Map();
    this.databases = new Map();
    this.files = new Map();
    this.ftp = new Map();
    this.php = new Map();
    this.mailDomains = new Map();
    this.mailboxes = new Map();
    this.issuing = new Map();
    this.issueFails = false;
  }
  user(username: string) {
    return [...this.users.values()].find((u) => u.username === username);
  }
  called(method: string, prefix: string) {
    return this.calls.filter((c) => c.method === method && c.path.startsWith(prefix));
  }

  private view(u: FpUserRow) {
    const reads = this.pending.get(u.id) ?? 0;
    if (reads > 0) this.pending.set(u.id, reads - 1);
    return { id: u.id, username: u.username, roles: u.roles, enabled: u.enabled, quota: u.quota, action: reads > 0 ? u.action : null };
  }
  private busyFor(u: FpUserRow, action: string) {
    u.action = action;
    this.pending.set(u.id, this.settleReads);
  }

  private async route(req: IncomingMessage, res: ServerResponse) {
    const chunks: Buffer[] = [];
    for await (const c of req) chunks.push(c as Buffer);
    const rawBytes = Buffer.concat(chunks);
    const raw = rawBytes.toString('utf8');
    const send = (status: number, body?: unknown) => {
      res.writeHead(status, { 'content-type': 'application/json' });
      res.end(body === undefined ? '' : JSON.stringify(body));
    };
    // The admin token, or a customer token from /api/switch ("as:<user id>"), which acts as that user.
    const auth = req.headers.authorization ?? '';
    const asMatch = /^Bearer as:(\d+)$/.exec(auth);
    const actor = asMatch ? this.users.get(Number(asMatch[1])) : undefined;
    if (auth !== `Bearer ${this.token}` && !actor) return send(401, { errors: 'Unauthorized' });
    if (this.busy > 0) {
      this.busy--;
      return send(503, { errors: 'Service temporarily unavailable' });
    }
    const url = new URL(req.url ?? '/', 'http://x');
    const path = url.pathname;
    const isJson = !(req.headers['content-type'] ?? '').startsWith('multipart/');
    const body = raw && isJson ? (JSON.parse(raw) as Record<string, unknown>) : undefined;
    this.calls.push({ method: req.method ?? '', path: path + url.search, body });
    const ok = (data: unknown, status = 200) => send(status, { data });
    let m: RegExpExecArray | null;

    if (actor) return this.asCustomer(actor, req.method ?? '', path, url, body, ok, send, res, rawBytes, req.headers['content-type'] ?? '');
    if (req.method === 'GET' && path === '/api/switch') {
      const u = this.user(url.searchParams.get('_switch_user') ?? '');
      return u ? send(200, { token: `as:${u.id}` }) : send(404, { errors: 'User not found' });
    }
    if (req.method === 'GET' && path === '/api/me') return ok({ id: 1, username: 'fastuser', roles: ['ROLE_SUPER_ADMIN'] });
    if (req.method === 'GET' && path === '/api/settings') return ok({ panel_version: '8.0-test', limits: this.limitsEnabled, configuration: { quota: { status: 1 } } });
    if (req.method === 'GET' && path === '/api/users') return ok([...this.users.values()].map((u) => this.view(u)));
    if (req.method === 'POST' && path === '/api/users') {
      const b = body as { username: string; password: string; roles: string; quota?: number };
      if (!b.username || !b.password) return send(400, { errors: { username: 'username is a required field' } });
      if (this.user(b.username)) return send(400, { errors: { username: `Username '${b.username}' already exists` } });
      const u: FpUserRow = { id: this.nextUser++, username: b.username, password: b.password, roles: [b.roles], enabled: true, action: null, quota: b.quota || null, templateId: null };
      this.users.set(u.id, u);
      this.busyFor(u, 'CREATING');
      return ok({ ...this.view(u), action: 'CREATING' }, 201);
    }
    if ((m = /^\/api\/users\/(\d+)(\/status)?$/.exec(path))) {
      const u = this.users.get(Number(m[1]));
      if (!u) return send(404);
      if (req.method === 'GET' && !m[2]) return ok(this.view(u));
      if (req.method === 'PUT' && m[2]) {
        u.enabled = Boolean((body as { enabled: boolean }).enabled);
        this.busyFor(u, u.enabled ? 'ENABLING' : 'DISABLING');
        return ok({ ...this.view(u), action: u.action });
      }
      if (req.method === 'PUT') {
        const b = body as { password?: string; quota?: number };
        if (b.password !== undefined) u.password = b.password;
        if (b.quota !== undefined) u.quota = b.quota || null;
        this.busyFor(u, 'UPDATING');
        return ok({ ...this.view(u), action: 'UPDATING' });
      }
      if (req.method === 'DELETE') {
        this.users.delete(u.id);
        for (const [id, s] of this.sites) if (s.ownerId === u.id) this.sites.delete(id);
        return ok({ ...this.view(u), action: 'DELETING' });
      }
    }
    if (req.method === 'GET' && path === '/api/limits/templates') return ok([...this.templates].map(([id, name]) => ({ id, name })));
    if ((m = /^\/api\/limits\/(\d+)$/.exec(path)) && req.method === 'PUT') {
      if (!this.limitsEnabled) return send(400, { errors: 'Unable to change limits, because they are disabled' });
      const u = this.users.get(Number(m[1]));
      if (!u) return send(404);
      u.templateId = (body as { template_id: number }).template_id;
      return ok({ owner_id: u.id, template_id: u.templateId });
    }
    if (req.method === 'GET' && path === '/api/sites/list') {
      return ok([...this.sites.values()].map((s) => ({ id: s.id, domain: s.domain, owner: { id: s.ownerId, username: this.users.get(s.ownerId)?.username } })));
    }
    if (req.method === 'POST' && path === '/api/master/domain') return ok({ email_domain: null, top_email_domain: null, dns_domain: null, top_dns_domain: null });
    if (req.method === 'PUT' && path === '/api/master') {
      const b = body as { domain: string; owner: number };
      if ([...this.sites.values()].some((s) => s.domain === b.domain)) return send(400, { errors: { domain: 'Site already exists' } });
      const s = { id: this.nextSite++, domain: b.domain, ownerId: b.owner };
      this.sites.set(s.id, s);
      return ok({ id: s.id, domain: s.domain, enabled: true, status: 'active' });
    }
    return send(404);
  }

  /** Bytes used in each user's home directory, as /api/files/du reports it. */
  diskUsed = new Map<number, number>();

  databases = new Map<number, FpDbRow>();
  /** Files by absolute path; a folder is stored as null. */
  files = new Map<string, Buffer | null>();
  ftp = new Map<number, { id: number; kind: 'ftp' | 'sftp'; ownerId: number; name: string; password: string; home: string }>();
  php = new Map<number, Record<string, string>>();
  private nextFtp = 1;
  mailDomains = new Map<number, FpMailDomainRow>();
  mailboxes = new Map<number, FpMailboxRow>();
  private nextMailDomain = 1;
  private nextMailbox = 1;
  /** Certificates being issued: common name → reads left before it lands on the site (or fails, when issueFails is set). */
  issuing = new Map<string, number>();
  issueFails = false;
  private nextDb = 1;
  private nextDbUser = 1;

  /** Calls made with a customer's own token: FASTPANEL shows them only what they own. */
  private asCustomer(u: FpUserRow, method: string, path: string, url: URL, body: Record<string, unknown> | undefined, ok: (d: unknown, s?: number) => void, send: (s: number, b?: unknown) => void, res: ServerResponse, rawBytes: Buffer, contentType: string) {
    let m: RegExpExecArray | null;
    const home = `/var/www/${u.username}/data`;
    const mine = [...this.sites.values()].filter((s) => s.ownerId === u.id);
    const myDbs = [...this.databases.values()].filter((d) => d.ownerId === u.id);
    const dbUser = (id: number) => myDbs.flatMap((d) => d.users).find((x) => x.id === id);
    if (method === 'GET' && path === '/api/databases') return ok(myDbs.map((d) => ({ id: d.id, name: d.name, size: 1024 * 1024, action: null, owner_id: u.id })));
    if (method === 'GET' && path === '/api/databases/servers') return ok([{ id: 1, name: 'mysql(localhost)', local: true, type: 'mysql', avail: true }]);
    if (method === 'POST' && path === '/api/databases') {
      const b = body as { name: string; server_id: number; owner_id: number; user: { login: string; password: string } };
      if ([...this.databases.values()].some((d) => d.name === b.name)) return send(400, { errors: { name: 'Database already exists' } });
      const d: FpDbRow = { id: this.nextDb++, name: b.name, ownerId: u.id, users: [{ id: this.nextDbUser++, login: b.user.login, password: b.user.password }] };
      this.databases.set(d.id, d);
      return ok({ id: d.id, name: d.name, action: 'CREATING' });
    }
    if ((m = /^\/api\/databases\/(\d+)\/users$/.exec(path))) {
      const d = myDbs.find((x) => x.id === Number(m![1]));
      if (!d) return send(404, { errors: 'record not found' });
      if (method === 'GET') return ok(d.users.map((x) => ({ id: x.id, login: x.login })));
      if (method === 'POST') {
        // The real panel refuses flat fields here: the user must be wrapped in "user".
        const nu = (body as { user?: { login?: string; password?: string } }).user;
        if (!nu?.login) return send(400, { errors: { login: 'login is a required field', password: '«hidden»' } });
        const x = { id: this.nextDbUser++, login: nu.login, password: nu.password ?? '' };
        d.users.push(x);
        return ok({ id: x.id, login: x.login, action: 'CREATING' });
      }
    }
    if ((m = /^\/api\/databases\/users\/(\d+)$/.exec(path))) {
      const x = dbUser(Number(m[1]));
      if (!x) return send(404, { errors: 'record not found' });
      if (method === 'PUT') {
        // As on the real panel, a flat {password} is answered with 200 and changes nothing.
        const pw = (body as { user?: { password?: string } }).user?.password;
        if (pw) x.password = pw;
        return ok({ id: x.id, login: x.login, action: 'UPDATING' });
      }
      if (method === 'DELETE') {
        for (const d of myDbs) d.users = d.users.filter((y) => y.id !== x.id);
        return send(200, {});
      }
    }
    if ((m = /^\/api\/databases\/(\d+)$/.exec(path)) && method === 'DELETE') {
      const d = myDbs.find((x) => x.id === Number(m![1]));
      if (!d) return send(404, { errors: 'record not found' });
      this.databases.delete(d.id);
      return ok({ id: d.id, action: 'DELETING' });
    }
    const myMail = [...this.mailDomains.values()].filter((d) => d.ownerId === u.id);
    const boxView = (b: FpMailboxRow) => {
      const d = this.mailDomains.get(b.domainId)!;
      return { id: b.id, domain_id: b.domainId, login: b.login, address: `${b.login}@${d.name}`, quota: b.quota, size: 0, enabled: true, action: null, aliases: b.aliases.map((login) => ({ login })), redirects: b.redirects.map((redirect) => ({ redirect })) };
    };
    const myBox = (id: number) => { const b = this.mailboxes.get(id); return b && myMail.some((d) => d.id === b.domainId) ? b : undefined; };
    if (method === 'GET' && path === '/api/email/domains') return ok(myMail.map((d) => ({ id: d.id, name: d.name, enabled: true, action: null, owner_id: u.id })));
    if (method === 'POST' && path === '/api/email/domains') {
      const b = body as { name: string; ips: { ip: string }[] };
      if ([...this.mailDomains.values()].some((d) => d.name === b.name)) return send(400, { errors: { name: 'Email domain already exists' } });
      const d = { id: this.nextMailDomain++, name: b.name, ownerId: u.id };
      this.mailDomains.set(d.id, d);
      return ok({ id: d.id, name: d.name });
    }
    if ((m = /^\/api\/email\/domains\/(\d+)\/(boxs|dkim)$/.exec(path))) {
      const d = myMail.find((x) => x.id === Number(m![1]));
      if (!d) return send(404, { errors: 'record not found' });
      if (m[2] === 'dkim') return ok({ name: 'dkim._domainkey', type: 'TXT', content: 'v=DKIM1; k=rsa; p=MIGfTESTKEY' });
      if (method === 'GET') return ok([...this.mailboxes.values()].filter((b) => b.domainId === d.id).map(boxView));
      if (method === 'POST') {
        const b = body as { login: string; password: string; quota: number };
        if ([...this.mailboxes.values()].some((x) => x.domainId === d.id && (x.login === b.login || x.aliases.includes(b.login)))) return send(400, { errors: { login: 'Mailbox already exists' } });
        const box = { id: this.nextMailbox++, domainId: d.id, login: b.login, password: b.password, quota: b.quota, aliases: [], redirects: [] };
        this.mailboxes.set(box.id, box);
        return ok(boxView(box));
      }
    }
    if ((m = /^\/api\/mail\/box\/(\d+)$/.exec(path))) {
      const b = myBox(Number(m[1]));
      if (!b) return send(404, { errors: 'record not found' });
      if (method === 'PUT') {
        const c = body as { password?: string; quota?: number; aliases?: { login?: string }[]; redirects?: { redirect?: string }[] };
        if (c.redirects?.some((r) => !r.redirect)) return send(400, { errors: { redirects: { 0: { redirect: 'redirect is a required field' } } } });
        if (c.aliases?.some((a) => !a.login)) return send(400, { errors: { aliases: { 0: { login: 'login is a required field' } } } });
        if (c.password !== undefined) b.password = c.password;
        if (c.quota !== undefined) b.quota = c.quota;
        if (c.aliases) b.aliases = c.aliases.map((a) => a.login!);
        if (c.redirects) b.redirects = c.redirects.map((r) => r.redirect!);
        return ok(boxView(b));
      }
      if (method === 'DELETE') {
        this.mailboxes.delete(b.id);
        return ok({ id: b.id, action: 'DELETING' });
      }
    }
    // ─── Files: only inside the home folder ───
    const inside = (p: string) => p === home || p.startsWith(`${home}/`);
    const outside = () => send(400, { errors: 'access outside the home directory is denied' });
    if (path === '/api/files' && method === 'GET') {
      const p = url.searchParams.get('path') ?? '';
      if (!p) return send(400, { errors: { path: 'path is a required field' } });
      if (!inside(p)) return outside();
      const kids = [...this.files.entries()].filter(([k]) => k.startsWith(`${p}/`) && !k.slice(p.length + 1).includes('/'));
      return ok(kids.map(([k, v]) => ({ name: k.slice(p.length + 1), dir: v === null, size: v === null ? null : v.length, date: '2026-12-04T10:00:00Z', perms: v === null ? '755' : '644', realpath: k })));
    }
    if (path === '/api/files/open' && method === 'GET') {
      const p = url.searchParams.get('path') ?? '';
      if (!inside(p)) return outside();
      const f = this.files.get(p);
      if (!f) return send(400, { errors: `Path '${p}' not exists\n` });
      res.writeHead(200, { 'content-type': 'text/plain' });
      return res.end(f.toString('base64'));
    }
    if (path === '/api/files/download' && method === 'GET') {
      const p = url.searchParams.get('path') ?? '';
      if (!inside(p)) return outside();
      const f = this.files.get(p);
      if (!f) return send(400, { errors: `Path '${p}' not exists\n` });
      res.writeHead(200, { 'content-type': 'application/octet-stream' });
      return res.end(f);
    }
    if (path === '/api/files/upload' && method === 'POST') {
      const dir = url.searchParams.get('path') ?? '';
      const name = url.searchParams.get('file') ?? '';
      if (!inside(dir)) return outside();
      const boundary = /boundary=(.+)$/.exec(contentType)?.[1];
      if (!boundary) return send(400, { error: 'bad request' });
      const text = rawBytes.toString('latin1');
      const start = text.indexOf('\r\n\r\n', text.indexOf('name="file"')) + 4;
      const end = text.indexOf(`\r\n--${boundary}`, start);
      this.files.set(`${dir}/${name}`, Buffer.from(text.slice(start, end), 'latin1'));
      return send(200, {});
    }
    if (path === '/api/folder/new' && method === 'POST') {
      const f = (body as { folder?: { name?: string; path?: string } }).folder;
      if (!f?.name || !f.path) return send(400, { error: 'bad request' });
      if (!inside(f.path)) return outside();
      this.files.set(`${f.path}/${f.name}`, null);
      return send(200, '');
    }
    if (path === '/api/files/batch' && method === 'POST') {
      const list = (body as { files: { path: string }[] }).files;
      if (list.some((f) => !inside(f.path) || f.path === home)) return outside();
      for (const f of list) for (const k of this.files.keys()) if (k === f.path || k.startsWith(`${f.path}/`)) this.files.delete(k);
      return send(200, {});
    }
    if (path === '/api/files/move' && method === 'POST') {
      const mv = (body as { move: { source: string; target: string } }).move;
      if (!inside(mv.source) || !inside(mv.target)) return outside();
      for (const [k, v] of this.files) {
        if (k === mv.source || k.startsWith(`${mv.source}/`)) {
          this.files.delete(k);
          this.files.set(mv.target + k.slice(mv.source.length), v);
        }
      }
      return send(200, '');
    }
    // ─── FTP / SFTP ───
    if ((path === '/api/ftp/accounts' || path === '/api/sftp/accounts')) {
      const kind = path.startsWith('/api/ftp') ? 'ftp' as const : 'sftp' as const;
      if (method === 'GET') return ok([...this.ftp.values()].filter((a) => a.kind === kind && a.ownerId === u.id).map((a) => ({ id: a.id, name: a.name, home_dir: a.home, enabled: true, action: null })));
      if (method === 'POST') {
        const b = body as { name: string; password: string; home_dir: string; user?: number };
        if (!inside(b.home_dir)) return outside();
        if (kind === 'sftp' && !b.user) return send(400, { errors: 'user must be specified for SFTP account' });
        const a = { id: this.nextFtp++, kind, ownerId: u.id, name: b.name, password: b.password, home: b.home_dir };
        this.ftp.set(a.id, a);
        return ok({ id: a.id, name: a.name, action: 'CREATING' });
      }
    }
    if ((m = /^\/api\/(ftp|sftp)\/(\d+)\/accounts$/.exec(path))) {
      const a = this.ftp.get(Number(m[2]));
      if (!a || a.kind !== m[1] || a.ownerId !== u.id) return send(404, { errors: 'record not found' });
      if (method === 'PUT') { a.password = (body as { password: string }).password; return ok({ id: a.id, action: 'UPDATING' }); }
      if (method === 'DELETE') { this.ftp.delete(a.id); return ok({ id: a.id, action: 'DELETING' }); }
    }
    // ─── PHP settings ───
    if ((m = /^\/api\/sites\/(\d+)\/phpconfig$/.exec(path))) {
      const site = mine.find((x) => x.id === Number(m![1]));
      if (!site) return send(404, { errors: 'record not found' });
      const defaults: Record<string, string> = { memory_limit: '128M', upload_max_filesize: '100M', post_max_size: '100M', max_execution_time: '120', max_input_vars: '10000', display_errors: 'off', 'assert.active': '1' };
      const mineP = this.php.get(site.id) ?? {};
      if (method === 'GET') return ok(Object.entries(defaults).map(([name, g]) => ({ name, value: mineP[name] ?? g, global_value: g, redefined: name in mineP })));
      if (method === 'PUT') {
        for (const p of (body as { parameters: { name: string; value: string }[] }).parameters) mineP[p.name] = p.value;
        this.php.set(site.id, mineP);
        return ok([]);
      }
    }
    if (method === 'GET' && path === '/api/certificates') {
      const out: unknown[] = [];
      for (const [cn, left] of this.issuing) {
        const site = mine.find((s) => s.domain === cn);
        if (!site) continue;
        if (left > 0) {
          this.issuing.set(cn, left - 1);
          out.push({ id: 90, common_name: cn, action: 'CREATING', type: 'letsencrypt' });
        } else {
          this.issuing.delete(cn);
          if (!this.issueFails) site.certificate = { id: 90, type: 'letsencrypt', expired_at: '2027-03-04T11:05:25Z' };
        }
      }
      return ok(out);
    }
    if (method === 'POST' && path === '/api/certificates') {
      const b = body as { type: string; virtualhost: number; email?: string; length?: number };
      const site = mine.find((s) => s.id === b.virtualhost);
      if (!site) return send(404, { errors: 'record not found' });
      if (!b.email || !b.length) return send(400, { errors: { email: 'email is a required field' } });
      this.issuing.set(site.domain, 1);
      return ok({ id: 90, common_name: site.domain, action: 'CREATING' });
    }
    if ((m = /^\/api\/sites\/(\d+)$/.exec(path)) && method === 'PUT') {
      const site = mine.find((s) => s.id === Number(m![1]));
      if (!site) return send(404, { errors: 'record not found' });
      const b = body as { https_redirect?: boolean };
      if (b.https_redirect !== undefined) site.httpsRedirect = b.https_redirect;
      return ok({ id: site.id, https_redirect: site.httpsRedirect ?? false });
    }
    if (method === 'GET' && path === '/api/me') {
      return ok({
        id: u.id, username: u.username, home_dir: home, roles: u.roles, quota: u.quota, enabled: u.enabled,
        state: { sites: { count: mine.length, limit: 1 }, databases: { count: 0, limit: 5 }, boxes: { count: 0, limit: 10 }, email_domains: { count: 0, limit: null }, ftp_accounts: { count: 0, limit: null }, sftp_accounts: { count: 0, limit: null }, cron_tasks: { count: 0, limit: null }, backup_plans: { count: 0, limit: null } },
      });
    }
    if (method === 'GET' && path === '/api/sites/list') {
      return ok(mine.map((s) => ({
        id: s.id, domain: s.domain, enabled: true, status: 'active', ips: [{ ip: '203.0.113.20' }], aliases: [{ name: `www.${s.domain}` }], index_dir: `${home}/www/${s.domain}`,
        admin_email: `admin@${s.domain}`, https_redirect: s.httpsRedirect ?? false, certificate: s.certificate ?? null, main_backend: { handler: 'php_fpm', handler_version: '83' }, owner: { id: u.id, username: u.username },
      })));
    }
    if (method === 'GET' && path === '/api/files/du') {
      const p = url.searchParams.get('path') ?? '';
      if (url.searchParams.get('user') !== String(u.id) || !(p === home || p.startsWith(`${home}/`))) return send(400, { errors: 'access outside the home directory is denied' });
      return ok({ dir_node: { name: 'data', path: p, size: this.diskUsed.get(u.id) ?? 0, children: [] } });
    }
    return send(403, { errors: 'Access denied' });
  }
}
