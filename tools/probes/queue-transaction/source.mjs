import fs from 'node:fs';
import path from 'node:path';

// Local printer with the same "key: value" format as the probe helper.
function out(key, value) {
  console.log(key + ': ' + value);
}

function die(message) {
  console.error(message);
  process.exit(1);
}

const sourceName = 'node_modules/pg-boss/dist/plans.js';
const pkg = JSON.parse(fs.readFileSync(path.join('node_modules', 'pg-boss', 'package.json'), 'utf8'));
const lines = fs.readFileSync(path.join('node_modules', 'pg-boss', 'dist', 'plans.js'), 'utf8').split(/\r?\n/);

function extract(name) {
  const start = lines.findIndex((text) => text.startsWith('function ' + name + '('));
  if (start < 0) die('function not found: ' + name);
  const offset = lines.slice(start + 1).indexOf('}');
  if (offset < 0) die('end of function not found: ' + name);
  const end = start + 1 + offset;
  return { first: start + 1, last: end + 1, rows: lines.slice(start, end + 1) };
}

out('library', 'pg-boss ' + pkg.version);
out('read on', new Date().toISOString().slice(0, 10));
out('source file', sourceName);

const found = {};
for (const name of ['completeJobsUpdate', 'attemptFence']) {
  const fn = extract(name);
  found[name] = fn.rows.join('\n');
  out('function ' + name, 'lines ' + fn.first + ' to ' + fn.last);
  fn.rows.forEach((text, i) => console.log('  ' + (fn.first + i) + ': ' + text));
}

const yesNo = (flag) => (flag ? 'yes' : 'no');
const complete = found.completeJobsUpdate;
const fence = found.attemptFence;
out('attempt form adds a retry_count filter', yesNo(fence.includes('retry_count') && complete.includes('attemptFence(')));
out('bare id form filters on the active state only', yesNo(complete.includes("state = '${JOB_STATES.active}'") && !complete.includes('retry_count')));
