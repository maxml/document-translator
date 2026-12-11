// Stale-worker probe driver.
// Usage: node probe.mjs full
//        node probe.mjs parts
// full: runs the scenarios with the fence on and with the fence off.
// parts: runs the prelude and then each row of the part table.
import { urls, line, newPool, newBoss } from './db.mjs';
import { FULL, NONE, ROWS, colour, describeParts, tally } from './parts.mjs';
import { runPrelude, runRow } from './scenarios.mjs';

const mode = process.argv[2];
if (mode !== 'full' && mode !== 'parts') {
  console.error('usage: node probe.mjs full|parts');
  process.exit(2);
}

async function runFull(ctx) {
  console.log('### fence on (check=on lock=on count=on)');
  const on = await runRow('full', FULL, ctx);
  line('fence on', tally(on.assertions));
  console.log('### fence off (check=off lock=off count=off)');
  const off = await runRow('none', NONE, ctx);
  line('fence off', tally(off.assertions));
  const onColour = colour(on.assertions);
  const offColour = colour(off.assertions);
  const ok = onColour === 'green' && offColour === 'red';
  line(
    'verdict',
    ok
      ? 'fence on is green and fence off is red'
      : 'UNEXPECTED: fence on ' + onColour + ', fence off ' + offColour,
  );
  return ok ? 0 : 1;
}

async function runParts(ctx) {
  console.log('### prelude: second situation, the attempt form of complete and no other check');
  const pre = await runPrelude(ctx);
  const preTally = tally(pre.assertions);
  line('prelude', preTally);

  const results = [];
  for (const row of ROWS) {
    console.log(`### row ${row.id}: ${row.label} (${describeParts(row.parts)})`);
    const r = await runRow(row.id.toLowerCase(), row.parts, ctx);
    results.push({ row, ...tally(r.assertions), colour: colour(r.assertions) });
  }

  console.log('### the five rows');
  for (const x of results) {
    const { row, pass, red, colour: c } = x;
    const verdict = c === row.expected ? 'as expected' : 'DIFFERENT FROM EXPECTED';
    const tag = row.tag ? ' (' + row.tag + ')' : '';
    console.log(
      `row ${row.id}: ${row.label} | ${describeParts(row.parts)} | ${pass} pass, ${red} red | ${c}${tag} | expected ${row.expected} | ${verdict}`,
    );
  }
  line('rows with at least one red assertion', results.filter((x) => x.red > 0).length);
  line('rows green', results.filter((x) => x.colour === 'green').length);

  // A red assertion in the prelude means the library predicate was not observed as expected.
  return preTally.red > 0 ? 1 : 0;
}

let code = 1;
const admin = newPool(urls.migrator);
const supervisor = newBoss(urls.migrator, {
  supervise: true,
  superviseIntervalSeconds: 1,
  monitorIntervalSeconds: 1,
});

try {
  await supervisor.start();
  const ctx = { supervisor, admin };
  code = mode === 'full' ? await runFull(ctx) : await runParts(ctx);
} catch (err) {
  console.error('probe failed with an exception:', err);
  code = 1;
} finally {
  try {
    await supervisor.stop({ graceful: false, wait: true });
  } catch (err) {
    console.error('supervisor stop failed:', err);
    code = 1;
  }
  try {
    await admin.end();
  } catch (err) {
    console.error('pool end failed:', err);
    code = 1;
  }
}

process.exit(code);
