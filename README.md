[![npm version](https://img.shields.io/npm/v/clear-react-router.svg)](https://www.npmjs.com/package/clear-react-router)
[![CI](https://github.com/AndrewBubnov/clear-react-router/actions/workflows/ci.yml/badge.svg)](https://github.com/AndrewBubnov/clear-react-router/actions/workflows/ci.yml)

# Clear Router

A lightweight routing library for client side React applications with nested routes, data loading, navigation blocking, prefetching, and route actions.

## Why Clear Router?

Most React routers focus on flexibility and ecosystem integrations. Clear Router focuses on predictable navigation with a small, explicit API and minimal setup.

There is no `RouterProvider` or provider hierarchy to manage. Simply render `<Router />` once, and use router hooks anywhere in your application.

It provides first-class support for:

- Predictable routing
- Built-in data loading
- Route actions
- Simple, provider-free architecture
- Small, explicit API

> TL;DR? **[Try the live playground](https://clear-react-router.vercel.app/playground)** — no setup, click around.

> Need compile-time route safety and are okay with a build step, file-based route conventions, and a generated route tree in exchange? Check out
> [Clear Safe Router](https://github.com/AndrewBubnov/clear-safe-router) ([npm](https://www.npmjs.com/package/clear-safe-router)) —
> built on this runtime.

## For AI agents

This library ships an agent skill: [`src/clear-router/skills/getting-started/SKILL.md`](src/clear-router/skills/getting-started/SKILL.md) —
setup, route semantics, caching, search params, navigation blocking, and reference files by task.
Point your coding agent at it before writing code against this library:

```bash
npx clear-react-router skill           # print SKILL.md (stamped with the package version)
npx clear-react-router skill install   # copy it to .claude/skills/clear-react-router/ (--to <dir> for other agents)
```

If the skill was not picked up, the agent contract is this README plus the `dist/index.d.ts` of the
**installed** version — they win over any report or summary, and automation claims ("this hook
invalidates X") are verified there, not assumed. The fastest traps:

- `<Router routes={createRouter([...])} />` — raw route objects have no `pattern` and never match;
- `<Link path="/tasks/:taskId" params={{...}} />` — `params` applies only with `path`, not `to`;
- an action invalidates only the route it ran on (plus its cached children) — related routes are invalidated manually.

## Features

- **Nested Routes** - Organize your UI with nested layouts and routes
- **Route Layouts** - A `layout` declared on a route wraps it _and_ every descendant (stacking outermost-first), keeping shared chrome and state alive across nested navigation
- **Data Loading** - Built-in loaders with TTL-based caching (`staleTime`)
- **Navigation Blocking** - Prevent accidental navigation with `useBlocker`
- **Smooth Animations** - Page transitions with fade effect (customizable duration)
- **Static Layout** — Keep navbar, footer, and other elements outside the router to avoid unnecessary re-renders
- **Programmatic Redirects** - Redirect from beforeLoad hook
- **Cache invalidation** - Manual route invalidation
- **Bounded Cache** - Automatically evicts least recently used entries once `maxCacheSize` is reached, keeping memory usage predictable in long sessions
- **Cache inspection** - Opt into a live, read-only snapshot of cached loader entries with `enableCacheSnapshot` and `useCacheSnapshot()`
- **Breadcrumbs** - `useBreadcrumbs()` exposes the matched branch of the route graph as concrete paths for navigation UI and precise chain invalidation
- **Prefetching** - Preload data on hover; prefetched entries of router-cached routes stay fresh for 30 seconds before the first navigation, while `externalCache` routes re-run their loader every time. `usePrefetch()` extends the same machinery to triggers a link cannot express — a table row, card or dropdown item that navigates with `onClick` — plus idle warmup
- **Lazy Loading** - Code-split your routes with dynamic imports for optimal performance
- **Scroll Restoration** — Automatically saves and restores scroll position when navigating back to a page (preserves user's scroll position)
- **Optimistic navigation** — Instantly renders stale cached data while fresh data is loaded in the background.
- **Browser History** - Full support for browser back/forward buttons
- **Context-aware** - Pass and update context through routes

## Deployment (static hosting)

The router uses the History API (`pushState` + `popstate`) exclusively — there is no hash mode.
Deep links and page refreshes therefore need an SPA fallback on static hosts: every path must serve `index.html`, otherwise refreshing e.g. `/about` returns 404.

Vercel (`vercel.json`):

```json
{ "rewrites": [{ "source": "/(.*)", "destination": "/index.html" }] }
```

Netlify (`public/_redirects`):

```text
/*    /index.html   200
```

The host rewrite only serves the app shell. To render your own UI for unknown client-side URLs, add a router-level catch-all — see [Catch-all / 404](#catch-all--404).

## API

### `Router`

| Prop                               | Type                                                                                             | Default                                        | Description                                                                                                                                                                                                                                           |
| ---------------------------------- | ------------------------------------------------------------------------------------------------ | ---------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `routes`                           | `RouteItem[]`                                                                                    | required                                       | Array of route configurations                                                                                                                                                                                                                         |
| `maxCacheSize`                     | `number \| undefined`                                                                            | 60 for mobile, 150 for desktop                 | Maximum number of cached loader entries. Once the limit is reached, the least recently used entries are evicted                                                                                                                                       |
| `isAnimated`                       | `boolean \| undefined`                                                                           | `false`                                        | Enable smooth page fade transitions                                                                                                                                                                                                                   |
| `animationDuration`                | `number \| undefined`                                                                            | `optional`                                     | Animation duration in milliseconds (browser default is used if not set)                                                                                                                                                                               |
| `context`                          | `object`                                                                                         | `{}`                                           | Initial context (user, theme, etc.). Merged over the current context whenever the prop changes — loader `setContext` updates on other keys survive a re-render with a new inline object; on key collisions the prop wins |
| `errorBoundary`                    | `ComponentType<{ children: ReactNode }>`                                                         | `undefined`                                    | Custom error boundary component for catching render errors in route components                                                                                                                                                                        |
| `defaultMinLoaderDuration`         | `number \| undefined`                                                                            | `0`                                            | Default minimum time the loader fallback stays visible, to avoid flickering                                                                                                                                                                           |
| `defaultLoaderFallback`            | `ReactElement \| () => ReactElement`                                                             | `optional`                                     | Default loading fallback for every route loader                                                                                                                                                                                                       |
| `defaultErrorElement`              | `ReactElement \| ({ error }: { error: Error }) => ReactElement`                                   | `optional`                                     | Default error fallback for every route — the component receives `{ error }` in props, the same contract as the route-level `errorElement` |
| `defaultRetry`                     | `number \| { count: number; delay: number }`                                                     | `optional`                                     | Default cache revalidation retry policy for all routes                                                                                                                                                                                                |
| `defaultStaleTime`                 | `number`                                                                                         | `0`                                            | Default time in milliseconds before cached loader data is considered stale. When unset (or `0`), data is stale immediately and navigation revalidates it                                                                                              |
| `defaultExternalCache`             | `boolean`                                                                                        | `undefined`                                    | `externalCache` fallback for routes that don't declare it. Marks routes whose data freshness is owned by the loader's source (e.g. TanStack Query): the router cache stores values but never claims freshness, so every navigation re-runs the loader |
| `defaultBeforeLoad`                | `({ params, context, redirect, setContext, location }) => Promise<unknown> \| undefined \| void` | `undefined`                                    | Runs before every navigation. Useful for authentication, analytics, or updating shared context.                                                                                                                                                       |
| `defaultAfterLoad`                 | `({ params, context, searchParams }) => Promise<void>`                                           | `undefined`                                    | Runs after every successful navigation. Useful for analytics, page tracking, or other global side effects.                                                                                                                                            |
| `defaultPrefetch`                  | `'hover' \| 'render' \| 'viewport' \| 'none'`                                                    | `'hover'` for desktop, `'viewport'` for mobile | Default prefetch strategy for all `<Link>` components                                                                                                                                                                                                 |
| `defaultHoverPrefetchDelay`        | `number \| undefined`                                                                            | `150`                                          | Default delay in milliseconds before prefetching on hover (only for `'hover'` strategy)                                                                                                                                                               |
| `defaultScrollRestorationBehavior` | `'auto' \| 'smooth' \| 'instant'`                                                                | `auto`                                         | Default scroll restoration behavior                                                                                                                                                                                                                   |
| `revalidateOnFocus`                | `boolean \| undefined`                                                                           | `undefined`                                    | Revalidate the current route's `loader` data when the browser tab regains focus                                                                                                                                                                       |
| `revalidateOnReconnect`            | `boolean \| undefined`                                                                           | `undefined`                                    | Revalidate the current route's `loader` data when the browser regains an internet connection                                                                                                                                                          |
| `onBackgroundError`                | `(error: Error, context: { path: string; route: RouteItem }) => void`                            | `undefined`                                    | Fires when a background revalidation of the displayed route fails (after `invalidate()`, on tab focus/reconnect, or a failed polling tick). Displayed data is kept and `loaderError` is set next to it — use this for toasts, analytics or error reporting. Failures with nothing displayed (initial load) render `errorElement` as usual |
| `enableCacheSnapshot`              | `boolean`                                                                                        | `false`                                        | Enables cache snapshot tracking for [`useCacheSnapshot()`](#usecachesnapshot). Off by default: no snapshot is built and the hook returns an empty list                                                                                                |

> **Note:** Global lifecycle hooks wrap every route navigation. The global `defaultBeforeLoad` runs **before** the route-specific beforeLoad, while the global `defaultAfterLoad` runs **after** the route-specific afterLoad.

### `createRouter(routes)`

Required: `<Router>` expects the output of `createRouter` (`RouteItem[]` with built `pattern`s and resolved lazy components), not the raw config you write. Skipping it breaks nested-path matching and lazy preloading; the types reject raw objects, and an untyped pass-through is warned once in development.

Normalizes route configuration. Extracts dynamic params, builds nested paths.

> **Cache identity is canonical.** Trailing slashes collapse and query params are sorted and re-encoded, so `/users`, `/users/` and reordered query params share one cache entry — one loader run, one `optimistic` hit. The URL in the address bar is never rewritten: the cache key is normalized, your URL spelling stays.

> **Route matching is order-sensitive:** the first matching route wins. Declare static siblings (`/users/new`) before dynamic ones (`/users/:id`), and a `*` catch-all last — in dev mode a warning fires for a shadowed route, a same-shape duplicate, or a catch-all that is not last.

**Route options are per-leaf:** each route's `staleTime`, `retry`, `gcTime`, etc. apply to that route only (app-wide defaults come from `<Router>` props). The only options inherited from a parent to all its descendants are `layout` and `externalCache` (a child can override either — including opting out with `externalCache: false`).

**A `loader` on a parent route never runs** — only the matched route loads, and the cache is one entry per `pathname + search`; a `useLoaderState()` inside a layout reads the leaf's data, so its type must describe the leaf, not the layout. `createRouter` warns in dev when a route declares a loader together with children.

| Property                    | Type                                                                                                                                          | Description                                                                                                                                                                                                                                                         |
| --------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `path`                      | `string`                                                                                                                                      | Route path, e.g., `/user/:userId`. A child path is appended to the parent pattern — see [Nested routes](#nested-routes)                                                                                                                                             |
| `element`                   | `ReactElement \| () => ReactElement \| LazyComponent`                                                                                         | Component to render                                                                                                                                                                                                                                                 |
| `layout`                    | Component that accepts `children`                                                                                                             | Wraps this route's element and is inherited by every descendant route. A descendant's own `layout` nests _inside_ the inherited ones (see [Layouts](#layouts))                                                                                                      |
| `beforeLoad`                | `({ params, context, redirect, setContext, location, signal }) => Promise<unknown> \| undefined \| void`                                              | Runs before every route navigation. Auth checks and redirects. Can update context via `setContext`. `redirect` is provided by the router. `signal` aborts when the navigation is superseded — check it before long work or `setContext` |
| `loader`                    | `({ params, context, setContext, searchParams, signal }) => Promise<unknown>`                                                                 | Fetch data using route params, search params, abort controller signal and context. Can update context via `setContext`                                                                                                                                              |
| `afterLoad`                 | `({ params, context, searchParams }) => Promise<void> \| void`                                                                                | Runs after a successful navigation once the route has finished loading. Analytics, side effects after data is loaded. Can update context via `setContext`                                                                                                           |
| `minLoaderDuration`         | `number \| undefined`                                                                                                                         | Minimum time the loader fallback stays visible, to avoid flickering                                                                                                                                                                                                 |
| `fallback`                  | `ReactElement \| () => ReactElement`                                                                                                          | Loading fallback (for lazy loading)                                                                                                                                                                                                                                 |
| `loaderFallback`            | `ReactElement \| () => ReactElement`                                                                                                          | Loading fallback for the route's `loader`. Overrides the global `Router.defaultLoaderFallback`                                                                                                                                                                      |
| `retry`                     | `number \| { count: number; delay: number }`                                                                                                  | Overrides the global cache revalidation retry policy for this route                                                                                                                                                                                                 |
| `optimistic`                | `boolean \| undefined`                                                                                                                        | Instant navigation using stale data while fresh data is loaded in the background                                                                                                                                                                                    |
| `keepPreviousData`          | `boolean \| undefined`                                                                                                                        | During `pending`, keep the previous loader data on screen instead of showing `loaderFallback` — for same-element navigations (e.g. table filters/sort/pagination). Replaces the previous data with `errorElement` if the new load fails; `optimistic` takes precedence when both are set |
| `errorElement` | `({ error }: { error: Error }) => ReactElement \| ReactElement \| LazyComponent` | Error fallback for the route. A component (or an element) — the component receives `{ error }` in props (the loader or beforeLoad error), so no hook is needed: `errorElement: ({ error }) => <div>{error.message}</div>` — the types express the contract, so the `error` parameter typechecks without an annotation. Overrides the global `Router.defaultErrorElement` |
| `staleTime`                 | `number \| undefined`                                                                                                                         | Time in milliseconds before cached loader data is considered stale. Overrides Router.defaultStaleTime. If neither value is provided, data is stale immediately and navigation revalidates it. Use `Infinity` to never consider it stale                             |
| `externalCache`             | `boolean \| undefined`                                                                                                                        | The route's data freshness is owned by the loader's source (e.g. an external cache like TanStack Query): the router cache stores values but never claims freshness, so every navigation re-runs the loader. Inherited by children; a child can opt out with `false` |
| `gcTime`                    | `number \| undefined`                                                                                                                         | How long, in milliseconds, an unused cache entry is kept in memory after you navigate away, before it's garbage-collected                                                                                                                                           |
| `actions`                   | `({ params, context, searchParams, setContext, location }) => Record<string, (data: Payload) => unknown \| Promise<unknown>>` — any payload type; checked at `useSubmitAction<Payload>()` | Defines route actions for data mutations.                                                                                                                                                                                                                           |
| `pollingInterval`           | `number \| undefined`                                                                                                                         | Polling interval (in milliseconds) for automatically revalidating data while the route is active. Each tick refetches unconditionally, ignoring `staleTime`                                                                                                         |
| `scrollRestoration`         | `boolean \| string[] \| undefined`                                                                                                            | Restore scroll position when navigating back to this route. `true` restores the window scroll; a string array restores scroll inside specific scrollable elements, matched by their `id`                                                                            |
| `scrollRestorationBehavior` | `'auto' \| 'smooth' \| 'instant'`                                                                                                             | Scroll restoration behavior                                                                                                                                                                                                                                         |

> **Render during loading:** while a route is `pending`, the router shows, in order of precedence:
> `optimistic` (cached snapshot for revisited keys) → `keepPreviousData` (previous data of the same
> element — table filters, sort and pagination) → `loaderFallback`. An error always replaces the
> content with `errorElement`.

The `errorElement` component receives the failure as an `error` prop — both loader and
beforeLoad errors. If no fallback is declared anywhere — neither `errorElement` on the route
nor `defaultErrorElement` on `<Router>` — a failed load renders an empty page; in development
the router warns once per route and points at the missing declaration:

```tsx
{
	path: '/users',
	loader: fetchUsers,
	errorElement: ({ error }: { error: Error }) => <ErrorMessage error={error} />,
}
```

`beforeLoad`, `loader` and `actions` receive:

```ts
{
	params: Record<string, string>; // Route parameters
	context: Record<string, unknown>; // Router context
	setContext: Dispatch<SetStateAction<Record<string, unknown>>>; // Updates the router context
	searchParams: Record<string, string>; // URL search parameters — repeated keys collapse to the last value
	urlSearchParams: URLSearchParams; // Standard accessor for repeated keys: urlSearchParams.getAll('tag')
	location: Location; // Route location
}
```

Multi-value search params (`?tag=a&tag=b`) need the standard accessor: `searchParams.tag` returns only the last value, `urlSearchParams.getAll('tag')` returns both.

see [`Location`](#uselocation) and [`Where you came from`](#where-you-came-from) for type details

`beforeLoad` additionally receives:

```ts
{
	redirect: (arg: Location | string) => Promise<void>; // Programmatic redirection, see [redirect](#redirect)
}
```

see [`redirect`](#redirect) for details on programmatic redirects

> `beforeLoad` runs only for the route that matched the URL (plus the global `Router.defaultBeforeLoad`). It is **not inherited** from parent routes — put an auth guard on the leaf route or use `defaultBeforeLoad` for app-wide checks.

`loader` additionally receives:

```ts
{
	signal: AbortSignal; // Aborted if a newer navigation supersedes this one — pass to fetch() to cancel in-flight requests
	attempt: number; // 1-based attempt counter within this fetch: 1 on first try, 2+ on retries
}
```

> **Note:** `gcTime` is independent from `staleTime` — `staleTime` controls when cached data is considered outdated (and needs a refetch), while `gcTime` controls how long the cache entry stays in memory at all once you leave that route. Data can be fresh and still get garbage-collected, or stale and still linger in memory, depending on which you set. The timer starts only when you navigate away from the route and is cancelled if you come back before it fires — it isn't affected by prefetching. This is mainly useful for routes with heavy or fast-changing data (large tables, dashboards with charts) that you don't want lingering in memory indefinitely, even when `maxCacheSize` hasn't been reached yet.
> If a route is both `optimistic` and has `gcTime` set, keep in mind the cached snapshot can disappear while you're relying on it for an instant render — combine the two deliberately, not by default.

### External data cache (TanStack Query)

The router stays data-agnostic: a `loader` can delegate storage and freshness to an external cache (e.g. TanStack Query) passed through `<Router context={{ queryClient }}>`. One route flag keeps the router cache from outranking the external cache.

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

- `queryClient.query()` resolves from the query cache while the fact is fresh and **awaits a refetch once stale**. The queryKey is **fact identity** (`['product', id]`), not route identity — that is where cross-route fact sharing comes from.
- Never `ensureQueryData`: in query-core 5.108 it returns cached data whenever it exists regardless of staleness (refetch only via `revalidateIfStale`, still resolving cached) and it is `@deprecated` → use `queryClient.query()`.
- `<QueryClientProvider client={queryClient}>` wraps the app for components (`useQuery`, `useMutation`); loaders and actions get the client through router context alone.
- Rules: flag the external section `externalCache: true` — the router cache then stores values but never claims freshness there, so route `staleTime` no longer decides freshness on it (and a global `defaultStaleTime` cannot leak in; `gcTime` still governs eviction). Invalidate **facts** from actions (`queryClient.invalidateQueries({ queryKey: ['product', id] })`), not URLs; router `invalidate()` after a TQ invalidate is optional (it only re-runs loaders — use it solely to refresh the loader snapshot while staying on the page); mutations are TQ primitives.

The prefetch window and the `externalCache` flag:

- By default a prefetched snapshot stays fresh for 30 seconds, so the first navigation reuses it **without running the loader** — TanStack Query is never consulted, and a fact invalidated between hover and click renders stale. This is the one place the router cache outranks the external cache.
- The fix is one declaration, not disabling prefetch: flag the external section `externalCache: true` (or `defaultExternalCache` on `<Router>` for every route). Hover prefetch still runs the loader and warms the external cache; **every** navigation re-runs the loader, which resolves from the external cache — the router cache stores values but never claims freshness. What this restores is the division of labor: **facts belong to the external cache; the render snapshot belongs to the router.** The router keeps owning its snapshot's `staleTime`/`gcTime`/`optimistic` — they operate on its copy of the value and no longer outrank the fact.
- For mixed apps (some routes on TanStack Query, some on the router cache), a Router-level default marks router-cache routes too (every navigation refetches) — flag sections instead. The flag is inherited by a section's children (like `layout`), and a child can opt out with `externalCache: false`.

> **Note:** prefetched entries of ordinary routes keep the built-in grace (30s, never shortened by the route's own window) and report it through `useCacheSnapshot()`. Entries of `externalCache` routes are never fresh — the entry is stored with `staleTime: 0`, so the snapshot reports `0` too. An explicit route value beats the `<Router>` default.

Honest limits: `staleTime`/`gcTime`/`optimistic` still operate on the router's **copy** of the loader value (the optimistic snapshot renders the router-cache entry; the gc timer still evicts) — they no longer decide external freshness. See the [playground demo](https://clear-react-router.vercel.app/playground/cache/external/CLR) for the live behavior.

### Nested routes

A child `path` is **appended to the parent pattern**. Write only the new segment(s), not a full absolute path:

```tsx
const routes = createRouter([
	{
		path: '/projects',
		element: <Projects />,
		children: [
			{ path: ':projectId', element: <Project /> }, // -> /projects/:projectId
			{ path: 'new', element: <NewProject /> }, // -> /projects/new
		],
	},
]);
```

A leading `/` is tolerated — `settings` and `/settings` produce the same pattern — but it does **not** make the path absolute. Repeating the parent prefix creates a wrong pattern:

```tsx
// ❌ becomes /projects/projects/p-2 — no URL matches it
{ path: '/projects', children: [{ path: '/projects/p-2', element: <Project /> }] }

// ✅ /projects/p-2
{ path: '/projects', children: [{ path: ':projectId', element: <Project /> }] }
```

In development, `createRouter` warns when a child path repeats the parent prefix, and the router warns when a navigation matches no route. To render a UI for unknown URLs, add a catch-all route.

### Catch-all / 404

Add one route with `path: '*'` as the **last** entry. It matches any depth:

```tsx
const routes = createRouter([
	{ path: '/', element: <Home /> },
	// ...other routes
	{ path: '*', element: <NotFound /> },
]);
```

`/:notFound` matches exactly one segment; a top-level `path: '*'` is the catch-all for all unknown URLs. Keep it last so it doesn't shadow real routes.

A `*` also works as the last segment of a longer pattern, scoping the catch-all to a subtree — `/playground/*` covers `/playground`, `/playground/deep/page` and everything under it, and never matches outside that section. A specific route always wins over a catch-all at the same level, whether top-level or nested.

### Layouts

A route can declare a `layout`: a component that wraps the route's element and is **inherited by every descendant route**. Layouts **stack**: a descendant's own `layout` nests _inside_ the inherited ones, outermost first. Use it for chrome and state that must survive navigation within a subtree — an app shell, a section navbar, tabs, a scroll container, a wizard.

```tsx
const AppShell = ({ children }: { children: ReactNode }) => (
	<div className="shell">
		<TopNav />
		{children}
	</div>
);

const SectionLayout = ({ children }: { children: ReactNode }) => (
	<div className="section">
		<SectionNav />
		{children}
	</div>
);

const routes = createRouter([
	{
		path: '/',
		element: <Home />,
		layout: AppShell, // outermost: wraps everything under /
		children: [
			{
				path: '/settings',
				element: <SettingsHome />,
				layout: SectionLayout, // nests inside AppShell
				children: [
					{ path: '/profile', element: <Profile /> }, // AppShell ⊃ SectionLayout ⊃ Profile
					{ path: '/billing', element: <Billing />, layout: BillingLayout }, // AppShell ⊃ SectionLayout ⊃ BillingLayout ⊃ Billing
				],
			},
		],
	},
]);
```

Semantics to know:

- **Stacked, outermost first.** A descendant's `layout` is added innermost; it never replaces an inherited one. Moving within a subtree keeps every outer layout mounted — entering `/settings` does not remount `AppShell`.
- **No opt-out.** A descendant cannot remove an inherited layout. A full-screen page inside a section must render `{children}` outside the section chrome itself, or sit outside that section.
- **Survives child navigation**, including navigations that run a `loader` (the layouts stay mounted, only the route element below the innermost one swaps). Their state and DOM identity are preserved.
- **Pass a stable reference.** Define a layout at module scope (or keep it stable with `useCallback`). An inline component recreated on each render changes identity and remounts the layout on every navigation.
- **It's a component, not an element** — it receives `children`, so pass `SectionLayout`, not `<SectionLayout />`. The `lazy()` wrapper is not resolved for layouts; use a plain component.
- **First frame.** Until the initial route resolves there is no matched route yet, so layouts are not rendered on the very first loading frame (only the `defaultLoaderFallback` is).
- **Section chrome lives in `layout:`, not inside `element`.** Loading and error states replace the
  element only — a `loaderFallback` or `errorElement` renders inside every declared `layout:` — so chrome
  wrapped manually inside `element` disappears on the first error. Put the header/nav shell in `layout:`
  and let `element` be just the page.

#### Layout-only routes and index children

`element` is optional. A route without it is a pure nesting or redirect node: it contributes
its `layout` and `beforeLoad` to the subtree but renders nothing itself. Its section URL is
served by an **index child** — a child with `path: ''`:

```tsx
const routes = createRouter([
	{
		path: '/projects',
		layout: SectionLayout, // nesting only — no page of its own
		children: [
			{ path: '', element: <ProjectsList /> }, // renders at /projects
			{ path: '/:projectId', element: <ProjectDetail /> }, // renders at /projects/17
		],
	},
]);
```

Notes:

- When several routes match a URL, the router prefers the **renderable** one: an index child
  beats its element-less parent, a specific match always beats the catch-all, and an
  element-less route still wins when it is the only candidate — that is what keeps
  element-less root redirects working (`beforeLoad` runs, the URL is replaced, no page
  flashes).
- A layout-only route without an index child renders nothing at its own URL — add an index
  child when the section URL must show a page.
- Dev-only warning: an index child under a parent that **has** its own element never matches;
  the router tells you to move the page to the index child or drop the parent element.

### `Link`

Component for client-side navigation with prefetch support, active state detection, and pending state styling. Prefetch includes lazy route component preload.

`Link` (like every router hook) works outside `<Router>` — all state lives in a global store, there is no React context. Only back/forward-button handling needs a mounted `<Router>`.

Rule of thumb: `to` for plain URLs, `path` + `params` when you want the pattern checked and segments URL-encoded.

> The `params` prop applies only with `path` — with a bare `to` it is ignored and the href keeps the
> raw pattern (`/tasks/:taskId`). The type system already rejects the mix (and a dev warning fires
> once for untyped/JS usage), so do not silence the TS error with a cast; switch to `path`.

Active matching: `'/'` matches only exactly `'/'`; any other target is active on exact match or — with the default `exact={false}` — on nested URLs too (`/settings` is active at `/settings/profile`). Pass `exact` on contextual links (for example a back-link to `/settings`) when a child URL should not keep the link active.

| Prop                 | Type                                                                                         | Default                            | Description                                                                                                                                                                                                                                                                                                                                            |
| -------------------- | -------------------------------------------------------------------------------------------- | ---------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `to`                 | `string`                                                                                     | required (unless `path` is set)    | Target path as a raw URL. Mutually exclusive with `path`                                                                                                                                                                                                                                                                                               |
| `path`               | `string` (route pattern)                                                                     | required (unless `to` is set)      | Route pattern with `:segments`, e.g. `/product/:productId`. Segments are filled from `params`                                                                                                                                                                                                                                                          |
| `params`             | `Record<string, string \| number>`                                                           | required if `path` has `:segments` | Values for the pattern segments (URL-encoded). A missing param throws at runtime                                                                                                                                                                                                                                                                       |
| `search`             | `string \| Record<string, string \| number \| boolean \| null \| undefined> \| undefined`    | `undefined`                        | Query string or object appended to the target path                                                                                                                                                                                                                                                                                                     |
| `state`              | `unknown`                                                                                    | `undefined`                        | Arbitrary value attached to the navigation entry                                                                                                                                                                                                                                                                                                       |
| `replace` | `boolean` | `false` | Rewrite the current history entry instead of pushing a new one (same semantics as `navigate({ replace: true })`) |
| `as`                 | `(props: ElementProps<T>, state: { isActive: boolean; isPending: boolean }) => ReactElement` | renders `<a>`                      | Render function for using a custom element/component instead of the default <a>. Receives the props to spread onto your element (href, ref, event handlers, className, style, children) as the first argument, and `{ isActive, isPending }` as a separate second argument — kept separate so these values are never accidentally forwarded to the DOM |
| `exact`              | `boolean`                                                                                    | `false`                            | When `false`, the link is also considered active if the current URL starts with `to` (useful for nested routes)                                                                                                                                                                                                                                        |
| `prefetch`           | `'hover' \| 'render' \| 'viewport' \| 'none'`                                                | `Router` config                    | Override the global prefetch strategy                                                                                                                                                                                                                                                                                                                  |
| `hoverPrefetchDelay` | `number`                                                                                     | `Router` config                    | Override the global hover delay                                                                                                                                                                                                                                                                                                                        |
| `onMouseEnter` / `onMouseLeave` | Mouse event handlers                                                              | `undefined`                        | Called on hover (e.g. to animate icons). Your handlers run first — the built-in `hover` prefetch still fires afterwards: the handlers are merged, not overridden                                                                                                                                                                                       |
| `children`           | `ReactNode`                                                                                  | required                           | Content to render inside the link                                                                                                                                                                                                                                                                                                                      |
| `className`          | `string \| ({ isActive, isPending }) => string`                                              | `undefined`                        | CSS class name(s). Can be a function for dynamic styling                                                                                                                                                                                                                                                                                               |
| `style`              | `CSSProperties \| ({ isActive, isPending }) => CSSProperties`                                | `undefined`                        | Inline styles. Can be a function for dynamic styling                                                                                                                                                                                                                                                                                                   |
| `activeClassName`    | `string` optional                                                                            | `'active-link'`                    | Class name applied when the link matches the current URL                                                                                                                                                                                                                                                                                               |
| `pendingClassName`   | `string` optional                                                                            | `'pending-link'`                   | Class name applied when the link's target is loading                                                                                                                                                                                                                                                                                                   |
| `beforeNavigate`     | `() => Promise<void> \| undefined`                                                           | `undefined`                        | Callback fired before navigation                                                                                                                                                                                                                                                                                                                       |

**State values:**

| State       | Type      | Description                                                                   |
| ----------- | --------- | ----------------------------------------------------------------------------- |
| `isActive`  | `boolean` | `true` when the link's `to` matches the current URL considering `exact` value |
| `isPending` | `boolean` | `true` when the target route is currently loading (loader is running)         |

### Accessibility

Active links expose `aria-current="page"` so screen readers announce the current page, and links whose target is loading expose `aria-busy="true"` while the loader runs. Both attributes are omitted when inactive, keeping the DOM clean.

Extra `data-*` and `aria-*` props passed to `<Link>` (e.g. `data-testid`, `aria-label`) are forwarded to the rendered element:

```tsx
<Link to="/about" aria-label="About section" data-testid="about-link">
	About
</Link>
```

When using a custom element via `as`, these attributes arrive in `props` together with everything else — spread them onto the host element as usual.

### Prefetch Strategies

| Strategy     | Behavior                                                                   |
| ------------ | -------------------------------------------------------------------------- |
| `'hover'`    | Prefetches when the user hovers over the link (with configurable delay)    |
| `'render'`   | Prefetches immediately when the link is rendered                           |
| `'viewport'` | Prefetches when the link enters the viewport (using Intersection Observer) |
| `'none'`     | No prefetching                                                             |

> A prefetched entry is considered fresh for the built-in grace window (30 seconds; never shortened by the route's `staleTime`) unless the route is flagged `externalCache`, in which case every navigation re-runs the loader — see [External data cache](#external-data-cache-tanstack-query). The first navigation within the window reuses the entry without running the loader; after that, the route's normal `staleTime` applies (by default `0`, so the next revisit revalidates). A longer route `staleTime` is never shortened by prefetching.
>
> These strategies belong to `<Link>` — they warm routes the user is already looking at. Interactive elements that navigate without a `<Link>` (table rows, cards, dropdown items) and idle warmup are covered by [`usePrefetch()`](#useprefetch).

### Custom elements via `as`

When using `as` to render a custom component instead of the default `<a>`, your component **must spread all received props onto the underlying host element** — including `ref`. If any prop is dropped, the corresponding feature silently stops working (no error is thrown):

- Missing `ref` → `viewport` prefetch never triggers (the `IntersectionObserver` has nothing to observe).
- Missing `onClick` → navigation doesn't happen, the link just does nothing.
- Missing `onMouseEnter`/`onMouseLeave` → `hover` prefetch doesn't trigger.
- Missing `href` → the link isn't reachable via keyboard, screen readers, "open in new tab", etc.

```tsx
// ✅ correct — every prop is forwarded to the host element
const Button = ({ children, ...props }: ElementProps<HTMLButtonElement>) => <button {...props}>{children}</button>;

// ❌ wrong — ref, event handlers, and href are silently dropped
const Button = ({ children }: { children: ReactNode }) => <button>{children}</button>;
```

If you only want to add or override specific props (e.g. add a `variant`), spread the received props first, then apply your own on top:

```tsx
const Button = ({ children, ...props }: ElementProps<HTMLButtonElement>) => (
	<button {...props} className={`btn ${props.className ?? ''}`}>
		{children}
	</button>
);
```

> **Note:** Because `as` is called as a plain function rather than rendered via JSX, avoid using React hooks (`useState`, `useEffect`, etc.) inside the function you pass to `as` — it isn't tracked by React as a separate component in the fiber tree. A function written for `as` (like `Button` above, which takes a second `state` argument) also isn't a valid standalone React component and shouldn't be rendered directly as `<Button />` elsewhere.

**Example:**

```tsx
import { Link, type ElementProps } from 'clear-react-router';

const Button = (
  { children, ...rest }: ElementProps<HTMLButtonElement>,
  { isActive }: { isActive: boolean }
) => (
  <button {...rest} style={{ background: isActive ? 'tomato' : 'green' }}>
    {children}
  </button>
);

<Link to="/about" as={Button}>To about page</Link>

For third-party components (MUI, Chakra, etc.), wrap them in an inline arrow function — most of them accept a
single `props` argument and forward it to the host element themselves:

import { Button } from '@mui/material';

<Link
  to="/about"
  as={(props, { isActive }) => <Button {...props} variant={isActive ? 'contained' : 'text'} />}
>
  To about page
</Link>
```

### Styling link states with CSS

Before reaching for `as`, check whether CSS is enough: active and loading states are already
in the DOM — `Link` sets `aria-current="page"` on the active link (plus your `activeClassName`)
and `aria-busy="true"` while the target is loading. Attribute selectors cover most custom
designs with zero JS, keeping the native `<a>` semantics (keyboard focus, right-click,
screen readers) intact:

```tsx
<Link to="/playground/settings" aria-label="Settings" className="gear-link">
	<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" aria-hidden="true">
		<path d="..." />
	</svg>
</Link>
```

```css
/* Active page — no state plumbing needed */
.gear-link[aria-current='page'] {
	color: steelblue;
}
/* CSS beats SVG presentation attributes (fill="none"), so this fills the icon: */
.gear-link[aria-current='page'] svg {
	fill: steelblue;
	stroke: steelblue;
}
/* Target is loading: */
.gear-link[aria-busy='true'] {
	opacity: 0.6;
}
```

Reach for `as` only when the element itself must change (a `<button>`, a UI-kit component)
— for looks alone, attributes + CSS are simpler and accessible by default.

### Prefetch examples

```tsx
// Global prefetch: hover with 100ms delay
<Router routes={routes} defaultPrefetch="hover" defaultHoverPrefetchDelay={100} />

// Override for a specific link
<Link to="/heavy-page" prefetch="viewport">
  Heavy Page
</Link>

// Disable prefetch for a specific link
<Link to="/admin" prefetch="none">
  Admin Panel
</Link>
```

### Appearance and behavior examples

```tsx
// With custom active/pending classes
<Link to="/settings" activeClassName="active-nav-link" pendingClassName="loading-nav-link">
  Settings
</Link>

// With dynamic className
<Link to="/dashboard" className={({ isActive, isPending }) => isActive ? 'text-blue-600' : isPending ? 'text-gray-400' : 'text-gray-600'}>
  Dashboard
</Link>

// With dynamic style and search object
<Link to='/profile' search={{ user: 'John Doe' }} style={({ isActive }) => ({ fontWeight: isActive ? 'bold' : 'normal' })}>
  Profile
</Link>

// Use `beforeNavigate`
<Link to="/details" beforeNavigate={saveDashboardData}>
  Admin Panel
</Link>

// `exact={false}` — active for nested routes too
// e.g. active when current URL is "/settings" or "/settings/profile"
<Link to="/settings" exact={false}>
  Settings
</Link>
```

**Important**: prefetch="render" should be used sparingly, as it preloads data immediately when the link is rendered, which may cause unnecessary network requests.

## Retry

Sometimes a request may fail because of a temporary network issue or a short-lived server problem. Instead of immediately rendering the error state, you can configure the router to automatically retry loading route data.

### Route-level retry

```tsx
{
  path: '/posts',
  loader: loadPosts,
  retry: 3,
}
```

`retry: 3` means the router will make up to **3 additional attempts** after the initial failed request (up to **4 attempts** in total).

You can also specify a delay between attempts:

```tsx
{
  path: '/posts',
  loader: loadPosts,
  retry: {
    count: 3,
    delay: 500,
  },
}
```

### Global retry

To apply the same retry policy to all routes, use `defaultRetry`:

```tsx
<Router routes={routes} defaultRetry={2} />
```

or with a delay:

```tsx
<Router routes={routes} defaultRetry={{ count: 2, delay: 500 }} />
```

A route-level `retry` always overrides `defaultRetry`.

### How it works

Unlike many routing libraries, retry is **not limited to the initial loader execution**.

The retry policy is applied to the router's **cache revalidation mechanism**, so it automatically works for every operation that reloads route data, including:

- Initial route loading
- Cache revalidation
- `invalidate()`
- `prefetch()`

This ensures consistent behavior regardless of how the data is being refreshed.

### Why?

The router treats the route loader as the single source of truth for route data. Since every data refresh goes through the same cache revalidation pipeline, retry is configured once and automatically applies everywhere without any additional code.

### `redirect`

Function provided to `beforeLoad` for programmatic redirection.

**Type:** `(arg: Location | string) => Promise<void>`

```tsx
import type { createRouter } from 'clear-react-router';

const routes = createRouter([
	{
		path: '/dashboard',
		element: <Dashboard />,
		beforeLoad: ({ context, redirect }) => {
			if (!context.isAuthorized) return redirect('/');
		},
	},
]);

const routes = createRouter([
	{
		path: '/dashboard',
		element: <Dashboard />,
		beforeLoad: ({ context, redirect }) => {
			if (!context.isAuthorized) return redirect({ pathname: '/login', state: { from: '/dashboard' } });
		},
	},
]);

const routes = createRouter([
	{
		path: '/user/:userId',
		loader: async ({ params, context, setContext }) => {
			const user = await fetchUser(params.userId);
			setContext({ ...context, currentUser: user });
			return { user };
		},
		beforeLoad: async ({ context, setContext, redirect }) => {
			if (!context.token) return redirect('/login');
			setContext({ ...context, lastVisit: Date.now() });
		},
	},
]);
```

### Usage with Parameters

The `loader`, `beforeLoad`, and `afterLoad` hooks receive `params` (extracted from the URL) and `context` as arguments. This allows you to handle route-specific logic directly in the route configuration, keeping your components focused on rendering.

```tsx
import type { createRouter } from 'clear-react-router';

const routes = createRouter([
	{
		path: '/user/:userId', // bracket form '/user/[userId]' is equivalent
		element: <UserProfile />,
		loader: async ({ params, context }) => {
			// params.userId is available from the URL
			const user = await fetchUser(params.userId);
			return { user };
		},
		beforeLoad: async ({ params, context, redirect }) => {
			// Authentication check
			if (!context.isAuthorized) {
				return redirect('/login');
			}
			// Validate parameter
			if (!params.userId || !isValidUserId(params.userId)) {
				return redirect('/users');
			}
		},
		afterLoad: ({ params, context }) => {
			// Analytics or side effects
			console.log(`User ${params.userId} loaded`);
		},
	},
]);
```

## Route Actions

Defines route-specific actions for handling data mutations such as creating, updating, or deleting resources.

Actions are available through the `useSubmitAction`, `useAction` and `useRouteActionState` hooks. After a
successful action, the route where the action was triggered — plus its cached children — is **automatically invalidated** — for
every action hook, without configuration. Because of that, never add the current route to a manual
`invalidate([...])` after an action: the automatic invalidation plus a manual one means a second
refetch (which can even swallow a one-shot server failure and make a rollback look broken). Manual
invalidation lists after an action are for **related** routes only.

`actions` are **per-leaf**: declare them on every route whose components call the action hooks —
they are not inherited from parent routes (unlike `layout`/`externalCache`). Declaring `actions` on
a section does nothing for its leaves, and the hooks error with the fix in the message.

```tsx
actions?: ({ params, context, searchParams, setContext, location }) => ({
  save: async (data: PostInput) => await api.updatePost(params.id, data), // any payload type — checked at useSubmitAction<PostInput>()
  remove: async () => await api.deletePost(params.id), // no-payload actions work as-is
})
```

Declare the payload type at the hook — see [Typed payloads](#typed-payloads) under `useSubmitAction`.

#### Arguments

```ts
{
	params: Record<string, string>; // Route parameters
	context: Record<string, unknown>; // Router context
	setContext: Dispatch<SetStateAction<Record<string, unknown>>>; // Updates the router context
	searchParams: Record<string, string>; // URL search parameters — repeated keys collapse to the last value
	urlSearchParams: URLSearchParams; // Standard accessor for repeated keys: urlSearchParams.getAll('tag')
	location: Location; // Route location
}
```

#### Returns

A record where each key is an action name and each value is a function accepting an object data argument.

## useSubmitAction()

`useSubmitAction` wraps a route's `action` with submission state (`isSubmitting`, `data`, `error`) and gives you two ways to trigger it — a ready-made `onSubmit` for native forms, or a raw `submit(data)` you can call from any form library.

```tsx
import { useSubmitAction } from 'clear-react-router';

const CreateUserForm = () => {
	const { onSubmit, isSubmitting, error } = useSubmitAction('createUser');

	return (
		<form onSubmit={onSubmit}>
			<input name="email" disabled={isSubmitting} />
			<button disabled={isSubmitting}>Create</button>
			{error && <span>{error.message}</span>}
		</form>
	);
};
```

`submit(data)` accepts a plain JS object, so it works with any form library that gives you validated values — not just native `<form>` submissions.

Like every action hook, `useSubmitAction` invalidates the route where the action ran (plus its cached
children) automatically after a successful submission — list related routes in `invalidate([...])`
manually if needed, but never the current route (double refetch).

### Typed payloads

Declare the payload type once at the hook and every call is checked against it; the route `action` then receives it fully typed — no `Record<string, unknown>` casts:

```tsx
const routes = createRouter([
	{
		path: '/settings',
		element: <SettingsPage />,
		actions: () => ({
			save: async (data: SettingsInput) => saveSettings(data), // fully typed, no casts
		}),
	},
]);

const { submit } = useSubmitAction<SettingsInput>('save');
submit({ delayMs: 300 }); // checked
submit({ delayMs: 'oops' }); // compile error
```

The type argument is manual — actions are selected by a string at runtime, so the compiler cannot infer it from the route config (typed route trees are a larger project). Handlers without a custom type (`async () => 'ok'`, legacy `Record<string, unknown>` handlers) keep working unchanged.

```tsx
import { useForm } from 'react-hook-form';

const { register, handleSubmit } = useForm<FormValues>();
const { submit, isSubmitting } = useSubmitAction('createUser');

<form onSubmit={handleSubmit(submit)}>
	<input {...register('email')} disabled={isSubmitting} />
</form>;
```

Arguments:

| Argument            | Type                                    | Default     | Description                                                                                               |
| ------------------- | --------------------------------------- | ----------- | --------------------------------------------------------------------------------------------------------- |
| `action`            | `string`                                | —           | The action key defined in the route's `actions`                                                           |
| `options.onSuccess` | `(data: unknown) => void \| undefined`  | `undefined` | Called after a successful submission                                                                      |
| `options.onError`   | `(error: unknown) => void \| undefined` | `undefined` | Called if the action throws                                                                               |
| `options.autoReset` | `boolean \| undefined`                  | `true`      | Reset the form element after a successful native submission (`onSubmit` only — has no effect on `submit`) |

Return value:

| Field          | Type                                                                                  | Description                                             |
| -------------- | ------------------------------------------------------------------------------------- | ------------------------------------------------------- |
| `submit`       | `(data: Payload) => Promise<{ data: unknown; error: Error \| null }>` — `Payload` from the type argument, `Record<string, unknown>` by default | Runs the action directly, from any form data source     |
| `onSubmit`     | `(evt: SubmitEvent<HTMLFormElement>) => Promise<void>`                                | Ready-made handler for a native `<form onSubmit={...}>` |
| `data`         | `unknown`                                                                             | Result of the last successful submission                |
| `error`        | `Error \| null`                                                                       | Error from the last failed submission                   |
| `isSubmitting` | `boolean`                                                                             | `true` while the action is in flight                    |

> The native `onSubmit` handler converts the form via `Object.fromEntries(new FormData(...))` —
> if your form has multiple fields sharing the same `name` (checkbox groups, `<select multiple>`),
> only the last value survives. Use `submit(data)` with your own data source (e.g. React Hook Form)
> if you need to preserve multiple values per field.

## useAction()

`useAction` provides direct access to a route action.

### Arguments

| Argument  | Type      | Description                                                                                              |
| --------- | --------- | -------------------------------------------------------------------------------------------------------- |
| `action`  | `string`  | Name of the route action to execute. Must match a key returned from the route's `actions` configuration. |
| `options` | `Options` | Optional callbacks invoked after the action succeeds or fails.                                           |

```ts
type Options = { onSuccess?: (args: unknown) => void; onError?: (args: unknown) => void };
```

```tsx
const save = useAction('save');
const handleClick = async () => await save({ data: 'Hello world!' });

<button onClick={handleClick}>Save</button>;
```

`useAction` automatically invalidates the route where the action was triggered (plus its cached children) after a successful action, causing `loader` to run again in the background. This remains the same route even if the user navigates away while the action is in flight.

This hook is useful when the mutation is triggered programmatically, such as from dialogs, context menus, drag-and-drop interactions, keyboard shortcuts, or custom UI components.

### `useRouteActionState()`

The stateful sibling of `useAction`: same action lookup, but returns reactive state — no manual
`isPending` bookkeeping around the call:

> **Renamed from `useActionState`** (next major): the old name collided with React 19's built-in
> hook — form state, not an action runner — and a wrong import compiled until the first call,
> where the signatures diverge. If upgrading, update imports to `useRouteActionState`.

```tsx
const { run, isPending, data, error } = useRouteActionState('refresh', {
	onSuccess: () => toast('Updated'),
});

<button disabled={isPending} onClick={() => run({ id: 7 })}>
	{isPending ? 'Refreshing…' : 'Refresh'}
</button>;
```

| Field | Type | Description |
| --- | --- | --- |
| `run` | `(data: Payload) => Promise<{ data: unknown; error: Error \| null }>` | Runs the route action (and its automatic invalidation) |
| `isPending` | `boolean` | `true` while the action is in flight |
| `data` | `unknown` | Result of the last successful run |
| `error` | `Error \| null` | Error of the last failed run |

`Payload` is typed by the hook's type argument (`useRouteActionState<Payload>('action')`), same as
`useSubmitAction`. `useRouteActionState` keeps its state per component instance — two components
calling the same action track their own runs; it has no global pending store. Use `useAction`
when you only need a callable, `useRouteActionState` when the button should know it's working,
`useSubmitAction` for native `<form>` flows.

### Optimistic updates

The router cache is read-through (there is no `setQueryData` — see the note under
[`useInvalidate()`](#useinvalidate)), so an optimistic value lives in the **component**,
backed by the action's automatic invalidation for the authoritative refresh:

```tsx
import { useState } from 'react';
import { useLoaderState, useRouteActionState } from 'clear-react-router';

type Task = { id: string; title: string; done: boolean };

const TaskRow = ({ task }: { task: Task }) => {
	const { data } = useLoaderState<{ tasks: Task[] }>();
	const { run, isPending } = useRouteActionState('toggleTask');

	// Local mirror: the only place the optimistic value lives.
	const [override, setOverride] = useState<boolean | null>(null);
	const current = override ?? data.tasks.find(t => t.id === task.id)!.done;

	const toggle = async () => {
		setOverride(!current); // 1. apply optimistically
		const { error } = await run({ id: task.id }); // 2. mutate
		if (error) {
			setOverride(null); // 3. roll back — surface `error` as a banner
			return;
		}
		setOverride(null); // 4. drop the mirror — the action's automatic
		// invalidation has refreshed the loader data; the server value now rules.
	};

	return (
		<label>
			<input type="checkbox" checked={current} disabled={isPending} onChange={toggle} />
			{task.title}
		</label>
	);
};
```

Four steps, worth keeping explicit because each one encodes a rule:

1. Apply the change to local state immediately — the loader data stays untouched.
2. Run the action. It invalidates **the route it ran on automatically** — never add the current
   route to a manual `invalidate([...])`: the second refetch can swallow a one-shot server
   failure and make the rollback look broken. Manual lists are for **related** routes only.
3. On error, roll back by clearing the override and surface the error (a silent rollback reads
   as flaky UI).
4. Drop the override after the refetch lands, not before — otherwise the loader's stale data
   flashes between action success and refetch completion (`keepPreviousData: true` on the route
   holds the old data during that refetch).

Gotchas:

- Keep the override as the single derived value (as above) — recomputing it from props
  mid-flight breaks rapid toggles of the same row.
- Never write into `useLoaderState().data` — it is the cache projection; the next render
  discards it.
- Optimism is **per screen**: another screen showing the same entity updates via its own
  refetch (navigate or `invalidate()`). If a mutation must update several live screens at
  once, that is a client store's job — `externalCache: true` plus an external cache.

If the pattern repeats in your app, extract it **locally** — the router intentionally ships
no `useOptimisticValue` hook. The local hook should own the value and the rollback only:

```tsx
// App-local; not part of the library API.
const { value, isPending } = useOptimisticValue(task.done, next => run({ id: task.id, done: next }));
```

while invalidation lists and payload typing stay at the call site — that boundary is what
keeps the abstraction from hiding the router's semantics.

### Error Boundaries

You can provide a custom error boundary to catch rendering errors in route components. This is useful for preventing the entire app from crashing when a specific route fails to render.

```tsx
import { Router } from 'clear-react-router';
import { routes } from './routes';
import { ErrorBoundary } from './components/ErrorBoundary';

const App = () => <Router routes={routes} errorBoundary={ErrorBoundary} />;
```

**Note:** The `errorBoundary` prop only catches render-time errors in route components. It does not catch errors in `loader` or `beforeLoad` — those are handled by the router's `errorElement` mechanism.

## Hooks

### `useNavigate()`

Returns a function to navigate programmatically. Accepts a string (pathname, optionally with a `?query`), a `NavigationLocation` object (`pathname`, or typed `path` + `params` — see below), or `-1` to go back.

```tsx
type NavigationLocation = {
	pathname: string;
	search?: string | Record<string, string | number | boolean | null | undefined>;
	state?: unknown;
	replace?: boolean; // rewrite the current history entry instead of pushing a new one
};

const navigate = useNavigate();

navigate('/about'); // string
navigate({ pathname: '/user/123', search: { user: 'Jane Doe' }, state: { from: 'home' } }); // NavigationLocation
navigate({ pathname: '/dashboard', replace: true }); // e.g. after login, so /login stays out of history
navigate(-1); // go back
```

Redirects declared in `beforeLoad` (`redirect(...)`) always rewrite the current history entry — the user never saw the intermediate URL, so the Back button must not return into the redirect loop.

**Note:** Navigation state can be accessed via [`useLocation()`](#uselocation):

```tsx
const navigate = useNavigate();
navigate({ pathname: '/profile', state: { userId: 123 } });

// In Profile component
const { state } = useLocation();
console.log(state); // { userId: 123 }
```

### `useParams<T>()`

Returns route parameters object.

```tsx
const params = useParams<{ userId: string }>();
// URL: /user/123 → params.userId === '123'
```

Pass a path pattern instead of a shape to infer it — no manual type needed:

```tsx
const { productId } = useParams<'/product/:productId'>();
// productId: string
```

### Typed paths with `path` + `params`

`Link` and `useNavigate` accept raw URLs via `to` / `pathname` as usual. For type-checked
navigation, pass a route pattern via `path` with matching `params` instead — the router
interpolates the segments (values are URL-encoded, a missing param throws):

```tsx
<Link path="/product/:productId" params={{ productId: '7' }} />;
navigate({ path: '/product/:productId', params: { productId: '7' } });
```

Parameter names and presence are checked from the literal itself: a missing `params`
or a wrong param name is a compile error. `params` values accept `string | number`.

Declarative and imperative forms are equivalent — this link:

```tsx
<Link path="/nest/:nestId/item/:itemId" params={{ nestId, itemId }}>
	{itemId}
</Link>
```

does the same as this button:

```tsx
const navigate = useNavigate();

<button onClick={() => navigate({ path: '/nest/:nestId/item/:itemId', params: { nestId, itemId } })}>{itemId}</button>;
```

Same type-checking, same interpolation. Use links for navigation, buttons with `navigate`
for actions that end in navigation (submit-then-go, confirm dialogs).

The library's part ends here: generic types (`LinkProps<T, TPath>`, `NavigatePathArg`,
`ParamsFor`) that pick up whatever union you give them. Everything above that is a
userland pattern — adopt it ladder-style, each rung optional:

- **Rung 0 — nothing.** Plain `<Link to="...">` works exactly as before, no unions,
  no imports, no files. Proven by the library's own suite, which has no union anywhere.
- **Rung 1 — `path` + `params` on plain `Link`.** No union, no wrapper, no setup:
  TypeScript infers the pattern from the `path` literal itself and checks `params`
  against it:
    ```tsx
    <Link path="/product/:productId" params={{ productId: '7' }} /> // ok
    <Link path="/product/:productId" />                             // error: params missing
    <Link path="/product/:productId" params={{ id: '7' }} />        // error: wrong param name
    ```
    But path _existence_ is unchecked — there is no list to check against, so this
    compiles silently:
    ```tsx
    <Link path="/playgroud/cache" /> // typo, no error (no union knows the routes)
    ```
    In other words: rung 1 checks internal consistency (`path` ↔ `params`), not the
    outside world (path ↔ app routes). That half needs a union — rung 3.
- **Rung 2 — thin wrapper, no union.** Gives the pattern a name without any type file:

    ```tsx
    import { Link, type LinkProps } from 'clear-react-router';

    export const AppLink = <T extends HTMLElement = HTMLAnchorElement>(props: LinkProps<T>) => <Link {...props} />;
    ```

- **Rung 3 — wrapper + union.** Binds one union for existence checking:

    ```tsx
    type AppPaths = '/cache' | '/product/:productId';

    export const AppLink = <T extends HTMLElement = HTMLAnchorElement>(props: LinkProps<T, AppPaths>) => (
    	<Link {...props} />
    );

    <AppLink path="/product/:productId" params={{ productId: '7' }} /> // ok
    <AppLink path="/playgroud/cache" /> // error: not in AppPaths
    ```

The union is generated by script or hand-written.
Keep it next to the routes so drift is visible in review; a forgotten path fails
compilation at usage (fail-closed), a leftover entry is harmless.

### `useLocation()`

Returns current location `{ pathname, search, state }`.

```tsx
type Location = {
	pathname: string;
	search?: string;
	state?: unknown;
	prevLocation?: Omit<Location, 'state' | 'prevLocation'>;
};

const { pathname, search, state } = useLocation();
```

### Where you came from

Every `location` carries `prevLocation` — the pathname and search of the route you
navigated away from. Useful for a contextual "Back" link, or for redirect logic in
`beforeLoad`:

```tsx
const location = useLocation();

<Link to={location.prevLocation?.pathname ?? '/'}>← Back</Link>;
```

```tsx
// beforeLoad
beforeLoad: async ({ location, redirect }) => {
	if (!isAuthenticated && location.prevLocation?.pathname !== '/login') {
		await redirect('/login');
	}
};
```

> `prevLocation` reflects only the immediately preceding route — it doesn't accumulate
> a full navigation history, and it's `undefined` on the very first render (nothing to
> navigate away from yet).

### `useLoaderState<T>()`

Returns the cached data loaded by the current route's `loader`, along with any errors from `loader` or `beforeLoad`. Data is cached, but whether a revisit reuses it depends on `staleTime`: by default cached data is stale immediately and the loader runs again.

> If a **background** revalidation of the displayed route fails (see [`onBackgroundError`](#router)), `data` stays on screen and `loaderError` is set next to it — render a small "stale data" banner from the same component. The page is only replaced by `errorElement` when there is nothing to display (e.g. the initial load fails).

**Returns:**

| Property          |      Type       | Description                                 |
| ----------------- | :-------------: | ------------------------------------------- |
| `data`            |       `T`       | The data returned from the route's `loader` |
| `loaderError`     | `Error \| null` | Error from the `loader` (if any)            |
| `beforeLoadError` | `Error \| null` | Error from the `beforeLoad` hook (if any)   |

```tsx
const UserProfile = () => {
  const { data, loaderError, beforeLoadError } = useLoaderState<User>();
```

### Caching behavior:

- The loader result is cached. Without `staleTime` (and without `defaultStaleTime`), the entry is stale immediately, so navigating back to the same route runs the loader again. Set `staleTime` to reuse data within a time window:

```tsx
{
  path: '/user/:userId',
  loader: async ({ params }) => fetchUser(params.userId),
  staleTime: 60000, // 1 minute — cache is fresh for 60 seconds
}
```

- Use `staleTime: Infinity` when data should stay fresh until it is explicitly invalidated, garbage-collected or evicted.

- The cache is bounded by `maxCacheSize` — once the limit is reached, the least recently used entry is evicted to make room for a new one, regardless of whether it's still fresh. The currently active route's entry is never evicted. This caps memory usage for apps with many high-cardinality dynamic routes (e.g. `/product/:id` across a large catalog). It defaults to a device-aware value (lower on mobile) and can be overridden on the `Router`:

```tsx
<Router routes={routes} maxCacheSize={200} />
```

### `useCacheSnapshot()`

Returns a read-only snapshot of the loader cache — intended for devtools panels, debugging, and cache
monitoring. Requires `<Router enableCacheSnapshot>`; while the flag is off the snapshot is empty and nothing is built.

```tsx
import { useCacheSnapshot } from 'clear-react-router';

const CachePanel = () => {
	const entries = useCacheSnapshot();

	return (
		<ul>
			{entries.map(entry => (
				<li key={entry.path}>
					{entry.path} — {entry.reason ?? 'unknown'} —{' '}
					{entry.isCached ? (entry.isLoading ? 'revalidating' : 'cached') : 'loading'}
				</li>
			))}
		</ul>
	);
};

<Router routes={routes} enableCacheSnapshot />;
```

```ts
type CacheReason = 'navigation' | 'prefetch' | 'invalidate' | 'polling';

type CacheSnapshotEntry = {
	path: string; // pathname + search
	data: unknown; // loader result; undefined while the first load is in flight
	timestamp: number; // when the entry was written (ms since epoch)
	staleTime: number | undefined; // effective freshness window: prefetch grace, route/default staleTime, or 0 for externalCache
	reason?: CacheReason; // what wrote the entry last
	gcExpiresAt: number | undefined; // GC deadline, if a GC timer is pending
	gcDuration: number | undefined; // the route's gcTime, for progress display
	isCached: boolean; // a loader result exists in memory (fresh or stale)
	isLoading: boolean; // a loader for this path is currently running
};

type CacheSnapshot = CacheSnapshotEntry[];
```

Notes:

- The snapshot is a projection, not a second cache — changing it does nothing.
- Entries appear for in-flight first loads too (`data: undefined`, `isCached: false`, `isLoading: true`), so a devtool never misses a request.
- A cached entry being revalidated has `isCached: true` and `isLoading: true`; read `data` to show the previous result while it refreshes.
- Mounting the hook refreshes the snapshot, so a panel opened after navigation still sees existing entries.
- `enableCacheSnapshot` is process-wide (the router is a singleton): if several `<Router>`s render with different values, the last rendered one wins. Enable it only when a consumer is actually mounted.

### `useInvalidate()`

Returns a function that revalidates **cached** route data. Calling `invalidate()` clears cached route data and immediately runs the corresponding route `loader` again.

#### Current route

Revalidate the currently active route:

```tsx
const invalidate = useInvalidate();

await invalidate();
```

#### Specific route

Revalidate any registered route by passing its pathname:

```tsx
await invalidate('/posts');
```

#### Multiple routes

You can revalidate several routes at once by passing an array of pathnames:

```tsx
await invalidate(['/posts', '/profile', '/settings']);
```

#### Dynamic routes

Pass a concrete dynamic pathname to revalidate only that cached route:

```tsx
await invalidate('/post/17');
```

Only `/post/17` is refetched; cached `/post/1` and `/post/42` are left untouched.

Pass a dynamic route pattern to revalidate every cached route that matches it:

```tsx
await invalidate('/post/[id]'); // or await invalidate('/post/:id')
```

This revalidates all cached routes such as:

```text
/post/1
/post/17
/post/42
```

Pattern-based invalidation is cache-only: it never sends `:param`/`[param]` to a loader.
If no cached route matches, nothing is fetched.

> Bracket syntax (`[param]`) is an **invalidation-pattern** form of `:param` — both forms are accepted here so you can copy a route pattern straight into `invalidate()`. A trailing `*` also works as a pattern segment: it targets the cached subtree of a catch-all route, e.g. `invalidate('/files/*')` revalidates every cached entry under `/files` — while `'*'` as a standalone argument (see below) revalidates the whole cache. Like other patterns, it is cache-only: never-visited routes are not fetched.

This also works for nested dynamic routes:

```tsx
await invalidate('/post/[id]/comment/:commentId');
```

#### Force revalidation

By default concrete pathnames are always revalidated, even if they were never cached
— this also makes `invalidate()` work on an error page with an empty cache.
Pass `{ force: false }` to go back to cache-only revalidation:

```tsx
await invalidate('/about', { force: false });
```

Explicit `{ force: true }` behaves the same as the default for concrete paths. Pattern
targets stay cache-only regardless of `force`.

#### Everything in the cache

`'*'` as a standalone argument revalidates **every cache entry**, across all routes and search variants:

```tsx
await invalidate('*');
```

It is cache-only, like patterns: routes the user never visited are not fetched, and on an empty
cache it resolves to an empty result without any requests. Typical use cases: signing out,
switching the active workspace — anything that makes every cached page obsolete at once.

#### Stale-only revalidation

By default, `invalidate` deletes matching cache entries and refetches them.
Pass `{ staleOnly: true }` to only revalidate entries that are already stale, leaving fresh ones untouched:

```tsx
await invalidate('/notes', { staleOnly: true });
```

Note: `staleOnly` disables the default force — uncached paths are left alone, so no new
network requests are started for routes you never visited.

#### Including child routes

A mutation usually stales a whole branch of data, so `invalidate(path)` revalidates the route
**together with its cached child routes by default**:

```tsx
await invalidate('/posts'); // children included
await invalidate('/posts', { withChildren: false }); // the route itself only
```

Child routes are cache-only: if the following routes have been visited:

```text
/posts
/post/17
/post/23
/post/42/comments
```

then:

```tsx
await invalidate('/posts');
```

will revalidate the cached child routes:

```text
/post/17
/post/23
/post/42/comments
```

Routes below `/posts` that were never visited are not fetched — invalidation never starts loads
for pages that have no cache entry. The same applies to `'*'` and to `force`: only the paths you
pass explicitly are fetched when uncached, children and `'*'` stay cache-only.

#### Status transitions

When the revalidated path matches the currently active `pathname + search`, a successful
revalidation also resets its status to `active`, while a failed one sets it to `error` — so
recovering from an error page is just `await invalidate()`:

```tsx
// On an errorElement: refetch, and show the page again on success
await invalidate();
```

Revalidating any other route or search variant never touches the current page status —
background refreshes stay invisible. Note that invalidating a pathname revalidates every
cached search variant of that pathname.

#### Returns

An array of objects with the following structure:

```ts
{
	path: string;
	data: unknown;
	error: unknown;
}
```

Each object represents a revalidated route, where `path` is the route pathname, `data` is the revalidated loader result, and `error` is the loader error, if any.

#### Notes

- Without `force: false`, concrete pathnames you pass are always revalidated (and stored in the cache), even if they were never cached. Dynamic patterns only revalidate cached matches and never fetch the pattern itself. Pass `{ force: false }` to revalidate **only routes that already have cached data**.
- With `{ staleOnly: true }`, uncached paths are never fetched — the default force does not apply.
- Cached data is cleared before the new loader starts.
- When used as an event handler, wrap the call in an arrow function:

```tsx
<button onClick={() => invalidate()}>Refresh</button>
```

Passing `invalidate` directly (`onClick={invalidate}`) is not supported because React passes a `MouseEvent` object to event handlers.

#### Why there is no `setQueryData`

The router cache is **read-through**: it is only ever written by the loader pipeline
(navigation, prefetch, invalidate, polling). There is no public cache-write API — the loader
stays the single source of truth, and userland code can never overwrite what the revalidation
pipeline owns. In-screen optimistic updates are a component-level pattern (see the skill
reference "Optimistic mutations"); cross-screen mutations belong to an external store wired
via [`externalCache`](#router) — the router owns the URL, the external cache owns the data.

### `usePrefetch()`

Returns a stable function that starts a `<Link prefetch>` flight — lazy chunk preloaded and
`loader` started with the same 30-second grace — for a target you choose in code, with no
navigating and no link element involved.

**The main case: navigation that never goes through `<Link>`.** In data-heavy applications half
the transitions are not links: a table row with `onClick`, a kanban card, a dropdown item, a
custom select. `<Link>`'s hover/viewport strategies do not exist for them — the user hovers a
row and the router never hears about it. `usePrefetch` restores the same behavior at any
interactive element:

```tsx
const navigate = useNavigate();
const prefetch = usePrefetch();

<tr
	onMouseEnter={() => prefetch(`/tasks/${task.id}`)}
	onClick={() => navigate(`/tasks/${task.id}`)}
/>
```

The second case is a warmup with no interaction cue at all — the screen the user will most
likely open next, warmed while the browser is otherwise idle:

```tsx
function Warmup({ routes, ready }: { routes: string[]; ready: boolean }) {
	const prefetch = usePrefetch();

	useEffect(() => {
		if (!ready) return;
		const id = requestIdleCallback(() => {
			for (const route of routes) prefetch(route); // the queue runs them 4 at a time
		});
		return () => cancelIdleCallback(id);
	}, [ready, routes, prefetch]);

	return null;
}
```

`requestIdleCallback` is not decoration here: without it the effect fires at mount and a dozen
loaders compete with the page the user is actually looking at.

#### What a warmup is worth

The two things a flight carries age differently:

- **Code never goes stale.** Preloading the lazy chunk of a heavy page (big table, chart library)
  is a pure win at any distance — a downloaded chunk stays downloaded.
- **Data goes stale on the route's terms.** The prefetched entry is fresh for the built-in
  30-second grace (never shortened by the route's `staleTime`). Warm the data long before the
  visit and the load was wasted; the server already did the work for nobody.

The queue caps concurrency at 4 desktop / 2 mobile so a long list never hits the server all at
once, and a prefetch never supersedes a flight already running.

#### Semantics

- Input: a string (pathname, optionally with `?query` — the query is part of the cache key) or a
  `Location` object — same grammar as `useNavigate` minus back/typed-path.
- The returned function never changes identity between renders, so it can live in effect
  dependency arrays.
- An optional second argument accepts an `AbortSignal` (for example a controller aborted on
  unmount).
- Best-effort, not navigation: an invalid target resolves quietly, loader errors are swallowed.
  Nothing is awaited for rendering — do not build UI state on the result.

#### Warmup vs `invalidate()`

`invalidate()` with a concrete uncached path also fetches — but the entry is written with the
**route's own `staleTime`** (no 30-second grace). With the default `staleTime: 0` that entry is
stale instantly, so the first visit re-runs the loader anyway and the warmup bought nothing.
Use `usePrefetch` for warming; use `invalidate()` for what it means — data you hold is dirty.
For a route with a long `staleTime` an `invalidate()` call doubles as a warmup by coincidence,
but that is an emergent side effect, not the contract.

### `useBreadcrumbs()`

The matched branch of the route graph for the current URL — declared ancestor routes plus the
leaf itself — as concrete paths, leaf last:

```tsx
const crumbs = useBreadcrumbs();
// on /products/11/review/2 with all three levels declared:
// [{ path: '/products', label: 'products' }, { path: '/products/11' }, { path: '/products/11/review/2' }]
```

Static segments carry a `label` (`'products'`); param segments leave it to the caller — the
natural source is the loader data you already have on screen:

```tsx
const crumbs = useBreadcrumbs();
const product = useLoaderState().data as Product | undefined;

<nav aria-label="Breadcrumb">
	{crumbs.map((crumb, i) => (
		<span key={crumb.path}>
			{i > 0 && ' / '}
			{crumb.label ?? (crumb.path === lastParamPath ? product?.name : crumb.path)}
		</span>
	))}
</nav>;
```

Semantics:

- Only **declared** routes become crumbs — a prefix that is not a route in the tree is skipped.
  The hook is a pure derivation from the current route: it holds no state and needs no cache.
- Catch-alls yield no crumbs of their own: the top-level `*` and the root URL yield an empty array, and a subtree `*` (e.g. the leaf `/files/*`) is skipped — crumbs stop at the declared places before it.

- Crumb paths never carry a query string — sections rarely depend on it, and the cache key of a
  leaf keeps its own.

**Free passenger: a precise chain refresh after a mutation.** `invalidate()` of a section root
would hit _every_ cached sibling under it (twenty visited detail pages refetch for one changed
row), and only the cache knows which screens the user actually visited. Breadcrumbs name
exactly the chain, and `{ force: false }` leaves the unvisited ones alone:

```tsx
const invalidate = useInvalidate();
await invalidate(
	breadcrumbs.map(c => c.path),
	{ force: false }
);
```

### `resetRouterState()`

Returns the singleton router to its pristine state: loader cache and in-flight promises
cleared, context emptied, blocker disarmed, scroll positions dropped, route back to `idle`.
The URL is untouched — set up `window.history` yourself after the call.

```tsx
import { resetRouterState } from 'clear-react-router';

beforeEach(() => {
	resetRouterState();
	window.history.pushState({}, '', '/');
});
```

Without it, the router singleton carries the previous test's cache and active route into the
next one — a test can start on stale data. Also handy in Storybook to re-run a story from a
clean router. It never navigates: after a reset the router renders nothing until the next
navigation (or history setup) selects a route.

### `useBlocker(callback)`

Blocks navigation - including the browser's Back/Forward buttons - while `callback` returns `true`.

The library calls `callback` on every navigation attempt with the current, target location and router context, so you can decide whether to block based on where the user is headed, not just your app's internal state:

```ts
callback: (arg: { location: Location; nextLocation: Location | null; context: Record<string, unknown> }) => boolean;
```

- `location` - the route the user is currently on.
- `nextLocation` - where they're trying to go. `null` when nothing is blocked yet.
- `context` - router context.

**Returns:**

| Property    | Type                                    | Description                                                                                                                                                                                                                                                                                                   |
| ----------- | --------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `state`     | `'unblocked' \| 'charged' \| 'blocked'` | `'unblocked'` — `callback` returns `false`, navigation isn't intercepted. `'charged'` — `callback` returns `true`, blocking is armed, but no navigation has been attempted yet. `'blocked'` — a navigation attempt was just intercepted; `nextLocation` inside `callback` now points to the attempted target. |
| `process()` | `() => void`                            | Confirm and complete the blocked navigation                                                                                                                                                                                                                                                                   |
| `reset()`   | `() => void`                            | Cancel the blocked navigation and stay on the current route                                                                                                                                                                                                                                                   |

```tsx
const { state, process, reset } = useBlocker(({ nextLocation }) => hasUnsavedChanges);

useEffect(() => {
	if (state === 'blocked') {
		// Show your custom modal
		if (confirm('Leave without saving?')) {
			process();
		} else {
			reset();
		}
	}
}, [state, process, reset]);
```

> Works for programmatic navigation and browser Back/Forward alike — including the case where the URL already changed via Back/Forward, which the library reverts until `process()` or `reset()` is called.
>
> **One blocker per page.** The blocked state is global (a single store, by design): two `useBlocker` hooks on the same page do not compose — the last mounted one wins. If you need conditional blocking, decide inside one blocker callback instead of mounting several.

### Custom Blocker component

If you'd rather not manage the `useEffect` or conditional rendering yourself, you can wrap `useBlocker` in a small render-prop component:

```tsx
type BlockerProps = {
	children: (blocker: ReturnType<typeof useBlocker>) => ReactNode;
	callback: (args: BlockerCallback) => boolean;
};

const Blocker = ({ callback, children }: BlockerProps) => {
	const blocker = useBlocker(callback);
	return blocker.state === 'blocked' ? children(blocker) : null;
};
```

```tsx
<Blocker callback={() => formState.isDirty}>
	{({ process, reset }) => <Dialog onConfirm={process} onClose={reset} />}
</Blocker>
```

### `useRestoreScroll()`

Returns a callback that restores the saved scroll position for the current route — the same restoration the router performs automatically after every navigation, but triggered manually whenever you need it.

The automatic restore covers content that is ready when navigation finishes (including route `loader` data). Call the callback yourself for content that arrives later:

- deferred data streamed via React 19 `use()`,
- lazily loaded route chunks,
- any container that mounts after the initial render.

```tsx
import { useRestoreScroll, useLoaderState } from 'clear-react-router';

const SlowTable = () => {
	const restoreScroll = useRestoreScroll();
	const { data } = useLoaderState<{ rows: Promise<Row[]> }>();

	return (
		<Suspense fallback={<Skeleton />}>
			<Table rows={data.rows} onReady={restoreScroll} />
		</Suspense>
	);
};
```

Data fetched outside the route `loader` (e.g. a `useEffect` fetch inside the component) is invisible to the router, so the automatic restore can't account for it either. The rule of thumb is simple: whenever _your_ data arrives and the scrollable content is in place, call the callback:

```tsx
const Dashboard = () => {
	const restoreScroll = useRestoreScroll();
	const [rows, setRows] = useState<Row[] | null>(null);

	useEffect(() => {
		fetchRows().then(data => {
			setRows(data);
			// DOM updates after setState — wait a frame so the container exists
			requestAnimationFrame(() => restoreScroll());
		});
	}, [restoreScroll]);

	return rows ? <Table rows={rows} /> : <Skeleton />;
};
```

Details worth knowing:

- The callback reads the latest saved positions at call time, not at render time — so it stays correct even if called long after mount, and repeated calls pick up the newest data. It also works from components outside `<Router>` (e.g. a static navbar), since it doesn't depend on the render tree.
- Calling it is always safe: it silently does nothing when there is nothing saved for the current route, or when the route opted out with `scrollRestoration: false`.
- An optional behavior argument on the hook overrides the scroll behavior for these calls (`useRestoreScroll('smooth')`); by default the route's `scrollRestorationBehavior`, then the router's `defaultScrollRestorationBehavior`, applies.
- For element-level restoration (`scrollRestoration: ['panel']`), container `id`s must be unique and stable across visits — a typo or a remounted `id` logs a warning and skips that container.

### `useRouteStatus()`

Returns the current route status (`'idle' | 'pending' | 'active' | 'optimistic' | 'error'`), or — when called with a predicate — whether it matches. Useful for global loading indicators (progress bar, spinner in the layout, etc.) and for reacting to specific states.

```tsx
import { useRouteStatus } from 'clear-react-router';

const isLoading = useRouteStatus(status => status === 'pending' || status === 'optimistic');
const isOptimistic = useRouteStatus(status => status === 'optimistic');
```

To render your own loading indicator (for example next to a link while its target revalidates), combine it with the link state:

```tsx
import { Link, useRouteStatus } from 'clear-react-router';

const NavLink = ({ to, children }: { to: string; children: ReactNode }) => {
	const isLoading = useRouteStatus(status => status === 'pending' || status === 'optimistic');
	return (
		<Link to={to} className={({ isPending }) => (isPending ? 'link-pending' : '')}>
			{children}
			{isLoading && <span aria-hidden="true"> •••</span>}
		</Link>
	);
};
```

For per-link pending styling without custom components, `pendingClassName` and the `className`/`style` functions (which receive `{ isActive, isPending }`) cover most cases with no extra code.

> **Migration note:** `useIsDataLoading()` is removed — it is exactly `useRouteStatus(status => status === 'pending' || status === 'optimistic')`.

### `useRouterContext()`

Returns the router context object and a function to update it. Useful for accessing or modifying global state (like user authentication, theme, etc.) from anywhere in your app.

```tsx
const { setContext, context } = useRouterContext();
const loginHandler = () => setContext({ ...context, user: { name: 'John' } });
```

### `useSearchParams()`

Returns an object for working with URL query parameters. Supports reading and setting both single values and arrays.

```tsx
import { useSearchParams } from 'clear-react-router';

function ProductFilter() {
	const { searchParams, getSearchParams, setSearchParams } = useSearchParams();

	// Get a single value or array
	const brand = getSearchParams('brand'); // 'nike' | ['nike', 'reebok'] | ''

	// Set a single value
	setSearchParams('brand', 'nike'); // ?brand=nike

	// Set multiple values (array)
	setSearchParams('brand', ['nike', 'reebok']); // ?brand=nike&brand=reebok

	// Functional update (preserves other params)
	setSearchParams(prev => {
		prev.set('page', '2');
		prev.append('color', 'red');
		return prev;
	});

	// Direct access to URLSearchParams
	const allParams = searchParams.toString(); // "brand=nike&brand=reebok&page=2"
}
```

**Returns:**

| Property          | Type                                                                                                                      | Description                                                                    |
| ----------------- | ------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------ |
| `searchParams`    | `URLSearchParams`                                                                                                         | Raw `URLSearchParams` object for low-level access                              |
| `getSearchParams` | `(key: string) => string \| string[]`                                                                                     | Returns a single value or an array if multiple values exist for the key        |
| `setSearchParams` | `(param: string, value: string \| string[]) => void` `or` `(updater: (prev: URLSearchParams) => URLSearchParams) => void` | Update query parameters. Supports single values, arrays, or functional updates |

**Key features:**

- **Array support** — `getSearchParams` returns `string[]` when multiple values exist for the same key
- **Functional updates** — Update parameters based on previous state without losing other params
- **Stable reference** — `setSearchParams` reference is stable and safe to use in `useEffect`
- **Same-tick updates compose** — multiple `setSearchParams` calls in one tick (a rapid filter
change, a select + a text field) do not race as parallel navigations: each builds on the
previous call's committed search, so the last user intent wins and intermediate values never
freeze the URL. Each call is still its own navigation (see the note below) — batching into a
single request is not part of the model; pair rapid filters with `keepPreviousData: true`.

> **Note:** `getSearchParams` returns `string` for single values, `string[]` for multiple values, and `''` if the key is not found.

> **Note:** `setSearchParams` performs a full navigation to the same pathname with the new query:
> it pushes a history entry and runs the route `loader` again with the updated `searchParams`.
> Loader data is cached per `pathname + search`, so returning to a previously visited combination
> of parameters is instant. To revalidate the current parameters without adding a history entry,
> use `useInvalidate()`:

```tsx
const invalidate = useInvalidate();
await invalidate(); // reruns the loader, keeps the history entry
```

## Lazy Loading

Clear Router supports code-splitting out of the box. Simply wrap dynamic import into a library's `lazy` function:

```tsx
import { lazy } from 'clear-react-router';

{
  path: '/heavy-page',
  element: lazy(() => import('./pages/HeavyComponent')),
  fallback: () => <div>Loading...</div>,
}
```

## Deferred data (React 19 `use()`)

`loader` can return a value containing unresolved promises — the router doesn't await
anything beyond what your `loader` itself awaits. This lets you unblock navigation on
fast data while slow data streams in separately:

```tsx
{
  path: '/about',
  loader: async () => {
     const fast = await fetchFast();
     const slow = fetchSlow(); // not awaited — passed through as a promise
     return { fast, slow };
  },
}
```

```tsx
const Slow = () => {
	const { data } = useLoaderState<{ slow: Promise<string> }>();
	return use(data.slow);
};

const About = () => (
	<Suspense fallback={<Skeleton />}>
		<Slow />
	</Suspense>
);
```

> Wrap deferred parts in their own `ErrorBoundary` — a rejected promise passed to `use()`
> is not caught by the route's `errorElement`. Also set `staleTime` generously enough to
> outlast your slowest deferred request, or a fast repeat visit may trigger a redundant
> refetch while the previous one is still resolving.

## Animations

Clear Router supports smooth page transitions using the native View Transitions API. When animations are enabled, the router waits for all data to load before starting the transition, ensuring a jank-free experience.

## How It Works

- **Data loads first** — All `loader` and `beforeLoad` hooks complete before animation starts
- **Native API** — Uses `document.startViewTransition` for smooth, hardware-accelerated animations

## Browser Support

View Transitions API requires modern browsers:

- Chrome/Edge 111+
- Safari 18+
- Firefox 144+

For older browsers, the router gracefully falls back to regular navigation without animation.

## Requirements

- React 16.8+ (for React.lazy and Suspense)
- Use `default` export for your lazy-loaded components

## Playground

Try it live — no setup: **[clear-router playground](https://clear-react-router.vercel.app/playground)**.

Scroll restoration (window + named containers), retry with attempt counts, live polling,
actions with invalidation, navigation blocking, hover prefetch, optimistic navigation,
LRU eviction with a tiny cache, gcTime cleanup, an invalidation lab, a live cache visualizer
(toggle it in settings), search params, and a context-based auth guard — all running against a fake
in-browser server.
Open devtools and click around.

## License

MIT
