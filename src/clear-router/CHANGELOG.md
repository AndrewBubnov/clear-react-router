# Changelog

Notable changes to `clear-react-router`. This file starts at 3.0.0 — earlier
history lives in the git log and the GitHub release notes.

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
