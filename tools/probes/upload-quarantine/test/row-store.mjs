// In-memory row store for the review tests: it implements exactly the SQL the state machine sends, with
// BEGIN/COMMIT/ROLLBACK. A "kill" is a Killed exception thrown at a chosen write; the machine object is then dropped
// and a fresh one runs recovery, as a restarted process would.
export class Killed extends Error {}

export function rowStore() {
  let users = new Map();
  let uploads = [];
  let saved = null;
  const store = {
    crashWhen: null, // (sql, params) => boolean; throws Killed once, then disarms
    audit: [],
    get uploads() {
      return uploads;
    },
    async query(sql, params = []) {
      if (store.crashWhen && store.crashWhen(sql, params)) {
        store.crashWhen = null;
        throw new Killed(`killed at: ${sql}`);
      }
      const s = sql.replace(/\s+/g, ' ').trim();
      if (s === 'BEGIN') {
        saved = { users: new Map([...users].map(([k, v]) => [k, { ...v }])), uploads: uploads.map((u) => ({ ...u })) };
        return { rows: [] };
      }
      if (s === 'COMMIT') {
        saved = null;
        return { rows: [] };
      }
      if (s === 'ROLLBACK') {
        if (saved) ({ users, uploads } = saved);
        saved = null;
        return { rows: [] };
      }
      if (s.startsWith('INSERT INTO users(name)')) {
        if (!users.has(params[0])) users.set(params[0], { name: params[0], blocked: false });
        return { rows: [] };
      }
      if (s.startsWith('SELECT blocked FROM users')) return { rows: [{ blocked: users.get(params[0]).blocked }] };
      if (s.startsWith('INSERT INTO uploads(')) {
        uploads.push({ id: params[0], user_name: params[1], state: params[2], policy_version: params[3], sha256: null, verdict: null, rule: null });
        return { rows: [] };
      }
      if (s.startsWith('INSERT INTO audit')) {
        store.audit.push(params);
        return { rows: [] };
      }
      if (s.startsWith('UPDATE uploads SET state=$2')) {
        const u = uploads.find((x) => x.id === params[0]);
        u.state = params[1];
        const keys = [...s.matchAll(/(\w+)=\$(\d+)/g)].filter(([, , n]) => Number(n) >= 3);
        for (const [, k, n] of keys) u[k] = params[Number(n) - 1];
        return { rows: [] };
      }
      if (s.startsWith('UPDATE users SET blocked=true')) {
        users.get(params[0]).blocked = true;
        return { rows: [] };
      }
      if (s.startsWith('SELECT state, user_name, sha256, verdict FROM uploads WHERE id=$1')) {
        const u = uploads.find((x) => x.id === params[0]);
        return { rows: [{ state: u.state, user_name: u.user_name, sha256: u.sha256, verdict: u.verdict }] };
      }
      if (s.startsWith("SELECT id, state FROM uploads WHERE state NOT IN ('released','rejected','abandoned')")) {
        return { rows: uploads.filter((u) => !['released', 'rejected', 'abandoned'].includes(u.state)).map(({ id, state }) => ({ id, state })) };
      }
      if (s === 'SELECT id, state FROM uploads') return { rows: uploads.map(({ id, state }) => ({ id, state })) };
      if (s.startsWith('SELECT id, user_name AS "user"')) {
        return { rows: uploads.map((u) => ({ id: u.id, user: u.user_name, state: u.state, verdict: u.verdict, rule: u.rule, sha256: u.sha256 })) };
      }
      if (s.startsWith('SELECT name, blocked FROM users')) return { rows: [...users.values()].map(({ name, blocked }) => ({ name, blocked })) };
      throw new Error(`row store does not know: ${s}`);
    },
  };
  return store;
}
