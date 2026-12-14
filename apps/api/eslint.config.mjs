import globals from 'globals';
import baseConfig from '../../eslint.config.mjs';

const prismaImportRestriction = {
  name: '@prisma/client',
  message: 'Import Prisma only from the AppDatabase facade in apps/api/src/db.',
};
const prismaSubpathRestriction = {
  group: ['@prisma/client/*'],
  message: 'Import Prisma only from the AppDatabase facade in apps/api/src/db.',
};

const pinoImportRestriction = {
  name: 'pino',
  message: 'Create loggers with createLogger()/buildLoggerOptions() from the logger package.',
};
const pinoSubpathRestriction = {
  group: ['pino/*'],
  message: 'Create loggers with createLogger()/buildLoggerOptions() from the logger package.',
};

export default [
  ...baseConfig,
  { ignores: ['dist', 'coverage', 'node_modules'] },
  { languageOptions: { globals: { ...globals.node, ...globals.jest } } },
  {
    files: ['src/**/*.ts'],
    rules: {
      'no-restricted-imports': [
        'error',
        {
          paths: [prismaImportRestriction, pinoImportRestriction],
          patterns: [prismaSubpathRestriction, pinoSubpathRestriction],
        },
      ],
    },
  },
  {
    // The facades may import their own driver, but never a raw pino.
    files: ['src/db/**/*.ts'],
    rules: {
      'no-restricted-imports': [
        'error',
        { paths: [pinoImportRestriction], patterns: [pinoSubpathRestriction] },
      ],
    },
  },
];
