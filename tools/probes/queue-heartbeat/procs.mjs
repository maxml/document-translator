import { spawn } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { createInterface } from 'node:readline';

function readIdentity(pid) {
  try {
    const text = readFileSync(`/proc/${pid}/stat`, 'utf8');
    const close = text.lastIndexOf(')');
    if (close < 0) return null;
    const fields = text.slice(close + 1).trim().split(/\s+/);
    if (fields.length <= 19) return null;
    return { state: fields[0], startTicks: fields[19] };
  } catch {
    return null;
  }
}

export class Proc {
  constructor(file, args = [], env = {}) {
    this.child = spawn(process.execPath, [file, ...args], {
      env: { ...process.env, ...env },
      stdio: ['pipe', 'pipe', 'inherit'],
    });
    this.pid = this.child.pid;
    const identity = readIdentity(this.pid);
    this.startTicks = identity?.startTicks ?? null;
    this.events = [];
    this.waiters = new Set();
    this.exited = new Promise((resolve) => {
      this.child.once('exit', (code, signal) => resolve({ code, signal }));
    });
    const lines = createInterface({ input: this.child.stdout, crlfDelay: Infinity });
    lines.on('line', (text) => {
      let event;
      try {
        event = JSON.parse(text);
      } catch {
        return;
      }
      this.events.push(event);
      for (const waiter of this.waiters) {
        try {
          if (!waiter.predicate(event)) continue;
          this.waiters.delete(waiter);
          clearTimeout(waiter.timer);
          waiter.resolve(event);
        } catch (error) {
          this.waiters.delete(waiter);
          clearTimeout(waiter.timer);
          waiter.reject(error);
        }
      }
    });
  }

  async waitFor(predicate, timeoutMs = 60000) {
    for (const event of this.events) {
      if (predicate(event)) return event;
    }
    return new Promise((resolve, reject) => {
      const waiter = { predicate, resolve, reject, timer: null };
      this.waiters.add(waiter);
      waiter.timer = setTimeout(() => {
        this.waiters.delete(waiter);
        reject(new Error('timeout waiting for event'));
      }, timeoutMs);
    });
  }

  send(text) {
    this.child.stdin.write(text + '\n');
  }

  state() {
    return readIdentity(this.pid)?.state ?? 'gone';
  }

  signal(sig) {
    const identity = readIdentity(this.pid);
    if (!identity || identity.startTicks !== this.startTicks || identity.state === 'Z') {
      throw new Error('recorded process mismatch');
    }
    process.kill(this.pid, sig);
  }

  async stop() {
    const identity = readIdentity(this.pid);
    if (!identity || identity.startTicks !== this.startTicks) return;
    if (identity.state !== 'Z') {
      try {
        this.signal('SIGCONT');
        this.signal('SIGKILL');
      } catch (error) {
        if (String(error?.message).includes('recorded process mismatch')) return;
        throw error;
      }
    }
    await this.exited;
  }
}
