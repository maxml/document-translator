import { AuthError } from './auth-error';
import type { AccountRole, Audience } from './account-store';

export interface Principal {
  readonly accountId: string;
  readonly audience: Audience;
}

export type RoleReader = (accountId: string) => Promise<AccountRole | null>;

// Records the role reader of each bound principal outside the object itself.
const readers = new WeakMap<object, RoleReader>();

export function bindPrincipal(principal: Principal, readRole: RoleReader): Principal {
  const bound = Object.freeze(principal);
  readers.set(bound, readRole);
  return bound;
}

export function assertAdministratorRole(role: unknown): void {
  if (role !== 'admin') {
    throw new AuthError('admin_role_required');
  }
}

export async function requireAdministrator(principal: unknown): Promise<void> {
  if (typeof principal !== 'object' || principal === null) {
    throw new AuthError('admin_role_required');
  }
  const reader = readers.get(principal);
  if (reader === undefined) {
    throw new AuthError('admin_role_required');
  }
  // Read on every call: a demoted account must lose access at once.
  const role = await reader((principal as Principal).accountId);
  assertAdministratorRole(role);
}
