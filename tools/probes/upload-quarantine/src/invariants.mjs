// The properties the state machine must keep, as a pure function over a snapshot.
// snapshot = { uploads: [{ id, user, state, verdict, sha256 }], users: [{ name, blocked }],
//              quarantine: [file names], released: [file names], releasedHashes: { id: sha256 } }
// phase 'any'      : must hold at every instant, so also straight after a kill, before recovery.
// phase 'recovered': must hold once recovery has run (pass allowPending for a scenario that leaves an upload waiting).
export const TERMINAL = new Set(['released', 'rejected', 'abandoned']);

const baseId = (file) => file.replace(/\.(part|tmp)$/, '');

export function check(snapshot, phase, { allowPending = false } = {}) {
  const bad = [];
  const byId = new Map(snapshot.uploads.map((u) => [u.id, u]));
  const blocked = new Set(snapshot.users.filter((u) => u.blocked).map((u) => u.name));
  const q = new Set(snapshot.quarantine.map(baseId));
  const r = new Set(snapshot.released.map(baseId));

  for (const f of [...snapshot.quarantine, ...snapshot.released]) {
    if (!byId.has(baseId(f))) bad.push(`file ${f} has no row`);
  }
  for (const u of snapshot.uploads) {
    const hasBytes = q.has(u.id);
    if (u.state === 'rejected' && !u.verdict) bad.push(`${u.id}: rejected without a stored verdict`);
    if (['quarantined', 'inspecting'].includes(u.state) && !hasBytes) bad.push(`${u.id}: state ${u.state} but the bytes are gone`);
    if (u.state === 'inspected' && u.verdict === 'ok' && !hasBytes && !r.has(u.id)) bad.push(`${u.id}: inspected ok but the bytes are gone`);
    if (u.state === 'releasing' && !hasBytes && !r.has(u.id)) bad.push(`${u.id}: releasing but the bytes are in neither volume`);
    if (u.state === 'inspected' && !u.verdict) bad.push(`${u.id}: inspected without a verdict`);
    if (u.state === 'inspected' && !u.sha256) bad.push(`${u.id}: inspected without a stored hash`);

    if (phase !== 'recovered') continue;
    const pending = !TERMINAL.has(u.state);
    if (pending && !allowPending) bad.push(`${u.id}: not terminal after recovery (${u.state})`);
    if (u.verdict === 'reject_malware') {
      if (u.state !== 'rejected') bad.push(`${u.id}: malicious verdict without a rejection (${u.state})`);
      if (!blocked.has(u.user)) bad.push(`${u.id}: malicious verdict but the sender is not blocked`);
    }
    if (u.state === 'released') {
      if (!r.has(u.id)) bad.push(`${u.id}: released without released bytes`);
      else if (snapshot.releasedHashes[u.id] !== u.sha256) bad.push(`${u.id}: released bytes differ from the inspected hash`);
      if (q.has(u.id)) bad.push(`${u.id}: released but still in quarantine`);
    }
    if (['rejected', 'abandoned'].includes(u.state) && (q.has(u.id) || r.has(u.id))) bad.push(`${u.id}: ${u.state} but bytes remain`);
    if (!pending && snapshot.quarantine.concat(snapshot.released).some((f) => baseId(f) === u.id && /\.(part|tmp)$/.test(f))) bad.push(`${u.id}: leftover partial file`);
  }
  return bad;
}
