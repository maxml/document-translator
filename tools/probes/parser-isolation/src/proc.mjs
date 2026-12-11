// Process identity by pid together with start time, and the reap rule built on it.
// The start time is field 22 of /proc/<pid>/stat (clock ticks since boot). A pid alone is not an identity:
// once a process ends the kernel may give its pid to an unrelated process.
import { readFileSync } from 'node:fs';

// The command name in field 2 is in brackets and may hold spaces and brackets, so split after the last ")".
export function parseStat(text) {
  const rest = text.slice(text.lastIndexOf(')') + 2).split(' ');
  return { state: rest[0], startTime: rest[19] };
}

// Returns { state, startTime } or null when no process has this pid.
export function readProc(pid, read = (p) => readFileSync(p, 'utf8')) {
  try {
    return parseStat(read(`/proc/${pid}/stat`));
  } catch (e) {
    if (e.code === 'ENOENT' || e.code === 'ESRCH') return null;
    throw e;
  }
}

export const isLive = (p) => p !== null && p.state !== 'Z' && p.state !== 'X';

// Kills the process recorded as { pid, startTime } and nothing else.
// Returns 'gone' (no live process has that pid), 'killed', or 'left-alone' (the pid now belongs to a process with another start time).
export function reap(record, deps = {}) {
  const read = deps.readProc ?? readProc;
  const kill = deps.kill ?? ((pid) => process.kill(pid, 'SIGKILL'));
  const now = read(record.pid);
  if (!isLive(now)) return 'gone';
  if (now.startTime !== String(record.startTime)) return 'left-alone';
  kill(record.pid);
  return 'killed';
}
