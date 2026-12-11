// Jest's `expect` takes no failure message. `expectBecause(actual, 'what was expected')` is `expect(actual)`
// whose failures start with that sentence, so a red run names the component, the weight or the file.
export function expectBecause(actual: unknown, because: string): jest.JestMatchers<unknown> {
  const matchers = expect(actual) as unknown as Record<string | symbol, unknown>;
  return new Proxy(matchers, {
    get(target, key) {
      const member = target[key];
      if (typeof member === 'function') {
        return (...args: unknown[]) => {
          try {
            return (member as (...a: unknown[]) => unknown).apply(target, args);
          } catch (error) {
            if (error instanceof Error) error.message = `${because}\n${error.message}`;
            throw error;
          }
        };
      }
      // `.not` and `.resolves` are objects of matchers: wrap them the same way
      return member;
    },
  }) as unknown as jest.JestMatchers<unknown>;
}
