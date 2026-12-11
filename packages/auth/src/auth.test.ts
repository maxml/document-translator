import type { User } from '@document-translator/shared-types';
import {
  CustomAuthService,
  type AuthDatabase,
  createStateToken,
  fetchGoogleProfile,
  hashPassword,
  hashToken,
  normalizeEmail,
  verifyPassword,
  verifyStateToken,
} from './custom';
import {
  clearOAuthStateCookie,
  createOAuthStateCookie,
  getBearerToken,
  getOAuthStateVerifier,
} from './index';

const SECRET = 'test-secret-value-long-enough';

function makeUser(overrides: Partial<User> = {}): User {
  return {
    id: 'user-1',
    email: 'user@example.com',
    name: 'Example User',
    createdAt: new Date('2026-01-01T00:00:00.000Z'),
    ...overrides,
  };
}

/** In-memory AuthDatabase whose calls are spied on. */
function makeFakeDatabase(overrides: Partial<AuthDatabase> = {}): jest.Mocked<AuthDatabase> {
  return {
    findPasswordUserByEmail: jest.fn(async () => null),
    createPasswordUser: jest.fn(async () => makeUser()),
    createAuthSession: jest.fn(async () => undefined),
    findAuthSessionByTokenHash: jest.fn(async () => null),
    deleteAuthSessionByTokenHash: jest.fn(async () => undefined),
    upsertOAuthUser: jest.fn(async () => makeUser()),
    ...overrides,
  } as jest.Mocked<AuthDatabase>;
}

beforeEach(() => {
  process.env.AUTH_SECRET = SECRET;
  process.env.GOOGLE_CLIENT_ID = 'client-id';
  process.env.GOOGLE_CLIENT_SECRET = 'client-secret';
  process.env.GOOGLE_REDIRECT_URI = 'https://app.example.com/api/auth/google/callback';
  process.env.CORS_ORIGIN = 'https://app.example.com,http://localhost:3000';
  delete process.env.NODE_ENV;
});

describe('getBearerToken', () => {
  it('extracts the token from a Bearer header', () => {
    expect(getBearerToken('Bearer abc.def')).toBe('abc.def');
  });

  it('reads the first value when given an array', () => {
    expect(getBearerToken(['Bearer xyz', 'Bearer other'])).toBe('xyz');
  });

  it('returns null for missing, non-Bearer, or empty tokens', () => {
    expect(getBearerToken(undefined)).toBeNull();
    expect(getBearerToken('Basic abc')).toBeNull();
    expect(getBearerToken('Bearer    ')).toBeNull();
  });
});

describe('password hashing', () => {
  it('round-trips a password through scrypt', async () => {
    const hash = await hashPassword('s3cr3t-pass');
    expect(hash.startsWith('scrypt$')).toBe(true);
    expect(await verifyPassword('s3cr3t-pass', hash)).toBe(true);
  });

  it('rejects a wrong password and malformed hashes', async () => {
    const hash = await hashPassword('right-pass');
    expect(await verifyPassword('wrong-pass', hash)).toBe(false);
    expect(await verifyPassword('right-pass', 'bcrypt$salt$digest')).toBe(false);
    expect(await verifyPassword('right-pass', 'garbage')).toBe(false);
  });
});

describe('OAuth state token', () => {
  const stateVerifier = 'browser-bound-state-verifier';

  it('round-trips redirectOrigin for an unexpired token', () => {
    const token = createStateToken(
      {
        redirectOrigin: 'https://app.example.com',
        stateVerifierHash: hashToken(stateVerifier),
        expiresAt: Date.now() + 60_000,
      },
      SECRET,
    );
    expect(verifyStateToken(token, SECRET)).toMatchObject({
      redirectOrigin: 'https://app.example.com',
      stateVerifierHash: hashToken(stateVerifier),
    });
  });

  it('rejects a tampered signature', () => {
    const token = createStateToken(
      { stateVerifierHash: hashToken(stateVerifier), expiresAt: Date.now() + 60_000 },
      SECRET,
    );
    const [payload] = token.split('.');
    expect(() => verifyStateToken(`${payload}.deadbeef`, SECRET)).toThrow(/Invalid Google OAuth/);
  });

  it('rejects a token signed with a different secret', () => {
    const token = createStateToken(
      { stateVerifierHash: hashToken(stateVerifier), expiresAt: Date.now() + 60_000 },
      'other-secret',
    );
    expect(() => verifyStateToken(token, SECRET)).toThrow(/Invalid Google OAuth/);
  });

  it('rejects an expired token', () => {
    const token = createStateToken(
      { stateVerifierHash: hashToken(stateVerifier), expiresAt: Date.now() - 1 },
      SECRET,
    );
    expect(() => verifyStateToken(token, SECRET)).toThrow(/expired/);
  });

  it('rejects a structurally malformed token', () => {
    expect(() => verifyStateToken('not-a-token', SECRET)).toThrow(/Invalid Google OAuth/);
  });
});

describe('OAuth state cookie', () => {
  it('round-trips the browser-bound verifier through an HttpOnly cookie', () => {
    const cookie = createOAuthStateCookie('verifier-123');
    expect(cookie).toContain('HttpOnly');
    expect(cookie).toContain('SameSite=Lax');
    expect(getOAuthStateVerifier(cookie)).toBe('verifier-123');
  });

  it('clears the verifier cookie after a successful callback', () => {
    expect(clearOAuthStateCookie()).toContain('Max-Age=0');
  });

  it('treats a malformed encoded verifier as missing', () => {
    expect(getOAuthStateVerifier('oauth_state_verifier=%E0%A4%A')).toBeNull();
  });
});

describe('hashToken / normalizeEmail', () => {
  it('hashes deterministically', () => {
    expect(hashToken('abc')).toBe(hashToken('abc'));
    expect(hashToken('abc')).not.toBe(hashToken('abd'));
  });

  it('lowercases and trims emails', () => {
    expect(normalizeEmail('  USER@Example.COM ')).toBe('user@example.com');
  });
});

describe('fetchGoogleProfile', () => {
  it('exchanges the code and returns the profile', async () => {
    const fetchMock = jest
      .fn()
      .mockResolvedValueOnce(jsonResponse({ access_token: 'at-1' }))
      .mockResolvedValueOnce(
        jsonResponse({
          sub: 'google-123',
          email: 'g@example.com',
          email_verified: true,
          name: 'G',
        }),
      );
    global.fetch = fetchMock as unknown as typeof fetch;

    await expect(fetchGoogleProfile('code-1')).resolves.toEqual({
      sub: 'google-123',
      email: 'g@example.com',
      name: 'G',
    });
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it('throws when token exchange fails', async () => {
    global.fetch = jest.fn().mockResolvedValue(jsonResponse({}, false)) as unknown as typeof fetch;
    await expect(fetchGoogleProfile('code-1')).rejects.toThrow(/token exchange failed/);
  });

  it('throws when the profile is missing identity fields', async () => {
    global.fetch = jest
      .fn()
      .mockResolvedValueOnce(jsonResponse({ access_token: 'at-1' }))
      .mockResolvedValueOnce(jsonResponse({ email: 'g@example.com' })) as unknown as typeof fetch;
    await expect(fetchGoogleProfile('code-1')).rejects.toThrow(/missing required identity fields/);
  });

  it('rejects an unverified Google email', async () => {
    global.fetch = jest
      .fn()
      .mockResolvedValueOnce(jsonResponse({ access_token: 'at-1' }))
      .mockResolvedValueOnce(
        jsonResponse({ sub: 'google-123', email: 'g@example.com', email_verified: false }),
      ) as unknown as typeof fetch;
    await expect(fetchGoogleProfile('code-1')).rejects.toThrow(/email is not verified/);
  });
});

describe('CustomAuthService.completeGoogleOAuth (account linking)', () => {
  const stateVerifier = 'browser-bound-state-verifier';

  function validState(redirectOrigin?: string): string {
    return createStateToken(
      {
        redirectOrigin,
        stateVerifierHash: hashToken(stateVerifier),
        expiresAt: Date.now() + 60_000,
      },
      SECRET,
    );
  }

  function mockGoogleProfile(profile: { sub: string; email: string; name?: string }): void {
    global.fetch = jest
      .fn()
      .mockResolvedValueOnce(jsonResponse({ access_token: 'at-1' }))
      .mockResolvedValueOnce(
        jsonResponse({ ...profile, email_verified: true }),
      ) as unknown as typeof fetch;
  }

  it('links the Google identity by normalized email and issues a session', async () => {
    const db = makeFakeDatabase({ upsertOAuthUser: jest.fn(async () => makeUser({ id: 'u-9' })) });
    const service = new CustomAuthService(db);
    mockGoogleProfile({ sub: 'google-xyz', email: '  Linked@Example.COM ', name: 'Linked' });

    const session = await service.completeGoogleOAuth({
      code: 'code-1',
      state: validState('https://app.example.com'),
      stateVerifier,
    });

    expect(db.upsertOAuthUser).toHaveBeenCalledWith({
      provider: 'google',
      providerAccountId: 'google-xyz',
      email: 'linked@example.com',
      name: 'Linked',
    });
    expect(db.createAuthSession).toHaveBeenCalledTimes(1);
    expect(session.token).toEqual(expect.any(String));
    expect(session.user).toMatchObject({ id: 'u-9', provider: 'google' });
    expect(session.redirectOrigin).toBe('https://app.example.com');
  });

  it('rejects an invalid state before contacting Google', async () => {
    const db = makeFakeDatabase();
    const fetchMock = jest.fn();
    global.fetch = fetchMock as unknown as typeof fetch;
    const service = new CustomAuthService(db);

    await expect(
      service.completeGoogleOAuth({
        code: 'code-1',
        state: 'tampered.sig',
        stateVerifier,
      }),
    ).rejects.toThrow(/Invalid Google OAuth/);
    expect(fetchMock).not.toHaveBeenCalled();
    expect(db.upsertOAuthUser).not.toHaveBeenCalled();
  });

  it('rejects a state verifier from a different browser', async () => {
    const db = makeFakeDatabase();
    const fetchMock = jest.fn();
    global.fetch = fetchMock as unknown as typeof fetch;
    const service = new CustomAuthService(db);

    await expect(
      service.completeGoogleOAuth({
        code: 'code-1',
        state: validState(),
        stateVerifier: 'different-browser',
      }),
    ).rejects.toThrow(/state verifier/);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('does not create a session when the profile lookup fails', async () => {
    const db = makeFakeDatabase();
    global.fetch = jest.fn().mockResolvedValue(jsonResponse({}, false)) as unknown as typeof fetch;
    const service = new CustomAuthService(db);

    await expect(
      service.completeGoogleOAuth({ code: 'bad-code', state: validState(), stateVerifier }),
    ).rejects.toThrow(/token exchange failed/);
    expect(db.upsertOAuthUser).not.toHaveBeenCalled();
    expect(db.createAuthSession).not.toHaveBeenCalled();
  });
});

describe('CustomAuthService redirect origin policy', () => {
  it('accepts an explicitly allowed origin and returns a browser verifier', async () => {
    const service = new CustomAuthService(makeFakeDatabase());
    const result = await service.createGoogleAuthorizationUrl({
      redirectOrigin: 'https://app.example.com',
    });
    expect(result.authorizationUrl).toContain('accounts.google.com');
    expect(result.stateVerifier).toEqual(expect.any(String));
  });

  it('rejects an arbitrary or path-bearing redirect origin', async () => {
    const service = new CustomAuthService(makeFakeDatabase());
    await expect(
      service.createGoogleAuthorizationUrl({ redirectOrigin: 'https://attacker.example' }),
    ).rejects.toThrow(/Unapproved/);
    await expect(
      service.createGoogleAuthorizationUrl({ redirectOrigin: 'https://app.example.com/callback' }),
    ).rejects.toThrow(/without a path/);
  });
});

describe('CustomAuthService.verifyToken', () => {
  it('returns the user for a live session', async () => {
    const db = makeFakeDatabase({
      findAuthSessionByTokenHash: jest.fn(async () => ({
        user: makeUser(),
        provider: 'custom',
        expiresAt: new Date(Date.now() + 60_000),
      })),
    });
    const user = await new CustomAuthService(db).verifyToken('live-token');
    expect(user).toMatchObject({ id: 'user-1', provider: 'custom' });
    expect(db.findAuthSessionByTokenHash).toHaveBeenCalledWith(hashToken('live-token'));
  });

  it('returns null for an expired session', async () => {
    const db = makeFakeDatabase({
      findAuthSessionByTokenHash: jest.fn(async () => ({
        user: makeUser(),
        provider: 'custom',
        expiresAt: new Date(Date.now() - 1),
      })),
    });
    expect(await new CustomAuthService(db).verifyToken('stale')).toBeNull();
  });
});

function jsonResponse(body: unknown, ok = true): { ok: boolean; json: () => Promise<unknown> } {
  return { ok, json: async () => body };
}
