// The first administrator account, created at start-up when no administrator exists. Neither variable has a local
// value: the repository ships no default password, so the operator sets both in .env before the first start.
import { defineSlice } from './slice';

export const firstAdminSlice = defineSlice({
  FIRST_ADMIN_EMAIL: {
    comment: 'Email of the first administrator, created at the first start; leave both empty to create none',
    parse: (raw: string): string => raw.trim(),
  },
  FIRST_ADMIN_PASSWORD: {
    comment: 'Password of the first administrator (at least 8 characters); there is no default',
    parse: (raw: string): string => raw,
  },
});
