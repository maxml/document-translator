export const COOKIE_NAMES = {
  user: 'dt_user_session',
  admin: 'dt_admin_session',
} as const;

export type Audience = 'user' | 'admin';

export function readCookie(header: string | string[] | undefined, name: string): string | null {
  if (header === undefined) {
    return null;
  }
  const headers = Array.isArray(header) ? header : [header];
  for (const value of headers) {
    for (const part of value.split(';')) {
      const separator = part.indexOf('=');
      if (separator < 0) {
        continue;
      }
      const key = part.slice(0, separator).trim();
      if (key === name) {
        return part.slice(separator + 1).trim();
      }
    }
  }
  return null;
}

export function isSecureHost(hostHeader: string | undefined): boolean {
  if (hostHeader === undefined) {
    return true;
  }
  const host = hostHeader.trim().toLowerCase();
  const hostname = host.replace(/:\d+$/, '');
  return hostname !== 'localhost' && hostname !== '127.0.0.1';
}

export function sessionCookie(audience: Audience, token: string, expiresAt: Date, secure: boolean): string {
  const name = COOKIE_NAMES[audience];
  const secureFlag = secure ? '; Secure' : '';
  return `${name}=${token}; Path=/; HttpOnly; SameSite=Lax; Expires=${expiresAt.toUTCString()}${secureFlag}`;
}

export function clearedSessionCookie(audience: Audience, secure: boolean): string {
  const name = COOKIE_NAMES[audience];
  const secureFlag = secure ? '; Secure' : '';
  return `${name}=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0; Expires=Thu, 01 Jan 1970 00:00:00 GMT${secureFlag}`;
}
