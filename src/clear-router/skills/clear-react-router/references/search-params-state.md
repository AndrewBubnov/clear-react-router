# Search params as URL state

`useSearchParams()` treats the query string as application state owned by the router.
This is the pattern for table filters, sorting and pagination.

```tsx
const { searchParams, getSearchParams, setSearchParams } = useSearchParams();

searchParams.toString();                    // raw URLSearchParams
getSearchParams('brand');                   // 'nike' | ['nike', 'reebok'] | ''
setSearchParams('page', '2');               // single value
setSearchParams('brand', ['nike', 'reebok']); // multi-value (appends)
setSearchParams(prev => { prev.set('page', '2'); return prev; }); // functional update
setSearchParams('page', '1', { replace: true }); // rewrite the current history entry
```

## Semantics — read this before writing UI code

- **`setSearchParams` is a full navigation.** It pushes a history entry and re-runs the
  route `loader` with the new `pathname + search`. This is the router's whole model:
  every query combination is a first-class, independently cached navigation. Pass
  `{ replace: true }` as the last argument to rewrite the current history entry instead.
- **Cache is per `pathname + search`.** Toggling sort A→B→A reuses the cache for A on the
  second visit (within `staleTime`) — instant, no loader call. Pair this with
  `keepPreviousData: true` so unseen combinations keep the current rows on screen.
- **Identical parameters are a no-op** (no duplicate history entry, no loader call).
- **Same-tick updates compose.** Several `setSearchParams` calls in one tick chain: each builds
  on the previous call's committed search, the last user intent wins, and no intermediate URL
  freezes. Every call is still its own navigation — pair rapid filters with
  `keepPreviousData: true`. Settling is sequential: N queued writes take ≈N×loader latency to
  land, and intermediate commits are not final — tests assert the final URL only after
  quiescence (loader calls drained, or a timeout ≥ N×latency), never at the first matching
  intermediate state.
- **Teardown cancels the queue.** Unmounting the component or `resetRouterState()` drops chain
  runs that have not committed yet. In tests, drain the chain first (wait for quiescence),
  then reset/cleanup — resetting mid-burst silently discards the remaining writes.
- **The functional updater runs async.** It executes on the chain's turn — after the previous
  navigation commits — not at call time. Capture event values (`e.target.value`) into plain
  variables *before* calling `setSearchParams`; reading them inside the updater sees later
  state (a controlled input may already have reverted to the URL value, making the update a
  silent no-op).
- **Absolute vs functional form is intent-dependent.** Absolute writes (`setSearchParams('sort', 'amount')`,
  radio groups, pagination) are fine as-is — last-wins is the correct semantics for them. For
  **read-modify-write intents over a collection** (toggle a multi-select value, add/remove a
  tag), compute the next value inside the functional updater from `prev`: a value precomputed
  from the render-time `searchParams` snapshot is stale within a burst and silently
  overwrites sibling intents.

```tsx
// ✗ snapshot toggle — same-tick clicks all compute from the same stale list
const next = status.includes(s) ? status.filter(x => x !== s) : [...status, s];
setSearchParams('status', next);
// ✓ functional toggle — each call reads the latest committed params
setSearchParams(prev => {
	const nextParams = new URLSearchParams(prev);
	const cur = nextParams.getAll('status');
	nextParams.delete('status');
	(cur.includes(s) ? cur.filter(x => x !== s) : [...cur, s]).forEach(v => nextParams.append('status', v));
	return nextParams;
});
```
- **Back/Forward walks the filter history**, and every entry has its own cached data.
- Blockers and `beforeLoad` see search-param changes like any navigation.

## Real case: a server-driven table

The playground's search page (`src/playground/SearchPage.tsx`) is the reference
implementation. Shape to copy:

- Controls (`setSearchParams`) write the URL: `q`, `sort`, `dir`, `page`, multi-value `brand`.
- The loader reads `location.search` and returns the already filtered/sorted/paginated
  page of rows (`manual*` TanStack Table mode; the table instance is a pure renderer).
- Route: `loader` + `staleTime` + `keepPreviousData: true` + `loaderFallback`.

```tsx
// Server-side multi-value filter: read the raw search, not the collapsed object.
loader: ({ location }) => {
	const brands = new URLSearchParams(location.search).getAll('brand');
	return fetchRows({ brands, search: location.search });
};
```

## Common mistakes

- **Debouncing per keystroke.** Each `setSearchParams` is a navigation; commit on
  Enter/blur or debounce deliberately. Typing 'q' letter-by-letter creates a history
  entry and a loader flight per key.
- **Setting state from the loader back into params.** The URL is the single source of
  truth for query state; components read, they don't mirror.
- **Forgetting page reset.** Changing a filter while on page 4 leaves `page=4` — reset
  the page param whenever the result set changes shape.
- **Letting unknown values through.** `searchParams` is untyped: validate every
  key in your parser and fall back to a safe default (`status=garbage` -> `all`),
  never feed raw values into data fetching.
- **Writing `history.replaceState` directly** to "just update the search" — this
  desynchronizes the router store from the URL (loader never re-runs, blockers bypassed).
  Always go through `setSearchParams` / `navigate`.
