import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), '../../../..');
const read = (path: string) => readFileSync(resolve(repoRoot, path), 'utf8');

// A reviewer runs plain `docker compose up --build`; a busy port is changed by one line in `.env` (WEB_PORT, API_PORT).
// The browser then opens the web app on that port and calls the API on its port with the session cookie, which the
// API accepts only from the origin it lists. So the API's allowed origins must be built from WEB_PORT, and the
// address the web page calls from API_PORT, with the defaults of the ports slice.
describe('the compose stack follows the ports the environment chooses', () => {
  const api = read('compose/api.yml');
  const web = read('compose/web.yml');

  it('the API lists the web origin on WEB_PORT in CORS_ORIGIN and in USER_APP_ORIGIN', () => {
    expect(api).toMatch(/CORS_ORIGIN: 'http:\/\/localhost:\$\{WEB_PORT:-3000\},/);
    expect(api).toMatch(/USER_APP_ORIGIN: 'http:\/\/localhost:\$\{WEB_PORT:-3000\}'/);
  });

  it('the web page calls the API on API_PORT', () => {
    expect(web).toMatch(/PUBLIC_API_URL: 'http:\/\/localhost:\$\{API_PORT:-4000\}'/);
  });

  it('each service is published on the same variable its neighbour reads', () => {
    expect(web).toContain("'${WEB_PORT:-3000}:3000'");
    expect(api).toContain("'${API_PORT:-4000}:4000'");
  });

  it('the defaults are the ones of the ports slice', () => {
    const slice = read('packages/config/src/slices/ports.ts');
    expect(slice).toMatch(/API_PORT: \{[^}]*local: '4000'/s);
    expect(slice).toMatch(/WEB_PORT: \{[^}]*local: '3000'/s);
  });
});
