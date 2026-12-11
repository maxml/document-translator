import { randomBytes, scrypt as scryptCallback, timingSafeEqual } from 'node:crypto';

const KEY_LENGTH = 64;
const MAXMEM = 128 * 1024 * 1024;

function deriveKey(password: string, salt: Buffer, N: number, r: number, p: number): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    scryptCallback(password, salt, KEY_LENGTH, { N, r, p, maxmem: MAXMEM }, (error, key) => {
      if (error) {
        reject(error);
      } else {
        resolve(key);
      }
    });
  });
}

function decodeBase64Url(value: string): Buffer | null {
  if (!/^[A-Za-z0-9_-]+$/.test(value)) {
    return null;
  }
  const decoded = Buffer.from(value, 'base64url');
  return decoded.toString('base64url') === value ? decoded : null;
}

export interface PasswordHasher {
  hash(password: string): Promise<string>;
  verify(password: string, hash: string): Promise<boolean>;
}

export const defaultPasswordHasher: PasswordHasher = {
  async hash(password: string): Promise<string> {
    const salt = randomBytes(16);
    const key = await deriveKey(password, salt, 32768, 8, 1);
    return `scrypt$32768$8$1$${salt.toString('base64url')}$${key.toString('base64url')}`;
  },
  async verify(password: string, hash: string): Promise<boolean> {
    if (typeof hash !== 'string') {
      return false;
    }
    const parts = hash.split('$');
    if (parts.length !== 6 || parts[0] !== 'scrypt') {
      return false;
    }
    const [, nText, rText, pText, saltText, keyText] = parts;
    if (nText === undefined || rText === undefined || pText === undefined || saltText === undefined || keyText === undefined) {
      return false;
    }
    const N = Number(nText);
    const r = Number(rText);
    const p = Number(pText);
    if (String(N) !== nText || N < 2 ** 14 || N > 2 ** 20 || (N & (N - 1)) !== 0 || !Number.isInteger(r) || r < 1 || r > 16 || !Number.isInteger(p) || p < 1 || p > 4) {
      return false;
    }
    const salt = decodeBase64Url(saltText);
    const expected = decodeBase64Url(keyText);
    if (salt === null || salt.length !== 16 || expected === null || expected.length !== KEY_LENGTH) {
      return false;
    }
    try {
      const actual = await deriveKey(password, salt, N, r, p);
      return timingSafeEqual(actual, expected);
    } catch {
      return false;
    }
  },
};
