/* eslint-disable @typescript-eslint/no-explicit-any, @typescript-eslint/no-require-imports */
import { format } from 'node:util';

// Reviewer tests, lane j code review round 1 (head 310a2cd). Both RED on that head.

describe('review r1: one service identity for every signal of the api (spec section 4, AC6)', () => {
  // index.ts builds the logger with the literal `{ name: 'document-translator-api' }` (name
  // wins over SERVICE_NAME in resolveServiceName), while instrument.ts/server.ts stamp
  // spans and metrics with service-name.ts (SERVICE_NAME wins over the literal). With
  // the deploy plane's SERVICE_NAME set, logs and traces name different services, so a
  // log line and its trace no longer share `service`. Observed live in review r1:
  // SERVICE_NAME=svc-live -> log `service` "document-translator-api", OTLP `service.name`
  // "svc-live". This reads the line the production entry point actually writes.
  const saved = { ...process.env };
  afterEach(() => {
    process.env = { ...saved };
    jest.restoreAllMocks();
  });

  it('the entry point logs under the same name its spans and metrics use', async () => {
    process.env = { ...saved, SERVICE_NAME: 'svc-from-deploy-plane' };
    delete process.env.OTEL_EXPORTER_OTLP_ENDPOINT;
    const lines: string[] = [];
    jest.spyOn(process, 'exit').mockImplementation((() => undefined) as never);
    let spanName = '';
    jest.isolateModules(() => {
      jest.doMock('@document-translator/logger', () => {
        const actual = jest.requireActual('@document-translator/logger');
        return {
          ...actual,
          createLogger: (opts: any) =>
            actual.createLogger(opts, { write: (c: string) => void lines.push(c) }),
        };
      });
      jest.doMock('../error-reporter', () => ({ reportError: jest.fn() }));
      jest.doMock('../config', () => ({
        loadConfig: () => {
          throw new Error('stop after logger construction');
        },
      }));
      spanName = require('../service-name').SERVICE_NAME;
      require('../index');
    });
    await new Promise((r) => setTimeout(r, 50));
    const fatal = lines.map((l) => JSON.parse(l)).find((l) => l.msg === 'fatal bootstrap error');
    expect(fatal).toBeDefined();
    expect(spanName).toBe('svc-from-deploy-plane');
    expect(fatal.service).toBe(spanName);
  });
});

describe('review r1: the api error reporter is a log write path (spec section 1/3, "any API process")', () => {
  // ConsoleReporter (error-reporter/index.ts) is the default ErrorReporter and runs for
  // every non-HttpException a handler throws (ReportingExceptionFilter) and for the
  // bootstrap crash (index.ts). It prints with console.error, i.e. util.inspect of the
  // raw error: own properties (`err.config.headers.Authorization`, `err.token`) and the
  // message reach stderr with no scrub. The text below is what console.error writes.
  it('a reported error carries no sensitive value to stderr', () => {
    const { reportError } = jest.requireActual('../error-reporter');
    const written: string[] = [];
    jest.spyOn(console, 'error').mockImplementation((...args: unknown[]) => {
      written.push(format(...args));
    });
    const err = Object.assign(new Error('GET /cb?token=LEAK_REPORTER_QUERY failed'), {
      config: { headers: { Authorization: 'Bearer LEAK_REPORTER_HEADER' } },
      token: 'LEAK_REPORTER_TOKEN',
    });
    reportError(err, { phase: 'request' });
    const text = written.join('\n');
    expect(text).toContain('[error-reporter]');
    expect(text).not.toContain('LEAK_REPORTER_QUERY');
    expect(text).not.toContain('LEAK_REPORTER_HEADER');
    expect(text).not.toContain('LEAK_REPORTER_TOKEN');
  });
});
