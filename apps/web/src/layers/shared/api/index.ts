// Public API for the `shared/api` segment. The HTTP wrapper/error-envelope
// (`./http`) is the general transport; `./translator` holds the calls of the
// translator REST API (auth and jobs) with their failure model; the typed
// query-key factory (`./query-keys`) is the single source of truth for
// TanStack Query cache keys (ADR-0005 §8).
export * from './http';
export * from './query-keys';
export * from './translator';
