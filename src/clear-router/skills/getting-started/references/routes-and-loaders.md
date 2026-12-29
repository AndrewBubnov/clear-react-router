# Routes and loaders

## Route shape

```tsx
{
	path: '/users',                 // children are appended: '/users/:userId'
	element: <UsersPage />,         // or lazy(() => import('./UsersPage'))
	loader: fetchUsers,             // optional; data cached per pathname + search
	beforeLoad: async ({ redirect, signal }) => { ... },   // guards, redirects
	afterLoad: async ({ params, context }) => { ... },     // runs after every successful navigation
	retry: { count: 3, delay: 400 },// retry failed loader attempts (or a number = count)
	staleTime: 10_000,              // ms before the cache entry goes stale
	gcTime: 30_000,                 // idle entry is evicted after this
	optimistic: true,               // instant cache hit for revisited keys
	keepPreviousData: true,         // keep previous data on screen during pending
	loaderFallback: <Skeleton />,   // rendered while pending (no keepPreviousData)
	errorElement: ({ error }) => <ErrorView error={error} />, // receives { error } in props; lazy() also works
	pollingInterval: 3000,          // re-run the loader while the route is active
	externalCache: false,           // opt out of router cache freshness for this route
	scrollRestoration: ['feed'],    // named containers by id (true = window)
	children: [ ... ],              // nested routes; child paths are relative
}
```

`element` is optional: a route without it is a pure layout/redirect node — it renders
nothing itself, and its index child (`path: ''`) renders for the section URL
(`/projects` layout-only + `{ path: '', element: <ProjectsList /> }` → the list page).
When routes overlap, the renderable one wins (index child over its element-less parent,
specific route over the catch-all); an element-less route still matches when alone,
so a root redirect without `element` works.

Layouts: `layout: Component` on a route wraps the section and receives the rendered
children as `children` — no Outlet component. Stacking comes from nesting: a parent
route's `layout` wraps a child's `layout` (outermost first), and layouts are inherited
by descendants. The catch-all
`{ path: '*', element: <NotFound /> }` matches any depth; keep it last. A `*` as the last
segment of a longer pattern scopes it to a subtree (`/playground/*`), and a specific route
always beats a catch-all at the same level. Bracket params (`/user/[userId]`) are
equivalent to `:userId` in matching, `params` extraction and interpolation.

Layout semantics worth knowing:

- Stacked layouts stay mounted across child navigation (only the element below the innermost
  layout swaps); their state and DOM identity survive, including loader navigations.
- There is no opt-out: a descendant cannot remove an inherited layout — put full-screen pages
  outside the section or render `{children}` outside the chrome yourself.
- Pass a stable reference (module scope, or kept stable with `useCallback`): an inline layout
  recreated per render remounts on every navigation. `layout` is a component, not an element
  (`SectionLayout`, not `<SectionLayout />`), and `lazy()` is not resolved for layouts.
- Loading and error states replace only the element, inside every layout — put section chrome
  in `layout:`, not inside `element`, or it disappears on the first error. On the very first
  frame (initial route unresolved) only `defaultLoaderFallback` renders, without layouts.

## Loader args

```ts
loader: ({ params, searchParams, context, setContext, location, signal, attempt }) => Promise<unknown>
```

- `params` — path params (`/users/:userId` → `{ userId }`).
- `searchParams` — plain object built from the URL query (multi-value keys collapse to
  the last value; for multi-value reads use `urlSearchParams.getAll('tag')`).
- `signal` — abort signal of the owning navigation; pass it to `fetch`.
- `attempt` — 1-based retry attempt number.
- `setContext` — write shared context during load (React-friendly: batched updates).

`loader` may be sync or async and may throw synchronously. A synchronous throw is treated like a
rejected loader: it releases the in-flight entry, so `retry`, `invalidate()` or a later revisit
calls the loader again.

## Caching

- Key: `pathname + search`. Same path with a different query = a different entry.
- Fresh within `staleTime` (route-level) or `defaultStaleTime` (Router prop) → the loader
  does not re-run; revisits are instant.
- Per-leaf: only the **matched** route's loader runs — a `loader` on a parent route never
  executes (one cache entry per `pathname + search`); `createRouter` warns in dev. A layout
  that calls `useLoaderState()` receives the leaf's data, so its type must describe the leaf.
- Router-level defaults: `defaultStaleTime`, `defaultRetry`, `defaultMinLoaderDuration`
  (minimum pending time — prevents skeleton flashing on fast loaders), `maxCacheSize`
  (LRU-style eviction), `gcTime` on routes for idle eviction.
- `revalidateOnFocus` / `revalidateOnReconnect` revalidate the active route in the
  background.
- **Retry** is part of the same revalidation pipeline, so it applies everywhere route data
  reloads — initial load, cache revalidation, `invalidate()`, prefetch — not just the first
  loader run. `retry: 3` means up to 3 additional attempts after the first failure (4 total);
  `{ count, delay }` adds a delay between attempts. A route-level `retry` replaces
  `count`/`delay` from `defaultRetry`; an omitted `shouldRetry` inherits the global
  predicate. Aborted flights never retry. Aborting or superseding clears pending
  `minLoaderDuration` and retry-delay timers so the navigation settles immediately.

## External data cache (TanStack Query)

The router stays data-agnostic: a `loader` can delegate storage and freshness to an external
cache (e.g. TanStack Query passed through `<Router context={{ queryClient }}>`):

```tsx
import { QueryClient } from '@tanstack/react-query';

// Single helper with the single legitimate cast: context is Record<string, unknown>.
const getQueryClient = (context: Record<string, unknown>): QueryClient => {
	if (context.queryClient instanceof QueryClient) return context.queryClient;
	throw new Error('getQueryClient: router context has no queryClient');
};

const productLoader = ({ context, params }: { context: Record<string, unknown>; params: Record<string, string> }) =>
	getQueryClient(context).query({
		queryKey: ['product', params.productId],
		queryFn: () => fetchProduct(params.productId),
		staleTime: 5000,
	});
```

The contract:

- `queryClient.query()` resolves from the query cache while the fact is fresh and **awaits a
  refetch once stale**. The queryKey is **fact identity** (`['product', id]`), not route
  identity — that is where cross-route fact sharing comes from.
- Never `ensureQueryData`: in query-core 5.108 it returns cached data whenever it exists
  regardless of staleness and is `@deprecated` → use `queryClient.query()`.
- `<QueryClientProvider client={queryClient}>` wraps the app for components (`useQuery`,
  `useMutation`); loaders and actions get the client through router context alone.
- Flag the external section `externalCache: true`: the router cache then stores values but
  never claims freshness there, so route `staleTime` (and a global `defaultStaleTime`) cannot
  decide freshness on it (`gcTime` still governs eviction). Invalidate **facts** from actions
  (`queryClient.invalidateQueries({ queryKey: ['product', id] })`), not URLs; router
  `invalidate()` after a TQ invalidate is optional — it only re-runs loaders to refresh the
  loader snapshot while staying on the page. Mutations are TQ primitives.
- The prefetch window is the one place the router cache can outrank the external cache: by
  default a prefetched snapshot stays fresh 30s and the first navigation reuses it **without
  running the loader**. `externalCache: true` (or `defaultExternalCache`) fixes it by
  declaration, not by disabling prefetch: hover prefetch still warms the external cache, but
  **every** navigation re-runs the loader, which resolves from the external cache. Facts belong
  to the external cache; the render snapshot belongs to the router. The flag is inherited by a
  section's children (like `layout`); a child can opt out with `externalCache: false`. For
  mixed apps, flag sections instead of a Router-level default (which marks router-cache routes
  too, forcing a refetch on every navigation).
- Honest limits: prefetched entries of ordinary routes keep the 30s grace (never shortened by
  the route's own window; reported via `useCacheSnapshot()`), while `externalCache` entries are
  stored with `staleTime: 0` and reported as such. `staleTime`/`gcTime`/`optimistic` still
  operate on the router's **copy** of the value — they no longer decide external freshness.

## Loading UX pipeline

Deciding what to render while a navigation loads, in priority order:

| Condition | Rendered | Status |
| --- | --- | --- |
| Cache has the exact `path + search` key (`optimistic: true`) | cached data of the **new** key, revalidated in background | `optimistic` |
| `keepPreviousData: true`, same element, previous data exists | previous data stays on screen | `pending` |
| otherwise | `loaderFallback` (or `defaultLoaderFallback`) | `pending` |
| loader or beforeLoad failed | `errorElement` | `error` |

`keepPreviousData` applies only when the pending navigation targets the same element
(identity from the routes config) and the previous `loaderState` has data — e.g. changing
table filters. A failed loader always replaces kept data with `errorElement`.
With no fallback declared anywhere (route `errorElement`, `<Router defaultErrorElement>`),
the failed page renders empty — in development the router warns once per route.

A pending status is still reported by `useRouteStatus()` — use it for badges instead of
blocking the table (an "updating…" chip that shifts layout is an anti-pattern here).

## Reading data

```tsx
const { data, loaderError, beforeLoadError } = useLoaderState<T>();
const status = useRouteStatus(); // 'idle' | 'pending' | 'active' | 'optimistic' | 'error'
```

`data` is committed together with its status: during `pending` the store keeps the
previous route's `loaderState` until the new one is committed. Do not assume `data`
belongs to the current URL unless `status` is `active`/`optimistic` (or the route
committed with `keepPreviousData` — then the mismatch is intentional and flagged).

## Deferred data (React 19 `use()`)

A `loader` may return a value containing unresolved promises — the router awaits only what
the loader itself awaits, so navigation can unblock on fast data while slow data streams in:

```tsx
loader: async () => {
	const fast = await fetchFast();
	const slow = fetchSlow(); // not awaited — passed through as a promise
	return { fast, slow };
}
```

Consume the promise behind its own `Suspense` + `ErrorBoundary`: a rejected promise passed
to `use()` is **not** caught by the route's `errorElement`. Also set `staleTime` generously
enough to outlast the slowest deferred request, or a fast repeat visit may trigger a redundant
refetch while the previous one is still resolving.
