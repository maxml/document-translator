// Centralized, typed TanStack Query key factory. One source of truth for cache keys keeps
// invalidation precise: mutations target the same key a query reads from, instead of
// re-typing string arrays at each call site.
//
// Convention: every domain exposes an `all` root plus narrower derived keys that
// spread it. `as const` preserves literal tuple types end-to-end.
export const queryKeys = {
  session: {
    all: ['session'] as const,
    me: () => [...queryKeys.session.all, 'me'] as const,
  },
} as const;
