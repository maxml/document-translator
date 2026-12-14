import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaClient } from '@prisma/client';
import { uniqueViolation } from '@document-translator/db/errors';
import type { CreateUserInput, User } from '@document-translator/shared-types';
import { databaseUrlFromParts } from '../config';

export class DuplicateUserError extends Error {
  constructor() {
    super('email already exists');
    this.name = 'DuplicateUserError';
  }
}

export interface AppDatabase {
  connect(): Promise<void>;
  disconnect(): Promise<void>;
  ping(): Promise<'ok' | 'down'>;
  listUsers(): Promise<User[]>;
  createUser(input: CreateUserInput): Promise<User>;
}

export interface AuthDatabase {
  findPasswordUserByEmail(email: string): Promise<{ user: User; passwordHash: string } | null>;
  createPasswordUser(input: {
    email: string;
    name?: string;
    passwordHash: string;
  }): Promise<User>;
  createAuthSession(input: {
    tokenHash: string;
    userId: string;
    provider: string;
    expiresAt: Date;
  }): Promise<void>;
  findAuthSessionByTokenHash(
    tokenHash: string,
  ): Promise<{ user: User; provider: string; expiresAt: Date } | null>;
  deleteAuthSessionByTokenHash(tokenHash: string): Promise<void>;
  upsertOAuthUser(input: {
    provider: string;
    providerAccountId: string;
    email: string;
    name?: string;
  }): Promise<User>;
}


class PrismaPostgresDatabase implements AppDatabase, AuthDatabase {
  // Prisma 7 reaches the database through a driver adapter; the URL (with its sslmode) is the
  // validated DATABASE_URL.
  private readonly client = new PrismaClient({
    adapter: new PrismaPg({
      connectionString: process.env.DATABASE_URL || databaseUrlFromParts(process.env),
    }),
  });

  async connect(): Promise<void> {
    await this.client.$connect();
  }

  async disconnect(): Promise<void> {
    await this.client.$disconnect();
  }

  async ping(): Promise<'ok' | 'down'> {
    try {
      await this.client.$queryRaw`SELECT 1`;
      return 'ok';
    } catch {
      return 'down';
    }
  }

  async listUsers(): Promise<User[]> {
    return this.client.user.findMany({ orderBy: { createdAt: 'desc' }, take: 100 });
  }

  async createUser(input: CreateUserInput): Promise<User> {
    try {
      return await this.client.user.create({ data: input });
    } catch (err: unknown) {
      if (isUniqueConstraintError(err)) {
        throw new DuplicateUserError();
      }
      throw err;
    }
  }

  async findPasswordUserByEmail(
    email: string,
  ): Promise<{ user: User; passwordHash: string } | null> {
    const user = await this.client.user.findUnique({ where: { email } });
    if (!user?.passwordHash) return null;
    return { user, passwordHash: user.passwordHash };
  }

  async createPasswordUser(input: {
    email: string;
    name?: string;
    passwordHash: string;
  }): Promise<User> {
    try {
      return await this.client.user.create({
        data: {
          email: input.email,
          name: input.name,
          passwordHash: input.passwordHash,
        },
      });
    } catch (err: unknown) {
      if (!isUniqueConstraintError(err)) {
        throw err;
      }
      // The email already exists. If it belongs to a passwordless account (e.g.
      // one created by the demo `POST /api/users` flow), claim it by setting the
      // password instead of 409-ing — otherwise that email could never register
      // or log in. A genuine re-registration (a real password is already set) is
      // still rejected.
      const existing = await this.client.user.findUnique({ where: { email: input.email } });
      if (!existing || existing.passwordHash) {
        throw new DuplicateUserError();
      }
      // Only claim a genuine orphan — a demo `POST /api/users` user with no
      // linked auth identity. An OAuth-created account (Google sign-in leaves a
      // passwordless User plus an AuthAccount) must NOT be claimable, or a
      // stranger who knows the email could hijack it by registering a password.
      const linkedAccount = await this.client.authAccount.findFirst({
        where: { userId: existing.id },
      });
      if (linkedAccount) {
        throw new DuplicateUserError();
      }
      return this.client.user.update({
        where: { id: existing.id },
        data: {
          passwordHash: input.passwordHash,
          name: existing.name ?? input.name,
        },
      });
    }
  }

  async createAuthSession(input: {
    tokenHash: string;
    userId: string;
    provider: string;
    expiresAt: Date;
  }): Promise<void> {
    await this.client.authSession.create({ data: input });
  }

  async findAuthSessionByTokenHash(
    tokenHash: string,
  ): Promise<{ user: User; provider: string; expiresAt: Date } | null> {
    const session = await this.client.authSession.findUnique({ where: { tokenHash } });
    if (!session) return null;

    const user = await this.client.user.findUnique({ where: { id: session.userId } });
    if (!user) return null;

    return {
      user,
      provider: session.provider,
      expiresAt: session.expiresAt,
    };
  }

  async deleteAuthSessionByTokenHash(tokenHash: string): Promise<void> {
    await this.client.authSession.deleteMany({ where: { tokenHash } });
  }

  async upsertOAuthUser(input: {
    provider: string;
    providerAccountId: string;
    email: string;
    name?: string;
  }): Promise<User> {
    const existingAccount = await this.client.authAccount.findUnique({
      where: {
        provider_providerAccountId: {
          provider: input.provider,
          providerAccountId: input.providerAccountId,
        },
      },
    });
    if (existingAccount) {
      const user = await this.client.user.findUnique({ where: { id: existingAccount.userId } });
      if (user) return user;
    }

    const user = await this.client.user.upsert({
      where: { email: input.email },
      update: { name: input.name },
      create: {
        email: input.email,
        name: input.name,
      },
    });

    await this.client.authAccount.upsert({
      where: {
        provider_providerAccountId: {
          provider: input.provider,
          providerAccountId: input.providerAccountId,
        },
      },
      update: { userId: user.id },
      create: {
        provider: input.provider,
        providerAccountId: input.providerAccountId,
        userId: user.id,
      },
    });

    return user;
  }

}

let database: (AppDatabase & AuthDatabase) | null = null;

export function getDatabase(): AppDatabase & AuthDatabase {
  database ??= new PrismaPostgresDatabase();
  return database;
}

export async function disconnectDatabase(): Promise<void> {
  if (!database) return;
  await database.disconnect();
  database = null;
}

function isUniqueConstraintError(err: unknown): boolean {
  return uniqueViolation(err) !== undefined;
}
