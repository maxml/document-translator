// Probe: sessions. Measures how long a request is still accepted after the account is blocked and after sign-out.
//
// Option A, server-side session: the real packages/auth code (bundled from the repository by esbuild). The `pg`
// package is replaced by pg-shim.cjs, an in-memory stand-in that answers the store's fixed SQL; no database runs.
// Option B, short-lived signed token: a model written here (HMAC-SHA256 over a payload with an expiry, checked by
// signature and expiry alone, no database read). The repository has no such code; this is what the option means.
// Option C, a hosted identity provider, is not run.
import { createRequire } from 'node:module';
import { mkdirSync } from 'node:fs';
import { createHmac, timingSafeEqual } from 'node:crypto';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';

const require = createRequire(import.meta.url);
const here = path.dirname(fileURLToPath(import.meta.url));
const repo = path.resolve(here, '../../..');
const shim = require('./pg-shim.cjs');

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const fixed = (n, digits = 1) => n.toFixed(digits);
const url = 'in-process';
// Every query the auth package sends goes through the shim, which counts it.
const queriesSent = () => shim.stats.queries;

mkdirSync(path.join(here, '.work'), { recursive: true });
await build({
  entryPoints: [path.join(repo, 'packages/auth/src/index.ts')],
  outfile: path.join(here, '.work/auth.cjs'),
  bundle: true,
  platform: 'node',
  format: 'cjs',
  alias: {
    pg: path.join(here, 'pg-shim.cjs'),
    '@document-translator/shared-types': path.join(repo, 'packages/shared-types/src/errors/auth.ts'),
  },
  logLevel: 'error',
});
const { createAuth } = require('./.work/auth.cjs');
console.log('auth package: packages/auth/src bundled from the repository, pg replaced by an in-memory shim (no database)');

const email = (n) => `probe${n}@example.test`;
let counter = 0;
async function newAccount(auth) {
  counter += 1;
  const { accountId } = await auth.register({ email: email(counter), password: 'probe-password-1' });
  return accountId;
}
const block = (accountId) => shim.block(accountId);

// Polls fn every 100 ms until it refuses. Returns the seconds from `from` to the first refusal and the accepted count.
async function untilRefused(fn, from, ceilingSeconds) {
  let accepted = 0;
  for (;;) {
    try {
      await fn();
      accepted += 1;
    } catch {
      return { seconds: (performance.now() - from) / 1000, accepted };
    }
    if ((performance.now() - from) / 1000 > ceilingSeconds) return { seconds: Infinity, accepted };
    await sleep(100);
  }
}

console.log('### A. server-side session (packages/auth)');
{
  const auth = createAuth({ databaseUrl: url });
  console.log('A0 createAuth called with only databaseUrl, as apps/api/src/index.ts does: blockCheckIntervalMs unset, code default 15000');
  for (const phase of [0, 10]) {
    const id = await newAccount(auth);
    const { token } = await auth.signIn({ email: email(counter), password: 'probe-password-1', audience: 'user' });
    await auth.resolvePrincipal(token, 'user');
    if (phase > 0) await sleep(phase * 1000);
    const t0 = performance.now();
    await block(id);
    const r = await untilRefused(() => auth.resolvePrincipal(token, 'user'), t0, 40);
    console.log(
      `A1 default interval, block ${phase} s after the last check: seconds accepted after block: ${fixed(r.seconds)}, requests accepted after block: ${r.accepted}`,
    );
  }
  await auth.close();
}
{
  const auth = createAuth({ databaseUrl: url, blockCheckIntervalMs: 0 });
  const id = await newAccount(auth);
  const { token } = await auth.signIn({ email: email(counter), password: 'probe-password-1', audience: 'user' });
  await auth.resolvePrincipal(token, 'user');
  const t0 = performance.now();
  await block(id);
  const r = await untilRefused(() => auth.resolvePrincipal(token, 'user'), t0, 40);
  console.log(
    `A2 blockCheckIntervalMs 0: seconds accepted after block: ${fixed(r.seconds)}, requests accepted after block: ${r.accepted}`,
  );

  const id2 = await newAccount(auth);
  const out = await auth.signIn({ email: email(counter), password: 'probe-password-1', audience: 'user' });
  await auth.resolvePrincipal(out.token, 'user');
  const t1 = performance.now();
  await auth.signOut(out.token);
  const s = await untilRefused(() => auth.resolvePrincipal(out.token, 'user'), t1, 40);
  console.log(
    `A3 sign-out of a server-side session: seconds accepted after sign-out: ${fixed(s.seconds)}, requests accepted after sign-out: ${s.accepted}`,
  );
  void id2;
  await auth.close();
}

console.log('### B. short-lived signed token (model in this probe)');
const TTL_SECONDS = 10;
const secret = 'probe-secret';
const b64 = (value) => Buffer.from(value).toString('base64url');
const mac = (body) => createHmac('sha256', secret).update(body).digest('base64url');
function issue(accountId, now) {
  const body = b64(JSON.stringify({ sub: accountId, aud: 'user', exp: now + TTL_SECONDS * 1000 }));
  return `${body}.${mac(body)}`;
}
function verify(token, now) {
  const [body, signature] = token.split('.');
  const expected = Buffer.from(mac(body));
  const given = Buffer.from(signature ?? '');
  if (expected.length !== given.length || !timingSafeEqual(expected, given)) throw new Error('bad signature');
  const claims = JSON.parse(Buffer.from(body, 'base64url').toString('utf8'));
  if (now >= claims.exp || claims.aud !== 'user') throw new Error('expired');
  return claims;
}
console.log(`B0 token lifetime in this run: ${TTL_SECONDS} seconds; verified by signature and expiry, no database read`);
{
  const auth = createAuth({ databaseUrl: url, blockCheckIntervalMs: 0 });
  const id = await newAccount(auth);
  const token = issue(id, Date.now());
  verify(token, Date.now());
  const t0 = performance.now();
  await block(id);
  const r = await untilRefused(() => verify(token, Date.now()), t0, 40);
  console.log(
    `B1 block 0 s after issue: seconds accepted after block: ${fixed(r.seconds)}, requests accepted after block: ${r.accepted}`,
  );
  const id2 = await newAccount(auth);
  const second = issue(id2, Date.now());
  verify(second, Date.now());
  const t1 = performance.now();
  // Signing out deletes nothing on the server: no row, no list. The client throws its copy away; a copy kept elsewhere still verifies.
  const s = await untilRefused(() => verify(second, Date.now()), t1, 40);
  console.log(
    `B2 sign-out of a signed token: seconds accepted after sign-out: ${fixed(s.seconds)}, requests accepted after sign-out: ${s.accepted}`,
  );
  await auth.close();
}

console.log('### C. what the session option costs: database reads per request');
{
  const runs = 300;
  async function measure(label, interval) {
    const auth = createAuth({ databaseUrl: url, blockCheckIntervalMs: interval });
    const id = await newAccount(auth);
    void id;
    const { token } = await auth.signIn({ email: email(counter), password: 'probe-password-1', audience: 'user' });
    await auth.resolvePrincipal(token, 'user');
    const before = queriesSent();
    const start = performance.now();
    for (let i = 0; i < runs; i += 1) await auth.resolvePrincipal(token, 'user');
    const ms = (performance.now() - start) / runs;
    console.log(`${label}: database queries per request: ${fixed((queriesSent() - before) / runs, 2)}, mean ${fixed(ms, 3)} ms per request (in-memory shim, a floor)`);
    await auth.close();
  }
  await measure('C1 session, blockCheckIntervalMs 0', 0);
  await measure('C2 session, default 15000', undefined);
  const token = issue('00000000-0000-0000-0000-000000000000', Date.now());
  const before = queriesSent();
  const start = performance.now();
  for (let i = 0; i < runs; i += 1) verify(token, Date.now());
  console.log(
    `C3 signed token: database queries per request: ${fixed((queriesSent() - before) / runs, 2)}, mean ${fixed((performance.now() - start) / runs, 3)} ms per request`,
  );
}

console.log('### done');
