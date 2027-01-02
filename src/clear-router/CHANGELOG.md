# Changelog

Notable changes to `clear-react-router`. This file starts at 3.0.0 — earlier
history lives in the git log and the GitHub release notes.

## 4.0.5

### Changed

- **The bundled agent skill is named after the package.** It lived in
  `skills/getting-started/` while installing into a
  `clear-react-router/` folder; the folder (and the frontmatter `name`)
  is now `clear-react-router` everywhere, matching the Agent Skills
  convention. Installed copies also carry the
  `<!-- clear-react-router@x.y.z -->` version stamp that `print`
  already emitted, so a stale install is detectable.

### Fixed

- **`'*'` and pattern invalidation catch first loads still in flight.** Key
  selection read only the cache map, so a page on its first load (flight
  registered, entry not yet written) was invisible to `invalidate('*')`
  and `invalidate('/item/:id')` — its pre-mutation response then landed
  as fresh. Selection now covers in-flight keys too; the joined flight's
  entry is demoted and refetched exactly as via the exact path.

## 4.0.4

### Fixed

- Queued `setSearchParams` calls now compose with the query committed by a same-path
  guard redirect. Redirects to another pathname still discard the old page's updates.
- Polling resumes on the original screen when a history write fails or a navigation
  blocker stops a guard redirect.
- Returning to an `optimistic` route restores scroll when cached data appears. A successful
  refresh preserves any scrolling during the request.
- **An interrupted refresh no longer leaves a GC entry immortal.**
  `invalidate()` parks the armed GC timer for the flight's duration and
  the timer was re-armed only on the rewrite path — a refresh interrupted
  before writing (superseded/aborted) left the entry with no timer,
  `gcExpiresAt` in the past, eviction only via LRU. The flight's finally
  now re-arms GC for a surviving armed entry it never rewrote.
- **Non-ASCII search no longer duplicates history entries.** Parameter
  normalization (4.0.3's Unicode paths) encoded `pathname` to the browser
  spelling but compared `search` raw, so `?q=привет` never equaled the
  browser's percent-encoded form: a repeat navigate pushed a duplicate
  entry and re-ran the loader. `search` is now encoded the same way at
  every entry point (navigate, prefetch, hook comparison).
- **Memory histories and location waiters accept raw non-ASCII URLs.**
  `createMemoryHistory('/счета')` seeded its first entry raw while the
  router navigates to the percent-encoded spelling — the first render
  pushed a duplicate entry. `waitForLocation('/счета')` likewise never
  matched the encoded committed location and timed out. Both entry
  points (and `setupTestRouter({history, initialUrl})` seeding through
  them) now normalize exactly like navigation does.

## 4.0.3

### Fixed

- A navigation that interrupts invalidation can no longer reuse the invalidated entry as fresh.
- A failed history write restores the committed screen. `Link` leaves absolute HTTP(S) and
  protocol-relative destinations to the browser.
- Superseding a navigation releases queued `setSearchParams` updates even if the old loader
  ignores cancellation and never settles.
- Initial browser navigation preserves the URL fragment. Native fragment-only moves between
  stateless entries skip guards and loaders.
- Unicode paths match on reload. Raw and browser-encoded spellings share cache and history
  identity without double-encoding escaped parameters.
- Skipping a view transition still runs `afterLoad` and schedules cache cleanup after commit.
- A successful query refresh with `keepPreviousData` preserves scrolling during the request.
- A throwing `useAction` success callback rejects the call without triggering `onError`.
- String navigation back to the committed URL supersedes an unfinished guard or loader.
  Repeating that URL while idle still does nothing. If a blocked guard redirect interrupts
  a pending navigation, the router restores the committed screen.
- Actions can update shared context after navigation. A router reset still discards late writes.
- An interrupted navigation no longer saves scroll positions for an uncommitted target.
  The original page remains the source for scroll history and cache cleanup.
- After lowering `maxCacheSize`, the next cache write evicts all excess LRU entries
  while preserving the current page.

### Documentation

- Clarified that invalidation normally calls loaders without navigation guards, including
  on inactive routes. Removed the recommendation to revalidate the whole cache on sign-out
  or workspace changes. An active guard failure still retries through navigation.

## 4.0.2

### Fixed

- **Back and Forward keep the address bar and screen in sync.** The router
  now makes one blocking decision per history traversal. Predicates that
  read `nextLocation.prevLocation` receive the previous committed location.
  Previously, two checks could disagree and leave the browser on a
  different entry from the one shown on screen.

### Internal

- **History tracking.** The router uses the history entry index when
  available. Histories without an index share one URL lookup for tracking
  traversals and undoing blocked ones. Cancelling Back clears the pending
  destination so a later push to the same URL keeps its own history state.
- **Concurrent loads.** A single record per cache key holds the promise,
  request type, abort signal and optional controller. The router registers
  the promise before invoking the loader, so a synchronous reset can
  safely cancel the load. Only the current owner can write the result or
  remove the record.
- **Prefetch.** One set of rules determines when to reuse or replace a
  running request. Navigation can reuse a live prefetch and retry if it
  gets cancelled. A repeated prefetch skips cancelled requests. Invalidation
  and polling retain their own refresh policies.
- **Cache freshness and expiry.** Navigation applies the same freshness
  policy whether the prefetch has finished or is still running. This
  respects `defaultExternalCache` and per-route overrides. Navigation and
  background refreshes share the timer logic for collecting inactive
  entries, including the check that protects a replacement entry from
  an old timer.
- **Invalidation.** Each `invalidate()` call keeps its options, reset
  generation and set of claimed keys together. Explicit paths, patterns,
  child routes and `*` share key deduplication and route lookup so each
  matching cache key refreshes at most once per call.
- **Reset.** `resetRouterState()` advances the navigation sequence once,
  aborts router-owned loads before clearing their records, then rebuilds
  the cache snapshot so cancelled loads disappear from `useCacheSnapshot()`.
- **Rendering.** Each lazy route element now gets its component and preload
  function from one factory call. `<Router>` also skips a redundant error
  check when deciding whether to show pending content.

### Tests

- Added eight regression tests covering Back navigation with a
  destination-aware blocker,
  repeated URLs with different history state, cancellation during reset,
  cache snapshots, synchronous reset inside a loader, external cache
  defaults and overlapping prefetch and invalidation requests.

## 4.0.1

### Fixed

- **Production bundles drop the dev-warning surface.** The `isDev` gate is
  now a bare `process.env.NODE_ENV` constant read evaluated once at load,
  so a consumer bundler's NODE_ENV substitution folds it to `false` and
  the minifier removes all `console.warn` paths. Measured on a consumer
  Vite production build (full public API, React external): **−22% gzip**
  (18.1 → 14.1 KB) and **−21% brotli**, with all 13 warning sites gone
  from the output (they remain in development builds). Any wrapper around
  the read (try/catch, `typeof`, `globalThis`) defeats the fold — all were
  measured. Tradeoff: unbundled native-ESM/CDN usage without a `process`
  global now throws at load on the gate read instead of silently skipping
  warnings; bundled consumers always have the substitution.
- **The published bundle is minified.** The library build now minifies
  with Oxc (`minify: 'oxc'`; previously unminified for dist readability).
  This shrinks the npm tarball (106.4 → 98.8 KB, −7%) with **no effect on
  consumer bundles** — consumers minify the library themselves either
  way, and the measured consumer output is byte-identical before/after.
  Package contents are unchanged (`files` untouched: dist, README,
  CHANGELOG, skills, declarations).

## 4.0.0

**Breaking changes** (details under Removed below):

- `animationDuration` prop and the built-in `page` view-transition name are
  removed — name your own wrapper and set the
  `::view-transition-group(page)` duration in CSS.
- Typed path checking is removed (types only; runtime `path` + `params`
  unchanged) — `useParams<'...'>()` and strict `Link`/`navigate` inference
  no longer compile; declare params shapes manually or use Clear Safe Router.
- `createMemoryHistory` moved from `clear-react-router/testing` to the main
  entry; the window-backed testing helper is now `createWindowHistory`.

### Added

- **Retry policies can decline per failure.** The object retry form accepts
  `shouldRetry(error, attempt)`; returning `false` stops retrying that failure
  (e.g. 401/403/404s are not retried), a throwing predicate counts as
  do-not-retry, and the route/global merge follows the existing fields.
- **Memory history for `<Router>`.** New `history` prop (`RouterHistory`
  seam; `browserHistory` default, `createMemoryHistory()` in-memory stack
  with entries/index/log introspection) — navigation, Back/Forward and
  blocker compensation run without touching the URL bar, for tests and
  embedded hosts. Unmounting `<Router>` restores the history it replaced, so
  a disposed test app cannot keep swallowing headless navigations. Blocked-traversal
  compensation uses the memory stack's real index, so a vetoed Forward/Back over a
  repeated URL (`/a → /form → /a`) lands back on the origin entry instead of guessing
  direction from neighbouring URLs.

### Removed

- **`animationDuration` and the built-in page transition name removed.**
  `Router` no longer wraps content in a `viewTransitionName: 'page'` element
  or injects a duration stylesheet; name your own wrapper and set the
  `::view-transition-group(page)` duration in CSS. `isAnimated` (the
  `startViewTransition` wrapping) is unchanged.
- **Typed path checking removed (types only).** `ParamsFor` and the strict
  `Link`/`navigate` path inference are gone; `path` + `params` keep working
  at runtime untyped, and `useParams<T>` now requires `T` to be an object
  shape, so the old `useParams<'...'>()` path-literal form is a compile
  error at migration rather than a runtime crash. `Link`'s `to`/`path`/
  `params` are mutually exclusive at the type level again (passing both
  is a compile error; untyped consumers keep the runtime rule — `path`
  wins and `to`, query included, is ignored). For compile-time route
  safety use Clear Safe Router.
- **`createMemoryHistory` from `clear-react-router/testing` renamed to
  `createWindowHistory`.** The name now belongs to the stack-based
  `RouterHistory` implementation exported from the main entry; the
  window-backed helper keeps its behavior under the new name.

### Fixed

- **Falsy throws no longer pass guards.** A `beforeLoad` that rejects with
  no reason (or throws `null`/`false`/`''`) was read as success by the
  truthiness check and let the navigation through to the loader. Thrown
  values are now normalized to `Error` at the guard, loader and action
  boundaries (real `Error`s pass through by identity); `shouldRetry` also
  receives the normalized error.
- **Blockers can decide by destination.** The `useBlocker` callback used to
  be evaluated only at render time, when `nextLocation` is still `null` —
  block-only-`/checkout` could never arm, and an allowed escape target was
  stopped before the predicate could allow it. The topmost owner's callback
  is now also evaluated at every navigation attempt (links, programmatic
  and Back/Forward alike) with the candidate target; a blocked attempt
  stays blocked until `process()`/`reset()`, and `process()` completes the
  confirmed navigation (redirects included) without re-blocking it.
- **Confirmed Back/Forward replays the traversal.** `process()` after a
  blocked Back/Forward used to `navigate()` to the target as a fresh push,
  duplicating the entry (`/a → /form → /a`) so the next Back reopened the
  page just left. The blocked target now carries the original traversal
  delta (direction and distance): `process()` replays `go(delta)` onto the
  existing entry and commits there instead of pushing.
- **`invalidate()` keeps the active location's state.** Refreshing the
  active route rebuilt the loader's location from the cache key, dropping
  `location.state` (the router snapshot kept it, the loader saw
  `undefined`); the `beforeLoad`-error retry navigation additionally erased
  the entry's `history.state` via its replace. Active-route refreshes and
  the guard retry now reuse the saved location entirely; inactive entries
  still refresh stateless (no saved location exists for them).
- **Render/viewport prefetch keeps the link state.** Those two strategies
  warmed the target with a rebuilt `{ pathname, search }` location —
  guards and the loader ran with `location.state === undefined`, and
  navigation inside the prefetch grace then served data loaded for the
  wrong state. All strategies now pass the link's memoized location
  (state included), exactly like hover already did.
- **`invalidate()` no longer destroys the GC timer.** It deleted the cache
  entry before revalidating, orphaning the armed GC timer (its ownership
  check then skipped the replacement) — a left route refreshed via
  `invalidate()` leaked until LRU eviction instead of expiring at its
  `gcTime`. The entry now survives until the refresh rewrites it (timer
  paused during the flight, re-armed from the refresh); failure paths
  still drop or demote it explicitly. The same kept entry also fixes
  recovery: a failed active refresh demotes it to stale in place, so the
  `staleOnly` reconnect/focus pass finds it and reloads — previously the
  deleted entry made that pass a no-op and the page stuck on old data
  plus `loaderError` despite the network being back.
- **A successful `null` no longer flips a background failure to the error
  screen.** A loader resolving `null` is a legal result (e.g. no active
  subscription), but the background-failure path treated `data != null` as
  "something is displayed" — a failed `invalidate()` swapped the live page
  to `errorElement`. Displayed-ness is now derived from the screen state
  (`status === 'active'`), and the kept data passes through as-is.
- **`invalidate()` results always carry `data`/`error`.** A loaderless
  route (or a discarded flight) returned only `{ path, matched }`,
  violating the declared `InvalidateResult` shape; the fields are now
  spelled out (`null` when nothing ran). The unknown-path dev warning
  also no longer claims concrete URLs are unsupported — they are valid
  targets; it now just points at the declared routes.
- **A confirmed navigation's bypass no longer covers unrelated ones.** The
  confirmation follows only the approved navigation and its redirects.
  Back/Forward confirmation replays the original traversal once. Browsers
  with the Navigation API can distinguish entries with identical URLs.
- **A blocked redirect no longer lets the guarded loader run.** A guard
  `redirect()` normally superseded its own navigation via the nested
  navigate's sequence bump — but a *blocked* nested navigate returns before
  bumping, so the originating navigation read the guard as passed and its
  loader ran (`/vault` committed `active` with protected data). Calling
  `redirect()` now terminates the originating navigation unconditionally,
  whatever the nested navigation's outcome.
- **Repeated string navigation restarts the flight again.** The string
  form of `useNavigate` compared the target against the published
  (pending) location and silently skipped a repeat navigate to a
  still-loading target, while the object form restarted it — semantics
  depended on the argument shape, contradicting the documented
  same-target restart. The comparison now uses the last committed
  location: repeat-to-pending restarts (both forms), repeat-to-committed
  stays a no-op.
- **The breadcrumbs chain-refresh recipe is corrected.** It omitted
  `withChildren: false`: with the default child recursion, invalidating
  `/p` + `/p/1` also refreshed the `/p/2` sibling through the `:id` child
  pattern. The precise recipe is `{ force: false, withChildren: false }`
  (README and the bundled skill updated; the runtime behavior was always
  as documented for `withChildren` — the recipe was the bug).
- **`hoverPrefetchDelay={0}` is instant, not disabled.** The hover
  handlers treated a falsy delay as "no prefetch", so an explicit `0`
  (per-link or via the Router default) silently turned hover prefetch
  off. `0` now schedules the usual timer at zero delay; leaving before
  it fires still cancels the warmup.
- **A cancelled prefetch no longer starts the route guard.** If a reset
  (test dispose) or abort landed while `defaultBeforeLoad` was suspended,
  the route's `beforeLoad` still ran afterwards — under the successor
  test's context, with all its side effects. The generation/signal is now
  rechecked between the two guards, mirroring navigation.

## 3.2.2

### Fixed

- **Route matching and scroll storage are bounded.** Pattern segments are
  split once per route instead of per comparison (mass invalidation over 500
  routes is ~5× faster), the scroll map stops recording opted-out routes and
  evicts oldest entries past the cache size instead of growing without limit,
  and LRU eviction finds its victim without materializing all keys.

## 3.2.1

### Fixed

- **A late invalidation cannot undo a guard denial.** Background publishes are
  refused over a `beforeLoadError` screen and bound to the navigation
  generation captured at start; when a guard denies mid-invalidation, its
  result is dropped and its cache entry deleted instead of reviving the
  protected screen.
- **A superseded guard cannot redirect the user.** `redirect()` and the step
  between `defaultBeforeLoad` and the route `beforeLoad` check navigation
  currency (generation/signal) first, and flight-scoped `setContext` is
  ignored once a newer navigation (or a reset) has superseded the flight.
- **`handle.prefetch` accepts string paths.** Same grammar as `usePrefetch()`
  (`handle.prefetch('/products/42')`); before, a string silently resolved
  without loading anything.
- **`keepPreviousData` no longer hands over another route's data on chained
  pending navigations.** Kept data must provably belong to the route (previous
  screen committed it, or legitimately kept it through a pending hop); a
  pending hop that never kept it falls back to `loaderFallback` instead of
  rendering the target element with the earlier route's payload.
- **Pattern invalidation runs each key's own loader.** `invalidate('/products/:id')`
  matching a cached `/products/new` now revalidates it through the static
  route's loader (resolved per concrete key with navigate's priorities)
  instead of the template's loader with borrowed params.
- **Browser Forward is blocked correctly.** A vetoed popstate now compensates
  by traversing back to the origin entry in the right direction and magnitude
  (modelled history stack), instead of always going forward — which stranded
  the address bar past a cancelled Forward while the screen stayed behind.
- **A reset stops in-flight invalidations before they load.** A disposed
  test's `invalidate()` no longer starts its loader under the successor test's
  context: the call captures the reset generation and bails at every await
  boundary, including the in-flight-load join.
- **`dispose()` never rewinds the reset generation.** Restoring the saved
  router config preserves the monotonic `resetGeneration` counter, so a stale
  flight's deferred `setContext` stays ignored instead of becoming current
  again after the restore-plus-reset round trip.
- **Headless test setups resolve cache size like the app.** `setupTestRouter`
  and `<Router>` share one device-based default (60 mobile / 150 desktop)
  instead of divergent hardcoded values, so prefetched entries survive into
  navigation in tests exactly as in the app.
- **A superseded navigation no longer reloads after a cancelled prefetch.**
  When a navigation riding an in-flight prefetch settles empty, currency
  (signal/generation) is rechecked before falling through to a fresh flight —
  a reset or newer navigation during the ride cannot restart its loader.
- **Background refresh re-arms garbage collection.** Rewriting an entry whose
  GC timer was armed (an inactive route refreshed via `invalidate()`) arms a
  fresh timer from the refresh instead of dropping
  `gcTimeout`/`gcExpiresAt`/`gcDuration` and leaking the entry until LRU
  eviction.
- **Catch-all routes invalidate and prefetch like navigation resolves them.**
  `invalidate('/files/*')`, concrete catch-all paths and prefetch now fall
  back to the catch-all route instead of missing it entirely.
- **Repeated query params keep their order in the cache key.** Canonicalization
  now sorts by name only (stable), so `?sort=price&sort=name` and
  `?sort=name&sort=price` are distinct entries — loaders observing `getAll`
  order (or the last-wins record) no longer receive each other's results.
  Distinct-name reordering still shares one entry.
- **`useParams()` and `useBreadcrumbs()` are reactive.** Both now subscribe to
  the route-data store through memoized derived snapshots, so provider-free
  components outside `<Router>` update on navigation instead of showing stale
  params/crumbs until a parent re-renders.
- **`useSubmitAction` ignores stale completions like `useRouteActionState`.**
  Both hooks now share one attempt tracker: only the latest submit publishes
  `data`/`error` and fires callbacks, `isSubmitting` stays true until every
  in-flight submit settles, and a stale success no longer resets a form the
  user has started typing in again.
- **`<Link target="_blank">` and `download` links are left to the browser.**
  The click handler no longer `preventDefault()`s non-SPA navigations
  (alternative `target`, `download`), so they open/download as the platform
  intends instead of navigating the current tab.
- **Lazy and element `errorElement` receive the `error` prop.** The lazy
  wrapper forwards props instead of dropping them, and `renderElement` clones
  ready-made elements with caller props — both forms now honor the documented
  `{ error }` contract.
- **`revalidateOnFocus`/`revalidateOnReconnect` toggles apply after mount.**
  The reload listeners consult the live config at fire time instead of
  registering once from the mount-time value, so flipping the props
  starts/stops revalidation without a remount.
- **A confirmed blocked `replace` navigation still replaces.** `replace` was
  dropped before the blocked target was stored, so `process()` replayed it as a
  push — leaving the guarded page in history and turning `beforeLoad` redirects
  into pushes. The pending target now carries the navigation mode.
- **Parent-loader guidance corrected.** Docs and the loader+children dev
  warning now say a parent loader runs when the parent itself matches (child
  navigations load the leaf) instead of claiming it never runs.
- **`loader` may return plain values, type included.**
  `ClientRouteItem['loader']` now accepts `unknown | Promise<unknown>`,
  matching the runtime (sync return and sync throw both handled).
- **A reset landing mid-action suppresses its invalidation.** A completed
  action no longer refills the cleared state under the successor's generation.

## 3.2.0

### Added

- **Testing subpath (`clear-react-router/testing`).** `setupTestRouter()` owns the
  history-seeding/reset-order/config-restore boilerplate of consumer test suites
  (dispose restores config and URL and cancels queued prefetches via the reset);
  `snapshot()` / `subscribe()` and the `waitForSnapshot` / `waitForLocation` /
  `waitForStatus` waiters observe the singleton without probe components, and
  `createMemoryHistory()` wraps `window.history` for history-level tests.

### Fixed

- **Prefetch work is discarded on reset instead of leaking into the next test.**
  Cancel aborts in-flight guards, resolves queued attempts, and isolates the
  queue/concurrency budget per generation, so a disposed test's warmup cannot
  block, load for, or `setContext`-overwrite its successor.
- **Testing handle accepts `useNavigate` grammar and preserves the hash on
  dispose.** `handle.navigate('/products/42')` works like the hook;
  `dispose()` restores the full previous URL including `#hash`.
- **Dev-warning gates tolerate a missing `process` global.** The `NODE_ENV`
  check runs through a guarded helper, so unbundled native-ESM/CDN browsers —
  where `process` is not declared — no longer throw `ReferenceError` from
  `createRouter`. Bundled apps are unaffected: the consumer's
  replacement still decides development vs production.

## 3.1.3

### Fixed

- **`invalidate()` retries guards on a `beforeLoad` error screen.** Invalidating the
  active path re-enters the navigation pipeline (`defaultBeforeLoad` → `beforeLoad` →
  loader) instead of publishing protected data through a loader-only refresh. A denied
  guard keeps `errorElement`; a passing guard can recover the page.
- **One `invalidate()` call revalidates each concrete cache key once.** Overlapping
  arguments, breadcrumbs and child recursion now share a per-call key claim, so a
  parent plus detail page no longer refetch the same entry twice.
- **Dev warnings survive the published library build.** Warning gates use the
  consumer's `process.env.NODE_ENV !== 'production'` instead of the library's
  build-time `import.meta.env.DEV`; the library Vite config no longer hard-codes
  production, and CI checks the built artifact in development and production modes.
- **Cache snapshots stay current through GC, flag changes and rides.** Cancelling an
  armed GC timer clears `gcExpiresAt`/`gcDuration`; disabling `enableCacheSnapshot`
  empties the snapshot and re-enabling rebuilds it; a navigation riding a prefetch
  flight syncs the entry's demotion immediately.
- **Same-URL navigation writes its `state` to history.** `commitState` replaces the
  current history entry instead of returning early, so `history.state` survives
  reload and Back/Forward while the history length stays unchanged.
- **Mounted blockers form a last-mounted owner stack.** A lower blocker can no longer
  release or settle the owner's block; unmounting the owner falls back to the last
  remaining mounted blocker with its pending target handled consistently.
- **`useRouteActionState` ignores stale completions.** Only the latest run writes
  `data`/`error` or fires `onSuccess`/`onError`; `isPending` tracks all active runs.
- **Typed paths accept `replace` and `[param]` spellings.** `navigate({ path, params,
  replace })`, bracket `Link`/`navigate`/`useParams` forms now compile; `:param` and
  `[param]` remain equivalent in matching, params and interpolation.
- **`resetRouterState()` restores the latest `<Router context>` prop baseline** and
  discards runtime `setContext` mutations, so a mounted Router keeps services such as
  `queryClient` across a reset.
- **A synchronous loader throw no longer poisons its path.** A non-async throw is
  converted to a rejection before catch/finally cleanup, releasing `loadingPromises`
  so a later `invalidate()` or revisit can retry the loader.
- **Prefetch runs route guards before warming**, receives the same `prevLocation`
  fallback as navigation, and guard redirects inherit the navigation mode.
- **`prevLocation` is derived from the last committed location**, so superseded
  pending navigations never become the Back target.
- **Aborted navigation waits settle immediately.** `minLoaderDuration` and retry
  backoff use the flight signal instead of leaving orphaned timers behind.

### Documentation

- README and the bundled skill now cover guard retry on `invalidate()`, history
  state, blocker ownership, last-run action state, context reset, synchronous loader
  throws, bracket typed paths and prefetch `prevLocation`.

## 3.1.2

### Fixed

- **A navigation cancelled mid-ride no longer consumes the prefetch grace.**
  The 3.1.1 ride fix demoted the shared flight's cache entry as soon as the
  flight settled — even when the riding navigation had been superseded before
  landing and the page was never shown. The demotion now only applies to a
  rider that actually lands (signal not aborted, no reset); a cancelled rider
  leaves the entry with its full prefetch grace.

## 3.1.1

### Fixed

- **`invalidate(path)` with children now reaches cached descendants through a
  layout-only parent.** Route matching prefers the renderable match, so for the
  canonical `{ path: '/invoices', children: [{ path: '' }, { path: ':id' }] }`
  structure `findRoute('/invoices')` returned the index child — which has no
  children of its own, and the recursion stopped there. Cached detail pages
  silently stayed stale forever. The child subtree is now collected from every
  matching route node (the element-less parent included).
- **Navigation to a target whose prefetch is still in flight rides the prefetch
  instead of aborting and restarting it** (duplicate wire, double loader call,
  double `afterLoad`). If the ridden prefetch is aborted by its owner, the
  navigation falls back to its own flight; a landed entry is demoted to the
  route's own stale policy, so a visited page does not keep the prefetch grace.
- A rejected `document.startViewTransition` update callback is caught instead
  of surfacing as an unhandled rejection; animated navigations still settle.

### Documentation

- Scroll restoration fires on Back/Forward and is keyed by pathname — a fresh
  push does not scroll to top, and a push to a path visited earlier restores
  the position saved for that pathname.
- A lazy route whose chunk fails to download fails at render time: without
  `errorBoundary` on `<Router>` the error surfaces at the React root.
- A queued same-tick `setSearchParams` call from a component that unmounts
  during the pending navigation is dropped by the chain guard — keep
  search-driven lists on `keepPreviousData` or compose values in one updater.
- Two deduplication contracts spelled out: same-target re-navigation restarts
  the loader flight (last intent wins), and an `invalidate` that catches an
  in-flight load refetches after it lands — the second wire is the price of the
  freshness guarantee, not a leak.

## 3.1.0

### Breaking

- **React 18 is now the declared peer floor.** State syncing relies on
  `useSyncExternalStore` (React 18+), so the old `>=16.8` range never actually
  worked; the peer range now says `>=18.0.0` for both `react` and `react-dom`.

### Added

- **`replace` option for `setSearchParams`.** `{ replace: true }` rewrites the
  current history entry instead of pushing a new one, matching the option
  `useNavigate`/`Link` already had — filter and tab state no longer fills the
  history stack.
- **Stable `useNavigate` identity.** The returned function is created once per
  router instance, so it is safe in effect dependency arrays and internal
  effects no longer re-subscribe on every render.

### Fixed

- **Infinite recursion when invalidating index children.** Joining child paths
  onto the parent pathname resolves an index child (`''` or `'/'`) back to the
  parent route, and invalidation recursed into it forever. Visited paths are now
  tracked per invalidation tree, so overlapping or cyclic children are skipped.
- **Animated navigation commits in order.** View Transition update callbacks run
  asynchronously, so `navigate()` used to resolve and run `afterLoad` before the
  store and history committed, and a superseded navigation's deferred commit
  could land after the new one. The final commit is now awaited and guarded
  against superseded or already-finalized navigations; a skipped transition
  (callback never runs) settles the navigation without committing or running
  post-commit work instead of hanging it forever.
- **`afterLoad` no longer runs on failed navigations.** It is gated on the
  loader and `beforeLoad` errors, as documented ("after a successful
  navigation"); analytics and other side effects no longer fire for error
  screens.
- **Route garbage collection is armed only after a commit.** The outgoing
  route's GC timer used to start before loading, so a cancelled or superseded
  navigation left the still-displayed route collecting in the cache. Arming now
  happens after the commit actually lands.
- **Polling stops on unmount, and reset clears GC timers.** Unmounting the
  `<Router>` cancels in-flight work including the polling interval, which
  previously kept firing loaders after teardown; `resetRouterState()` also
  clears pending cache GC timers instead of letting them fire into the cleared
  cache.
- **`setSearchParams` composes across hook instances.** The call chain lived
  per hook instance, so same-tick writes from sibling components built on the
  same stale search and overwrote each other. The chain is now shared across
  hook instances (scoped to the reset generation), so every call builds on the
  latest committed params regardless of which component issued it.
- **Equivalent searches are a no-op in `setSearchParams`.** Reordered or
  differently encoded params (`?b=2&a=1` vs `?a=1&b=2`, `%20` vs `+`) now compare
  equal under the canonical cache key instead of pushing a duplicate history
  entry for a search the cache already treats as identical.
- **`prevLocation` is derived inside `navigate`.** Callers that omit it (runtime
  navigations, `setSearchParams`) now get the currently displayed location as
  the previous one instead of `undefined`; `setSearchParams` also stops
  forwarding a stale `prevLocation` captured at render time.

### Documentation

- **Typed route trees point at Clear Safe Router.** The agent skill now names
  the sibling package for compile-time route safety (typed route trees,
  generated paths) as a different tradeoff, not a missing feature here.

## 3.0.12

### Documentation

- **Clarifications from the latest multi-router comparison.** Fixed the duplicated
  `ReactElement` in the `errorElement` option type; stated that section chrome must
  live in `layout:` to survive a leaf error (an `errorElement` replaces only the
  element); clarified that sequential `invalidate()` calls are separate loader
  passes, not idempotent no-ops; and spelled out that the functional
  `setSearchParams` updater is the read-modify-write path.

## 3.0.11

### Documentation

- **`staleOnly` wording corrected in the skill reference.** The navigation reference
  described `staleOnly: true` as "mark stale, refetch lazily" — it actually revalidates
  only already-stale entries and leaves fresh ones untouched (it marks nothing stale);
  the comment and the `InvalidateOptions` JSDoc shipped in `.d.ts` now say so.

## 3.0.10

### Documentation

- **Same-tick chains settle sequentially — documented.** The README and the skill's
  search-params reference now quantify it (N queued writes ≈ N×loader latency;
  intermediate commits are not final; tests should wait for quiescence) and state
  that teardown (`resetRouterState()`/unmount) cancels not-yet-committed queued
  runs, so tests drain the chain before resetting.
- **Catch-all positioning relative to layouts.** The README now says outright that a
  top-level `'*'` renders without any layout, and that a 404 inside the shell must be
  nested as the last child of the root layout route.

## 3.0.9

### Documentation

- **Concurrent `invalidate()` coalescing documented.** Overlapping calls for the same
  path share one loader flight instead of refetching in parallel (a call issued after
  the flight settles refetches as usual) — now stated in the README's invalidation
  semantics and the skill's navigation reference.

## 3.0.8

### Documentation

- **Keyed override-map variant of the optimistic recipe.** The skill's optimistic
  reference now documents the one-hook-for-the-whole-list shape (override map keyed
  by entity, per-key functional updates only, per-row pending tracked alongside,
  safe unmount mid-flight), adapted from the same pattern documented in Clear Safe
  Router; the README points at it in one line.

## 3.0.7

### Documentation

- **Optimistic recipe now states its completion signal.** The `useSubmitAction` and
  `useRouteActionState` docs and step 4 of the optimistic recipe (README + skill
  reference) now say the returned promise resolves only after the automatic
  invalidation refetch completes — so dropping the override right after a successful
  `await run()` is the literal, safe order, with no data comparison needed to guess
  when the refetch landed.

## 3.0.6

### Documentation

- **`llms.txt` is now discoverable from the docs themselves.** One line each in the
  README's agent section and the skill's API-discovery section points at the shipped
  doc map, closing the discovery chain (README/skill → `llms.txt` → sections, skill,
  type contract) instead of relying on agents finding the file by listing the package.

## 3.0.5

### Documentation

- **`llms.txt` restructured to be dual-valid.** The single shipped file now separates
  "In this package" (relative paths to the shipped README sections, changelog, skill,
  and the `dist` type contract — alive in `node_modules`) from "In the repository"
  (absolute URLs for sources, playground wiring, and `AGENTS.md`), with development
  commands explicitly marked repository-only — instead of repository-oriented links
  that were partially dead inside the installed package.

## 3.0.4

### Documentation

- **Async-updater warning in the search-params skill reference.** The functional updater
  runs on the chain's turn, not at call time — capture event values (`e.target.value`) into
  plain variables before calling `setSearchParams`; reading them inside the updater sees
  later state and can degrade the update into a silent no-op.
- **`llms.txt` now ships in the npm package.** The doc map travels with the installed
  version (package root, synced from `public/llms.txt` at publish time) instead of living
  only in the repository, where it describes the head branch rather than the version an
  offline agent actually has installed.

## 3.0.3

### Fixed

- **Queued `setSearchParams` calls no longer outlive their hook.** Same-tick calls chain
  through a per-hook queue; after unmount + `resetRouterState()` the queued runs still
  executed against whatever mount/location existed next and committed stale intents into
  it (surfaced by an external multi-router comparison app). Queued runs are now dropped
  on unmount and tagged with the reset generation, so a reset also discards calls queued
  before it — instead of navigating against the pristine location and failing into the
  error log.

### Documentation

- **Same-tick composition is now qualified.** The docs state the guarantee covers updates
  composed through the chain (functional updaters receive the latest committed params); a
  value precomputed from a render snapshot is an absolute write and overwrites by design.
  The conditional rule — absolute form is fine for sort/radio/pagination, functional form
  for read-modify-write intents like toggles — is spelled out in the skill's search-params
  reference and in JSDoc on both `setSearchParams` overloads, so it reaches `.d.ts`
  consumers directly.
- **Core contracts block in the README.** The testable assertions the API hangs on
  (canonical cache key, per-leaf loaders, the loading pipeline, background-error behavior,
  same-tick composition, invalidation scope, blocker/reset semantics) are collected right
  after the Quick start instead of being scattered through the hooks reference.

## 3.0.2

### Documentation

- **README reduced to 1000 lines.** Deep dives (layout semantics, retry policy, external
  cache, `Link` styling/`as`/accessibility, the `Blocker` render-prop) moved to the skill
  references; the README keeps contracts and summaries with links over. The `llms.txt`
  section map updated to the new anchors.

## 3.0.1

### Fixed

- **Polling recovers a failed first load.** A successful polling tick now clears the
  error state: a route whose initial load failed no longer stays on `errorElement`
  with fresh data hidden underneath.
- **Scroll restoration records the top as a position.** Leaving a page scrolled to 0
  overwrites the saved offset instead of resurrecting the previous visit's, and the
  automatic restore runs on navigation commits only — unrelated re-renders no longer
  replay the saved position over the user's own scroll.
- **Window scroll restores in a single `scrollTo` call.** Both axes are applied
  together, so a second per-axis call no longer cancels the first call's smooth
  animation (which left the page at scroll 0 under smooth-scroll CSS).
- **Unmounting an armed blocker releases the navigation block.** Previously the
  shared state stayed `charged`/`blocked` with no dialog owner left, cancelling
  every later navigation until reload.
- **`resetRouterState()` cancels in-flight work.** Polling stops and loader flights /
  the pending navigation are aborted, so nothing started before the reset can commit
  into or refill the cleared cache.
- **`setSearchParams` functional updates work as typed.** Returning a new
  `URLSearchParams` from the updater is now applied (previously merged via
  `Object.assign`, which copies no entries), and a throwing updater is logged
  instead of poisoning the call chain for all later calls.
- **Cache eviction follows LRU order.** A revalidated entry moves to the
  most-recently-used end instead of keeping its original position and being evicted
  as the oldest entry right after a refresh.

### Documentation

- **Agent skill guidance.** `SKILL.md` gained a Reading order (skill + task reference
  → types → playground → README last) and is linked from `AGENTS.md`; corrected the
  action-invalidation wording (current route **plus its cached children**) and
  related stale bits.

## 3.0.0

### Breaking

- **`useActionState` is renamed to `useRouteActionState`.** The old name collided with
  React 19's built-in hook (form state, not an action runner) — a wrong import compiled
  until the first call, where the signatures diverged. Migration: update the import
  (`import { useRouteActionState } from 'clear-react-router'`) and call sites; the
  signature itself (`({ run, isPending, data, error })`) is unchanged.

### Added

- **`useBreadcrumbs()`** — the matched branch of the route graph as concrete paths, for
  breadcrumb UI and a precise chain refresh after mutations
  (`invalidate(breadcrumbs.map(c => c.path), { force: false })`).
- **Subtree catch-alls** — `*` as the last segment of a longer pattern scopes the
  wildcard to its section (`/playground/*`); a specific route always wins over a
  catch-all at the same level.
- **Wildcard invalidation** — `invalidate('/files/*')` revalidates every cached entry
  under `/files` (cache-only, like other patterns).
- **Bracket parameters** — `path: '/user/[id]'` is now equivalent to `:id` end to end:
  matching, `params` extraction, `interpolatePath` and typed paths. Previously only
  accepted in invalidation patterns.
- **Dev warning** when a failed load has no `errorElement` anywhere in the tree.
- `useRouteData()` — synchronous snapshot of route data for callbacks and chains,
  without a subscription.

### Fixed

- **Same-tick `setSearchParams` calls compose** instead of racing: each call builds on
  the previous call's committed search, so the last user intent wins and intermediate
  values never freeze the URL.
- A same-target `invalidate()` no longer flips a pending or optimistic navigation
  mid-flight; background refreshes (invalidate, polling) publish through a single
  screen-ownership gate.
- Failed background refreshes during a navigation are still reported
  (`onBackgroundError`) and demote the cache entry — telemetry no longer loses them.
