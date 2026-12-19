import { FakeFastpanel } from '../../../../test/support/fake-fastpanel.js';
import { FastpanelHostingProvider } from './fastpanel-hosting.provider.js';
import { ProvisioningError } from './hosting-provider.js';

const PORT = 43961; // its own port: 43931-43934 belong to the email tests, which run at the same time
const cfg = { host: '127.0.0.1', port: PORT, token: 'unit-token', tls: 'off' as const, ip: '203.0.113.20', timeoutMs: 3000, pollMs: 5, settleMs: 500 };

describe('FASTPANEL adapter', () => {
  const fp = new FakeFastpanel(PORT, 'unit-token');
  beforeAll(() => fp.start());
  afterAll(() => fp.stop());
  beforeEach(() => fp.reset());

  const create = (p: FastpanelHostingProvider, domain: string, packageName: string | null = 'Starter', diskQuotaMb: number | null = 1024) =>
    p.createAccount({ domain, username: `u${domain.slice(0, 6).replace(/\W/g, '')}`, packageName, diskQuotaMb, contactEmail: 'owner@example.test', idempotencyKey: `k-${domain}`, attempt: 1 });

  it('creates the user, applies the plan template and disk quota, and makes the website on the server IP', async () => {
    const p = new FastpanelHostingProvider(cfg);
    const r = await create(p, 'site1.example.com', 'Starter', 25 * 1024);
    expect(r).toEqual({ panelUsername: 'usite1', serverName: '127.0.0.1' });
    const u = fp.user('usite1')!;
    expect(u.roles).toEqual(['ROLE_USER']);
    expect(u.templateId).toBe(10);
    expect(u.quota).toBe(25 * 1024 * 1024); // KB
    const site = [...fp.sites.values()][0]!;
    expect(site).toMatchObject({ domain: 'site1.example.com', ownerId: u.id });
    expect(fp.called('PUT', '/api/master')[0]!.body).toMatchObject({ ips: [{ ip: cfg.ip }], owner: u.id, handler: 'php_fpm' });
  });

  it('is safe to repeat: a retry finds the user and website it made, and makes nothing twice', async () => {
    const p = new FastpanelHostingProvider(cfg);
    await create(p, 'site2.example.com');
    await create(p, 'site2.example.com');
    expect([...fp.users.values()].filter((u) => u.username === 'usite2')).toHaveLength(1);
    expect(fp.sites.size).toBe(1);
    expect(fp.called('POST', '/api/users')).toHaveLength(1);
  });

  it('a wrong token is not retried; a busy panel, or one still working on the user, is', async () => {
    await expect(create(new FastpanelHostingProvider({ ...cfg, token: 'wrong' }), 'a.example.com')).rejects.toMatchObject({ retryable: false, message: expect.stringContaining('API token') });
    fp.busy = 1;
    await expect(create(new FastpanelHostingProvider(cfg), 'b.example.com')).rejects.toMatchObject({ retryable: true });
    fp.settleReads = 1_000;
    await expect(create(new FastpanelHostingProvider(cfg), 'c.example.com')).rejects.toMatchObject({ retryable: true, message: expect.stringContaining('still working') });
  });

  it('goes to staff with a clear reason: no package, an unknown template, limits off, or a domain owned by someone else', async () => {
    const p = new FastpanelHostingProvider(cfg);
    await expect(create(p, 'd.example.com', null)).rejects.toMatchObject({ retryable: false, message: expect.stringContaining('limit template') });
    await expect(create(p, 'd.example.com', 'Gold')).rejects.toMatchObject({ retryable: false, message: expect.stringContaining('"Gold"') });
    fp.limitsEnabled = false;
    await expect(create(p, 'e.example.com')).rejects.toMatchObject({ retryable: false, message: expect.stringContaining('Limits are switched off') });
    fp.limitsEnabled = true;
    fp.users.set(50, { id: 50, username: 'someone', password: 'x', roles: ['ROLE_USER'], enabled: true, action: null, quota: null, templateId: null });
    fp.sites.set(50, { id: 50, domain: 'taken.example.com', ownerId: 50 });
    await expect(create(p, 'taken.example.com')).rejects.toMatchObject({ retryable: false, message: expect.stringContaining('another user') });
  });

  it('never touches a FASTPANEL administrator', async () => {
    const p = new FastpanelHostingProvider(cfg);
    await expect(p.createAccount({ domain: 'f.example.com', username: 'fastuser', packageName: 'Starter', contactEmail: 'x@example.test', idempotencyKey: 'k', attempt: 1 })).rejects.toBeInstanceOf(ProvisioningError);
    await expect(p.suspend({ panelUsername: 'fastuser', domain: 'f.example.com', reason: 'x' })).rejects.toMatchObject({ retryable: false });
    await expect(p.terminate({ panelUsername: 'fastuser', domain: 'f.example.com' })).rejects.toMatchObject({ retryable: false });
    expect(fp.user('fastuser')!.enabled).toBe(true);
  });

  it('suspends, restores, changes plan and removes; each is safe to repeat', async () => {
    const p = new FastpanelHostingProvider(cfg);
    const { panelUsername } = await create(p, 'g.example.com');
    await p.suspend({ panelUsername, domain: 'g.example.com', reason: 'unpaid' });
    await p.suspend({ panelUsername, domain: 'g.example.com', reason: 'unpaid' });
    expect(fp.user(panelUsername)!.enabled).toBe(false);
    expect(fp.called('PUT', `/api/users/${fp.user(panelUsername)!.id}/status`)).toHaveLength(1);
    await p.unsuspend({ panelUsername, domain: 'g.example.com' });
    expect(fp.user(panelUsername)!.enabled).toBe(true);

    await p.changePackage({ panelUsername, domain: 'g.example.com', packageName: 'Premium', diskQuotaMb: 50 * 1024 });
    expect(fp.user(panelUsername)).toMatchObject({ templateId: 11, quota: 50 * 1024 * 1024 });

    await p.terminate({ panelUsername, domain: 'g.example.com' });
    await p.terminate({ panelUsername, domain: 'g.example.com' }); // already gone
    expect(fp.user(panelUsername)).toBeUndefined();
    expect(fp.sites.size).toBe(0);
  });

  it('makes a new panel password, never repeating it in an error', async () => {
    const p = new FastpanelHostingProvider(cfg);
    const { panelUsername } = await create(p, 'h.example.com');
    const login = await p.resetPanelLogin({ panelUsername, domain: 'h.example.com' });
    expect(login).toMatchObject({ url: `https://127.0.0.1:${PORT}/`, username: panelUsername });
    expect(login.password.length).toBeGreaterThanOrEqual(20);
    expect(fp.user(panelUsername)!.password).toBe(login.password);
    await expect(p.resetPanelLogin({ panelUsername: 'nobody', domain: 'h.example.com' })).rejects.toMatchObject({ notFound: true });
  });

  it('ping says what it is and warns when limits or quotas are off', async () => {
    const p = new FastpanelHostingProvider(cfg);
    expect(await p.ping()).toBe('FASTPANEL 8.0-test (limits on; disk quotas on)');
    fp.limitsEnabled = false;
    expect(await p.ping()).toContain('LIMITS OFF');
  });
  describe('client-area panel (acting as the customer)', () => {
    it("reads the account at a glance with the customer's own token, asking for that token once", async () => {
      const p = new FastpanelHostingProvider(cfg);
      const { panelUsername } = await create(p, 'site9.example.com', 'Starter', 2048);
      fp.diskUsed.set(fp.user(panelUsername)!.id, 50 * 1024 * 1024);
      const o = await (await p.panel({ panelUsername, domain: 'site9.example.com' })).overview();
      expect(o).toMatchObject({
        domain: 'site9.example.com',
        website: { enabled: true, status: 'active', ip: '203.0.113.20', phpVersion: '8.3', documentRoot: 'www/site9.example.com', hasCertificate: false },
        disk: { usedMb: 50, limitMb: 2048 },
        links: { webmail: `https://127.0.0.1:${PORT}/webmail/`, phpMyAdmin: `https://127.0.0.1:${PORT}/phpmyadmin/` },
      });
      expect(o.usage).toContainEqual({ key: 'sites', used: 1, limit: 1 });
      expect(o.usage).toContainEqual({ key: 'mailboxes', used: 0, limit: 10 });
      await (await p.panel({ panelUsername, domain: 'site9.example.com' })).overview();
      expect(fp.called('GET', '/api/switch')).toHaveLength(1);
    });

    it('a customer token the panel no longer accepts is dropped, and the next try gets a new one', async () => {
      const p = new FastpanelHostingProvider(cfg);
      const { panelUsername } = await create(p, 'site8.example.com');
      const panel = await p.panel({ panelUsername, domain: 'site8.example.com' });
      await panel.overview();
      const id = fp.user(panelUsername)!.id;
      fp.users.delete(id); // the old token now fails…
      await expect(panel.overview()).rejects.toMatchObject({ retryable: true });
      fp.users.set(id, { id, username: panelUsername, password: 'x', roles: ['ROLE_USER'], enabled: true, action: null, quota: null, templateId: 10 });
      await panel.overview(); // …and a fresh one is fetched
      expect(fp.called('GET', '/api/switch')).toHaveLength(2);
    });

    it('never acts as an administrator, and not for a switched-off account', async () => {
      const p = new FastpanelHostingProvider(cfg);
      await expect(p.panel({ panelUsername: 'fastuser', domain: 'x.example.com' })).rejects.toMatchObject({ retryable: false });
      const { panelUsername } = await create(p, 'site7.example.com');
      await p.suspend({ panelUsername, domain: 'site7.example.com', reason: 'unpaid' });
      await expect(p.panel({ panelUsername, domain: 'site7.example.com' })).rejects.toThrow(/switched off/);
      expect(fp.called('GET', '/api/switch')).toHaveLength(0);
    });
    it("databases: names carry the account prefix, passwords are new and really set, and another customer's ids are refused", async () => {
      const p = new FastpanelHostingProvider(cfg);
      const { panelUsername } = await create(p, 'db1.example.com');
      const panel = await p.panel({ panelUsername, domain: 'db1.example.com' });
      const made = await panel.createDatabase('shop');
      expect(made.database).toBe(`${panelUsername}_shop`);
      expect(made.user.login).toBe(`${panelUsername}_shop`);
      expect(made.user.password.length).toBeGreaterThanOrEqual(20);
      await expect(panel.createDatabase('Shop!')).rejects.toMatchObject({ forCustomer: true });
      await expect(panel.createDatabase('shop')).rejects.toThrow(/already exists/);

      const [db] = await panel.databases();
      expect(db).toMatchObject({ name: `${panelUsername}_shop`, sizeMb: 1, busy: false, users: [{ login: `${panelUsername}_shop` }] });
      const second = await panel.addDatabaseUser(db!.id, 'reader');
      expect(second.login).toBe(`${panelUsername}_reader`);
      const reset = await panel.resetDatabaseUserPassword(db!.users[0]!.id);
      expect(fp.databases.get(db!.id)!.users[0]!.password).toBe(reset.password);
      expect(reset.password).not.toBe(made.user.password);

      // Someone else's database on the same server.
      const other = await create(p, 'db2.example.com');
      const theirs = await (await p.panel({ panelUsername: other.panelUsername, domain: 'db2.example.com' })).createDatabase('main');
      const theirId = [...fp.databases.values()].find((d) => d.name === theirs.database)!.id;
      await expect(panel.deleteDatabase(theirId)).rejects.toMatchObject({ notFound: true, forCustomer: true });
      await expect(panel.resetDatabaseUserPassword(fp.databases.get(theirId)!.users[0]!.id)).rejects.toMatchObject({ notFound: true });
      expect(fp.databases.has(theirId)).toBe(true);

      await panel.deleteDatabaseUser(second.login ? fp.databases.get(db!.id)!.users[1]!.id : 0);
      expect(fp.databases.get(db!.id)!.users).toHaveLength(1);
      await panel.deleteDatabase(db!.id);
      expect(fp.databases.has(db!.id)).toBe(false);
    });

    it('passwords the customer chooses are the ones set on the server, for databases, email, FTP and the control panel', async () => {
      const p = new FastpanelHostingProvider(cfg);
      const { panelUsername } = await create(p, 'own.example.com');
      const panel = await p.panel({ panelUsername, domain: 'own.example.com' });
      const mine = (n: number) => `My-own-Pass-${n}`;

      expect((await panel.createDatabase('shop', mine(1))).user.password).toBe(mine(1));
      const db = (await panel.databases())[0]!;
      const stored = () => fp.databases.get(db.id)!.users;
      expect(stored()[0]!.password).toBe(mine(1));
      await panel.addDatabaseUser(db.id, 'reader', mine(2));
      expect(stored()[1]!.password).toBe(mine(2));
      await panel.resetDatabaseUserPassword(db.users[0]!.id, mine(3));
      expect(stored()[0]!.password).toBe(mine(3));

      await panel.enableEmail();
      expect((await panel.createMailbox('hello', 1024, mine(4))).password).toBe(mine(4));
      const box = (await panel.email()).mailboxes[0]!.id;
      expect(fp.mailboxes.get(box)!.password).toBe(mine(4));
      await panel.resetMailboxPassword(box, mine(5));
      expect(fp.mailboxes.get(box)!.password).toBe(mine(5));

      await panel.createFtpAccount('ftp', 'designer', '', mine(6));
      const ftp = (await panel.ftpAccounts())[0]!.id;
      expect(fp.ftp.get(ftp)!.password).toBe(mine(6));
      await panel.resetFtpPassword('ftp', ftp, mine(7));
      expect(fp.ftp.get(ftp)!.password).toBe(mine(7));

      expect((await p.resetPanelLogin({ panelUsername, domain: 'own.example.com', password: mine(8) })).password).toBe(mine(8));
      expect(fp.user(panelUsername)!.password).toBe(mine(8));
    });

    it('SSL: refused while the domain points elsewhere; issued in the background; https redirect only with a certificate', async () => {
      const p = new FastpanelHostingProvider(cfg);
      const { panelUsername } = await create(p, 'tls.example.com');
      let ips = ['198.51.100.7'];
      const panel = await new FastpanelHostingProvider({ ...cfg, resolve: async () => ips }).panel({ panelUsername, domain: 'tls.example.com' });

      expect(await panel.ssl()).toEqual({ certificate: null, issuing: false, httpsRedirect: false, dns: { serverIp: '203.0.113.20', domainIps: ['198.51.100.7'], pointsHere: false }, www: { host: 'www.tls.example.com', ips: ['198.51.100.7'], pointsHere: false } });
      await expect(panel.issueCertificate()).rejects.toMatchObject({ forCustomer: true, message: expect.stringContaining('points to 198.51.100.7') });
      await expect(panel.setHttpsRedirect(true)).rejects.toMatchObject({ forCustomer: true });

      ips = ['203.0.113.20'];
      expect((await panel.ssl()).www).toEqual({ host: 'www.tls.example.com', ips: ['203.0.113.20'], pointsHere: true });
      await panel.issueCertificate();
      expect(fp.called('POST', '/api/certificates')[0]!.body).toMatchObject({ type: 'letsencrypt', email: 'admin@tls.example.com', length: 2048 });
      expect((await panel.ssl()).issuing).toBe(true);
      const done = await panel.ssl();
      expect(done).toMatchObject({ issuing: false, certificate: { type: 'letsencrypt', expiresAt: '2027-03-04T11:05:25Z' } });
      await panel.setHttpsRedirect(true);
      expect((await panel.ssl()).httpsRedirect).toBe(true);
    });
    it('email: switched on for the domain once, mailboxes with new passwords, aliases and forwarding, and the DNS records mail needs', async () => {
      const p = new FastpanelHostingProvider(cfg);
      const { panelUsername } = await create(p, 'mail.example.com');
      const panel = await p.panel({ panelUsername, domain: 'mail.example.com' });
      expect(await panel.email()).toEqual({ domain: 'mail.example.com', enabled: false, mailboxes: [], records: [] });
      await expect(panel.createMailbox('hello', 1024)).rejects.toMatchObject({ forCustomer: true });

      await panel.enableEmail();
      await panel.enableEmail(); // already on
      expect(fp.called('POST', '/api/email/domains')).toHaveLength(1);
      expect(fp.called('POST', '/api/email/domains')[0]!.body).toEqual({ name: 'mail.example.com', ips: [{ ip: '203.0.113.20' }] });

      const box = await panel.createMailbox('Hello', 1024);
      expect(box.login).toBe('hello@mail.example.com');
      await expect(panel.createMailbox('bad name', 1024)).rejects.toMatchObject({ forCustomer: true });

      const e = await panel.email();
      expect(e.records).toEqual([
        { type: 'A', name: 'mail', value: '203.0.113.20' },
        { type: 'MX', name: '@', value: 'mail.mail.example.com', priority: 10 },
        { type: 'TXT', name: '@', value: 'v=spf1 a mx ip4:203.0.113.20 ~all' },
        { type: 'TXT', name: 'dkim._domainkey', value: 'v=DKIM1; k=rsa; p=MIGfTESTKEY' },
      ]);
      const id = e.mailboxes[0]!.id;
      await panel.updateMailbox(id, { quotaMb: 2048, aliases: ['info', 'Sales', 'hello'], forwards: ['Owner@Example.net'] });
      expect((await panel.email()).mailboxes[0]).toMatchObject({ quotaMb: 2048, aliases: ['info', 'sales'], forwards: ['owner@example.net'] });
      await expect(panel.updateMailbox(id, { forwards: ['not-an-address'] })).rejects.toMatchObject({ forCustomer: true });

      const reset = await panel.resetMailboxPassword(id);
      expect(fp.mailboxes.get(id)!.password).toBe(reset.password);
      expect(reset.password).not.toBe(box.password);

      // Another customer's mailbox is not reachable by id.
      const other = await create(p, 'other.example.com');
      const op = await p.panel({ panelUsername: other.panelUsername, domain: 'other.example.com' });
      await op.enableEmail();
      await op.createMailbox('boss', 500);
      const theirs = [...fp.mailboxes.values()].find((b) => b.login === 'boss')!.id;
      await expect(panel.deleteMailbox(theirs)).rejects.toMatchObject({ notFound: true });
      await expect(panel.resetMailboxPassword(theirs)).rejects.toMatchObject({ notFound: true });

      await panel.deleteMailbox(id);
      expect(fp.mailboxes.has(id)).toBe(false);
      expect(fp.mailboxes.has(theirs)).toBe(true);
    });
    it('files: list, upload, edit, rename and delete inside the home folder; ".." and other escapes are refused before the server is asked', async () => {
      const p = new FastpanelHostingProvider(cfg);
      const { panelUsername } = await create(p, 'files.example.com');
      const home = `/var/www/${panelUsername}/data`;
      fp.files.set(`${home}/www`, null);
      fp.files.set(`${home}/www/files.example.com`, null);
      const panel = await p.panel({ panelUsername, domain: 'files.example.com' });

      await panel.uploadFile('www/files.example.com', 'index.html', Buffer.from('<h1>Hello</h1>'));
      await panel.createFolder('www/files.example.com', 'images');
      const listed = await panel.listFiles('/www//files.example.com/');
      expect(listed.path).toBe('www/files.example.com');
      expect(listed.entries).toEqual([
        { name: 'images', dir: true, size: null, modified: '2026-12-04T10:00:00Z', perms: '755' },
        { name: 'index.html', dir: false, size: 14, modified: '2026-12-04T10:00:00Z', perms: '644' },
      ]);
      expect(await panel.readFile('www/files.example.com/index.html')).toBe('<h1>Hello</h1>');
      await panel.writeFile('www/files.example.com/index.html', '<h1>Hello, India ₹</h1>');
      expect(fp.files.get(`${home}/www/files.example.com/index.html`)!.toString('utf8')).toBe('<h1>Hello, India ₹</h1>');
      expect((await panel.downloadFile('www/files.example.com/index.html')).bytes.toString('utf8')).toBe('<h1>Hello, India ₹</h1>');

      await panel.renameFile('www/files.example.com/index.html', 'home.html');
      expect(fp.files.has(`${home}/www/files.example.com/home.html`)).toBe(true);
      await panel.deleteFiles(['www/files.example.com/images', 'www/files.example.com/home.html']);
      expect((await panel.listFiles('www/files.example.com')).entries).toEqual([]);

      const before = fp.calls.length;
      for (const bad of ['../other', 'www/../../etc', 'a\\b']) await expect(panel.listFiles(bad)).rejects.toMatchObject({ forCustomer: true });
      await expect(panel.createFolder('www', '../x')).rejects.toMatchObject({ forCustomer: true });
      await expect(panel.renameFile('www/files.example.com', 'a/b')).rejects.toMatchObject({ forCustomer: true });
      await expect(panel.deleteFiles([''])).rejects.toMatchObject({ forCustomer: true });
      expect(fp.calls.filter((c) => c.path.startsWith('/api/files') || c.path.startsWith('/api/folder')).length).toBe(
        fp.calls.slice(0, before).filter((c) => c.path.startsWith('/api/files') || c.path.startsWith('/api/folder')).length,
      );

      fp.files.set(`${home}/www/logo.png`, Buffer.from([0x89, 0x50, 0x00, 0x47]));
      await expect(panel.readFile('www/logo.png')).rejects.toThrow(/not a text file/);
      await expect(panel.uploadFile('www', 'big.zip', Buffer.alloc(21 * 1024 * 1024))).rejects.toThrow(/over 20 MB/);
    });

    it('FTP and SFTP: prefixed names, the folder inside the home folder, new passwords, and only the customer’s own accounts', async () => {
      const p = new FastpanelHostingProvider(cfg);
      const { panelUsername } = await create(p, 'ftp.example.com');
      const panel = await p.panel({ panelUsername, domain: 'ftp.example.com' });
      const ftp = await panel.createFtpAccount('ftp', 'designer', 'www/ftp.example.com');
      const sftp = await panel.createFtpAccount('sftp', 'deploy', '');
      expect(ftp.login).toBe(`${panelUsername}_designer`);
      expect(fp.called('POST', '/api/sftp/accounts')[0]!.body).toMatchObject({ user: fp.user(panelUsername)!.id, home_dir: `/var/www/${panelUsername}/data` });
      const list = await panel.ftpAccounts();
      expect(list.map((a) => [a.kind, a.login, a.folder])).toEqual([['ftp', `${panelUsername}_designer`, 'www/ftp.example.com'], ['sftp', `${panelUsername}_deploy`, '']]);
      await expect(panel.createFtpAccount('ftp', 'x', '../../')).rejects.toMatchObject({ forCustomer: true });

      const reset = await panel.resetFtpPassword('ftp', list[0]!.id);
      expect(fp.ftp.get(list[0]!.id)!.password).toBe(reset.password);
      expect(reset.password).not.toBe(ftp.password);
      expect(sftp.password).not.toBe(ftp.password);

      const other = await create(p, 'ftp2.example.com');
      const theirs = await (await p.panel({ panelUsername: other.panelUsername, domain: 'ftp2.example.com' })).createFtpAccount('ftp', 'x', '');
      const theirId = [...fp.ftp.values()].find((a) => a.name === theirs.login)!.id;
      await expect(panel.deleteFtpAccount('ftp', theirId)).rejects.toMatchObject({ notFound: true });
      await panel.deleteFtpAccount('sftp', list[1]!.id);
      expect((await panel.ftpAccounts()).map((a) => a.kind)).toEqual(['ftp']);
    });

    it('PHP: shows the version and the changeable settings, and refuses values outside their safe range', async () => {
      const p = new FastpanelHostingProvider(cfg);
      const { panelUsername } = await create(p, 'php.example.com');
      const panel = await p.panel({ panelUsername, domain: 'php.example.com' });
      const before = await panel.php();
      expect(before.version).toBe('8.3');
      expect(before.settings.find((x) => x.name === 'memory_limit')).toEqual({ name: 'memory_limit', value: '128M', serverDefault: '128M' });
      expect(before.settings.map((x) => x.name)).not.toContain('assert.active');

      await panel.setPhpSettings({ memory_limit: '256m', display_errors: 'ON', max_execution_time: '300' });
      const after = await panel.php();
      expect(Object.fromEntries(after.settings.map((x) => [x.name, x.value]))).toMatchObject({ memory_limit: '256M', display_errors: 'on', max_execution_time: '300', upload_max_filesize: '100M' });
      for (const bad of [{ memory_limit: '99999M' }, { memory_limit: '1G' }, { max_execution_time: '5' }, { display_errors: 'maybe' }]) {
        await expect(panel.setPhpSettings(bad)).rejects.toMatchObject({ forCustomer: true });
      }
    });
  });
});
