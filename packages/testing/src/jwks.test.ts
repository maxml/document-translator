import * as crypto from 'node:crypto';
// The default import is the real module object: an `import * as` namespace is a getter-only copy
// under esModuleInterop (the TS 6 default), and jest.spyOn cannot redefine its properties.
import fs from 'node:fs';
import * as net from 'node:net';
import * as os from 'node:os';
import { join } from 'node:path';
import { createLocalJWKSet, createRemoteJWKSet, decodeProtectedHeader, jwtVerify } from 'jose';
import { createJwksIssuer } from './jwks';

// criteria 6 and 7: the fake JWKS issuer. API under test (chosen by the test author,
// see tests-report.md): createJwksIssuer() -> { issuer, jwksUri, kid, jwks(),
// issueToken(claims?, opts?), close() }. opts: { audience, issuer, expiresIn, kid }.

type Issuer = Awaited<ReturnType<typeof createJwksIssuer>>;

const open: Issuer[] = [];
async function make(): Promise<Issuer> {
  const issuer = await createJwksIssuer();
  open.push(issuer);
  return issuer;
}
afterEach(async () => {
  await Promise.all(open.splice(0).map((i) => i.close()));
});

const PRIVATE_FIELDS = ['d', 'p', 'q', 'dp', 'dq', 'qi', 'oth', 'k'];

describe('criterion 6: token verifies against the published JWKS', () => {
  it('a token verifies via the served JWKS document (remote set over HTTP) and the in-memory set', async () => {
    const i = await make();
    const token = await i.issueToken({ sub: 'user-1' }, { audience: 'api' });
    const remote = createRemoteJWKSet(new URL(i.jwksUri));
    const viaHttp = await jwtVerify(token, remote, { issuer: i.issuer, audience: 'api' });
    expect(viaHttp.payload.sub).toBe('user-1');
    const viaMemory = await jwtVerify(token, createLocalJWKSet(i.jwks()), {
      issuer: i.issuer,
      audience: 'api',
    });
    expect(viaMemory.payload.sub).toBe('user-1');
    expect(decodeProtectedHeader(token).kid).toBe(i.kid);
  });

  it('cross-check with node crypto: the signature verifies under the published public key', async () => {
    const i = await make();
    const token = await i.issueToken({ sub: 'u' }, { audience: 'api' });
    const [h, p, s] = token.split('.') as [string, string, string];
    const jwk = i.jwks().keys.find((k) => k.kid === i.kid)!;
    const key = crypto.createPublicKey({
      key: jwk as crypto.JsonWebKeyInput['key'],
      format: 'jwk',
    });
    const alg = decodeProtectedHeader(token).alg;
    const data = Buffer.from(`${h}.${p}`);
    const sig = Buffer.from(s, 'base64url');
    const ok =
      alg === 'ES256'
        ? crypto.verify('sha256', data, { key, dsaEncoding: 'ieee-p1363' }, sig)
        : alg === 'RS256'
          ? crypto.verify('sha256', data, key, sig)
          : (() => {
              throw new Error(`unexpected alg ${alg}`);
            })();
    expect(ok).toBe(true);
  });

  it('rejects a wrong kid', async () => {
    const i = await make();
    const token = await i.issueToken(
      { sub: 'u' },
      { audience: 'api', kid: 'not-the-published-kid' },
    );
    await expect(
      jwtVerify(token, createLocalJWKSet(i.jwks()), { issuer: i.issuer, audience: 'api' }),
    ).rejects.toThrow();
  });

  it('rejects an expired token', async () => {
    const i = await make();
    const token = await i.issueToken({ sub: 'u' }, { audience: 'api', expiresIn: -60 });
    await expect(
      jwtVerify(token, createLocalJWKSet(i.jwks()), { issuer: i.issuer, audience: 'api' }),
    ).rejects.toMatchObject({ code: 'ERR_JWT_EXPIRED' });
  });

  it('rejects a wrong audience and a wrong issuer', async () => {
    const i = await make();
    const token = await i.issueToken({ sub: 'u' }, { audience: 'api' });
    await expect(
      jwtVerify(token, createLocalJWKSet(i.jwks()), { issuer: i.issuer, audience: 'other' }),
    ).rejects.toMatchObject({ code: 'ERR_JWT_CLAIM_VALIDATION_FAILED' });
    await expect(
      jwtVerify(token, createLocalJWKSet(i.jwks()), {
        issuer: 'http://elsewhere.invalid',
        audience: 'api',
      }),
    ).rejects.toMatchObject({ code: 'ERR_JWT_CLAIM_VALIDATION_FAILED' });
  });

  it('a token from instance A is not accepted by the JWKS of instance B', async () => {
    const a = await make();
    const b = await make();
    const token = await a.issueToken({ sub: 'u' }, { audience: 'api' });
    await expect(
      jwtVerify(token, createLocalJWKSet(b.jwks()), { audience: 'api' }),
    ).rejects.toThrow();
  });

  it('two instances have different kids and different key material', async () => {
    const a = await make();
    const b = await make();
    expect(a.kid).not.toBe(b.kid);
    const [ka] = a.jwks().keys;
    const [kb] = b.jwks().keys;
    expect(ka!.kid).not.toBe(kb!.kid);
    expect(JSON.stringify({ ...ka, kid: 0 })).not.toBe(JSON.stringify({ ...kb, kid: 0 }));
  });

  it('the JWKS document, in memory and over HTTP, contains only the public key', async () => {
    const i = await make();
    const served = (await (await fetch(i.jwksUri)).json()) as {
      keys: Array<Record<string, unknown>>;
    };
    for (const doc of [i.jwks(), served]) {
      expect(doc.keys.length).toBeGreaterThanOrEqual(1);
      for (const key of doc.keys) {
        for (const field of PRIVATE_FIELDS) expect(key).not.toHaveProperty(field);
      }
    }
  });

  it('the private key is never written to disk', async () => {
    const spies = (
      ['writeFile', 'writeFileSync', 'appendFile', 'appendFileSync', 'createWriteStream'] as const
    ).map((name) => jest.spyOn(fs, name as never));
    const pSpy = jest.spyOn(fs.promises, 'writeFile');
    const tmpBefore = fs.readdirSync(os.tmpdir()).sort();
    const i = await make();
    await i.issueToken({ sub: 'u' }, { audience: 'api' });
    const calls = spies.reduce((n, s) => n + s.mock.calls.length, 0) + pSpy.mock.calls.length;
    spies.forEach((s) => s.mockRestore());
    pSpy.mockRestore();
    expect(calls).toBe(0);
    const tmpAfter = fs
      .readdirSync(os.tmpdir())
      .filter((n) => !tmpBefore.includes(n) && /key|jwk|pem/i.test(n));
    expect(tmpAfter).toEqual([]);
  });

  it('the issuer object exposes no private key material', async () => {
    const i = await make();
    expect(JSON.stringify(i)).not.toMatch(/PRIVATE KEY/);
    for (const [name, value] of Object.entries(i)) {
      expect([name, value instanceof crypto.KeyObject]).toEqual([name, false]);
      expect(name).not.toMatch(/private|secret/i);
    }
  });

  it('creating and using an issuer does not touch process.env (no runtime trust configuration)', async () => {
    const before = { ...process.env };
    const i = await make();
    await i.issueToken({ sub: 'u' }, { audience: 'api' });
    expect(process.env).toEqual(before);
  });

  it('no private key is committed in the package sources', () => {
    const dir = join(__dirname, '..');
    const walk = (d: string): string[] =>
      fs.readdirSync(d).flatMap((n) => {
        if (n === 'node_modules') return [];
        const p = join(d, n);
        return fs.statSync(p).isDirectory() ? walk(p) : [p];
      });
    const offenders = walk(dir).filter((f) => {
      if (f.endsWith('jwks.test.ts')) return false;
      return /-----BEGIN [A-Z ]*PRIVATE KEY-----/.test(fs.readFileSync(f, 'utf8'));
    });
    expect(offenders).toEqual([]);
  });
});

describe('criterion 7: server binding', () => {
  it('the issuer URL is http on 127.0.0.1 with an ephemeral port', async () => {
    const i = await make();
    const url = new URL(i.jwksUri);
    expect(url.protocol).toBe('http:');
    expect(url.hostname).toBe('127.0.0.1');
    expect(Number(url.port)).toBeGreaterThan(1023);
    expect(new URL(i.issuer).hostname).toBe('127.0.0.1');
  });

  it('is not reachable through a non-loopback interface address', async () => {
    const i = await make();
    const port = Number(new URL(i.jwksUri).port);
    const external = Object.values(os.networkInterfaces())
      .flat()
      .filter((a): a is os.NetworkInterfaceInfo => !!a && a.family === 'IPv4' && !a.internal)
      .map((a) => a.address);
    // Also 127.0.0.2 is loopback-range but not the bound address: a 0.0.0.0 bind answers it.
    const probes = [...external, '127.0.0.2'];
    for (const host of probes) {
      const reachable = await new Promise<boolean>((resolve) => {
        const socket = net.connect({ host, port, timeout: 2000 });
        socket.once('connect', () => (socket.destroy(), resolve(true)));
        socket.once('error', () => resolve(false));
        socket.once('timeout', () => (socket.destroy(), resolve(false)));
      });
      expect([host, reachable]).toEqual([host, false]);
    }
  });

  it('the issuer URL cannot be steered by environment variables', async () => {
    const names = [
      'JWKS_URL',
      'JWKS_HOST',
      'JWKS_PORT',
      'ISSUER_URL',
      'ISSUER',
      'HOST',
      'HOSTNAME',
      'PORT',
    ];
    const saved = Object.fromEntries(names.map((n) => [n, process.env[n]]));
    try {
      for (const n of names)
        process.env[n] = n.endsWith('PORT')
          ? '1'
          : n.includes('URL')
            ? 'http://evil.invalid:9'
            : '0.0.0.0';
      const i = await make();
      const url = new URL(i.jwksUri);
      expect(url.hostname).toBe('127.0.0.1');
      expect(url.port).not.toBe('1');
      expect(new URL(i.issuer).hostname).toBe('127.0.0.1');
    } finally {
      for (const n of names) {
        if (saved[n] === undefined) delete process.env[n];
        else process.env[n] = saved[n];
      }
    }
  });

  it('two instances listen on different ports', async () => {
    const a = await make();
    const b = await make();
    expect(new URL(a.jwksUri).port).not.toBe(new URL(b.jwksUri).port);
  });

  it('close() stops serving', async () => {
    const i = await createJwksIssuer();
    const uri = i.jwksUri;
    await i.close();
    await expect(fetch(uri, { signal: AbortSignal.timeout(3000) })).rejects.toBeDefined();
  });
});
