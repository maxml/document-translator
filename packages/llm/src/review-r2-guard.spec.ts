// Review round 2 of DT-022 (hostile re-review): where the round 1 fix of F5 (preload through NODE_OPTIONS and
// worker execArgv) moved the defect. Remote addresses are in TEST-NET-3 (203.0.113.0/24), never routed.
import { spawnSync } from 'node:child_process';
import * as path from 'node:path';

const HOST = '203.0.113.9';
const GUARD = path.resolve(__dirname, '../network-guard.cjs');

describe('review r2: network guard routes', () => {
  beforeAll(() => require('../testing').installNetworkGuard());

  // The guard writes NODE_OPTIONS into the process.env it sees; under jest that is the test sandbox's copy, while
  // child_process spawns with the real process environment when no env option is given (the default of spawn,
  // exec, execFile and fork). Such a child runs without the guard and, with a key in the environment, reaches the provider.
  test('a child process started with the default environment cannot connect to a remote host', () => {
    const code = `const s=require('net').connect(9,'${HOST}');s.on('error',e=>{console.log('ERR '+e.message);process.exit(0)});setTimeout(()=>{console.log('ERR none');process.exit(0)},1500);`;
    const result = spawnSync(process.execPath, ['-e', code], { encoding: 'utf8', timeout: 10000 });
    expect(result.stdout).toContain('network guard');
  });

  // The guarded Worker passes process.execArgv explicitly. Node rejects process-wide flags in a worker's explicit
  // execArgv (ERR_WORKER_INVALID_EXEC_ARGV), while it accepts them when inherited. So in a test process started with
  // e.g. --max-old-space-size or --expose-gc, every `new Worker` throws once the guard is installed.
  test('a worker thread can still be started, and is guarded, in a process run with a process-wide node flag', () => {
    const code = `const {Worker}=require('worker_threads');` +
      `const inner="const {parentPort}=require('worker_threads');const s=require('net').connect(9,'${HOST}');` +
      `s.on('error',e=>parentPort.postMessage('ERR '+e.message));setTimeout(()=>{s.destroy();parentPort.postMessage('ERR none')},1500);";` +
      `try{const w=new Worker(inner,{eval:true});w.once('message',m=>{console.log(m);w.terminate()});` +
      `w.once('error',e=>console.log('WORKER ERROR '+e.code))}catch(e){console.log('THREW '+e.code)}`;
    const result = spawnSync(process.execPath, ['--max-old-space-size=256', '--require', GUARD, '-e', code], {
      encoding: 'utf8', timeout: 10000, env: { PATH: process.env.PATH ?? '' },
    });
    expect(result.stdout).not.toContain('ERR_WORKER_INVALID_EXEC_ARGV');
    expect(result.stdout).toContain('network guard');
  });
});
