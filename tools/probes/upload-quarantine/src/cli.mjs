// One process per command, so a kill is a real process kill. usage:
//   node cli.mjs put <file> <user> | recover | snapshot | init
// env: DATABASE_URL, ROOT (volumes), KILL_AT=<step name> (SIGKILL the process at that step), SCANNER=down
import pg from 'pg';
import { Machine, SCHEMA } from './machine.mjs';

const { DATABASE_URL, ROOT, KILL_AT, SCANNER } = process.env;
const db = new pg.Client({ connectionString: DATABASE_URL });
await db.connect();

const hook = async (point) => {
  if (KILL_AT === point) {
    process.kill(process.pid, 'SIGKILL');
    await new Promise(() => {}); // never continue past the kill
  }
};
const m = new Machine({ db, root: ROOT, hook, scannerDown: SCANNER === 'down' });

const [cmd, ...args] = process.argv.slice(2);
let out;
if (cmd === 'init') {
  await db.query(SCHEMA);
  out = { ok: true };
} else if (cmd === 'put') out = await m.put(args[0], args[1]);
else if (cmd === 'recover') {
  out = { recovered: await m.recover() };
  if (out.recovered.some((x) => x.startsWith('failed '))) process.exitCode = 1; // a stuck row is loud, the other rows were still recovered
}
else if (cmd === 'snapshot') out = await m.snapshot();
else throw new Error(`unknown command ${cmd}`);
console.log(JSON.stringify(out));
await db.end();
