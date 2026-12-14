// An in-process stand-in for the `pg` package, used only by this probe. packages/auth/src/account-store.ts sends a
// fixed set of SQL strings through `pool.query`; this shim answers exactly those from two in-memory tables
// (accounts, sessions) and refuses any other statement. The auth logic above the store (hashing, expiry, audience,
// the block-check cache) is the repository's own code. What is modelled here is the database: it answers at once and
// has no network or disk cost, so the milliseconds the probe prints are a floor, and the query counts are exact.
const { randomUUID } = require('node:crypto');

// The state lives on globalThis so the copy bundled into the auth package and the copy the probe loads are one.
const state = (globalThis.__pgShim ??= { accounts: [], sessions: [], stats: { queries: 0 } });
const { accounts, sessions, stats } = state;

function accountRow(a) {
  return { id: a.id, email: a.email, password_hash: a.password_hash, role: a.role, blocked_at: a.blocked_at };
}

class Pool {
  on() {}
  async end() {}
  async query(sql, params = []) {
    stats.queries += 1;
    const text = sql.replace(/\s+/g, ' ').trim();
    if (text.startsWith('SELECT id, email, password_hash, role, blocked_at FROM accounts WHERE lower(email)')) {
      const row = accounts.find((a) => a.email.toLowerCase() === String(params[0]).toLowerCase());
      return { rows: row ? [accountRow(row)] : [] };
    }
    if (text.startsWith('SELECT id, email, password_hash, role, blocked_at FROM accounts WHERE id =')) {
      const row = accounts.find((a) => a.id === params[0]);
      return { rows: row ? [accountRow(row)] : [] };
    }
    if (text.startsWith('INSERT INTO accounts (email, password_hash) VALUES')) {
      if (accounts.some((a) => a.email.toLowerCase() === String(params[0]).toLowerCase())) return { rows: [] };
      const row = { id: randomUUID(), email: params[0], password_hash: params[1], role: 'user', blocked_at: null };
      accounts.push(row);
      return { rows: [{ id: row.id }] };
    }
    if (text.startsWith('INSERT INTO sessions (token_hash, account_id, audience, expires_at) VALUES')) {
      sessions.push({ id: randomUUID(), token_hash: params[0], account_id: params[1], audience: params[2], expires_at: params[3] });
      return { rows: [] };
    }
    if (text.startsWith('SELECT id, account_id, audience, expires_at FROM sessions WHERE token_hash =')) {
      const row = sessions.find((s) => s.token_hash === params[0]);
      return { rows: row ? [{ ...row }] : [] };
    }
    if (text.startsWith('DELETE FROM sessions WHERE token_hash =')) {
      const at = sessions.findIndex((s) => s.token_hash === params[0]);
      if (at >= 0) sessions.splice(at, 1);
      return { rows: [] };
    }
    throw new Error(`pg shim: statement not modelled: ${text.slice(0, 60)}`);
  }
}

// What an operator does to block an account: set blocked_at (the application role cannot, the migrator can).
function block(accountId) {
  const row = accounts.find((a) => a.id === accountId);
  row.blocked_at = new Date();
}

module.exports = { Pool, stats, block };
