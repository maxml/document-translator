// Data-loss guard for migration.sql files. Pure functions, no imports.
// It fails closed: anything it cannot classify is reported as a reason.

// Return the end index of a quoted run whose opening quote is at index i.
function readQuoted(s, i, q, bs) {
  let j = i + 1;
  while (j < s.length) {
    if (bs && s[j] === "\\") { j += 2; continue; }
    if (s[j] === q) {
      if (s[j + 1] === q) { j += 2; continue; }
      return j + 1;
    }
    j++;
  }
  return s.length;
}

// Return the dollar-quote tag ($$ or $tag$) at index i, or "".
function dollarTag(s, i, prev) {
  if (/[\w$]/.test(prev)) return "";
  const m = /^\$(?:[A-Za-z_]\w*)?\$/.exec(s.slice(i, i + 80));
  return m ? m[0] : "";
}

// Split a SQL script into statements; comments become one space.
export function splitStatements(sql) {
  const src = String(sql), n = src.length, out = [];
  let cur = "", i = 0, tag = "";
  const flush = () => { if (cur.trim()) out.push(cur.trim()); cur = ""; };
  while (i < n) {
    const c = src[i], d = src[i + 1], prev = cur.slice(-1);
    if (c === "-" && d === "-") {
      while (i < n && src[i] !== "\n") i++;
      cur += " ";
    } else if (c === "/" && d === "*") {
      let depth = 1; // block comments may nest
      i += 2;
      while (i < n && depth > 0) {
        if (src[i] === "/" && src[i + 1] === "*") { depth++; i += 2; }
        else if (src[i] === "*" && src[i + 1] === "/") { depth--; i += 2; }
        else i++;
      }
      cur += " ";
    } else if (c === "'" || c === '"' || ((c === "E" || c === "e") && d === "'" && !/[\w$]/.test(prev))) {
      const bs = c !== "'" && c !== '"'; // E'...' allows backslash escapes
      const q = bs ? i + 1 : i;
      const end = readQuoted(src, q, src[q], bs);
      cur += src.slice(i, end);
      i = end;
    } else if (c === "$" && (tag = dollarTag(src, i, prev))) {
      const close = src.indexOf(tag, i + tag.length);
      const end = close < 0 ? n : close + tag.length;
      cur += src.slice(i, end);
      i = end;
    } else if (c === ";") {
      flush();
      i++;
    } else {
      cur += c;
      i++;
    }
  }
  flush();
  return out;
}

const ID = '(?:"(?:[^"]|"")+"|[\\w$]+)'; // identifier, maybe quoted
const QN = `${ID}(?:\\s*\\.\\s*${ID})*`; // possibly schema-qualified name
const ALTER_RE = new RegExp(`^ALTER\\s+TABLE\\s+(?:(?:ONLY|IF\\s+EXISTS)\\s+)*(${QN})\\s*\\*?\\s*(.*)$`, "is");
const UPDATE_RE = new RegExp(`^UPDATE\\s+(?:ONLY\\s+)?(${QN})\\s*\\*?(?:\\s+(?:AS\\s+)?(?!SET\\b)${ID})?\\s+SET\\s+(.*)$`, "is");
const COLDROP_RE = new RegExp(`^DROP\\s+(?:COLUMN\\s+)?(?:IF\\s+EXISTS\\s+)?(${ID})(?:\\s+(?:RESTRICT|CASCADE))?$`, "i");
const COPY_RE = /^(?:INSERT\s+INTO\b.*\bSELECT\b|CREATE\s+(?:(?:GLOBAL|LOCAL|TEMP|TEMPORARY|UNLOGGED)\s+)*TABLE\b.*\bAS\s*\(?\s*SELECT\b)/is;

// Blank out parenthesised and quoted text (same length) to expose top-level tokens.
function mask(s) {
  let out = "", depth = 0, q = "";
  for (let i = 0; i < s.length; i++) {
    const ch = s[i];
    if (q) { if (ch === q) q = ""; out += " "; continue; }
    if (ch === "'" || ch === '"') { q = ch; out += " "; continue; }
    if (ch === "(") depth++;
    out += depth > 0 ? " " : ch;
    if (ch === ")" && depth > 0) depth--;
  }
  return out;
}

// Split at commas that are outside parentheses and quotes.
function splitTop(s) {
  const m = mask(s), parts = [];
  let from = 0;
  for (let i = 0; i < m.length; i++) {
    if (m[i] === ",") { parts.push(s.slice(from, i)); from = i + 1; }
  }
  parts.push(s.slice(from));
  return parts.map((p) => p.trim()).filter(Boolean);
}

const normName = (n) => n.replace(/\s+/g, "").replace(/"/g, "").toLowerCase().replace(/^public\./, "");
const reEscape = (x) => x.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const mentions = (text, name) => new RegExp(`(?<![\\w$])${reEscape(name)}(?![\\w$])`, "i").test(text);
const key = (t, c) => `${t}.${c}`;

// Parse UPDATE t SET ... into {table, sets: [{cols, expr}], tail}; null if not an UPDATE.
function parseUpdate(s) {
  const m = UPDATE_RE.exec(s);
  if (!m) return null;
  const rest = m[2], idx = mask(rest).search(/\b(?:FROM|WHERE)\b/i);
  const list = idx < 0 ? rest : rest.slice(0, idx);
  const tail = idx < 0 ? "" : rest.slice(idx).replace(/\bWHERE\b.*$/is, "");
  const sets = splitTop(list).map((a) => {
    const e = mask(a).indexOf("=");
    if (e < 0) return { cols: [], expr: a };
    const cols = a.slice(0, e).replace(/["()]/g, "").split(",").map((x) => x.trim().split(".").pop().toLowerCase());
    return { cols, expr: a.slice(e + 1).trim() };
  });
  return { table: normName(m[1]), sets, tail };
}

// True when a statement before index k copies column c of table t somewhere else.
function copies(stmts, k, t, c, blankedAt) {
  const base = t.split(".").pop(), blank = blankedAt.get(key(t, c));
  for (let j = 0; j < k; j++) {
    if (blank !== undefined && blank < j) break; // later copies would read blanked values
    const s = stmts[j], u = parseUpdate(s);
    if (u && u.table === t) {
      if (u.sets.some((a) => !a.cols.includes(c) && mentions(a.expr, c))) return true;
    } else if (u) {
      const txt = u.sets.map((a) => a.expr).join(" ") + " " + u.tail;
      if (mentions(txt, c) && mentions(txt, base)) return true;
    } else if (COPY_RE.test(s) && mentions(s, c) && mentions(s, base)) return true;
  }
  return false;
}

// Classify statement k; returns its reasons (empty when allowed).
function classify(stmts, k, blankedAt) {
  const s = stmts[k], h = s.slice(0, 60);
  // Function/procedure/trigger bodies do not run at migration time.
  if (/^CREATE\s+(?:OR\s+REPLACE\s+)?(?:CONSTRAINT\s+)?(?:FUNCTION|PROCEDURE|TRIGGER)\b/i.test(s)) return [];
  if (/^(?:DO|WITH)\b/i.test(s) || /\bEXECUTE\b/i.test(s)) {
    if (/\bDROP\b|\bTRUNCATE\b|\bDELETE\s+FROM\b/i.test(s)) return [`cannot classify: ${h}`];
    if (/^DO\b/i.test(s)) return [];
  }
  if (/^(?:TRUNCATE\b|DELETE\s+FROM\b)/i.test(s)) return [`statement destroys rows: ${h}`];
  let m = /^DROP\s+(TABLE|SCHEMA|DATABASE|TYPE|MATERIALIZED\s+VIEW|SEQUENCE)\b/i.exec(s);
  if (m) return [`drops ${m[1].toLowerCase()}: ${h}`];
  if (/^DROP\b/i.test(s)) {
    return /^DROP\s+(?:INDEX|VIEW|TRIGGER|FUNCTION|PROCEDURE|POLICY|RULE)\b/i.test(s) ? [] : [`cannot classify: ${h}`];
  }
  if ((m = ALTER_RE.exec(s))) {
    const t = normName(m[1]), out = [];
    for (const act of splitTop(m[2])) {
      if (!/^DROP\b/i.test(act)) continue;
      if (/^DROP\s+(?:CONSTRAINT|NOT\s+NULL|DEFAULT|IDENTITY|EXPRESSION)\b/i.test(act)) continue;
      const cm = COLDROP_RE.exec(act);
      if (!cm) { out.push(`cannot classify: ${act}`); continue; }
      const c = normName(cm[1]);
      if (!copies(stmts, k, t, c, blankedAt)) out.push(`drops column ${c} of ${t} that no earlier statement copies`);
    }
    return out;
  }
  if (/^ALTER\s+TABLE\b/i.test(s) && /\bDROP\b/i.test(s)) return [`cannot classify: ${h}`];
  const u = parseUpdate(s);
  if (u) {
    for (const a of u.sets) {
      if (!/^null$/i.test(a.expr.replace(/[()\s]/g, ""))) continue;
      for (const c of a.cols) if (!blankedAt.has(key(u.table, c))) blankedAt.set(key(u.table, c), k);
    }
  }
  return [];
}

export function unsafeDrops(sql) {
  let stmts;
  try {
    stmts = splitStatements(sql).map((s) => s.replace(/\s+/g, " ").trim());
  } catch {
    return ["cannot classify: <unparseable file>"];
  }
  const reasons = [], blankedAt = new Map();
  stmts.forEach((s, k) => {
    try {
      reasons.push(...classify(stmts, k, blankedAt));
    } catch {
      reasons.push(`cannot classify: ${s.slice(0, 60)}`);
    }
  });
  return reasons;
}
