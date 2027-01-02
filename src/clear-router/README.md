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

Point your coding agent at the bundled [skill](src/clear-router/skills/clear-react-router/SKILL.md) before writing code against this library:

```bash
npx clear-react-router skill           # print SKILL.md (stamped with the package version)
npx clear-react-router skill install   # copy it to .claude/skills/clear-react-router/ (--to <dir> for other agents)
```

Reading order (the contract): skill + task reference first, then the `dist/index.d.ts`
of the **installed** version for signatures, then the playground; this README is a last-resort
reference, read by section. (Links below point at `master`; the bundled skill and its
`dist/index.d.ts` match your installed version.) The package root also ships `llms.txt` —
a one-page map of this README's sections, the changelog, the skill, and the type contract,
for agents working inside `node_modules`. There is no provider or React context —
hooks read a global store, by design. The fastest traps:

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
- **Bounded Cache** - Automatically evicts least recently used entries once `maxCacheSize` is reached, keeping memory usage predictable in long sessions. Lowering the limit takes effect on the next cache write.
- **Cache inspection** - Opt into a live, read-only snapshot of cached loader entries with `enableCacheSnapshot` and `useCacheSnapshot()`
- **Breadcrumbs** - `useBreadcrumbs()` exposes the matched branch of the route graph as concrete paths for navigation UI and precise chain invalidation
- **Prefetching** - Preload data on hover; prefetched entries of router-cached routes stay fresh for 30 seconds before the first navigation, while `externalCache` routes re-run their loader every time. `usePrefetch()` extends the same machinery to triggers a link cannot express — a table row, card or dropdown item that navigates with `onClick` — plus idle warmup
- **Lazy Loading** - Code-split your routes with dynamic imports for optimal performance
- **Scroll Restoration** — Automatically saves and restores scroll position when navigating back to a page (preserves user's scroll position)
- **Optimistic navigation** — Instantly renders stale cached data while fresh data is loaded in the background.
- **Browser History** - Full support for browser back/forward buttons
- **Context-aware** - Pass and update context through routes

## Quick start

Routes are plain objects normalized by `createRouter`; `<Router>` takes its output, never raw config:

```tsx
import { Router, createRouter, lazy } from 'clear-react-router';

const routes = createRouter([
	{
		path: '/users',
		element: lazy(() => import('./UsersPage')),
		loader: ({ params, searchParams, signal }) => fetchUsers(params, searchParams, signal),
		staleTime: 10_000,
		loaderFallback: <PageSkeleton />,
		layout: UsersLayout,
		children: [{ path: ':userId', element: <UserPage /> }],
	},
	{ path: '*', element: <NotFound /> },
]);

createRoot(root).render(<Router routes={routes} />);
```

From any component:

```tsx
const { data, loaderError, beforeLoadError } = useLoaderState<User[]>();
const navigate = useNavigate();

navigate({ pathname: '/users', search: '?sort=asc' });
navigate({ path: '/users/:userId', params: { userId: '42' } }); // typed template

<Link to="/users" prefetch="hover">Users</Link>;
```

## Core contracts

The testable assertions the rest of the API hangs on — details in the sections and
references linked from them:

- **Cache key is canonical `pathname + search`:** trailing slashes collapse and query params are sorted by name/re-encoded, so URL spelling variants share one entry; repeated params keep their given order in the key (`?sort=a&sort=b` differs from `?sort=b&sort=a`) because loaders observe that order; the address bar URL is never rewritten.
- **Loaders are per-leaf:** only the matched route's `loader` runs (a parent loader runs only when the parent itself matches — child navigations load the leaf instead). A route without a `loader` commits with `data === undefined` — its element must not read `data`.
- **Loading pipeline:** `optimistic` (cached snapshot of the new key) → `keepPreviousData` (previous data, same element) → `loaderFallback`; any error replaces content with `errorElement`. With no `errorElement`/`defaultErrorElement` anywhere, a failed load renders an empty page (dev warning once per route).
- **Background failures keep the screen:** a failed invalidate/focus/reconnect/polling revalidation of a displayed page keeps its data, sets `loaderError` and fires `onBackgroundError`; `errorElement` is only for failures with nothing displayed (e.g. initial load — polling keeps retrying and a successful tick revives the screen).
- **`beforeLoad` is not inherited:** it runs for the matched leaf plus `defaultBeforeLoad` only — put guards on the leaf or the global default. Redirects inherit the navigation mode: a redirect during a push navigation pushes its target (Back skips the guarded URL), while initial load, Back/Forward and replace navigations rewrite the current entry.
- **`setSearchParams` is a navigation per call** (history entry + loader re-run; each query combination is its own cache entry). Same-tick calls compose through the chain — each builds on the previous *committed* search, last intent wins; identical params are a no-op. Pass `{ replace: true }` as the last argument to rewrite the current history entry. Compose toggles with the functional updater, not a render-time snapshot. A queued same-tick call from a component that unmounts during the pending navigation is dropped by the chain guard — keep search-driven lists on `keepPreviousData` or compose all keys in one functional updater.
- **Actions invalidate their own route only** (plus cached children): related screens are invalidated manually, and the current route is never added to a manual list (double refetch).
- **`invalidate()` blast radius:** concrete paths force-fetch by default (works on an empty-cache error page); patterns, `'*'` and children are cache-only — invalidation never starts loads for unvisited routes. Same-target re-navigation restarts the loader flight (last intent wins), and an `invalidate` that catches an in-flight load refetches after it lands — the second wire is the freshness guarantee, not a leak.
- **Blocking uses one shared blocker store:** prefer one armed blocker per screen. With several mounted, the last-mounted one owns the state; unmounting it falls back to the last remaining mounted blocker, so removing a lower one never releases the owner's block. Show the dialog on `blocked`, settle with `process()`/`reset()`.
- **`resetRouterState()` cancels in-flight work:** polling stops, loader flights and the pending navigation are aborted, queued `setSearchParams` runs and prefetches are dropped, in-flight invalidations bail at their next await boundary, and a completed action no longer invalidates — pre-reset work never commits into router state afterwards. (User promises that ignore their abort signal still run to completion externally; their results are discarded.)
- **`path` is not type-checked:** neither param names/presence nor path existence are verified at compile time — a typo'd pattern compiles silently (and a missing param throws at runtime). For compile-time route safety, use [Clear Safe Router](https://github.com/AndrewBubnov/clear-safe-router).
- **Dev warnings ship in the built package:** they are gated by `process.env.NODE_ENV !== 'production'` (not the library's build-time `import.meta.env.DEV`), so the consumer's bundler keeps them in development and eliminates them from production builds. The gate is a bare read at load time: unbundled native-ESM/CDN usage without a `process` global throws (`ReferenceError`) at import instead of warning — bundled consumers always have the substitution.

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

Deep dives by task live in the agent skill's references:
[routes and loaders](https://github.com/AndrewBubnov/clear-react-router/blob/master/src/clear-router/skills/clear-react-router/references/routes-and-loaders.md) ·
[navigation, blocking, invalidation, actions](https://github.com/AndrewBubnov/clear-react-router/blob/master/src/clear-router/skills/clear-react-router/references/navigation-blocking-invalidation.md) ·
[search params as state](https://github.com/AndrewBubnov/clear-react-router/blob/master/src/clear-router/skills/clear-react-router/references/search-params-state.md) ·
[optimistic mutations](https://github.com/AndrewBubnov/clear-react-router/blob/master/src/clear-router/skills/clear-react-router/references/optimistic-mutations.md).
Signatures are authoritative in the installed package's `dist/index.d.ts`.

### `Router`

| Prop                               | Type                                                                                             | Default                                        | Description                                                                                                                                                                                                                                         |
| ---------------------------------- | ------------------------------------------------------------------------------------------------ | ---------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `routes`                           | `RouteItem[]`                                                                                    | required                                       | Output of `createRouter([...])` (never raw config)                                                                                                                                                                                                |
| `maxCacheSize`                     | `number \| undefined`                                                                            | 60 for mobile, 150 for desktop                 | Max cached loader entries; least recently used entries are evicted once reached                                                                                                                                                                 |
| `isAnimated`                       | `boolean \| undefined`                                                                           | `false`                                        | Enable smooth page fade transitions (View Transitions API)                                                                                                                                                                                        |
| `history`                          | `RouterHistory`                                                                                    | browser history                                | Session-history implementation. Pass `createMemoryHistory()` for an in-memory stack (tests/embedded — the URL bar is untouched)                                                                                                                                                                                                |
| `context`                          | `object`                                                                                         | `{}`                                           | Initial context (user, theme, etc.). Merged over current context whenever the prop changes — loader `setContext` updates on other keys survive a re-render with a new inline object; on key collisions the prop wins                                   |
| `errorBoundary`                    | `ComponentType<{ children: ReactNode }>`                                                         | `undefined`                                    | Custom error boundary for render errors in route components (loader/beforeLoad errors go to `errorElement`, not here)                                                                                                                             |
| `defaultMinLoaderDuration`         | `number \| undefined`                                                                            | `0`                                            | Default minimum time the loader fallback stays visible (anti-flicker)                                                                                                                                                                             |
| `defaultLoaderFallback`            | `ReactElement \| () => ReactElement`                                                             | `optional`                                     | Default loading fallback for every route loader                                                                                                                                                                                                     |
| `defaultErrorElement`              | `ReactElement \| ({ error }: { error: Error }) => ReactElement`                                   | `optional`                                     | Default error fallback; receives `{ error }`, same contract as route `errorElement`                                                                                                                                                               |
| `defaultRetry`                     | `number \| { count: number; delay?: number; shouldRetry?: (error: Error, attempt: number) => boolean }`                                                     | `optional`                                     | Default cache revalidation retry policy for all routes                                                                                                                                                                                            |
| `defaultStaleTime`                 | `number`                                                                                         | `0`                                            | Default ms before cached data is stale (`0`/unset = stale immediately, navigation revalidates)                                                                                                                                                     |
| `defaultExternalCache`             | `boolean`                                                                                        | `undefined`                                    | `externalCache` fallback: marks routes whose freshness is owned by the loader's source (e.g. TanStack Query) — router cache stores values but never claims freshness, every navigation re-runs the loader                                               |
| `defaultBeforeLoad`                | `({ params, context, redirect, setContext, location }) => Promise<unknown> \| undefined \| void` | `undefined`                                    | Runs before every navigation, before the route's own `beforeLoad` (auth, analytics, shared context)                                                                                                                                                 |
| `defaultAfterLoad`                 | `({ params, context, searchParams }) => Promise<void>`                                           | `undefined`                                    | Runs after every successful navigation, after the route's own `afterLoad`                                                                                                                                                                         |
| `defaultPrefetch`                  | `'hover' \| 'render' \| 'viewport' \| 'none'`                                                    | `'hover'` for desktop, `'viewport'` for mobile | Default prefetch strategy for all `<Link>` components                                                                                                                                                                                             |
| `defaultHoverPrefetchDelay`        | `number \| undefined`                                                                            | `150`                                          | Default hover-prefetch delay in ms (`'hover'` strategy only)                                                                                                                                                                                      |
| `defaultScrollRestorationBehavior` | `'auto' \| 'smooth' \| 'instant'`                                                                | `auto`                                         | Default scroll restoration behavior                                                                                                                                                                                                               |
| `revalidateOnFocus`                | `boolean \| undefined`                                                                           | `undefined`                                    | Revalidate the current route when the tab regains focus                                                                                                                                                                                           |
| `revalidateOnReconnect`            | `boolean \| undefined`                                                                           | `undefined`                                    | Revalidate the current route on reconnect                                                                                                                                                                                                           |
| `onBackgroundError`                | `(error: Error, context: { path: string; route: RouteItem }) => void`                            | `undefined`                                    | Fires when a background revalidation of the displayed route fails (invalidate, focus/reconnect, polling): displayed data is kept, `loaderError` is set — use for toasts/analytics. Failures with nothing displayed render `errorElement` as usual      |
| `enableCacheSnapshot`              | `boolean`                                                                                        | `false`                                        | Enables cache snapshot tracking for devtools. Off by default: nothing is built and `useCacheSnapshot()` returns an empty list                                                         |

### `createRouter(routes)`

Required: `<Router>` expects the output of `createRouter` (`RouteItem[]` with built `pattern`s and resolved lazy components), not the raw config you write. Skipping it breaks nested-path matching and lazy preloading; the types reject raw objects, and an untyped pass-through is warned once in development.

Normalizes route configuration. Extracts dynamic params, builds nested paths.

- **Cache identity is canonical.** Trailing slashes collapse and query params are sorted by name and re-encoded, so `/users`, `/users/` and reordered distinct query params share one cache entry — one loader run, one `optimistic` hit (repeated params keep their given order, which loaders can observe via `getAll`). The URL in the address bar is never rewritten: the cache key is normalized, your URL spelling stays.
- **Route matching is order-sensitive:** the first matching route wins. Declare static siblings (`/users/new`) before dynamic ones (`/users/:id`), and a `*` catch-all last — in dev mode a warning fires for a shadowed route, a same-shape duplicate, or a catch-all that is not last.
- **Route options are per-leaf:** each route's `staleTime`, `retry`, `gcTime`, etc. apply to that route only (app-wide defaults come from `<Router>` props). The only options inherited from a parent to all its descendants are `layout` and `externalCache` (a child can override either — including opting out with `externalCache: false`).
- **A `loader` on a parent route runs only for its own URL** — on child navigations only the matched leaf loads, and the cache is one entry per `pathname + search`; a `useLoaderState()` inside a layout reads the leaf's data, so its type must describe the leaf, not the layout. `createRouter` warns in dev when a route declares a loader together with children.

| Property                    | Type                                                                                                                                          | Description                                                                                                                                                                                                                                                         |
| --------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `path`                      | `string`                                                                                                                                      | Route path, e.g., `/user/:userId`. A child path is appended to the parent pattern — see [Nested routes](#nested-routes)                                                                                                                                             |
| `element`                   | `ReactElement \| () => ReactElement \| LazyComponent`                                                                                         | Component to render (optional — an element-less route is a pure layout/redirect node, see [Layouts](#layouts))                                                                                                                                                      |
| `layout`                    | Component that accepts `children`                                                                                                             | Wraps this route's element and is inherited by every descendant route. A descendant's own `layout` nests _inside_ the inherited ones (see [Layouts](#layouts))                                                                                                      |
| `beforeLoad`                | `({ params, context, redirect, setContext, location, signal }) => Promise<unknown> \| undefined \| void`                                              | Runs before every route navigation. Auth checks and redirects. Can update context via `setContext`. `redirect` works via `return redirect(...)`. `signal` aborts when the navigation is superseded — check it before long work or `setContext` |
| `loader`                    | `({ params, context, setContext, searchParams, signal }) => unknown \| Promise<unknown>`                                                                 | Fetch data using route params, search params, abort signal and context (a plain return value works too — see below). Can update context via `setContext`                                                                                                                                                      |
| `afterLoad`                 | `({ params, context, searchParams }) => Promise<void> \| void`                                                                                | Runs after a successful navigation once loading finished (analytics, side effects)                                                                                                                                                                                  |
| `minLoaderDuration`         | `number \| undefined`                                                                                                                         | Minimum time the loader fallback stays visible, to avoid flickering                                                                                                                                                                                                 |
| `fallback`                  | `ReactElement \| () => ReactElement`                                                                                                          | Loading fallback (for lazy loading)                                                                                                                                                                                                                                 |
| `loaderFallback`            | `ReactElement \| () => ReactElement`                                                                                                          | Loading fallback for the route's `loader`. Overrides the global `Router.defaultLoaderFallback`                                                                                                                                                                      |
| `retry`                     | `number \| { count: number; delay?: number; shouldRetry?: (error: Error, attempt: number) => boolean }`                                                                                                  | Route retry policy: `count`/`delay` override the global policy, an omitted `shouldRetry` inherits it                                                                                                                                                                          |
| `optimistic`                | `boolean \| undefined`                                                                                                                        | Instant navigation using stale cached data while fresh data loads in the background                                                                                                                                                                               |
| `keepPreviousData`          | `boolean \| undefined`                                                                                                                        | During `pending`, keep previous loader data on screen instead of `loaderFallback` (same-element navigations: filters/sort/pagination). Failure replaces it with `errorElement`; `optimistic` takes precedence |
| `errorElement` | `ReactElement \| (({ error }: { error: Error }) => ReactElement) \| LazyComponent` | Error fallback (loader or beforeLoad error, passed as `{ error }` prop — `errorElement: ({ error }) => <div>{error.message}</div>` typechecks without annotation). Overrides `defaultErrorElement` |
| `staleTime`                 | `number \| undefined`                                                                                                                         | Ms before cached loader data is stale. Overrides `defaultStaleTime`; neither set = stale immediately. `Infinity` = never stale by time                                                                                                                            |
| `externalCache`             | `boolean \| undefined`                                                                                                                        | Freshness owned by the loader's source (e.g. TanStack Query): router cache stores values but never claims freshness — every navigation re-runs the loader. Inherited by children; a child can opt out with `false`                                                    |
| `gcTime`                    | `number \| undefined`                                                                                                                         | Ms an unused cache entry is kept after you navigate away before garbage collection                                                                                                                                                                                  |
| `actions`                   | `({ params, context, searchParams, setContext, location }) => Record<string, (data: Payload) => unknown \| Promise<unknown>>` — any payload type; checked at `useSubmitAction<Payload>()` | Route actions for data mutations (see [Route Actions](#route-actions))                                                                                                                                                                                       |
| `pollingInterval`           | `number \| undefined`                                                                                                                         | Ms between automatic revalidations while the route is active; each tick refetches unconditionally, ignoring `staleTime`                                                                              |
| `scrollRestoration`         | `boolean \| string[] \| undefined`                                                                                                            | Restore scroll on back-navigation to this route: `true` = window, string array = scrollable elements by `id`                                                                                                                                                          |
| `scrollRestorationBehavior` | `'auto' \| 'smooth' \| 'instant'`                                                                                                             | Scroll restoration behavior                                                                                                                                                                                                                                         |

`loader` may return a value/Promise or throw synchronously. A synchronous throw is handled like a rejected loader and releases the in-flight cache entry, so `retry`, `invalidate()` or a later revisit can call the loader again.

> **Render during loading:** while a route is `pending`, the router shows, in order of precedence:
> `optimistic` (cached snapshot for revisited keys) → `keepPreviousData` (previous data of the same
> element — table filters, sort and pagination) → `loaderFallback`. An error always replaces the
> content with `errorElement`.

The `errorElement` component receives the failure as an `error` prop — both loader and beforeLoad errors. If no fallback is declared anywhere — neither `errorElement` on the route nor `defaultErrorElement` on `<Router>` — a failed load renders an empty page; in development the router warns once per route and points at the missing declaration. Any thrown value is normalized to an `Error` at the guard/loader/action boundary — including falsy ones (`Promise.reject()`, `throw null/false/''`), which always count as failure (a denied guard never lets the navigation through to the loader).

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

`beforeLoad` additionally receives `redirect: (arg: Location | string) => Promise<void>` (see [`redirect`](#redirect)) and `signal`. `loader` additionally receives `signal` (aborted when the navigation is superseded — pass it to `fetch()`) and `attempt` (1-based attempt counter within this fetch: 1 on first try, 2+ on retries).

> `beforeLoad` runs only for the route that matched the URL (plus the global `Router.defaultBeforeLoad`). It is **not inherited** from parent routes — put an auth guard on the leaf route or use `defaultBeforeLoad` for app-wide checks.
>
> **Note:** `gcTime` is independent from `staleTime` — `staleTime` controls when cached data is considered outdated (and needs a refetch), while `gcTime` controls how long the cache entry stays in memory at all once you leave that route. Data can be fresh and still get garbage-collected, or stale and still linger in memory, depending on which you set. The timer starts only when you navigate away from the route and is cancelled if you come back before it fires — it isn't affected by prefetching. This is mainly useful for routes with heavy or fast-changing data (large tables, dashboards with charts) that you don't want lingering in memory indefinitely, even when `maxCacheSize` hasn't been reached yet. If a route is both `optimistic` and has `gcTime` set, keep in mind the cached snapshot can disappear while you're relying on it for an instant render — combine the two deliberately, not by default.

### `redirect`

Function provided to `beforeLoad` for programmatic redirection. **Type:** `(arg: Location | string) => Promise<void>`. Redirects inherit the navigation mode. A redirect during a push navigation pushes its target — the user never saw the intermediate URL, so Back skips it instead of returning to the previous page. Initial load, Back/Forward and `replace: true` navigations rewrite the current entry, so Back never returns into a redirect loop.

```tsx
const routes = createRouter([{
	path: '/dashboard',
	element: <Dashboard />,
	beforeLoad: ({ context, redirect }) => {
		if (!context.isAuthorized) return redirect('/');
	},
}]);

// Object form: redirect({ pathname: '/login', state: { from: '/dashboard' } })
```

### Nested routes

A child `path` is **appended to the parent pattern**. Write only the new segment(s):

```tsx
const routes = createRouter([{
	path: '/projects',
	element: <Projects />,
	children: [
		{ path: ':projectId', element: <Project /> }, // -> /projects/:projectId
		{ path: 'new', element: <NewProject /> },     // -> /projects/new
	],
}]);
```

A leading `/` is tolerated (`settings` and `/settings` produce the same pattern) but does **not** make the path absolute — repeating the parent prefix (`/projects` child under `/projects`) builds `/projects/projects/...`, which no URL matches; `createRouter` warns in dev. Bracket params (`/user/[userId]`) are equivalent to `:userId` end to end: matching, `params` and `interpolatePath`. In development the router also warns when a navigation matches no route.

### Catch-all / 404

Add one route with `path: '*'` as the **last** entry — it matches any depth, so unknown URLs render your 404 UI. A top-level `*` is the catch-all for all unknown URLs (`/:notFound` matches exactly one segment instead). A `*` as the last segment of a longer pattern scopes the catch-all to a subtree — `/playground/*` covers `/playground` and everything under it, never outside that section. A specific route always wins over a catch-all at the same level, whether top-level or nested. A top-level `'*'` renders without any layout — to keep the 404 inside your shell, nest it as a child of the root layout route (`{ path: '/', layout: Shell, children: [{ path: '*', element: <NotFound /> }] }`), declared last among its siblings.

### Layouts

A route can declare a `layout`: a component that wraps the route's element and is **inherited by every descendant route**. Layouts **stack**: a descendant's own `layout` nests _inside_ the inherited ones, outermost first. Use it for chrome and state that must survive navigation within a subtree — an app shell, a section navbar, tabs, a scroll container, a wizard.

```tsx
const routes = createRouter([{
	path: '/',
	element: <Home />,
	layout: AppShell, // outermost: wraps everything under /
	children: [{
		path: '/settings',
		element: <SettingsHome />,
		layout: SectionLayout, // nests inside AppShell
		children: [
			{ path: '/profile', element: <Profile /> }, // AppShell ⊃ SectionLayout ⊃ Profile
			{ path: '/billing', element: <Billing />, layout: BillingLayout },
		],
	}],
}]);
```

Semantics to know:

- **Stacked, outermost first.** A descendant's `layout` is added innermost; it never replaces an inherited one. Moving within a subtree keeps every outer layout mounted — entering `/settings` does not remount `AppShell`.
- **No opt-out.** A descendant cannot remove an inherited layout. A full-screen page inside a section must render `{children}` outside the section chrome itself, or sit outside that section.
- **Survives child navigation**, including navigations that run a `loader` (only the route element below the innermost layout swaps). Layout state and DOM identity are preserved.
- **Pass a stable reference.** Define a layout at module scope (or keep it stable with `useCallback`). An inline component recreated on each render changes identity and remounts the layout on every navigation.
- **It's a component, not an element** — it receives `children`, so pass `SectionLayout`, not `<SectionLayout />`. The `lazy()` wrapper is not resolved for layouts; use a plain component.
- **First frame.** Until the initial route resolves there is no matched route yet, so layouts are not rendered on the very first loading frame (only the `defaultLoaderFallback` is).
- **Section chrome lives in `layout:`, not inside `element`.** Loading and error states replace the element only — a `loaderFallback` or `errorElement` renders inside every declared `layout:` — so chrome wrapped manually inside `element` disappears on the first error. Put the header/nav shell in `layout:` and let `element` be just the page.

#### Layout-only routes and index children

`element` is optional. A route without it is a pure nesting or redirect node: it contributes its `layout` and `beforeLoad` to the subtree but renders nothing itself. Its section URL is served by an **index child** — a child with `path: ''`:

```tsx
const routes = createRouter([{
	path: '/projects',
	layout: SectionLayout, // nesting only — no page of its own
	children: [
		{ path: '', element: <ProjectsList /> }, // renders at /projects
		{ path: '/:projectId', element: <ProjectDetail /> },
	],
}]);
```

When several routes match a URL, the router prefers the **renderable** one: an index child beats its element-less parent, a specific match always beats the catch-all, and an element-less route still wins when it is the only candidate — that is what keeps element-less root redirects working (`beforeLoad` runs, the URL is redirected, no page flashes). A layout-only route without an index child renders nothing at its own URL — add an index child when the section URL must show a page. Dev-only warning: an index child under a parent that **has** its own element never matches; the router tells you to move the page to the index child or drop the parent element.

### External data cache (TanStack Query)

The router stays data-agnostic: a `loader` can delegate storage and freshness to an external cache (e.g. TanStack Query via `<Router context={{ queryClient }}>`, using `queryClient.query()` in the loader). Flag the section `externalCache: true` so the router cache stores values but never claims freshness there; invalidate **facts**, not URLs. Full contract (fact identity, the prefetch window, honest limits): [routes-and-loaders reference](https://github.com/AndrewBubnov/clear-react-router/blob/master/src/clear-router/skills/clear-react-router/references/routes-and-loaders.md#external-data-cache-tanstack-query). Live behavior: [playground demo](https://clear-react-router.vercel.app/playground/cache/external/CLR).

### `Link`

Component for client-side navigation with prefetch support, active state detection, and pending state styling. Prefetch includes lazy route component preload.

Unicode paths and spaces use the browser's percent-encoded spelling in the route location. Existing escapes such as `%2F` stay intact. For document anchors use a native `<a href="#install">`. The browser keeps the fragment on initial load and handles fragment-only moves between stateless entries. Fragments are outside the SPA route and cache key. Omit them from `Link` and `navigate()` targets.

`Link` (like every router hook) works outside `<Router>` — all state lives in a global store, there is no React context. Only back/forward-button handling needs a mounted `<Router>`.

Rule of thumb: `to` for plain URLs, `path` + `params` when you want segments interpolated and URL-encoded (untyped — no compile-time checking). The two destinations are mutually exclusive in the types: passing both `to` and `path` — or `params` together with `to` — is a compile error. At runtime `path` wins wholesale: a stray `to` (query included) is ignored entirely.

> The `params` prop applies only with `path` — with a bare `to` it is ignored and the href keeps the
> raw pattern (`/tasks/:taskId`), and a dev warning fires once; switch to `path`.

Active matching: `'/'` matches only exactly `'/'`; any other target is active on exact match or — with the default `exact={false}` — on nested URLs too (`/settings` is active at `/settings/profile`). Pass `exact` on contextual links (for example a back-link to `/settings`) when a child URL should not keep the link active.

| Prop                 | Type                                                                                         | Default                            | Description                                                                                                                                                                                                                                                                                                                                            |
| -------------------- | -------------------------------------------------------------------------------------------- | ---------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `to`                 | `string`                                                                                     | `undefined`                        | Target path as a raw URL. Mutually exclusive with `path`                                                                                                                                                                                                                                                                                                      |
| `path`               | `string` (route pattern)                                                                     | `undefined`                        | Route pattern with `:segments`, e.g. `/product/:productId`. Segments are filled from `params` (untyped; mutually exclusive with `to`)                                                                                                                                                                                                                                 |
| `params`             | `Record<string, string \| number>`                                                           | `undefined` | Values for the pattern segments (URL-encoded). A missing param throws at runtime                                                                                                                                                                                                                                                                       |
| `search`             | `string \| Record<string, string \| number \| boolean \| null \| undefined> \| undefined`    | `undefined`                        | Query string or object appended to the target path                                                                                                                                                                                                                                                                                                     |
| `state`              | `unknown`                                                                                    | `undefined`                        | Arbitrary value attached to the navigation entry                                                                                                                                                                                                                                                                                                       |
| `replace` | `boolean` | `false` | Rewrite the current history entry instead of pushing a new one (same semantics as `navigate({ replace: true })`) |
| `as`                 | `(props: ElementProps<T>, state: { isActive: boolean; isPending: boolean }) => ReactElement` | renders `<a>`                      | Render function for a custom element/component instead of `<a>`. Receives props to spread (href, ref, handlers, className, style, children) as first argument and `{ isActive, isPending }` as a separate second argument — never forwarded to the DOM (see [Custom elements via `as`](#custom-elements-via-as)) |
| `exact`              | `boolean`                                                                                    | `false`                            | When `false`, the link is also active if the current URL starts with `to` (nested routes)                                                                                                                                                                                                                                        |
| `prefetch`           | `'hover' \| 'render' \| 'viewport' \| 'none'`                                                | `Router` config                    | Override the global prefetch strategy                                                                                                                                                                                                                                                  |
| `hoverPrefetchDelay` | `number`                                                                                     | `Router` config                    | Override the global hover delay (`0` = prefetch immediately on hover)                                                                                                                                                                                                                                                                                    |
| `onMouseEnter` / `onMouseLeave` | Mouse event handlers                                                              | `undefined`                        | Called on hover (e.g. to animate icons). Your handlers run first — the built-in `hover` prefetch still fires afterwards: handlers are merged, not overridden                                                                                                                                                                                       |
| `children`           | `ReactNode`                                                                                  | required                           | Content to render inside the link                                                                                                                                                                                                                                                                                                                      |
| `className`          | `string \| ({ isActive, isPending }) => string`                                              | `undefined`                        | CSS class name(s); a function receives `{ isActive, isPending }` for dynamic styling                                                                                                                                                                                                                                                                 |
| `style`              | `CSSProperties \| ({ isActive, isPending }) => CSSProperties`                                | `undefined`                        | Inline styles; a function receives `{ isActive, isPending }`                                                                                                                                                                                                                                                                                                   |
| `activeClassName`    | `string` optional                                                                            | `'active-link'`                    | Class name applied when the link matches the current URL                                                                                                                                                                                                                                                                                               |
| `pendingClassName`   | `string` optional                                                                            | `'pending-link'`                   | Class name applied when the link's target is loading                                                                                                                                                                                                                                                                                                   |
| `beforeNavigate`     | `() => Promise<void> \| undefined`                                                           | `undefined`                        | Callback fired before navigation                                                                                                                                                                                                                                                                                                                       |

**State values:** `isActive` — the link's target matches the current URL considering `exact`; `isPending` — the target route is currently loading.

```tsx
<Link to="/settings" activeClassName="active-nav-link" pendingClassName="loading-nav-link">Settings</Link>
<Link to="/dashboard" className={({ isActive, isPending }) => isActive ? 'text-blue-600' : isPending ? 'text-gray-400' : 'text-gray-600'}>Dashboard</Link>
<Link to="/profile" search={{ user: 'John Doe' }} style={({ isActive }) => ({ fontWeight: isActive ? 'bold' : 'normal' })}>Profile</Link>
<Link to="/details" beforeNavigate={saveDashboardData}>Admin Panel</Link>
<Link to="/settings" exact={false}>Settings</Link>
```

### Accessibility

Active links expose `aria-current="page"` so screen readers announce the current page, and links whose target is loading expose `aria-busy="true"` while the loader runs. Both attributes are omitted when inactive, keeping the DOM clean.

Extra `data-*` and `aria-*` props passed to `<Link>` (e.g. `aria-label="About section"`, `data-testid="about-link"`) are forwarded to the rendered element. When using a custom element via `as`, these attributes arrive in `props` together with everything else — spread them onto the host element as usual.

### Prefetch Strategies

| Strategy     | Behavior                                                                   |
| ------------ | -------------------------------------------------------------------------- |
| `'hover'`    | Prefetches when the user hovers over the link (with configurable delay)    |
| `'render'`   | Prefetches immediately when the link is rendered                           |
| `'viewport'` | Prefetches when the link enters the viewport (using Intersection Observer) |
| `'none'`     | No prefetching                                                             |

> A prefetched entry is considered fresh for the built-in grace window (30 seconds; never shortened by the route's `staleTime`) unless the route is flagged `externalCache`, in which case every navigation re-runs the loader — see [External data cache](#external-data-cache-tanstack-query). The first navigation within the window reuses the entry without running the loader; after that, the route's normal `staleTime` applies (by default `0`, so the next revisit revalidates). A longer route `staleTime` is never shortened by prefetching.
>
> Prefetch runs guards first: `defaultBeforeLoad`, then the matched leaf's `beforeLoad`. A redirect or thrown denial silently drops the prefetch — no navigation, no lazy preload, no loader and no cache entry. Every strategy warms with the link's full location (including its `state` prop), so guards and the loader see exactly what the eventual navigation will run with.
>
> These strategies belong to `<Link>` — they warm routes the user is already looking at. Interactive elements that navigate without a `<Link>` (table rows, cards, dropdown items) and idle warmup are covered by [`usePrefetch()`](#useprefetch).

> **Important**: `prefetch="render"` should be used sparingly, as it preloads data immediately when the link is rendered, which may cause unnecessary network requests.

### Custom elements via `as`

When using `as` to render a custom component instead of the default `<a>`, your component **must spread all received props onto the underlying host element** — including `ref`. If any prop is dropped, the corresponding feature silently stops working (no error is thrown): missing `ref` → `viewport` prefetch never triggers; missing `onClick` → no navigation; missing `onMouseEnter`/`onMouseLeave` → no hover prefetch; missing `href` → unreachable via keyboard, screen readers, "open in new tab", etc.

```tsx
// ✅ correct — every prop is forwarded to the host element
const Button = ({ children, ...props }: ElementProps<HTMLButtonElement>) => <button {...props}>{children}</button>;

// ❌ wrong — ref, event handlers, and href are silently dropped
const Button = ({ children }: { children: ReactNode }) => <button>{children}</button>;
```

If you only want to add or override specific props (e.g. add a `variant`), spread the received props first, then apply your own on top. For third-party components (MUI, Chakra, etc.), wrap them in an inline arrow function — most accept a single `props` argument and forward it to the host element themselves: `as={(props, { isActive }) => <Button {...props} variant={isActive ? 'contained' : 'text'} />}`.

> **Note:** Because `as` is called as a plain function rather than rendered via JSX, avoid using React hooks (`useState`, `useEffect`, etc.) inside the function you pass to `as` — it isn't tracked by React as a separate component in the fiber tree. A function written for `as` (like `Button` above, which takes a second `state` argument) also isn't a valid standalone React component and shouldn't be rendered directly as `<Button />` elsewhere.

Full rendering guidance (including the state-aware `as` example) lives in the [navigation reference](https://github.com/AndrewBubnov/clear-react-router/blob/master/src/clear-router/skills/clear-react-router/references/navigation-blocking-invalidation.md#link-rendering-as-styling-accessibility).

### Styling link states with CSS

Before reaching for `as`, check whether CSS is enough: active and loading states are already
in the DOM — `Link` sets `aria-current="page"` on the active link (plus your `activeClassName`)
and `aria-busy="true"` while the target is loading. Attribute selectors cover most custom
designs with zero JS, keeping the native `<a>` semantics (keyboard focus, right-click,
screen readers) intact:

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

## Retry

Sometimes a request fails because of a temporary network issue or a short-lived server problem. Instead of immediately rendering the error state, configure the router to automatically retry loading route data.

```tsx
{
  path: '/posts',
  loader: loadPosts,
  retry: 3, // up to 3 additional attempts after the first failure (4 total)
}
```

With a delay between attempts: `retry: { count: 3, delay: 500 }`. The object form also accepts `shouldRetry(error, attempt)` — return `false` to stop retrying that failure (e.g. don't retry 401/403/404s); `attempt` is the 1-based attempt that just failed, and a throwing predicate counts as do-not-retry. To apply the same policy to all routes, use `defaultRetry` (`<Router routes={routes} defaultRetry={{ count: 2, delay: 500 }} />`); a route-level `retry` replaces `count`/`delay`, while an omitted `shouldRetry` inherits the global predicate. Aborting or superseding a navigation immediately cancels a pending retry delay and a pending `minLoaderDuration` wait.

Retry is not limited to the initial loader execution: it is applied to the router's **cache revalidation mechanism**, so it automatically works for every operation that reloads route data — initial route loading, cache revalidation, `invalidate()`, `prefetch()`. The router treats the route loader as the single source of truth for route data, so the policy is configured once and applies everywhere without additional code.

## Route Actions

Defines route-specific actions for handling data mutations such as creating, updating, or deleting resources.

An action can call `setContext` after the user navigates away. Use a functional update to merge the result into the latest context. Calling `resetRouterState()` discards later writes from actions started before the reset.

Actions are available through the `useSubmitAction`, `useAction` and `useRouteActionState` hooks. After a successful action, the route where the action was triggered — plus its cached children — is **automatically invalidated** — for every action hook, without configuration. Because of that, never add the current route to a manual `invalidate([...])` after an action: the automatic invalidation plus a manual one means a second refetch (which can even swallow a one-shot server failure and make a rollback look broken). Manual invalidation lists after an action are for **related** routes only.

`actions` are **per-leaf**: declare them on every route whose components call the action hooks — they are not inherited from parent routes (unlike `layout`/`externalCache`). Declaring `actions` on a section does nothing for its leaves, and the hooks error with the fix in the message.

```tsx
actions?: ({ params, context, searchParams, setContext, location }) => ({
  save: async (data: PostInput) => await api.updatePost(params.id, data), // any payload type — checked at useSubmitAction<PostInput>()
  remove: async () => await api.deletePost(params.id), // no-payload actions work as-is
})
```

Arguments (`params`, `context`, `setContext`, `searchParams`, `urlSearchParams`, `location`) are the same loader args block above. The route returns a record where each key is an action name and each value is a function accepting an object data argument. Declare the payload type at the hook — see [Typed payloads](#typed-payloads) under `useSubmitAction`.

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

Like every action hook, `useSubmitAction` invalidates the route where the action ran (plus its cached children) automatically after a successful submission — list related routes in `invalidate([...])` manually if needed, but never the current route (double refetch). Its returned promise resolves only after that invalidation completes.

### Typed payloads

Declare the payload type once at the hook and every call is checked against it; the route `action` then receives it fully typed — no `Record<string, unknown>` casts:

```tsx
const routes = createRouter([{
	path: '/settings',
	element: <SettingsPage />,
	actions: () => ({
		save: async (data: SettingsInput) => saveSettings(data), // fully typed, no casts
	}),
}]);

const { submit } = useSubmitAction<SettingsInput>('save');
submit({ delayMs: 300 }); // checked
submit({ delayMs: 'oops' }); // compile error
```

The type argument is manual — actions are selected by a string at runtime, so the compiler cannot infer it from the route config (typed route trees are a larger project). Handlers without a custom type (`async () => 'ok'`, legacy `Record<string, unknown>` handlers) keep working unchanged. Any validated data source works the same way — e.g. React Hook Form: `<form onSubmit={handleSubmit(submit)}>`.

Arguments: `action: string`; `options.onSuccess?: (data: unknown) => void`; `options.onError?: (error: unknown) => void`; `options.autoReset?: boolean` (default `true`; resets the form after a successful native submission — `onSubmit` only, no effect on `submit`).

Returns `{ submit, onSubmit, data, error, isSubmitting }`: `submit(data)` runs the action directly from any form data source, `onSubmit` is the ready-made native-form handler, `data`/`error` hold the last result, `isSubmitting` tracks the in-flight call.

> The native `onSubmit` handler converts the form via `Object.fromEntries(new FormData(...))` —
> if your form has multiple fields sharing the same `name` (checkbox groups, `<select multiple>`),
> only the last value survives. Use `submit(data)` with your own data source (e.g. React Hook Form)
> if you need to preserve multiple values per field.

## useAction()

`useAction` provides direct access to a route action: `useAction(action: string, options?: { onSuccess?: (args: unknown) => void; onError?: (args: unknown) => void })`.

```tsx
const save = useAction('save');
const handleClick = async () => await save({ data: 'Hello world!' });

<button onClick={handleClick}>Save</button>;
```

`useAction` automatically invalidates the route where the action was triggered (plus its cached children) after a successful action, causing `loader` to run again in the background. This remains the same route even if the user navigates away while the action is in flight.

If `onSuccess` throws, the returned promise rejects with that exception. The action has already succeeded and `onError` does not run.

This hook is useful when the mutation is triggered programmatically, such as from dialogs, context menus, drag-and-drop interactions, keyboard shortcuts, or custom UI components.

### `useRouteActionState()`

The stateful sibling of `useAction`: same action lookup, but returns reactive state — no manual `isPending` bookkeeping around the call:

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

`run(data)` runs the action and resolves — only after its automatic invalidation completes — to `{ data, error }`; `isPending`, `data` and `error` mirror the last run. When several runs overlap, only the latest run may update `data`/`error` or fire its `onSuccess`/`onError` callback (an older run settling later is ignored), while `isPending` stays true until every active run settles. The latest result is published before its callback fires, so a throwing `onSuccess`/`onError` does not lose it — the throw rejects the `run()` promise instead. `Payload` is typed by the hook's type argument (`useRouteActionState<Payload>('action')`), same as `useSubmitAction`. `useRouteActionState` keeps its state per component instance — two components calling the same action track their own runs; it has no global pending store. Use `useAction` when you only need a callable, `useRouteActionState` when the button should know it's working, `useSubmitAction` for native `<form>` flows.

### Optimistic updates

The router cache is read-through (there is no `setQueryData` — see [`useInvalidate()`](#useinvalidate)), so an optimistic value lives in the **component**, backed by the action's automatic invalidation for the authoritative refresh:

```tsx
import { useState } from 'react';
import { useLoaderState, useRouteActionState } from 'clear-react-router';

type Task = { id: string; title: string; done: boolean };

const TaskRow = ({ task }: { task: Task }) => {
	const { data } = useLoaderState<{ tasks: Task[] }>();
	const { run, isPending } = useRouteActionState('toggleTask');
	const [override, setOverride] = useState<boolean | null>(null); // the only place the optimistic value lives
	const current = override ?? data.tasks.find(t => t.id === task.id)!.done;
	const toggle = async () => {
		setOverride(!current); // 1. apply optimistically
		const { error } = await run({ id: task.id }); // 2. mutate
		if (error) {
			setOverride(null); // 3. roll back — surface `error` as a banner
			return;
		}
		setOverride(null); // 4. drop the mirror — automatic invalidation refreshed the data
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
2. Run the action. It invalidates **the route it ran on automatically** — never add the current route to a manual `invalidate([...])`: the second refetch can swallow a one-shot server failure and make the rollback look broken. Manual lists are for **related** routes only.
3. On error, roll back by clearing the override and surface the error (a silent rollback reads as flaky UI).
4. Drop the override after the refetch lands (`await run()` resolves only once it has), not before — otherwise the loader's stale data flashes between action success and refetch completion (`keepPreviousData: true` on the route holds the old data during that refetch).

Gotchas:

- Keep the override as the single derived value (as above) — recomputing it from props mid-flight breaks rapid toggles of the same row.
- Never write into `useLoaderState().data` — it is the cache projection; the next render discards it.
- Optimism is **per screen**: another screen showing the same entity updates via its own refetch (navigate or `invalidate()`). If a mutation must update several live screens at once, that is a client store's job — `externalCache: true` plus an external cache.

If the pattern repeats in your app, extract it **locally** — the router intentionally ships no `useOptimisticValue` hook. The local hook should own the value and the rollback only, while invalidation lists and payload typing stay at the call site — that boundary is what keeps the abstraction from hiding the router's semantics. For a list driven by one page-level hook, the skill reference also documents the keyed-override-map variant (per-key functional updates, per-row pending). Full recipe: the skill's [optimistic mutations](https://github.com/AndrewBubnov/clear-react-router/blob/master/src/clear-router/skills/clear-react-router/references/optimistic-mutations.md) reference.

### Error Boundaries

You can provide a custom error boundary to catch rendering errors in route components. This is useful for preventing the entire app from crashing when a specific route fails to render.

```tsx
import { Router } from 'clear-react-router';
import { routes } from './routes';
import { ErrorBoundary } from './components/ErrorBoundary';

const App = () => <Router routes={routes} errorBoundary={ErrorBoundary} />;
```

**Note:** The `errorBoundary` prop only catches render-time errors in route components. It does not catch errors in `loader` or `beforeLoad` — those are handled by the router's `errorElement` mechanism. A lazy route whose chunk fails to download (stale deploy, network loss) fails at render time, so it hits `errorBoundary` too — without one on `<Router>` the error surfaces at the React root and takes the whole tree down.

Note also that `errorElement` replaces only the route's element (rendered inside its layouts) — section chrome that must survive a leaf error belongs in a `layout:`, not inside the section's `element`, or the child's error replaces the whole section including its chrome.

## Hooks

### `useNavigate()`

Returns a function to navigate programmatically. Accepts a string (pathname, optionally with a `?query`), a `NavigationLocation` object (`pathname`, or untyped `path` + `params` — see below), or `-1` to go back. The function keeps a stable identity between renders, so it is safe in effect dependency arrays.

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

A string call such as `navigate('/a')` does nothing when `/a` is already committed and navigation is idle. If a guard or loader is still taking you to another page, the call supersedes that navigation and runs the normal navigation pipeline for `/a`.

Redirects declared in `beforeLoad` (`redirect(...)`) inherit the navigation mode: during a push navigation the target is pushed (the user never saw the intermediate URL, so Back skips it); initial load, Back/Forward and `replace: true` navigations rewrite the current entry, so the Back button never returns into a redirect loop. Navigation `state` is readable via [`useLocation()`](#uselocation). Navigating to the current `pathname + search` with a new `state` replaces the current history entry's state instead of pushing a duplicate entry, so `history.state` survives reload and Back/Forward.

### `useParams<T>()`

Returns the route parameters object (`useParams<{ userId: string }>()` on `/user/123` → `{ userId: '123' }`). Declare the shape yourself — there is no pattern inference. The shape must be an object type (`T extends object`): the old path-literal form (`useParams<'/user/:userId'>()`) is a compile error, so stale code fails at migration instead of at runtime.

### Paths with `path` + `params`

`Link` and `useNavigate` accept raw URLs via `to` / `pathname` as usual. Passing a route pattern via `path` with `params` interpolates the segments at runtime (values are URL-encoded, a missing param throws) — convenient when building URLs from params, but **not type-checked**: neither param names/presence nor path existence are verified at compile time. For compile-time route safety, use [Clear Safe Router](https://github.com/AndrewBubnov/clear-safe-router), the typed sibling package built on this runtime.

```tsx
<Link path="/product/:productId" params={{ productId: '7' }} />;
navigate({ path: '/product/:productId', params: { productId: '7' } });
navigate({ path: '/product/[productId]', params: { productId: '7' }, replace: true });
```

`:param` and `[param]` spellings are equivalent in matching, `params` and interpolation; `replace` is accepted on path navigate targets too. `params` values accept `string | number`. Declarative and imperative forms are equivalent (a `<Link path=... params=...>` and a button calling `navigate({ path, params })` do the same) — use links for navigation, buttons with `navigate` for actions that end in navigation (submit-then-go, confirm dialogs).

### `useLocation()`

Returns the current location `{ pathname, search, state, prevLocation }` (`prevLocation` is `Omit<Location, 'state' | 'prevLocation'>`).

#### Where you came from

Every `location` carries `prevLocation` — the pathname and search of the last committed route you navigated away from. Pending navigations that were superseded before committing never become `prevLocation`. Useful for a contextual "Back" link (`<Link to={location.prevLocation?.pathname ?? '/'}>← Back</Link>`) or redirect logic in `beforeLoad`. `prevLocation` reflects only the immediately preceding route — it doesn't accumulate a full navigation history, and it's `undefined` on the very first render.

### `useLoaderState<T>()`

Returns the cached data loaded by the current route's `loader`, along with any errors from `loader` or `beforeLoad`. Data is cached, but whether a revisit reuses it depends on `staleTime`: by default cached data is stale immediately and the loader runs again.

> If a **background** revalidation of the displayed route fails (see [`onBackgroundError`](#router)), `data` stays on screen and `loaderError` is set next to it — render a small "stale data" banner from the same component. The page is only replaced by `errorElement` when there is nothing to display (e.g. the initial load fails).

| Property          |      Type       | Description                                 |
| ----------------- | :-------------: | ------------------------------------------- |
| `data`            |       `T`       | The data returned from the route's `loader` |
| `loaderError`     | `Error \| null` | Error from the `loader` (if any)            |
| `beforeLoadError` | `Error \| null` | Error from the `beforeLoad` hook (if any)   |

```tsx
const UserProfile = () => {
  const { data, loaderError, beforeLoadError } = useLoaderState<User>();
```

Caching essentials (full contract in [routes and loaders](https://github.com/AndrewBubnov/clear-react-router/blob/master/src/clear-router/skills/clear-react-router/references/routes-and-loaders.md#caching)): set `staleTime` to reuse data within a window (`staleTime: Infinity` = fresh until explicitly invalidated, garbage-collected or evicted). The cache is bounded by `maxCacheSize` — once reached, the least recently used entry is evicted, regardless of freshness; the currently active route's entry is never evicted. The default is device-aware (lower on mobile) and overridable via `<Router routes={routes} maxCacheSize={200} />`.

### `useCacheSnapshot()`

Returns a read-only snapshot of the loader cache — intended for devtools panels, debugging, and cache monitoring. Requires `<Router enableCacheSnapshot>`; while the flag is off the snapshot is empty and nothing is built. Render each entry's `path`, `reason`, and cached/loading state in your panel:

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
- `gcExpiresAt` and `gcDuration` are present only while a GC timer is armed for an entry; returning to a `gcTime` route before the timer fires cancels it and clears both fields in the snapshot.
- Turning `enableCacheSnapshot` off clears the snapshot immediately (including entries collected before); turning it back on rebuilds it from the current cache.
- Mounting the hook refreshes the snapshot, so a panel opened after navigation still sees existing entries.
- `enableCacheSnapshot` is process-wide (the router is a singleton): if several `<Router>`s render with different values, the last rendered one wins. Enable it only when a consumer is actually mounted.

### `useInvalidate()`

Returns a function that revalidates **cached** route data. Calling `invalidate()` clears cached route data and immediately runs the corresponding route `loader` again.

```tsx
const invalidate = useInvalidate();

await invalidate(); // current route (children included by default)
await invalidate('/posts'); // concrete path
await invalidate(['/posts', '/profile', '/settings']); // multiple routes
await invalidate('/post/17'); // one concrete dynamic path — only /post/17 refetches
await invalidate('/post/:id'); // pattern (or '/post/[id]') — every cached match
await invalidate('*'); // every cache entry (cache-only)
await invalidate('/about', { force: false }); // cache-only, never fetches uncached
await invalidate('/notes', { staleOnly: true }); // only already-stale entries
await invalidate('/posts', { withChildren: false }); // the route itself only
```

Semantics:

- **Concrete paths are force-fetched by default**, even when never cached — this also makes `invalidate()` work on an error page with an empty cache. Passing `{ force: false }` switches to cache-only revalidation of already-cached data. Explicit `{ force: true }` behaves the same as the default for concrete paths; pattern targets stay cache-only regardless of `force`.
- **Patterns match cached entries only** (`:param`, `[param]`, and a trailing `*` segment are pattern forms — copy a route pattern straight in). A pattern never reaches a loader; if nothing cached matches, nothing is fetched. `'*'` as a standalone argument revalidates **every cache entry** across all routes and search variants — likewise cache-only (never-visited routes are not fetched; empty cache resolves empty).
- **Invalidation refreshes data.** It calls loaders directly, including those of inactive routes, without running navigation guards. An active screen that failed a guard retries through navigation. Enforce access checks in the loader and on the server. Avoid `invalidate('*')` on sign-out or workspace changes because it can refetch data for the previous session. Clear session-specific caches when switching identities.
- **Children are included by default** (`withChildren: true`): `invalidate('/posts')` also revalidates its cached descendants — but children stay cache-only, so invalidation never starts loads for pages with no cache entry. Only explicitly passed concrete paths may be fetched when uncached; `withChildren: false` limits to the route itself. Invalidating a pathname revalidates every cached search variant of that pathname.
- **`staleOnly: true`** revalidates only entries that are already stale, leaving fresh ones untouched — and disables the default force (uncached paths are left alone).
- **Status transitions:** when the revalidated path matches the currently active `pathname + search`, a successful loader revalidation resets status to `active`; a failed one keeps the displayed data with status `active` and sets `loaderError` (status becomes `error` only when nothing is displayed) — recovering
from a loader-error page is just `await invalidate()`. If the active screen failed in `beforeLoad`, invalidating it retries the full navigation guard chain (`defaultBeforeLoad` → `beforeLoad`) first: a denial keeps the error screen and never calls the loader; a pass runs the loader and can recover the page. Revalidating any other route or search variant never touches the current page status.
- **Location fidelity:** revalidating the active route reruns its loader with the saved active location (its `state`/`prevLocation` preserved — the guard-retry navigation likewise keeps the entry's `history.state`). Inactive cached entries refresh from their cache key alone: no location state was ever stored for them, so their loaders see `location.state === undefined`.
- **Returns** an array of `{ path: string; data: unknown; error: unknown }` — one per revalidated route (`data` is the loader result, `error` the loader error if any).
- The previous entry is replaced when the refresh lands (a GC-armed entry keeps its deadline, re-armed from the refresh); a failed forced refresh drops it for inactive routes and demotes it to stale for the active one.
- Within a single `invalidate()` call, each concrete cached key is revalidated at most once: overlapping arguments (e.g. a breadcrumb chain or `['/invoices', '/invoices/1']`) and child recursion share one key claim, so a descendant that is also requested explicitly is not fetched twice. Separate calls remain separate loader passes — overlapping calls for the same path share one in-flight loader instead of refetching in parallel, and a call issued after that flight settles refetches as usual.
- When used as an event handler, wrap the call in an arrow function (`onClick={() => invalidate()}`) — passing `invalidate` directly is not supported because React passes a `MouseEvent` object to event handlers.

#### Why there is no `setQueryData`

The router cache is **read-through**: it is only ever written by the loader pipeline (navigation, prefetch, invalidate, polling). There is no public cache-write API — the loader stays the single source of truth, and userland code can never overwrite what the revalidation pipeline owns. In-screen optimistic updates are a component-level pattern (see the skill reference "Optimistic mutations"); cross-screen mutations belong to an external store wired via [`externalCache`](#router) — the router owns the URL, the external cache owns the data.

### `usePrefetch()`

Returns a stable function that starts a `<Link prefetch>` flight — lazy chunk preloaded and `loader` started with the same 30-second grace — for a target you choose in code, with no navigating and no link element involved.

**The main case: navigation that never goes through `<Link>`.** In data-heavy applications half the transitions are not links: a table row with `onClick`, a kanban card, a dropdown item, a custom select. `<Link>`'s hover/viewport strategies do not exist for them — `usePrefetch` restores the same behavior at any interactive element:

```tsx
const navigate = useNavigate();
const prefetch = usePrefetch();

<tr
	onMouseEnter={() => prefetch(`/tasks/${task.id}`)}
	onClick={() => navigate(`/tasks/${task.id}`)}
/>
```

The second case is a warmup with no interaction cue at all — the screen the user will most likely open next, warmed while the browser is otherwise idle. Use `requestIdleCallback` for it (it is not decoration: without it the effect fires at mount and a dozen loaders compete with the page the user is actually looking at): in an effect, warm via `requestIdleCallback(() => routes.forEach(route => prefetch(route)))` with `cancelIdleCallback` on cleanup.

What a warmup is worth: **code never goes stale** (a preloaded lazy chunk stays downloaded — a pure win at any distance), while **data goes stale on the route's terms** (30-second grace; warm long before the visit and the load was wasted). The queue caps concurrency at 4 desktop / 2 mobile, and a prefetch never supersedes a flight already running.

Semantics:

- Input: a string (pathname, optionally with `?query` — the query is part of the cache key) or a `Location` object — same grammar as `useNavigate` minus back and the `path`+`params` form.
- The returned function never changes identity between renders, so it can live in effect dependency arrays.
- An optional second argument accepts an `AbortSignal` (e.g. a controller aborted on unmount).
- Guards run before warming: `defaultBeforeLoad`, then the matched leaf's `beforeLoad`. Their `location` includes the same `prevLocation` fallback as a real navigation (the target's explicit value or the last committed location). A redirect or thrown denial skips the prefetch quietly (no navigation, lazy preload, loader or cache entry).
- Best-effort, not navigation: an invalid target resolves quietly, loader errors are swallowed — do not build UI state on the result.

Use `usePrefetch` for warming; `invalidate()` with a concrete uncached path also fetches, but writes the entry with the route's own `staleTime` (default `0`, stale instantly) — that warmup bought nothing. Full contract: the skill's [navigation reference](https://github.com/AndrewBubnov/clear-react-router/blob/master/src/clear-router/skills/clear-react-router/references/navigation-blocking-invalidation.md#prefetch).

### `useBreadcrumbs()`

The matched branch of the route graph for the current URL — declared ancestor routes plus the leaf itself — as concrete paths, leaf last:

```tsx
const crumbs = useBreadcrumbs();
// on /products/11/review/2 with all three levels declared:
// [{ path: '/products', label: 'products' }, { path: '/products/11' }, { path: '/products/11/review/2' }]
```

Static segments carry a `label` (`'products'`); param segments leave it to the caller — the natural source is the loader data you already have on screen.

Semantics:

- Only **declared** routes become crumbs — a prefix that is not a route in the tree is skipped. The hook is a pure derivation from the current route: it holds no state and needs no cache.
- Catch-alls yield no crumbs of their own: the top-level `*` and the root URL yield an empty array, and a subtree `*` (e.g. the leaf `/files/*`) is skipped — crumbs stop at the declared places before it.
- Crumb paths never carry a query string — sections rarely depend on it, and the cache key of a leaf keeps its own.

**Free passenger: a precise chain refresh after a mutation.** `invalidate()` of a section root would hit _every_ cached sibling under it (twenty visited detail pages refetch for one changed row), and only the cache knows which screens the user actually visited. Breadcrumbs name exactly the chain, and `{ force: false, withChildren: false }` leaves the unvisited ones — siblings included — alone (`force: false` alone still recurses into the child pattern and refreshes every visited sibling):

```tsx
const invalidate = useInvalidate();
await invalidate(breadcrumbs.map(c => c.path), { force: false, withChildren: false });
```

### `resetRouterState()`

Returns the singleton router to its pristine state: loader cache and in-flight promises cleared, context reset to the latest `<Router context>` prop baseline (runtime `setContext` mutations are discarded; `{}` when no prop was given), blocker disarmed, scroll positions dropped, route back to `idle` — and in-flight work cancelled (polling stops; loader flights and the pending navigation are aborted, queued `setSearchParams` runs and prefetches are dropped, in-flight invalidations bail at their next await boundary, and a completed action no longer invalidates — so pre-reset work never commits into or refills the cleared state afterwards; user promises that ignore their abort signal still run to completion externally, but their results are discarded). The URL is untouched — set up `window.history` yourself after the call.

```tsx
import { resetRouterState } from 'clear-react-router';

beforeEach(() => {
	resetRouterState();
	window.history.pushState({}, '', '/');
});
```

Without it, the router singleton carries the previous test's cache and active route into the next one — a test can start on stale data. Also handy in Storybook to re-run a story from a clean router. It never navigates: after a reset the router renders nothing until the next navigation (or history setup) selects a route.

### Testing utilities (`clear-react-router/testing`)

`setupTestRouter()` bundles the per-suite boilerplate — history seeding, the reset order, config restore — so tests neither hand-roll it nor write probe components just to observe the singleton:

```tsx
import { setupTestRouter } from 'clear-react-router/testing';

let handle;
beforeEach(() => {
	handle = setupTestRouter({ routes, initialUrl: '/', context: { queryClient } });
});
afterEach(() => handle.dispose()); // restores config + URL, rejects pending waits

await handle.navigate('/products/42');
const snap = await handle.waitForLocation('/products/42');
expect(snap.loaderState.data).toBe(/* ... */);
```

The subpath also exports `snapshot()` / `subscribe(listener)` (the same store the hooks render from, no React needed to observe it), the subscription-based `waitForSnapshot` / `waitForLocation` / `waitForStatus` (globally and handle-scoped — handle waits reject when the handle is disposed), headless `navigate` / `prefetch` (same grammar as `useNavigate()` / `usePrefetch()`) and `invalidate` on the handle (cache size defaults match a mounted `<Router>` unless `maxCacheSize` is passed), and `createWindowHistory()` over `window.history` (`current()` / `length()` / an op `log()`; session-history entries are not enumerable through the History API). Pass `history: createMemoryHistory()` (main entry) to `setupTestRouter` — or as the `<Router history>` prop — to drive everything through an in-memory stack instead of the URL bar; the previous history is restored on dispose. Notes: a DOM test environment is required (jsdom/happy-dom/browser); popstate handling still lives in a mounted `<Router>`, so rendered setups mount it as usual on the same singleton; `dispose()` restores config and the current URL but cannot rewind the session-history stack.

### `useBlocker(callback)`

Blocks navigation - including the browser's Back/Forward buttons - while `callback` returns `true`.

The library calls `callback` on every navigation attempt with the current, target location and router context, so you can decide whether to block based on where the user is headed, not just your app's internal state:

```ts
callback: (arg: { location: Location; nextLocation: Location | null; context: Record<string, unknown> }) => boolean;
```

- `location` - the route the user is currently on.
- `nextLocation` - where they're trying to go. `null` when nothing is blocked yet.
- `context` - router context.

The callback runs at render time to arm the blocker, and again at every navigation attempt with the candidate target as `nextLocation` — so destination-aware predicates decide per attempt: `({ nextLocation }) => nextLocation?.pathname === '/checkout'` blocks only that target (other navigations pass), and `dirty && nextLocation?.pathname !== '/safe'` lets the `/safe` escape through. Once an attempt is blocked it stays blocked until `process()`/`reset()` — re-evaluation against the now-known target does not release it — and `process()` completes the original navigation (including any redirect it launches) without re-blocking it.

**Returns:**

| Property    | Type                                    | Description                                                                                                                                                                                                                                                                                                   |
| ----------- | --------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `state`     | `'unblocked' \| 'charged' \| 'blocked'` | `'unblocked'` — not armed: the callback doesn't match a generic attempt (a destination-specific match can still block at attempt time). `'charged'` — `callback` returns `true` with no pending target, blocking is armed, but no navigation has been attempted yet. `'blocked'` — a navigation attempt was just intercepted; `nextLocation` inside `callback` now points to the attempted target. |
| `process()` | `() => void`                            | Confirm and complete the blocked navigation. For a blocked Back/Forward this replays the original traversal onto its existing history entry (no duplicate entry is created)                                                                                                                                  |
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
> **Prefer one blocker per page.** The blocked state is global (a single store, by design): with several mounted `useBlocker` hooks, the last-mounted one owns the state — its callback decides `charged`/`unblocked`, and only its `process()`/`reset()` settle the block. Unmounting the owner clears its pending target and falls back to the last remaining mounted blocker; unmounting or changing a lower blocker never releases the owner's block. For conditional blocking, prefer one blocker callback over mounting several.

If you'd rather not manage the `useEffect`/conditional yourself, wrap `useBlocker` in a small render-prop component — the example lives in the skill's [navigation reference](https://github.com/AndrewBubnov/clear-react-router/blob/master/src/clear-router/skills/clear-react-router/references/navigation-blocking-invalidation.md#blocking-useblocker).

### `useRestoreScroll()`

Returns a callback that restores the saved scroll position for the current route — the same restoration the router performs automatically after navigation, available on demand. With `optimistic`, scroll is restored when the cached page appears. With `keepPreviousData`, the page stays in place during a query change. In both cases a successful refresh preserves any scrolling during the request.

The automatic restore covers content that is ready when navigation finishes (including route `loader` data). Call the callback yourself for content that arrives later: deferred data streamed via React 19 `use()`, lazily loaded route chunks, or any container that mounts after the initial render. Data fetched outside the route `loader` (e.g. a `useEffect` fetch inside the component) is invisible to the router, so the automatic restore can't account for it either. The rule of thumb is simple: whenever _your_ data arrives and the scrollable content is in place, call the callback — waiting a frame (`requestAnimationFrame(() => restoreScroll())`) if you set state in the same tick.

Restoration fires on Back/Forward and is keyed by pathname: a fresh push does not scroll to top — the browser keeps the current position, and a push to a path visited earlier restores the position saved for that pathname.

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

Details worth knowing:

- The callback reads the latest saved positions at call time, not at render time — so it stays correct even if called long after mount, and repeated calls pick up the newest data. It also works from components outside `<Router>` (e.g. a static navbar), since it doesn't depend on the render tree.
- Calling it is always safe: it silently does nothing when there is nothing saved for the current route, or when the route opted out with `scrollRestoration: false`.
- An optional behavior argument on the hook overrides the scroll behavior for these calls (`useRestoreScroll('smooth')`); by default the route's `scrollRestorationBehavior`, then the router's `defaultScrollRestorationBehavior`, applies.
- For element-level restoration (`scrollRestoration: ['panel']`), container `id`s must be unique and stable across visits — a typo or a remounted `id` logs a warning and skips that container.

### `useRouteStatus()`

Returns the current route status (`'idle' | 'pending' | 'active' | 'optimistic' | 'error'`), or — when called with a predicate — whether it matches. Useful for global loading indicators (progress bar, spinner in the layout, etc.) and for reacting to specific states:

```tsx
const isLoading = useRouteStatus(status => status === 'pending' || status === 'optimistic');
```

Combine with `Link`'s pending state (`className={({ isPending }) => ...}`) for per-link indicators; `pendingClassName` and the `className`/`style` functions cover most cases with no extra code.

### `useRouterContext()`

Returns the router context object and a function to update it. Useful for accessing or modifying global state (like user authentication, theme, etc.) from anywhere in your app.

The `<Router context={...}>` prop seeds and merges this object. `resetRouterState()` restores the latest prop baseline, so a mounted Router keeps its `queryClient` (or other services) after a reset; runtime `setContext` updates are discarded.

```tsx
const { setContext, context } = useRouterContext();
const loginHandler = () => setContext({ ...context, user: { name: 'John' } });
```

### `useSearchParams()`

Returns an object for working with URL query parameters. Supports reading and setting both single values and arrays. `setSearchParams` performs a full navigation (history entry + loader re-run for the new `pathname + search`); pass `{ replace: true }` to rewrite the current history entry instead. The query string is the single source of truth, so components read it and never mirror it in state.

```tsx
import { useSearchParams } from 'clear-react-router';

function ProductFilter() {
	const { searchParams, getSearchParams, setSearchParams } = useSearchParams();

	const brand = getSearchParams('brand'); // 'nike' | ['nike', 'reebok'] | ''
	setSearchParams('brand', 'nike'); // ?brand=nike
	setSearchParams('brand', ['nike', 'reebok']); // ?brand=nike&brand=reebok
	setSearchParams(prev => {
		prev.set('page', '2');
		return prev;
	}); // functional update (may also return a fresh URLSearchParams)
	setSearchParams('page', '1', { replace: true }); // rewrite the current history entry

	const allParams = searchParams.toString(); // "brand=nike&brand=reebok&page=2"
}
```

| Property          | Type                                                                                                                      | Description                                                                    |
| ----------------- | ------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------ |
| `searchParams`    | `URLSearchParams`                                                                                                         | Raw `URLSearchParams` object for low-level access                              |
| `getSearchParams` | `(key: string) => string \| string[]`                                                                                     | Single value, array if multiple values exist, `''` if not found                |
| `setSearchParams` | `(param: string, value: string \| string[], options?: { replace?: boolean }) => void` `or` `(updater: (prev: URLSearchParams) => URLSearchParams, options?: { replace?: boolean }) => void` | Update query parameters: single values, arrays, or functional updates; `replace` rewrites the current history entry |

Key features:

- **Array support** — `getSearchParams` returns `string[]` when multiple values exist for the same key.
- **Functional updates** — update parameters based on previous values without losing other params; this is the read-modify-write path (the updater receives the latest committed `URLSearchParams`) — there is no patch-object form.
- **Stable reference** — `setSearchParams` is safe to use in `useEffect` dependency arrays.
- **Same-tick updates compose** — multiple calls in one tick (a rapid filter change, a select + a text field) do not race as parallel navigations: each builds on the previous call's committed search, so the last user intent wins and intermediate values never freeze the URL. If a guard returns `redirect(...)` to normalize the query on the same pathname, the next queued update uses the redirected query. A redirect to a different pathname discards the previous page's queued updates. Each call is still its own navigation — batching into a single request is not part of the model; pair rapid filters with `keepPreviousData: true`. The guarantee covers updates composed through the chain (functional updaters receive the latest committed params) — a value precomputed from a render snapshot is an absolute write and overwrites, by design. Settling is sequential — N queued writes take ≈N×loader latency to land, and intermediate commits are not final: tests should wait for quiescence (fixed wait ≥ N×latency, or loader calls drained) before asserting the final URL.

> **Note:** To revalidate the current parameters without adding a history entry, use `useInvalidate()` (`await invalidate()` reruns the loader, keeps the history entry). Table-filter patterns, per-combination caching and common mistakes: the skill's [search params reference](https://github.com/AndrewBubnov/clear-react-router/blob/master/src/clear-router/skills/clear-react-router/references/search-params-state.md).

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

A `loader` may return a value containing unresolved promises — the router awaits only what the loader itself awaits, so navigation can unblock on fast data while slow data streams in behind its own `Suspense` + `ErrorBoundary` (`use(data.slow)`; a rejected promise is **not** caught by the route's `errorElement`). Set `staleTime` generously enough to outlast the slowest deferred request, or a repeat visit may refetch while the previous one is still resolving. Full pattern: the skill's [routes-and-loaders reference](https://github.com/AndrewBubnov/clear-react-router/blob/master/src/clear-router/skills/clear-react-router/references/routes-and-loaders.md#deferred-data-react-19-use).

## Animations

Clear Router supports smooth page transitions using the native View Transitions API. When animations are enabled, the router waits for all data to load before starting the transition, ensuring a jank-free experience: all `loader` and `beforeLoad` hooks complete before animation starts, via `document.startViewTransition` for smooth, hardware-accelerated animations.

## Browser Support

View Transitions API requires modern browsers:

- Chrome/Edge 111+
- Safari 18+
- Firefox 144+

For older browsers, the router gracefully falls back to regular navigation without animation.

## Requirements

- React 18+ (state syncing relies on `useSyncExternalStore`, introduced in 18)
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
