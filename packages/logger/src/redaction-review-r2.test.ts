import { createLogger, maskQueryParams, redactValue } from './index';

// Reviewer tests, lane j code review round 2 (head 6a7160c). Choke point: the shared
// string scrub (`maskQueryParams` / `redactValue`), which the logger's final-line scrub,
// the span attribute scrub and the api error reporter all call. Every row is a secret
// that survives it; the production log line row reads the RAW text the sink received.

function capture() {
  const raw: string[] = [];
  const logger = createLogger({ level: 'trace', name: 'test-service' }, {
    write: (chunk: string) => void raw.push(chunk),
  } as never);
  return { logger, raw: () => raw.join('') };
}

const scrubbed = (text: string): string => String(redactValue(text));

describe('review r2: a sensitive pair inside the value of a non-sensitive pair (RED)', () => {
  // QUERY_PAIR consumes `outer=<value>` in one global match; when `outer` is not
  // sensitive the match is returned unchanged and the regex never looks inside the
  // value again. F4's own documented form (apps/api/.env.example:20) is exactly this:
  // `OTEL_EXPORTER_OTLP_HEADERS=Authorization=Bearer <token>`. The F4 test only used
  // the inner pair alone, so it is green while the documented line leaks whole.
  it.each([
    ['documented env form', 'OTEL_EXPORTER_OTLP_HEADERS=Authorization=Bearer LEAK_JR2_ENV'],
    ['url in a query value (raw request url)', '/login?next=/cb?token=LEAK_JR2_NEXT&x=1'],
    ['redirect uri', 'redirect=https://h.example/cb?access_token=LEAK_JR2_REDIR&a=1'],
  ])('masks the inner secret: %s', (_name, text) => {
    const secret = /LEAK_JR2_\w+/.exec(text)?.[0] ?? '';
    expect(maskQueryParams(text)).not.toContain(secret);
    expect(scrubbed(text)).not.toContain(secret);
  });

  it('the production log line does not carry the documented env form', () => {
    const { logger, raw } = capture();
    logger.info(
      { env: 'OTEL_EXPORTER_OTLP_HEADERS=Authorization=Bearer LEAK_JR2_ENVLINE' },
      'boot',
    );
    expect(raw()).toContain('unregistered message'); // S4: was the literal 'boot'
    expect(raw()).not.toContain('LEAK_JR2_ENVLINE');
  });
});

describe('review r2: what the F4 VALUE terminator set moved (RED)', () => {
  // F4 added `,` to the value terminators (for `a=1,b=2` header lists). Before 6a7160c
  // `password=ab,SECRET` was masked whole; now everything after the comma is written raw.
  it('masks a sensitive value that contains a comma (was masked before F4)', () => {
    expect(scrubbed('/cb?password=ab,LEAK_JR2_COMMA&ok=1')).not.toContain('LEAK_JR2_COMMA');
  });

  // HEADER_PAIR ends the value at `;`: right for nothing on the sensitive list that
  // uses `;` as an inner separator. A Cookie header is `a=1; sid=<session>`.
  it('masks every cookie of a Cookie header line, not only the first', () => {
    expect(scrubbed('Cookie: theme=dark; sid=LEAK_JR2_COOKIE')).not.toContain('LEAK_JR2_COOKIE');
  });

  // "Mask the whole credential (scheme and token)": a credential whose parameters are
  // `k=v` words stops at the first such word, so the signature/response is written raw.
  it.each([
    ['Digest', 'Authorization: Digest username="u", response="LEAK_JR2_DIGEST"'],
    [
      'AWS SigV4',
      'Authorization: AWS4-HMAC-SHA256 Credential=AK/x, SignedHeaders=host, Signature=LEAK_JR2_SIGV4',
    ],
    ['token with an inner =', 'Authorization=Bearer k=LEAK_JR2_INNEREQ'],
  ])('masks the whole %s credential', (_name, text) => {
    const secret = /LEAK_JR2_\w+/.exec(text)?.[0] ?? '';
    expect(scrubbed(text)).not.toContain(secret);
  });
});
