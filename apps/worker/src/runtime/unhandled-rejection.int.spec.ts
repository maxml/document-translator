import { spawn } from 'node:child_process';
import path from 'node:path';
import { REPO_ROOT } from './test/worker-helpers';

const TIMEOUT = 60_000;

interface Outcome { code: number | null; signal: NodeJS.Signals | null; stdout: string; stderr: string }

function runChild(marker: string): Promise<Outcome> {
  return new Promise((resolve, reject) => {
    const child = spawn(
      process.execPath,
      [
        '-r', '@swc-node/register',
        '-r', path.join(__dirname, 'test', 'src-resolve.cjs'),
        path.join(__dirname, 'test', 'rejection-child.ts'),
      ],
      {
        cwd: REPO_ROOT,
        stdio: ['ignore', 'pipe', 'pipe'],
        env: {
          PATH: process.env.PATH ?? '',
          NODE_OPTIONS: '',
          SWC_NODE_PROJECT: path.join(REPO_ROOT, 'apps', 'worker', 'tsconfig.json'),
          REJECTION_MARKER: marker,
        },
      },
    );
    let stdout = '';
    let stderr = '';
    child.stdout?.setEncoding('utf8');
    child.stderr?.setEncoding('utf8');
    child.stdout?.on('data', (chunk: string) => { stdout += chunk; });
    child.stderr?.on('data', (chunk: string) => { stderr += chunk; });
    const timer = setTimeout(() => { child.kill('SIGKILL'); }, 40_000);
    child.on('error', reject);
    child.on('close', (code, signal) => {
      clearTimeout(timer);
      resolve({ code, signal, stdout, stderr });
    });
  });
}

describe('an unhandled rejection in the worker process', () => {
  test('crashes the process with the reason on stderr', async () => {
    const marker = 'worker-unhandled-rejection-' + Date.now();
    const out = await runChild(marker);
    expect(out.stdout).not.toContain('STILL_ALIVE');
    expect(out.signal).toBeNull();
    expect(out.code).not.toBe(0);
    // The reason of the crash is what an operator needs: the message must reach the log, not only its type.
    expect(out.stderr).toContain(marker);
  }, TIMEOUT);
});
