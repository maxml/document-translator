describe('runtime error catalogue', () => {
  test('the runtime catalogue holds the five runtime codes', () => {
    const { runtimeErrors } = require('./runtime');
    expect(Object.keys(runtimeErrors).sort()).toEqual([
      'delivery_limit',
      'handler_deadline_exceeded',
      'handler_failed',
      'job_deadline_exceeded',
      'unit_dead',
    ]);
  });

  test('every code has a message and a next step', () => {
    const { runtimeErrors } = require('./runtime');
    const messages = require('./runtime.messages.json');
    expect(Object.keys(messages).sort()).toEqual(Object.keys(runtimeErrors).sort());
    for (const code of Object.keys(runtimeErrors)) {
      const entry = messages[code];
      expect(Object.keys(entry).sort()).toEqual(['message', 'next_step']);
      expect(typeof entry.message).toBe('string');
      expect(entry.message.trim()).not.toBe('');
      expect(typeof entry.next_step).toBe('string');
      expect(entry.next_step.trim()).not.toBe('');
      expect(entry.message).not.toMatch(/[\u2014\n]/);
      expect(entry.next_step).not.toMatch(/[\u2014\n]/);
    }
    expect(Object.keys(messages).sort()).toEqual(Object.keys(runtimeErrors).sort());
  });

  test('every status is an HTTP status', () => {
    const { runtimeErrors } = require('./runtime');
    for (const { status } of Object.values(runtimeErrors)) {
      expect(Number.isInteger(status)).toBe(true);
      expect(status).toBeGreaterThanOrEqual(400);
      expect(status).toBeLessThanOrEqual(599);
    }
  });

  test('no runtime code repeats a queue code', () => {
    const { runtimeErrors } = require('./runtime');
    const { queueErrors } = require('./queue');
    expect(Object.keys(runtimeErrors).some((code) => code in queueErrors)).toBe(false);
  });

  test('the generated catalogue lists the runtime codes', () => {
    const fs = require('node:fs');
    const path = require('node:path');
    const source = fs.readFileSync(path.resolve(__dirname, 'generated/catalogue.ts'), 'utf8');
    expect(source).toContain("id: 'runtime'");
    expect(source).toContain('packages/shared-types/src/errors/runtime.ts');
  });
});
