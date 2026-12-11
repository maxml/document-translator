import * as fs from 'node:fs';
import * as path from 'node:path';
import { randomUUID } from 'node:crypto';
import { repoRoot } from '../../../../packages/db/test/helpers/env';
import { startApiFixture, call, type ApiFixture } from './test-helpers';

async function adminCount(f: ApiFixture): Promise<number> {
  const result = await f.admin.query("SELECT count(*)::int AS n FROM accounts WHERE role = 'admin'");
  return result.rows[0].n as number;
}
async function accountRows(f: ApiFixture): Promise<any[]> {
  return (await f.admin.query('SELECT * FROM accounts ORDER BY email')).rows;
}
function filesUnder(directory: string): string[] {
  return fs.readdirSync(directory, { withFileTypes: true }).flatMap(entry => {
    const filename = path.join(directory, entry.name);
    return entry.isDirectory() ? filesUnder(filename) : [filename];
  });
}

describe('the first admin is created once from the environment', () => {
  test('start with both variables creates one administrator who can sign in to the administrator application', async () => {
    const email = `${randomUUID()}@example.test`;
    const password = 'first-admin-pass-1';
    const env = { FIRST_ADMIN_EMAIL: email, FIRST_ADMIN_PASSWORD: password };
    const f = await startApiFixture({ env });
    try {
      const rows = await accountRows(f);
      expect(rows).toHaveLength(1);
      expect(rows[0].role).toBe('admin');
      expect(rows[0].email).toBe(email);
      expect(rows[0].blocked_at).toBeNull();
      expect(rows[0].password_hash).not.toBe(password);
      const adminLogin = await call(f, { method: 'POST', url: '/admin/session', body: { email, password } });
      expect(adminLogin.status).toBe(200);
      expect(adminLogin.cookies.dt_admin_session?.value).toBeTruthy();
      expect(adminLogin.text).not.toContain(adminLogin.cookies.dt_admin_session.value);
      const me = await call(f, { method: 'GET', url: '/admin/me', cookies: { admin: adminLogin.cookies.dt_admin_session.value } });
      expect(me.status).toBe(200);
      const userLogin = await call(f, { method: 'POST', url: '/auth/session', body: { email, password } });
      expect(userLogin.status).toBe(200);
      const session = await f.admin.query('SELECT audience FROM sessions WHERE account_id = $1 AND token_hash IS NOT NULL', [rows[0].id]);
      expect(session.rows.map((row: { audience: string }) => row.audience)).toContain('user');
    } finally {
      await f.stop();
    }
  });

  test('a second start changes nothing, even with a different password', async () => {
    const email = `${randomUUID()}@example.test`;
    const env = { FIRST_ADMIN_EMAIL: email, FIRST_ADMIN_PASSWORD: 'first-admin-pass-1' };
    const first = await startApiFixture({ env });
    let second: ApiFixture | undefined;
    try {
      const before = await accountRows(first);
      second = await startApiFixture({ env: { FIRST_ADMIN_EMAIL: email, FIRST_ADMIN_PASSWORD: 'a-different-password-2' }, share: first });
      expect(await accountRows(second)).toEqual(before);
      expect(await adminCount(second)).toBe(1);
      expect((await call(second, { method: 'POST', url: '/admin/session', body: { email, password: env.FIRST_ADMIN_PASSWORD } })).status).toBe(200);
      expect((await call(second, { method: 'POST', url: '/admin/session', body: { email, password: 'a-different-password-2' } })).status).toBe(401);
    } finally {
      if (second) await second.stop();
      await first.stop();
    }
  });

  test('an administrator that exists is enough: another email in the environment creates no second administrator', async () => {
    const firstEmail = `${randomUUID()}@example.test`;
    const secondEmail = `${randomUUID()}@example.test`;
    const first = await startApiFixture({ env: { FIRST_ADMIN_EMAIL: firstEmail, FIRST_ADMIN_PASSWORD: 'first-admin-pass-1' } });
    let second: ApiFixture | undefined;
    try {
      second = await startApiFixture({ env: { FIRST_ADMIN_EMAIL: secondEmail, FIRST_ADMIN_PASSWORD: 'second-admin-pass-2' }, share: first });
      expect(await adminCount(second)).toBe(1);
      expect((await accountRows(second)).some(row => row.email === secondEmail)).toBe(false);
    } finally {
      if (second) await second.stop();
      await first.stop();
    }
  });

  test('apps starting at the same moment with different emails still create exactly one administrator', async () => {
    const first = await startApiFixture({ env: {} });
    let starts: ApiFixture[] = [];
    try {
      const env = (i: number) => ({ FIRST_ADMIN_EMAIL: `${randomUUID()}@example.test`, FIRST_ADMIN_PASSWORD: `concurrent-pass-${i}` });
      starts = await Promise.all([1, 2, 3, 4].map((i) => startApiFixture({ env: env(i), share: first })));
      expect(await adminCount(first)).toBe(1);
    } finally {
      for (const s of starts) await s.stop();
      await first.stop();
    }
  });

  test('variables absent: no administrator and exactly one log line saying so', async () => {
    const f = await startApiFixture({ env: {}, logLevel: 'debug' });
    let second: ApiFixture | undefined;
    try {
      expect(await accountRows(f)).toHaveLength(0);
      const parsed = f.logs().split('\n').flatMap(line => {
        try { return [JSON.parse(line)]; } catch { return []; }
      });
      expect(parsed.filter(line => line.msg === 'first administrator not configured')).toHaveLength(1);
      second = await startApiFixture({ env: {}, logLevel: 'debug', share: f });
      expect(await accountRows(second)).toHaveLength(0);
    } finally {
      if (second) await second.stop();
      await f.stop();
    }
  });

  test.each([
    { FIRST_ADMIN_EMAIL: 'only-email@example.test' },
    { FIRST_ADMIN_PASSWORD: 'only-password-123' },
    { FIRST_ADMIN_EMAIL: '', FIRST_ADMIN_PASSWORD: 'x-password-123' },
  ])('only one of the two variables set: nothing is created (%#)', async (env: Record<string, string>) => {
    const f = await startApiFixture({ env });
    try {
      expect(await accountRows(f)).toHaveLength(0);
      expect((await call(f, { method: 'GET', url: '/healthz/live' })).status).toBe(200);
    } finally {
      await f.stop();
    }
  });

  test('the password never reaches the log', async () => {
    const email = `${randomUUID()}@example.test`;
    const password = 'private-first-admin-pass-3';
    const f = await startApiFixture({ env: { FIRST_ADMIN_EMAIL: email, FIRST_ADMIN_PASSWORD: password }, logLevel: 'debug' });
    try {
      const [row] = await accountRows(f);
      expect(row.password_hash).not.toBe(password);
      expect(f.logs()).not.toContain(password);
      expect(f.logs()).not.toContain(row.password_hash);
    } finally {
      await f.stop();
    }
  });

  test('the repository ships no default administrator password and documents the variables', () => {
    const example = fs.readFileSync(path.join(repoRoot, '.env.example'), 'utf8');
    expect(example).toMatch(/^FIRST_ADMIN_EMAIL=/m);
    expect(example).toMatch(/^FIRST_ADMIN_PASSWORD=\s*$/m);
    const files = [path.join(repoRoot, '.env.example'), ...filesUnder(path.join(repoRoot, 'compose')), path.join(repoRoot, 'docker-compose.yml')];
    const lines = files.flatMap(file => fs.readFileSync(file, 'utf8').split(/\r?\n/));
    expect(lines.filter(line => /FIRST_ADMIN_PASSWORD\s*[=:]\s*['"]?[^\s'"$#]/.test(line))).toEqual([]);
    expect(lines.filter(line => /FIRST_ADMIN_PASSWORD:-[^}\s]/.test(line))).toEqual([]);
    const apiCompose = fs.readFileSync(path.join(repoRoot, 'compose/api.yml'), 'utf8');
    expect(apiCompose).toContain('FIRST_ADMIN_EMAIL');
    expect(apiCompose).toContain('FIRST_ADMIN_PASSWORD');
  });
});
