import { AuthError } from './auth-error';

export interface LoginRateOptions {
  perAccount: number;
  perAddress: number;
  windowMs: number;
}

type AttemptMap = Map<string, number[]>;

function liveAttempts(map: AttemptMap, key: string, now: number, windowMs: number): number[] {
  const live = (map.get(key) ?? []).filter((time) => time + windowMs > now);
  if (live.length === 0) {
    map.delete(key);
  } else {
    map.set(key, live);
  }
  return live;
}

function sweepExpired(map: AttemptMap, now: number, windowMs: number): void {
  for (const [key, attempts] of map) {
    const live = attempts.filter((time) => time + windowMs > now);
    if (live.length === 0) {
      map.delete(key);
    } else {
      map.set(key, live);
    }
  }
}

export class LoginRateLimiter {
  private readonly accountAttempts: AttemptMap = new Map();
  private readonly addressAttempts: AttemptMap = new Map();
  private readonly options: LoginRateOptions;
  private readonly now: () => Date;

  constructor(options: LoginRateOptions | undefined, now: () => Date) {
    this.options = options ?? { perAccount: 10, perAddress: 50, windowMs: 900000 };
    this.now = now;
  }

  check(accountKey: string, address: string | undefined): void {
    const now = this.now().getTime();
    if (this.accountAttempts.size > 10000) {
      sweepExpired(this.accountAttempts, now, this.options.windowMs);
    }
    if (this.addressAttempts.size > 10000) {
      sweepExpired(this.addressAttempts, now, this.options.windowMs);
    }
    const accountAttempts = liveAttempts(this.accountAttempts, accountKey, now, this.options.windowMs);
    const addressKey = typeof address === 'string' && address.length > 0 ? address : undefined;
    const addressAttempts = addressKey === undefined
      ? []
      : liveAttempts(this.addressAttempts, addressKey, now, this.options.windowMs);
    let retryAfterSeconds = 0;
    if (accountAttempts.length >= this.options.perAccount) {
      const oldest = accountAttempts.reduce((earliest, time) => Math.min(earliest, time), now);
      retryAfterSeconds = Math.max(retryAfterSeconds, Math.max(1, Math.ceil((oldest + this.options.windowMs - now) / 1000)));
    }
    if (addressKey !== undefined && addressAttempts.length >= this.options.perAddress) {
      const oldest = addressAttempts.reduce((earliest, time) => Math.min(earliest, time), now);
      retryAfterSeconds = Math.max(retryAfterSeconds, Math.max(1, Math.ceil((oldest + this.options.windowMs - now) / 1000)));
    }
    if (retryAfterSeconds > 0) {
      throw new AuthError('rate_limited', { retryAfterSeconds });
    }
    this.accountAttempts.set(accountKey, [...accountAttempts, now]);
    if (addressKey !== undefined) {
      this.addressAttempts.set(addressKey, [...addressAttempts, now]);
    }
    if (this.accountAttempts.size > 10000) {
      sweepExpired(this.accountAttempts, now, this.options.windowMs);
    }
    if (this.addressAttempts.size > 10000) {
      sweepExpired(this.addressAttempts, now, this.options.windowMs);
    }
  }
}
