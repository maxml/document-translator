import { defineConfig } from 'vitest/config';

// Node environment: the specs read files and server-render components, they need no DOM.
export default defineConfig({
  test: {
    environment: 'node',
    include: ['src/**/*.spec.{ts,tsx}'],
  },
});
