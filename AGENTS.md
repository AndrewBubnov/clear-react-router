# AGENTS.md — guide for AI coding agents working in this repo

`clear-react-router`: a lightweight, provider-free routing library for React SPAs
(nested routes, loaders with caching, actions, blockers, prefetch, scroll restoration).
Single maintainer project — keep changes small, consistent and verified.

## Layout

- `src/clear-router/` — the library itself:
  - `create.ts` — tiny pub/sub store (`create`, `useGlobalState`); framework-free.
  - `runtime/` — navigation, cache revalidation, invalidate, prefetch (no React).
  - `creators/` — `createRouter()` (route normalization) and `createRouterInstance()`.
  - `hooks/` — public React hooks (thin wrappers over `router.hooks`).
  - `components/` — `Router`, `Link` (+ `ElementProps` lives in `Link.tsx`).
  - `utils/` — `lazy`/`createLazyComponent`/`renderElement` are React-side; the rest is core.
  - `config/routerConfig.ts`, `constants.ts`, `types.ts`, `instance.ts` (singleton wiring).
  - `index.ts` — the public entry point (plus `testing.ts` for the
    `clear-react-router/testing` subpath). Never import internals from outside the package.
  - `package.json`/`vite.config.ts`/`tsconfig.json` — the publishable npm package; publish from
    master by running `npm publish` inside this dir (see Commands).
  - `skills/clear-react-router/SKILL.md` (+ `references/`) — the agent-facing usage skill for this
    library. For library-usage questions start there (see its Reading order); keep it in sync
    when behavior changes. The root `README.md` is the last resort, read by section.
- `src/playground/` — public demo app (fake in-browser server in `api.ts`), deployed to Vercel.
- `src/e2e-demo.tsx` — minimal app for Playwright, rendered only with `VITE_E2E=1`.
- Tests live next to sources: `src/clear-router/__tests__/integration/*.test.*` (vitest),
  `src/clear-router/__tests__/e2e/*.spec.ts` (Playwright).

## Commands (run from repo root, PowerShell 5.1 — no `&&`, `tail`, `grep`, `head`)

- `npm run dev` — demo on :5173. `npm run build` — `tsc -b && vite build`.
- `npx vitest run` — unit/integration suite. `npx tsc -b` (add `--force` after moving files — stale `.tsbuildinfo` lies).
- `npm run test:e2e` — Playwright, Chromium only, own dev server on **:5174**.
- `npx eslint .` / `npx eslint <paths>` — must be clean.
- Library dist build: `npm run build` inside `src/clear-router` (own package.json).
- Library artifact gate: `npm run build:library`, then `npm run check:library-dist` — checks the
  published bundle keeps dev warnings gated by the consumer's `process.env.NODE_ENV`.
- Publishing is from master — there is no publish branch. `src/clear-router/` is the npm package
  (`package.json` `files` incl. `llms.txt`); release = bump the root and `src/clear-router/package.json`
  versions together, then `npm publish` inside `src/clear-router/` (`prepublishOnly` rebuilds dist).
- Package copies must stay byte-identical to their sources — `docs.test.ts` enforces it: after editing
  root `README.md`/`CHANGELOG.md` or `public/llms.txt`, copy them into `src/clear-router/` in the same
  commit. No section-by-section porting.

## Architecture rules (do not break)

- **Singleton router.** One global instance (`instance.ts`); `RouterType.runtime` = { navigate, invalidate, prefetch }.
- **Stores, not context.** All state lives in `create()` stores; components subscribe via `Synchronizer`
  (`useSyncExternalStore` for React). New subscriptions: prefer narrow selectors returning
  primitives — never subscribe to whole state when a slice suffices. Derived-object hooks
  (`useParams`/`useBreadcrumbs`) subscribe through memoized snapshots (single-entry caches keyed
  by their inputs) — a fresh object per `getSnapshot` call breaks React's cached-snapshot contract.
- **Framework-free core is machine-enforced.** `src/clear-router/{create,types,constants}.ts`,
  `runtime/**`, `config/**`, `creators/**` and listed `utils/*` must never import `react`
  (`no-restricted-imports`, fail-closed: ban is package-wide, React side is explicitly allow-listed).
  React code belongs in `components/`, `hooks/`, `instance.ts`, `index.ts`, `lazy`/`createLazyComponent`/`renderElement`.
- **Type-only cross-imports**: `import type` between `create.ts` ↔ `types.ts` (they reference each other).
- **History writes go through the store.** `commitState` (push, or replaceState when `replace` is set)
  and `setSearchParams`-style flows must update `routeItemDataState` next to `pushState`/`replaceState`.
  When `pathname + search` already matches `window.location`, `commitState` must still
  `replaceState(location.state ?? null, '', fullPath)` so `history.state` stays aligned with the
  route snapshot (no duplicate entry; reload/Back-Forward state is preserved).
  A `beforeLoad` redirect inherits the navigation mode: push during a push navigation
  (Back skips the guarded URL), replace on initial load/Back-Forward/explicit replace.
  `prevLocation` derives from `lastCommittedLocation` (updated only by a final commit),
  never from a pending/optimistic target. Never add a second source of truth for the URL.
- **Status semantics**: `routeItemData.status` ∈ idle|pending|active|optimistic|error. Element renders only
  with matching `loaderState` — see `prepareNavigation` branches; keep them paired in the same commit.
  Exception: `keepPreviousData: true` on the route keeps the previous loader data on screen during
  `pending` (same element + previous data exist); `errorElement` still replaces it on failure. The
  kept data must provably belong to that route: previous screen committed (`active`), or itself
  legitimately kept it (`pending` + `keepsPreviousData`) — a pending hop that never kept it still
  carries an earlier route's payload under the same routeItem identity and must not hand it over.
  Second exception: a failed background revalidation (invalidate incl. focus/reconnect, polling)
  of a page that already shows data keeps it — `status` stays `active`, `loaderError` is set, the
  cache entry is demoted to stale, `routerConfig.onBackgroundError` fires, dev console warns. Only
  a failure with nothing displayed commits `status: 'error'` (see `runtime/backgroundError.ts`).
  "Displayed" is judged by the screen's `status === 'active'`, never by `data != null` — a
  successful loader may resolve `null` (legal result), and that page is displayed data.
- **Loader-less routes** commit `status: 'active'` with `loaderState.data === undefined` (navigate uses
  `result?.data` for them). Invariant: an `element` on a route without `loader` must not read `data` —
  the router cannot guard reading a property off `undefined`.
- **Link leaves non-SPA clicks to the browser**: modified/non-left clicks, `target` other than
  `_self`, and `download` links are never intercepted (no `preventDefault`, no `beforeNavigate`).
- **Route match preference**: `findRoute` prefers a renderable match over an element-less one, and the
  catch-all always loses to a specific match. `element` is optional — an element-less route is a pure
  layout/redirect node: it renders nothing, its index child (`path: ''`) serves the section URL, and
  its `beforeLoad` still runs when it is the sole match. Dev warning fires for an index child under a
  parent that has its own element; the shadowing check skips element-less routes (they cannot shadow).
- **Prefetch runs guards**: `defaultBeforeLoad`, then the matched leaf's `beforeLoad`, before
  `preloadElement`/loader. A redirect or thrown denial silently drops the prefetch (no navigation,
  preload, loader or cache entry). Guard/loader `location` carries the same `prevLocation` fallback
  as navigation (explicit target value, else `lastCommittedLocation`) — read it at run time.
  Every `Link` strategy passes the memoized location (state included) — a rebuilt
  `{pathname, search}` location warms the cache with the wrong variant and the fresh
  grace window then serves it to the real navigation. The generation/signal is rechecked
  between `defaultBeforeLoad` and the route guard: a cancel landing while the first guard
  was suspended must not start the second under the successor's context (the gen-guarded
  `setContext` cannot stop user guard code itself from running).
- **Guarded error screens retry through navigation**: when the active screen's `beforeLoadError` is
  set, invalidating that path reruns `defaultBeforeLoad` → `beforeLoad` (then the loader on success),
  never a loader-only refresh. A denied guard must not publish loader or lingering cached data.
  `errorElement` receives `{ error }` in every form: component and lazy via forwarded props
  (`createLazyComponent` wrapper), ready-made element via `cloneElement` in `renderElement`.
  The publication gate refuses background publishes over a `beforeLoadError` screen outright, and
  invalidate/polling captures bind to `navigationSeqRef` (bumped per navigate/reset): a refresh
  that started before a denial landed neither publishes nor leaves its cache entry behind. The
  same generation guards the guard chain itself: `redirect()` and the step between
  `defaultBeforeLoad` and the route `beforeLoad` no-op once the navigation is superseded, and
  flight-scoped `setContext` is ignored after supersede/reset — a stale guard must not steer
  or mutate the screen its replacement owns.
- **Dev warnings use the consumer's NODE_ENV**: gate library warnings through the `isDev` constant
  (`utils/utils.ts`, a bare `process.env.NODE_ENV !== 'production'` read evaluated once at load),
  never `import.meta.env.DEV` (the library build replaces it with `false`). The bare read is
  deliberate: consumer bundlers substitute the literal, letting their minifier fold the whole
  warning surface away in production — any guard wrapper (try/catch, `typeof`, `globalThis`)
  defeats the fold and ships ~11% dead gzip. The accepted tradeoff: unbundled native-ESM/CDN
  browsers without a `process` global throw at load on the gate read instead of warning silently
  (bundled consumers always have the substitution). Do not define `process.env.NODE_ENV` in the
  library Vite config — keep the check in `dist/index.js` so the consumer's bundler keeps dev
  warnings and drops them in production. `check-library-dist` verifies all three environments in
  child processes (the gate is import-time now, so a query-busted re-import in one process reuses
  the already-evaluated chunk).
- **Testing subpath shares the kernel chunk**: `dist/index.js` and `dist/testing.js` are entries
  of one build over shared `dist/chunks/*` — separate bundles would instantiate two singletons and
  the testing helpers would observe a different store than `<Router>` renders. Keep them in one
  `vite.config.ts` build; `check-library-dist` aggregates every dist file for its warning/guard
  inventory for the same reason. Runtime `getRouteDataSnapshot`/`subscribeRouteData`/
  `setContextState` are internal seams for the testing entry only — keep them `@internal`.
  Prefetch queue/active accounting is generation-scoped and its guards run on a cancel-abortable
  signal, and flight-scoped `setContext` (guards/loaders via `getPartialLoaderArgs`) is ignored
  after a reset — a disposed test's warmup must never mutate the next test's context or budget.
  `dispose()` must never rewind `resetGeneration` when restoring the saved config: the counter is
  monotonic, and stale flights compare themselves against the captured value. Cache-size defaults
  resolve through one helper (`resolveDefaultMaxCacheSize` in `utils/utils.ts`, 60 mobile / 150
  desktop from `constants.ts`) shared by `<Router>` and `setupTestRouter` — divergent hardcoded
  values make headless tests cache differently from the app.
- **History seam**: core reads/writes the location only through `RouterState.history`
  (`browserHistory` default; `<Router history>` installs it via layout effect before
  `useNavigation` subscribes). Unmount restores the history the effect replaced — only
  if its own installation is still active (a newer owner is never clobbered) — so a
  disposed memory history cannot keep swallowing headless `setupTestRouter` writes;
  `resetRouterState()` deliberately does not touch the installation (a mounted Router
  owns it). Memory implementations notify listeners synchronously on traversal; the
  window-backed testing helper is a separate, jsdom-specific tool — don't confuse the
  two memory names.
- **Abortable waits**: `minLoaderDuration` and retry backoff waits take the flight/navigation
  signal. Abort clears the timeout and resolves early so superseded navigation promises settle
  immediately with no orphaned timers.
- **Invalidation blast radius**: `invalidate(path)` includes cached children by default
  (`withChildren: false` — the route itself only). Children and `'*'` are cache-only — invalidation
  never starts loads for routes without a cache entry; only explicitly passed concrete paths may be
  force-fetched when uncached (keeps `invalidate()` working on an error page with an empty cache).
  A pattern target resolves the actual route per concrete cached key (navigate's `findRoute`
  priorities, catch-all included): `/products/:id` matching a cached `/products/new` runs the
  static route's loader, never the template's with borrowed params. The item gate itself resolves
  with `includeAll` too, so `/files/*` and concrete catch-all paths reach their keys instead of
  misreporting a miss. The refresh location for the active screen is the saved
  `routeDataState.location` captured at call start (state/prevLocation intact) — never
  rebuilt from the cache key, which carries neither; the guard-retry navigation replays
  that saved location with `replace: true`, so the entry's `history.state` survives too.
  Inactive entries have no saved location and refresh stateless by necessity. Invalidate captures
  `resetGeneration` at the top-level call and checks it after every await boundary — a reset
  (test dispose) in the `loadingPromises` join or mid-flight stops the call before it can
  start a loader under the successor's context. The same recheck guards the prefetch ride in
  `revalidateCache`: a rider whose prefetch settled empty may fall through to its own flight
  only if it is still current (signal not aborted, generation unchanged).
- **Invalidate dedupe is per call**: one top-level `invalidate(pathList)` shares a claimed-key set
  across argument branches, `'*'` and child recursion, so each concrete cached key is refreshed once
  even when breadcrumbs or parent/detail arguments overlap. Keep the claim scoped to that call —
  separate `invalidate()` calls intentionally remain separate loader passes.
- **Cache snapshot mirrors every exposed `loaderMap` mutation**: when a navigation cancels an armed
  GC timer in `clearCurrentGcTimeout`, call `syncCacheSnapshot()` after writing the entry so
  devtools never keep a stale `gcExpiresAt`/`gcDuration` deadline (see `cacheSnapshot.test.ts`).
  The same applies to the in-place prefetch→navigation demotion when a navigation rides another
  flight (`item.reason`/`staleTime` must sync before returning the ridden result). A background
  rewrite of a GC-armed entry re-arms its timer in `revalidateCache` within the same write —
  dropping `gcTimeout`/`gcExpiresAt`/`gcDuration` leaks the entry until LRU eviction, because
  the old timer's ownership check skips the replacement.
- **Cache snapshot flag transitions are live**: `subscribeCacheSnapshotTracking` weakly tracks every
  live instance's syncer and returns an unsubscriber (dead refs are pruned on notification);
  `routerConfig.configure` notifies them when `enableCacheSnapshot` changes. `syncCacheSnapshot`
  clears `cacheSnapshotState` to `[]` while disabled and rebuilds it from the current cache when
  re-enabled. Never leave a frozen pre-disable snapshot readable.
- **Blockers form an owner stack**: the last-mounted `useBlocker` owns the shared blocker state.
  Unmounting or changing `shouldBlock` on a lower blocker must not release the owner's block; when
  the owner unmounts, fall back to the last remaining mounted blocker (or `unblocked`), clear the
  pending target, and expose that remaining owner's state. Only the current owner's `process()`/`reset()`
  may settle the block. Keep the one-blocker-per-screen recommendation. The pending target carries
  the original navigation mode (`replace` included, via `BlockedTarget`), so a confirmed
  navigation replays exactly the mode that was blocked. A vetoed popstate is
  compensated by traversing back to the origin entry (`history.go(delta)` — always-`forward()`
  only undoes Back and strands a vetoed Forward past the newest entry); the compensation
  landing is swallowed via an expected-URL queue. When the history exposes its actual
  `index()` (memory), the delta is origin-minus-destination from the real indices —
  the modelled URL stack (`useNavigation`) is only the fallback, because it cannot tell
  a Forward to `/a` from a Back to `/a` when both neighbours share a URL. The owner's
  callback is also evaluated at attempt time (`evaluateBlocker`/`blockerEvaluatorRef` in
  `routerConfig`, registered by `useBlocker` effects for the topmost owner): render-time
  evaluation only arms (`nextLocation` is null there), so destination-aware predicates
  decide in `navigate()`/the popstate handler against the candidate. A blocked attempt is
  sticky until `process()`/`reset()`/owner-unmount — predicate flips caused by the
  now-known target must not release it (the update effect skips `applyTopBlocker` while
  `blocked`); `process()` sets `blockerBypassRef` while its navigation settles so the
  confirmed target (and its redirects) are not re-blocked. A traversal-origin blocked
  target carries `traversalDelta` (negated compensation delta, computed and passed by the
  popstate handler before registering the block; stripped back out by `navigate()` into
  `BlockedTarget` only): `process()` replays `history.go(delta)` and navigates only after
  the landing fires, so the commit rewrites the existing entry instead of pushing a
  duplicate. The popstate decision checks `blockerBypassRef` before the sticky-blocked
  branch — on synchronous histories the replay lands in the same tick `process()` set
  `unblocked`, while the handler closure still reads `blocked`.
- **Stateful action runs ignore stale completions**: both stateful action hooks (`useRouteActionState`,
  `useSubmitAction`) share `useActionAttempts`, which keeps a monotonic attempt ref; only the latest
  attempt may write `data`/`error` or fire `onSuccess`/`onError`. Keep callbacks outside `useAction`
  for these hooks so a stale run cannot emit them. Publish `data`/`error` before firing the
  callbacks, so a throwing `onSuccess`/`onError` cannot lose the settled result (the throw rejects
  that `run()`/`submit()`). `isPending`/`isSubmitting` tracks the number of active runs so a slow
  older run keeps the indicator on until it settles. `useSubmitAction`'s form reset follows the same
  latest-only rule — a stale successful submit must not wipe a form the user has started typing in again.
  A reset landing mid-action also suppresses its automatic invalidation (`useAction` captures
  `resetGeneration` before awaiting the handler).
- **Reset restores the Router context baseline**: `useSetInitialContext` records the latest
  `<Router context>` prop in `routerConfig.initialContext` and clears it on unmount;
  `resetRouterState` seeds `contextState` from a shallow copy of that baseline (or `{}`), discarding
  runtime `setContext` mutations. A mounted Router must keep its context services across reset.
- **Synchronous loader throws stay on the promise path**: `revalidateCache` calls the loader from an
  inner `try` and converts a synchronous throw into a rejection before awaiting, so the async flight
  suspends and `loadingPromises.set` runs before catch/finally cleanup. Preserve synchronous loader
  invocation (existing prefetch-supersede tests depend on it); never leak a settled flight as a
  permanent `isLoading: true` entry.
- **Thrown values normalize at user-code boundaries**: guards (`navigate`'s `runBeforeLoad`),
  loaders (`revalidateCache`'s catch — the single mint for navigation/invalidate/polling,
  `shouldRetry` included) and actions (`useAction`) pass failures through `toError`
  (`utils/utils.ts`): real Errors by identity, anything else (incl. falsy `Promise.reject()`/
  `throw null/false/''`) wrapped. Downstream failure checks are truthiness-based, so a raw
  falsy throw reaching them would read as success — a denied guard would let the navigation
  through to the loader.
- **Fix scope rule.** Can the symptom corrupt user-visible state? (route/data tearing — yes) → treat the cause
  structurally, the cost is justified (united store). Is it only a perf/behavioral nuance? (prefetch strategy
  staleness — yes) → a minimal local read at the right moment suffices, don't touch the architecture.

## Code style

- Prettier: tabs, single quotes, semicolons, printWidth 120, `arrowParens: avoid`. Match surrounding code.
- `import type { ... }` for type-only imports. No new dependencies without asking.
- Comments only where the code is non-obvious and could be misread; English only.
- Prefer editing existing files over creating new ones. No proactively created docs besides this file.

## Testing conventions

- Integration tests: real timers by default; `window.history.pushState({}, '', '/')` in `beforeEach`;
  `resetRouterState()` when a test needs a clean singleton (cache/context would otherwise leak in);
  fresh `createRouter()` routes per test (the router singleton and `routerConfig` persist across tests in a file).
- Async loaders in tests: deferred promises (`let resolveLoader!`), never fixed sleeps for control flow.
- Deterministic UI tests over store snapshots for user-visible behavior; store-level tests for runtime logic.
- **Red-phase discipline**: every new regression test must be proven to fail without the fix (temporary revert),
  then restored. A test that never failed proves nothing.
- E2E: deterministic locators (`data-testid`), `expect.poll` instead of `waitForTimeout`, one behavior per spec.
  If the whole e2e suite fails on the first line with empty DOM, check for a zombie `vite` on :5174 first —
  `reuseExistingServer` silently reuses foreign servers.
- Tests and the playground import the source entry explicitly (`'../../index'`, `'../clear-router/index'`) —
  never the package directory: with `src/clear-router/package.json` present, a bare directory import
  resolves through its `main` into `dist/`, so tests would silently run against a stale build
  (or crash on a clean tree).
- jsdom gaps (mocked in `src/test/setup.ts`): `matchMedia`, `scrollTo`, `requestAnimationFrame`,
  `Element.scrollTo` (does NOT exist — mock per element or on prototype), `IntersectionObserver` (absent).

## Gotchas & hard rules

- **NEVER inspect, pop, drop or clear `git stash`** — it holds the maintainer's private WIP. Use `git diff`/`git status` only.
- **Do not commit, push, amend or open PRs** unless explicitly asked. Leave the tree ready, report the diff.
- The IDE language server frequently serves stale cross-branch diagnostics — trust `tsc`/`vitest`, not squiggles.
  Restart the TS server if errors contradict a green `tsc -b --force`.
- `plan` mode (if active in your harness): read, search, delegate and plan only — no edits, no installs,
  no shell writes. Wait for explicit mode exit.
- Public API changes (anything exported from `index.ts`, prop/hook signatures, type widening) are breaking
  decisions — propose, don't implement unasked. Internal refactoring needs no permission but must keep the suite green.
