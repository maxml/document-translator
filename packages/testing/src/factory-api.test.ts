import { createIsolatedPostgres } from './postgres';

// invariant B (4.B): no API takes a caller-chosen resource name. Names come from the
// factory only; the factories accept no argument.

describe('invariant B: factories take no caller input', () => {
  it('createIsolatedPostgres declares zero parameters', () => {
    expect(createIsolatedPostgres.length).toBe(0);
  });
});
