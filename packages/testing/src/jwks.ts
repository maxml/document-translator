import { generateKeyPairSync, randomBytes } from 'node:crypto';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { SignJWT, type JSONWebKeySet } from 'jose';
import { assertTestRuntime } from './guard';

assertTestRuntime();

// A fake token issuer for tests (spec criteria 6 and 7). Properties that keep it harmless:
//  - the private key is generated per instance, lives only in this closure and is never
//    written, exported or returned;
//  - the HTTP server binds 127.0.0.1 on an ephemeral port; nothing in the environment can
//    steer the address, and nothing here writes an environment variable or app config, so no
//    running service can be made to trust it by this package;
//  - the JWKS document carries only the public key.

export type PublicJwks = JSONWebKeySet;

export interface IssueTokenOptions {
  audience?: string;
  issuer?: string;
  /** Lifetime in seconds from now; negative gives an already expired token. Default 300. */
  expiresIn?: number;
  /** Override the `kid` header (a token that the published JWKS cannot verify). */
  kid?: string;
}

export interface JwksIssuer {
  issuer: string;
  jwksUri: string;
  kid: string;
  jwks(): PublicJwks;
  issueToken(claims?: Record<string, unknown>, options?: IssueTokenOptions): Promise<string>;
  close(): Promise<void>;
}

const ALG = 'ES256';
const JWKS_PATH = '/.well-known/jwks.json';

export async function createJwksIssuer(): Promise<JwksIssuer> {
  const { publicKey, privateKey } = generateKeyPairSync('ec', { namedCurve: 'P-256' });
  const kid = randomBytes(12).toString('hex');
  // Export the PUBLIC key only; the private KeyObject never leaves this scope.
  const publicJwk = publicKey.export({ format: 'jwk' });
  const document: PublicJwks = {
    keys: [
      { kty: 'EC', crv: publicJwk.crv, x: publicJwk.x, y: publicJwk.y, kid, alg: ALG, use: 'sig' },
    ],
  };

  const server: Server = createServer((request, response) => {
    if (request.method === 'GET' && request.url === JWKS_PATH) {
      response.writeHead(200, { 'content-type': 'application/json' });
      response.end(JSON.stringify(document));
      return;
    }
    response.writeHead(404);
    response.end();
  });
  await new Promise<void>((resolve, reject) => {
    server.once('error', reject);
    // Loopback only, ephemeral port: never 0.0.0.0, never configurable.
    server.listen(0, '127.0.0.1', () => resolve());
  });
  const { port } = server.address() as AddressInfo;
  const issuer = `http://127.0.0.1:${port}`;

  return {
    issuer,
    jwksUri: `${issuer}${JWKS_PATH}`,
    kid,
    jwks: () => structuredClone(document),
    async issueToken(claims = {}, options = {}) {
      const now = Math.floor(Date.now() / 1000);
      const token = new SignJWT({ ...claims })
        .setProtectedHeader({ alg: ALG, kid: options.kid ?? kid })
        .setIssuer(options.issuer ?? issuer)
        .setIssuedAt(now)
        .setExpirationTime(now + (options.expiresIn ?? 300));
      if (options.audience !== undefined) token.setAudience(options.audience);
      return token.sign(privateKey);
    },
    close: () =>
      new Promise<void>((resolve) => {
        server.close(() => resolve());
        server.closeAllConnections();
      }),
  };
}
