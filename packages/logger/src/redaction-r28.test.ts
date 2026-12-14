import { redactValue } from './index';

// JR2-8 (the same leak class as r1 F3/F4, ruled in scope for fix round 3): a secret that sits
// under a sensitive key inside a string that was escaped more than once (JSON in JSON in
// JSON), and the util.inspect text of an object (`{ token: 'S' }`, `password: "S"`), which
// is what console.error / a Prisma validation message prints. Written before the code.

const scrubbed = (text: string): string => String(redactValue(text));

const escapeN = (json: string, times: number): string => {
  let s = json;
  for (let i = 0; i < times; i++) s = JSON.stringify(s).slice(1, -1);
  return s;
};

describe('JR2-8: JSON escaped more than once', () => {
  it.each([0, 1, 2, 3, 4, 6])('masks a token under %i levels of escaping', (levels) => {
    const text = `{"msg":"x","${'token'}":"LEAK_JR28_JSON","n":1}`;
    const out = scrubbed(escapeN(text, levels));
    expect(out).not.toContain('LEAK_JR28_JSON');
  });

  it('masks a twice-escaped object value whole and keeps the key after it', () => {
    const inner = '{"password":{"a":"LEAK_JR28_OBJ"},"keep":"yes"}';
    const out = scrubbed(`before ${escapeN(inner, 2)} after`);
    expect(out).not.toContain('LEAK_JR28_OBJ');
    expect(out).toContain('before');
    expect(out).toContain('after');
  });
});

describe('JR2-8: util.inspect style text', () => {
  it.each([
    ['single quotes', "{ token: 'LEAK_JR28_Q1', ok: 1 }"],
    ['double quotes', 'password: "LEAK_JR28_Q2"'],
    ['equals and quotes', 'password="LEAK_JR28_Q3" next=1'],
    ['nested object', "{ token: { a: 'LEAK_JR28_Q4', b: [ 'LEAK_JR28_Q5' ] }, ok: 1 }"],
    ['quoted auth header', "{ authorization: 'Bearer LEAK_JR28_Q6' }"],
    ['quoted cookie', "{ cookie: 'sid=LEAK_JR28_Q7; theme=dark' }"],
    ['escaped quote inside', "{ password: 'LEAK_JR28_Q8\\'s tail' }"],
  ])('masks %s', (_name, text) => {
    const secret = /LEAK_JR28_Q\d/.exec(text)?.[0] ?? 'x';
    const out = scrubbed(text);
    expect(out).not.toContain(secret);
    expect(out).not.toMatch(/LEAK_JR28/);
  });

  it('keeps what follows a quoted secret', () => {
    expect(scrubbed("{ token: 'LEAK_JR28_K', ok: 1 }")).toBe("{ token: '[redacted]', ok: 1 }");
  });
});
