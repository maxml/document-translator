import { called } from './probe-variants';

describe('probe', () => {
  it('calls one function', () => {
    expect(called()).toBe(1);
  });
});
