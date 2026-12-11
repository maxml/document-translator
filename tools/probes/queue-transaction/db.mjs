import pg from 'pg';
import { PgBoss } from 'pg-boss';

export const urls = {
  migrator: process.env.MIGRATOR_URL,
  app: process.env.APP_URL,
  super: process.env.SUPER_URL,
};

export function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export function line(key, value) {
  const rendered = typeof value === 'string' ? value : JSON.stringify(value);
  console.log(`${key}: ${rendered}`);
}

export function newPool(url, max = 4) {
  return new pg.Pool({ connectionString: url, max });
}

export async function newPrisma(url) {
  const { PrismaClient } = await import('./generated/client.ts');
  const { PrismaPg } = await import('@prisma/adapter-pg');
  return new PrismaClient({
    adapter: new PrismaPg({ connectionString: url }),
  });
}

export function newBoss(url, opts = {}) {
  const boss = new PgBoss({
    connectionString: url,
    migrate: false,
    supervise: false,
    schedule: false,
    ...opts,
  });
  boss.on('error', (e) => console.error('boss error: ' + e.message));
  return boss;
}

export { fromPrisma } from 'pg-boss';
