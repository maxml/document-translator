// Local values below are for local development only and are public on purpose.
// They must never be used as real credentials in any deployed environment.
import { defineSlice } from './slice';

const asString = (raw: string): string => raw;

const asPort = (raw: string): number => {
  const port = Number(raw);
  if (raw.trim() === '' || !Number.isInteger(port) || port < 1 || port > 65535) {
    throw new Error(`Invalid port "${raw}": expected an integer from 1 to 65535`);
  }
  return port;
};

export const databaseSlice = defineSlice({
  POSTGRES_DB: {
    comment: 'Name of the PostgreSQL database used by the application',
    parse: asString,
    local: 'document_translator',
  },
  POSTGRES_USER: {
    comment: 'PostgreSQL superuser name used to bootstrap the database',
    parse: asString,
    local: 'postgres',
  },
  POSTGRES_PASSWORD: {
    comment: 'PostgreSQL superuser password used to bootstrap the database',
    parse: asString,
    local: 'local-only-superuser-password',
  },
  MIGRATOR_DB_USER: {
    comment: 'Database role that runs schema migrations',
    parse: asString,
    local: 'migrator',
  },
  MIGRATOR_DB_PASSWORD: {
    comment: 'Password of the database role that runs schema migrations',
    parse: asString,
    local: 'local-only-migrator-password',
  },
  APP_DB_USER: {
    comment: 'Database role used by the running application',
    parse: asString,
    local: 'app',
  },
  APP_DB_PASSWORD: {
    comment: 'Password of the database role used by the running application',
    parse: asString,
    local: 'local-only-app-password',
  },
  DB_HOST: {
    comment: 'Host name of the PostgreSQL server',
    parse: asString,
    local: 'postgres',
  },
  DB_PORT: {
    comment: 'TCP port of the PostgreSQL server (integer from 1 to 65535)',
    parse: asPort,
    local: '5432',
  },
  OPENAI_API_KEY: {
    comment: 'OpenAI provider API key; empty on purpose for local development',
    parse: asString,
    local: '',
  },
});
