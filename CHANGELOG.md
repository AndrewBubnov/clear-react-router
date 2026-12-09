# Changelog

Notable changes to `clear-react-router`. This file starts at 3.0.0 — earlier
history lives in the git log and the GitHub release notes.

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
