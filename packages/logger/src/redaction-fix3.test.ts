import { maskQueryParams, redactValue } from './index';

// Coder tests, lane j fix round 3. They hold what the frozen r2 rows do not reach:
// the free-text fallback (no URL shape) and the structured URL path, each on an input
// the product writes.

const scrubbed = (text: string): string => String(redactValue(text));

describe('fix3: free-text fallback', () => {
  it('does not end a sensitive value at a comma', () => {
    expect(maskQueryParams('boom password=ab,LEAK_F3_COMMA now')).toBe(
      'boom password=[redacted] now',
    );
  });

  it('keeps the text after a masked value', () => {
    expect(scrubbed('password=LEAK_F3_TRAIL and the request failed after 3 retries')).toBe(
      'password=[redacted] and the request failed after 3 retries',
    );
  });

  it('finds a pair inside the value of a non-sensitive pair, in free text', () => {
    expect(scrubbed('job boom next=/cb?token=LEAK_F3_JOB')).not.toContain('LEAK_F3_JOB');
  });
});

describe('fix3: structured URL', () => {
  it('masks a sensitive param in a request url and keeps the rest', () => {
    expect(scrubbed('/healthz?token=LEAK_F3_URL&ok=1')).toBe('/healthz?token=[redacted]&ok=1');
  });

  it('masks a percent-encoded nested url', () => {
    const text = `/login?next=${encodeURIComponent('/cb?token=LEAK_F3_ENC&a=1')}&x=1`;
    const out = scrubbed(text);
    expect(out).not.toContain('LEAK_F3_ENC');
    expect(out).toContain('x=1');
  });

  it('masks a secret three levels deep and stops at the depth bound without throwing', () => {
    const l3 = '/c?token=LEAK_F3_L3';
    const l2 = `/b?n=${encodeURIComponent(l3)}`;
    const l1 = `/a?n=${encodeURIComponent(l2)}`;
    expect(scrubbed(l1)).not.toContain('LEAK_F3_L3');
    let deep = '/z?token=LEAK_F3_DEEP';
    for (let i = 0; i < 8; i++) deep = `/z?n=${encodeURIComponent(deep)}`;
    expect(scrubbed(deep)).not.toContain('LEAK_F3_DEEP');
  });

  it('masks a bare query string with an encoded nested url (the url.query span attribute)', () => {
    const out = scrubbed(`next=${encodeURIComponent('/cb?token=LEAK_F3_BQ')}&ok=1`);
    expect(out).not.toContain('LEAK_F3_BQ');
    expect(out).toContain('ok=1');
  });

  it('masks the password of userinfo and a secret in the fragment', () => {
    const out = scrubbed('https://user:LEAK_F3_UI@h.example/p?a=1#access_token=LEAK_F3_FRAG');
    expect(out).not.toContain('LEAK_F3_UI');
    expect(out).not.toContain('LEAK_F3_FRAG');
  });
});

describe('fix3: Error cause and AggregateError errors', () => {
  type Out = { cause?: { message?: string; password?: string }; errors?: { message?: string }[] };

  it('keeps a non-enumerable cause, scrubbed: the diagnosis stays, the secret goes', () => {
    const err = new Error('outer', {
      cause: Object.assign(new Error('ROOT token=LEAK_F3_CAUSE_MSG'), { password: 'LEAK_F3_CP' }),
    });
    const out = redactValue(err) as Out;
    expect(out.cause?.message).toBe('ROOT token=[redacted]');
    expect(out.cause?.password).toBe('[redacted]');
    expect(JSON.stringify(out)).not.toContain('LEAK_F3_C');
  });

  it('keeps AggregateError errors, scrubbed', () => {
    const out = redactValue(
      new AggregateError([new Error('one password=LEAK_F3_AGG')], 'all failed'),
    ) as Out;
    expect(out.errors?.[0]?.message).toBe('one password=[redacted]');
  });

  it('survives a cause cycle', () => {
    const a = new Error('a');
    const b = new Error('b', { cause: a });
    (a as { cause?: unknown }).cause = b;
    expect(() => redactValue(a)).not.toThrow();
  });
});

describe('fix3: cookies', () => {
  it('masks every pair of a Cookie line and keeps names and what follows the line', () => {
    expect(scrubbed('Cookie: theme=dark; sid=LEAK_F3_C1; a.b=LEAK_F3_C2\nnext line')).toBe(
      'Cookie: theme=[redacted]; sid=[redacted]; a.b=[redacted]\nnext line',
    );
  });

  it('masks a Set-Cookie value and keeps its flags', () => {
    expect(scrubbed('Set-Cookie: sid=LEAK_F3_SC; Path=/; HttpOnly')).toBe(
      'Set-Cookie: sid=[redacted]; Path=[redacted]; HttpOnly',
    );
  });
});

describe('fix3: auth headers mask the whole value', () => {
  it.each([
    ['Basic', 'Authorization: Basic LEAK_F3_BASIC'],
    ['Proxy', 'Proxy-Authorization: Negotiate LEAK_F3_PROXY'],
    [
      'Digest with quoted params',
      'Authorization: Digest username="u", nonce="n", response="LEAK_F3_DIG"',
    ],
    ['SigV4', 'Authorization: AWS4-HMAC-SHA256 Credential=AK/x, Signature=LEAK_F3_V4'],
    ['signature query param', 'X-Amz-Signature=LEAK_F3_SIG'],
  ])('%s', (_name, text) => {
    expect(scrubbed(text)).not.toContain(/LEAK_F3_\w+/.exec(text)?.[0] ?? 'x');
  });

  it('stops at the quote that closes a JSON log line, keeping the following keys', () => {
    const line = '{"msg":"Authorization: Bearer LEAK_F3_JSON","next":"kept"}';
    expect(scrubbed(line)).toBe('{"msg":"Authorization: [redacted]","next":"kept"}');
  });

  it('keeps a Digest inside an escaped JSON string whole', () => {
    const line = '{"m":"Authorization: Digest u=\\"x\\", response=\\"LEAK_F3_ESC\\"","n":1}';
    const out = scrubbed(line);
    expect(out).not.toContain('LEAK_F3_ESC');
    expect(out).toContain('"n":1');
  });
});
