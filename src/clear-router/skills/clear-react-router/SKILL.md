---
name: clear-react-router
description: Set up and build with clear-react-router — provider-free routing for React SPAs with nested routes, loaders cached per pathname+search, URL search state, blocking, invalidation and prefetch. Route any AI task about this library here first.
metadata:
  type: framework
  library: 'clear-react-router'
  framework: react
sources:
  - https://github.com/AndrewBubnov/clear-react-router/blob/master/README.md
  - https://github.com/AndrewBubnov/clear-react-router/blob/master/src/playground/routes.tsx
  - https://github.com/AndrewBubnov/clear-react-router/blob/master/src/clear-router/types.ts
---

# clear-react-router

A provider-free routing library for client-side React SPAs: nested routes, loaders
with caching, actions, navigation blockers, prefetching, scroll restoration and
view transitions. There is no provider and no React context: all state lives in a
global store, components subscribe through hooks. One `<Router>` at the root,
hooks anywhere.

## Reading order

Use sources in this order — do not load the full README first:

1. This skill, plus the one reference for your task (see Load by task below).
2. Signatures: `dist/index.d.ts` in an installed package (plus
   `dist/testing.d.ts` for the `clear-react-router/testing` subpath); in this
   repo, `src/clear-router/index.ts` and `src/clear-router/types.ts`.
3. The playground (`src/playground/routes.tsx`) for wired end-to-end behavior.
4. `README.md` only as a last resort, by section — it is a long reference,
   not a starting point.

## Setup

Routes are plain objects created by `createRouter`:

```tsx
// routes.tsx
import { Router, createRouter, lazy } from 'clear-react-router';

const routes = createRouter([
	{
		path: '/users',
		element: lazy(() => import('./UsersPage')),
		loader: ({ params, searchParams, signal }) => fetchUsers(params, searchParams, signal),
		staleTime: 10_000, // data stays fresh for 10s after load (retention is gcTime/LRU, not this)
		loaderFallback: <PageSkeleton />, // rendered while status is 'pending'
		layout: UsersLayout, // receives the rendered section as `children`
		children: [{ path: '/:userId', element: <UserPage /> }], // child paths are relative
	},
	{ path: '*', element: <NotFound /> }, // catch-all, keep it last
]);

// App.tsx
createRoot(root).render(<Router routes={routes} />);
```

```tsx
// Any component — hooks read the global singleton, no prop drilling
import { useLoaderState, useNavigate, Link } from 'clear-react-router';

const { data, loaderError, beforeLoadError } = useLoaderState<User[]>();
const navigate = useNavigate();
navigate({ pathname: '/users', search: '?sort=asc' });
navigate({ path: '/users/:userId', params: { userId: '42' } }); // untyped pattern interpolation
<Link to="/users" prefetch="hover">Users</Link>;
```

## Feature map

The whole surface, one line each — details live in the references (load by task
below):

- **Routing** — `replace?: boolean` on any navigation rewrites the current history
  entry (post-login flows); a `beforeLoad` redirect inherits the navigation mode —
  push during a push navigation (Back skips the guarded URL), replace on initial
  load, Back/Forward or explicit replace. Object routes with nested `children` (relative paths), `layout` /
  `layouts` nesting (outermost-first, inherited), lazy `element`s, catch-all `*` (top-level or
  subtree `/section/*`), bracket params `[name]` (= `:name`),
  layout-only parents with an index child (`element` optional, `path: ''` serves the
  section URL), untyped path templates in `Link` (`path` + `params`) and `useNavigate`,
  `replace` on `Link`, active-link matching with `exact`, custom element rendering via `as`,
  and an injectable session history (`<Router history={createMemoryHistory()}>` for in-memory
  stacks in tests/embedded hosts; browser history by default). Route locations use encoded
  Unicode paths. String navigation to the committed URL supersedes an unfinished
  navigation and is a no-op while idle. Use native `<a href="#section">` for fragments outside SPA routing.
- **Loader caching** — per `pathname + search` keys; `staleTime` (route) /
  `defaultStaleTime`, `gcTime` + `maxCacheSize` (LRU eviction, lower limits apply on the next write),
  `revalidateOnFocus` / `revalidateOnReconnect` background revalidation,
  `invalidate()` (current route, concrete paths, patterns, `'*'` = whole cache, children
  included by default, `staleOnly`). Within one call, overlapping arguments and child recursion
  refresh each cached key only once (e.g. a breadcrumb chain or parent + detail). If the active
  screen failed in `beforeLoad`, invalidating that path reruns `defaultBeforeLoad` → `beforeLoad`
  before any loader; a still-denied guard keeps `errorElement` and never publishes loader or
  lingering cached data. Other refreshes call loaders directly, including inactive routes,
  without navigation guards. Enforce access checks in loaders and on the server. Avoid
  `invalidate('*')` on sign-out or workspace changes.
- **Breadcrumbs** — `useBreadcrumbs()` returns the matched branch of the route graph as
  concrete paths, leaf last; static segments carry a label, param segments leave it to the
  caller. `invalidate(breadcrumbs.map(c => c.path), { force: false, withChildren: false })`
  refreshes visited ancestors after a mutation without touching unvisited ones or siblings
  (`withChildren: false` is essential — the default recursion into the child pattern
  refreshes every visited sibling).
- **Retry** — `retry: { count, delay }` or a number, per route or `defaultRetry`;
  attempts get an `attempt` counter; aborted flights never commit.
- **Polling** — `pollingInterval` re-runs the loader while the route is active; stops
  on leave, restarts on return. A failed history write or blocked guard redirect also
  resumes polling on the original screen. A route whose first load failed keeps polling;
  a successful tick revives the screen from `error` to `active`.
- **Test reset** — `resetRouterState()` clears every store (loader cache, context to the
  latest `<Router context>` prop baseline, blocker, scroll positions, snapshot) back to
  the pristine singleton state **and cancels in-flight work** (polling, loader flights,
  the pending navigation), so nothing started before the reset can commit into or refill
  the cleared state; call it in `beforeEach` before history setup, otherwise tests inherit
  previous cache. For consumer test suites, prefer `setupTestRouter()` from
  `clear-react-router/testing` (see the testing reference) — it owns the order and the
  config/URL restore, and its `snapshot`/`subscribe`/`waitFor*` helpers observe the
  singleton without probe components.
- **Background errors** — a failed background revalidation (invalidate, focus/reconnect, polling)
  keeps displayed data and reports instead of swapping the page: `loaderError` is set next to the
  data, `onBackgroundError(error, { path, route })` fires on `<Router>`, the cache entry is demoted
  to stale. The errorElement path is reserved for failures with nothing to display (initial load).
- **Loading UX** — `optimistic` (instant cache hit for revisited keys, scroll restored once on cache display),
  `keepPreviousData` (same element, live scroll retained on successful query refresh),
  `loaderFallback` / `defaultLoaderFallback`, `minLoaderDuration` /
  `defaultMinLoaderDuration` (no skeleton flashing), `errorElement` /
  `defaultErrorElement`. Always declare one of the two: with no fallback anywhere a failed
  initial load renders an empty page (dev warning points at the missing declaration).
- **External data cache** — `externalCache` route flag (+ `defaultExternalCache`):
  hand freshness to TanStack Query or similar; the router stores values but never
  claims them fresh.
- **Search params** — `useSearchParams()`; every combination is a cached navigation
  (see the dedicated reference — the data-table pattern). Same-tick calls compose:
  each builds on the previous committed search, including same-path guard redirects.
  Redirecting to another pathname drops queued updates from the previous page.
- **Guards & hooks** — `beforeLoad` (redirect, signal), `afterLoad`,
  `defaultBeforeLoad`, `defaultAfterLoad`, shared context via `useRouterContext`.
- **Blocking** — `useBlocker` for dirty forms: `unblocked` → `charged` → `blocked`,
  then `process()` / `reset()`. One armed blocker per screen (shared singleton
  state); with several mounted, the last-mounted one owns the state, and unmounting
  it falls back to the last remaining mounted blocker.
- **Actions** — route-owned mutations via `actions` + `useSubmitAction` /
  `useAction` (a throwing `onSuccess` rejects the call without firing `onError`) / `useRouteActionState` (`{ run, isPending, data, error }`).
  Overlapping `run()` calls keep only the latest result in `data`/`error`; `isPending`
  stays true until every active run settles, and `onSuccess`/`onError` fire only for
  the latest run.
  An action's `setContext` survives navigation. A router reset discards late writes.
  A successful action invalidates **only the route it ran on (plus its cached children)** — related screens
  are invalidated manually. The stateful hook was renamed from
  `useActionState` — that name collided with React 19's built-in (form state, different
  signature); pre-3.0 docs and skills may still use the old name.
- **Prefetch** — `defaultPrefetch: 'hover' | 'render' | 'viewport' | 'none'` (device-aware
  default), per-link `prefetch` override and `hoverPrefetchDelay`, concurrency 4/2,
  a prefetch never supersedes a running flight. `usePrefetch()` extends the same machinery to
  triggers a link cannot express — a table row, card or dropdown item that navigates with
  `onClick` gets hover prefetch via `onMouseEnter` — plus idle warmup (`requestIdleCallback`).
  Prefetch runs `defaultBeforeLoad` then the matched leaf's `beforeLoad`; a redirect or thrown
  denial silently skips the warmup (no navigation, preload, loader or cache entry). Guard
  `location` carries the navigation-style `prevLocation`.
  Code (lazy chunks) is always worth warming; loader data only near the visit (30s grace) or
  with a long route `staleTime`. Do not use `invalidate()` as a warmer — its entry gets the
  route's own `staleTime`, which is `0` by default, so the warmed data is stale before the visit.
- **Scroll restoration** — `scrollRestoration` (window or named containers),
  `defaultScrollRestorationBehavior` (`'auto' | 'smooth' | 'instant'`), `useRestoreScroll`.
- **View transitions** — `isAnimated` wraps navigations in `startViewTransition`.
  Name your own wrapper element (`viewTransitionName`) and style the group's
  duration/easing in CSS — the library imposes no group name.
- **Cache observability** — `useCacheSnapshot()` + `enableCacheSnapshot` expose live
  cache entries (path, freshness, reason) for devtools UIs. `gcExpiresAt`/`gcDuration`
  exist only while a GC timer is armed; returning before `gcTime` expires clears them.
  Turning `enableCacheSnapshot` off clears the snapshot immediately; turning it back on
  rebuilds it from the current cache.

## Essential constraints

- **No context, no provider.** Hooks read a global singleton; render `<Router>` once.
- **The loader is the data owner.** `loader` receives
  `{ params, searchParams, urlSearchParams, context, setContext, location, signal, attempt }` and
  returns anything serializable. Its result is cached per **`pathname + search`** —
  a different query string is a different entry. `searchParams` is a plain object
  (repeated keys collapse to the last value); use `urlSearchParams.getAll('tag')` for
  multi-value keys.
- **`beforeLoad` is for guards, not data.** Redirect via `redirect()` in its args; a
  thrown/rejected error lands in `beforeLoadError` and renders `errorElement`.
- **Search params are navigations.** `setSearchParams` performs a full navigation: it
  pushes a history entry and re-runs the loader for the new `pathname + search`.
  Never bypass it by writing to the store or calling `history.*` directly.
- **Render during loading is a three-slot pipeline** (route-level opt-ins, see
  below): `optimistic` → `keepPreviousData` → `loaderFallback`. Errors always
  replace content with `errorElement`.
- **Routes without a `loader` never have loader data.** Such routes commit
  `status: 'active'` with `data === undefined`; an element there must not read `data`.
- **Loaders and actions are per-leaf.** A `loader` on a parent route never runs — only the matched
  leaf loads (one cache entry per `pathname + search`); a `useLoaderState()` inside a layout reads
  the leaf's data, so its type must describe the leaf, not the layout. `actions` are not inherited:
  declare them on every leaf whose components call the action hooks. Dev guards: `createRouter`
  warns when a route declares a loader together with children, and the hooks error with the fix
  in the message.
- **Aborts are automatic.** Each navigation has one signal, passed to the loader;
  superseding a navigation cancels the previous flight. Do not create your own
  `AbortController` for loaders.
- **`Link` params ride on `path`, not `to`.** Destinations are either-or
  (`to` XOR `path` + `params`; the types reject every mix). With a bare `to`
  the `params` prop is ignored and the href keeps the raw pattern
  (`/tasks/:taskId`); a dev warning fires once for untyped usage. Never
  silence that error with a cast — switch to `path`.
- **`<Router routes={...}>` takes the output of `createRouter`.** Raw route objects
  lack `pattern`, so nothing ever matches — a blank first render, and the first
  navigation throws. The type system rejects them; a dev warning fires once for
  untyped usage.
- **Dev warnings ship in the built package.** They are gated by the consumer's
  `process.env.NODE_ENV !== 'production'`, so they work when importing the published
  package and are eliminated from production builds. The gate is a bare read at load:
  unbundled native-ESM/CDN usage without a `process` global throws at import —
  bundled consumers always have the substitution.

## Scope boundaries

- Route URL state that must **survive a reload, be shareable by link, or drive the
  back button**. Everything else — open tabs, wizard steps, open accordions — is
  plain component state (`useState` + a tabs/stepper component). Do not route
  transient UI state.
- "Shareable" counts only when a link without the state **loses its meaning**
  (an onboarding step: yes; an open spoiler: no).
- Embedded panels that do need back or links (configurators, galleries) read and
  write their slice of the host page's search params — they never get a second router.
- One `<Router>` per page. This is a client-side SPA router by design; there is
  no SSR support.
- Need compile-time route safety (typed route trees, generated paths) and can accept a
  build step? That is a different tradeoff, not a missing feature here — the same runtime
  is available as [Clear Safe Router](https://github.com/AndrewBubnov/clear-safe-router).

## Load by task

- Route config, nesting, layouts, params, catch-all, lazy components →
  [routes and loaders](references/routes-and-loaders.md)
- Caching, `staleTime`/`gcTime`, loading UX (`optimistic`, `keepPreviousData`,
  `loaderFallback`, retry, polling, external cache) →
  [routes and loaders](references/routes-and-loaders.md)
- URL query state, filters/sort/pagination tables, multi-value params →
  [search params as state](references/search-params-state.md)
- Navigation, blockers, invalidation, prefetch, actions, scroll →
  [navigation and blocking](references/navigation-blocking-invalidation.md)
- Optimistic UI for route actions (snapshot-free override pattern, rollback,
  why there is no `setQueryData`) →
  [optimistic mutations](references/optimistic-mutations.md)
- Consumer test suites: `setupTestRouter`, snapshot/subscribe/waiters, memory
  history, dispose semantics → [testing](references/testing.md)

## API discovery

In an installed package, the public surface is
`node_modules/clear-react-router/dist/index.d.ts` — every exported symbol with its
signatures (the `clear-react-router/testing` subpath's symbols live in
`dist/testing.d.ts`); consult `dist/index.js` only when runtime behavior is
unclear. The package root also ships `llms.txt`, a one-page map of the docs
(README sections, changelog, this skill, the type contract).
In the repository, the entry points are `src/clear-router/index.ts` (public
API) and `src/clear-router/testing.ts` (testing subpath), and
`src/clear-router/types.ts` holds `RouteItem` and hook signatures. The playground
(`src/playground/routes.tsx`) shows every feature wired end-to-end against a fake
in-browser server; the search page (`src/playground/SearchPage.tsx`) is the
reference for URL-owned query state with TanStack Table. Live demo:
https://clear-react-router.vercel.app/playground.
When an automation claim matters ("this hook invalidates X automatically",
"errors land in Y"), verify it against `dist/index.d.ts` / the source, or with a
network log — do not take it from a doc or a report on faith.
