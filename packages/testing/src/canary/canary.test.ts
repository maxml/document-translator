import { called } from './uncalled';

describe('coverage canary', () => {
  it('calls the one function that is meant to be called', () => {
    expect(called()).toBe(1);
  });
});
