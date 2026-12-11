import { subscribe } from 'node:diagnostics_channel';

// Routes (specs/j-v3.md): `http.route` is exported only when it equals a route template that the
// framework adapter REGISTERED from its router at startup. The route table is what the router
// holds, never what a span says.
//
// Both adapters (the Nest app and the plain Fastify
// variant) sit on Fastify. Fastify announces every instance it builds on the diagnostics channel
// `fastify.initialization`; `watchFastifyRoutes` (called by `startTracing`, the first thing an
// entry point runs) adds an `onRoute` hook to each, so every route the router is given, at
// startup and by a plugin, lands here with its prefix. A route the router does not have (a 404
// path, a value an instrumentation made up) is not in the table and is not exported.

const TEMPLATE = /^\/[A-Za-z0-9_.:*{}/-]{0,199}$/;
const MAX_TEMPLATES = 2000;
const templates = new Set<string>();

/** Register route templates (`/items/:id`). A text that is not a path template is ignored. */
export function registerRouteTemplates(routes: Iterable<string>): void {
  for (const route of routes) {
    if (templates.size >= MAX_TEMPLATES) return;
    if (typeof route === 'string' && TEMPLATE.test(route)) templates.add(route);
  }
}

/** True when `route` is exactly a registered route template. */
export function isRegisteredRoute(route: unknown): route is string {
  return typeof route === 'string' && templates.has(route);
}

interface FastifyLike {
  addHook(name: 'onRoute', hook: (route: { url?: unknown }) => void): unknown;
}

let watching = false;

/** Register the templates of every Fastify instance built from now on (idempotent). */
export function watchFastifyRoutes(): void {
  if (watching) return;
  watching = true;
  subscribe('fastify.initialization', (message) => {
    const fastify = (message as { fastify?: FastifyLike }).fastify;
    if (typeof fastify?.addHook !== 'function') return;
    fastify.addHook('onRoute', (route) => registerRouteTemplates([String(route.url)]));
  });
}
