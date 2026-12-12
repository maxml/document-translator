// The routes of the application. The interface is English only, so every route sits under `/en`.
const ROOT = '/en';

export const paths = {
  home: ROOT,
  signIn: `${ROOT}/sign-in`,
  register: `${ROOT}/register`,
  job: (id: string) => `${ROOT}/jobs/${encodeURIComponent(id)}`,
} as const;

/** A `next` parameter is followed only when it is a path of this application, never another site. */
export function safeNext(raw: string | null | undefined): string {
  if (typeof raw !== 'string') return paths.home;
  if (raw !== ROOT && !raw.startsWith(`${ROOT}/`)) return paths.home;
  if (raw.includes('//') || raw.includes('\\') || /[\u0000-\u001f]/.test(raw)) return paths.home;
  return raw;
}
