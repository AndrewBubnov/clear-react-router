# Navigation, blocking, invalidation, actions

Take invalidation paths from the actual route declarations — `'/tasks/:taskId'`,
`'/tasks'` — not from `location.pathname` remembered from another screen. A wrong
path invalidates the wrong screen or nothing (cache-only paths never fetch).
Trailing slashes are normalized, so `'/tasks/'` hits the same cache identity as
`'/tasks'`.

Related-screen misses come from paths typed from memory at every call site. Keep one map per
entity next to the action and invalidate from it:
`const TASK_ROUTES = { list: '/tasks', detail: '/tasks/:taskId' }` —
`invalidate(TASK_ROUTES.list)` after a list-wide mutation, `invalidate(TASK_ROUTES.detail)`
(never the current route — see below) after a row mutation.


## useNavigate

```tsx
const navigate = useNavigate();
navigate('/users/42');                       // string ('-1' = history back)
navigate({ pathname: '/users', search: '?sort=asc' });
navigate({ path: '/users/:userId', params: { userId: '42' } }); // typed
navigate({ path: '/users/[userId]', params: { userId: '42' }, replace: true }); // bracket form is equivalent
navigate(-1);                                // browser back
```

`search` carries its leading `?` everywhere downstream (Location, cache keys). A string
navigation to the same `path + search` is skipped: nothing is pushed and no loader runs.
Object navigations (e.g. the same URL with a new `state`) still commit; when `pathname + search`
is unchanged they replace the current history entry's state instead of pushing a duplicate entry.

## Blocking (useBlocker)

```tsx
const { state, process, reset } = useBlocker(() => dirty);
// state: 'unblocked' → 'charged' (armed) → 'blocked' (a navigation was intercepted)
```

The callback receives `{ location, nextLocation, context }` and returns whether navigation
should be blocked. It is evaluated on render to arm (`charged`, with `nextLocation` null),
and again at every navigation attempt with the candidate target — so destination-aware
predicates work: `nextLocation?.pathname === '/checkout'` blocks only that target, and
`dirty && nextLocation?.pathname !== '/safe'` lets the escape through untouched. Once
blocked, the attempt stays blocked until `process()`/`reset()` (re-evaluation against the
known target does not release it), and `process()` completes the original navigation
without re-blocking it. When armed, the next navigation (links, programmatic, browser
Back) suspends; show a dialog on `state === 'blocked'`, then `process()` to continue to
the target or `reset()` to stay armed. Use for dirty forms. Prefer one armed blocker per
screen (shared singleton state).
If several are mounted, the last-mounted one owns the shared state; unmounting it clears
its pending target and falls back to the last remaining mounted blocker. Unmounting a
lower blocker or changing its callback never releases the owner's block, and only the
owner's `process()`/`reset()` settle it.

A render-prop wrapper avoids managing the effect yourself:

```tsx
const Blocker = ({ callback, children }: { callback: Parameters<typeof useBlocker>[0]; children: (blocker: ReturnType<typeof useBlocker>) => ReactNode }) => {
	const blocker = useBlocker(callback);
	return blocker.state === 'blocked' ? children(blocker) : null;
};

<Blocker callback={() => formState.isDirty}>
	{({ process, reset }) => <Dialog onConfirm={process} onClose={reset} />}
</Blocker>
```

## Invalidation (useInvalidate)

```tsx
const invalidate = useInvalidate();
await invalidate(); // current route (children included by default)
await invalidate('/users'); // concrete path + cached children
await invalidate('/users', { withChildren: false }); // the route itself only
await invalidate('/users/:id'); // pattern → every matching cache entry
await invalidate('/files/*'); // cached subtree of a catch-all route, cache-only
await invalidate('*'); // every cache entry (cache-only, never fetches unvisited routes)
await invalidate(undefined, { staleOnly: true }); // only already-stale entries revalidate; fresh ones untouched (does not mark stale)
```

Refresh a whole visited chain after a mutation without touching siblings: `useBreadcrumbs()` names the concrete ancestor paths (leaf last), and `{ force: false, withChildren: false }` keeps unvisited ancestors — and visited siblings — out of the network (`withChildren: false` is essential: the default recursion into a child pattern refreshes every visited sibling):
```ts
await invalidate(breadcrumbs.map(c => c.path), { force: false, withChildren: false });
```

Invalidation re-runs the loader and replaces the cache entry when it lands; only the result matching
the currently active `pathname + search` updates the on-screen loader state. Overlapping
`invalidate()` calls for the same path share one loader flight instead of refetching in
parallel (a call issued after that flight settles refetches as usual). Use for
post-mutation refreshes; every action hook (`useSubmitAction`, `useAction`,
`useRouteActionState`) invalidates the route it ran on (plus its cached children) automatically — never add that route
to a manual `invalidate([...])` (double refetch; it can swallow a one-shot failure and
make a rollback look broken). List related routes only.

Within one `invalidate()` call, each concrete cached key is revalidated at most once. Argument
overlap (a breadcrumb chain or `['/invoices', '/invoices/1']`) and child recursion share the same
key claim, so a detail page already refreshed as its own target is not fetched again by its
parent's subtree traversal. Separate calls remain separate loader passes.

If the active screen failed in `beforeLoad`, invalidating its path retries the full guard chain
(`defaultBeforeLoad` → `beforeLoad`) before any loader work. A still-denied guard keeps
`errorElement`, does not call the loader, and does not publish a lingering cached entry — even
with `staleOnly`. Once the guard passes, the loader refresh can recover the page.

## Link rendering: `as`, styling, accessibility

- Active links expose `aria-current="page"`; links whose target is loading expose
  `aria-busy="true"`; both are omitted when inactive. Extra `data-*`/`aria-*` props
  (e.g. `data-testid`, `aria-label`) are forwarded to the rendered element.
- Styling usually needs no `as`: attribute selectors over a class cover active/pending
  looks with native `<a>` semantics intact:

```css
.gear-link[aria-current='page'] { color: steelblue; }
.gear-link[aria-current='page'] svg { fill: steelblue; stroke: steelblue; }
.gear-link[aria-busy='true'] { opacity: 0.6; }
```

- With `as`, the render function **must spread all received props onto the host element,
  including `ref`** — dropped props fail silently: no `ref` → viewport prefetch never
  triggers; no `onClick` → no navigation; no mouse handlers → no hover prefetch; no
  `href` → not keyboard/screen-reader reachable. For third-party components, wrap inline:
  `as={(props, { isActive }) => <Button {...props} variant={isActive ? 'contained' : 'text'} />}`.
  Because `as` is called as a plain function, not rendered via JSX, avoid React hooks
  inside it, and don't render such a function directly as a component elsewhere.

## Prefetch

Router prop `defaultPrefetch: 'hover' | 'render' | 'viewport' | 'none'` (device-aware default).
`<Link>` options: `prefetch` (per-link override), `hoverPrefetchDelay` (ms),
`preloadElement` runs the lazy import early. Concurrency: 4 desktop / 2 mobile.
A prefetch is never a superseder: it rides an already running flight for the same key
and never aborts it — safe to hover aggressively. The reverse holds too: a navigation
to a key whose prefetch is still in flight rides that flight instead of restarting it
(if the prefetch is aborted mid-ride, the navigation falls back to its own flight), and
visiting a landed prefetch demotes the entry to the route's own stale policy.

Prefetch runs guards before warming: `defaultBeforeLoad`, then the matched leaf's `beforeLoad`.
Their `location` carries the same `prevLocation` fallback as a real navigation (the target's
explicit value, else the last committed location). A guard redirect or throw silently drops the
prefetch — no navigation is committed, and no lazy preload, loader or cache entry happens. Guard
side effects (`setContext`, fetch) do run, so keep them idempotent and cheap on hover.

`usePrefetch()` extends `<Link prefetch>` machinery to triggers a link cannot express. The main
case is navigation that never goes through `<Link>` — a table row, kanban card or dropdown item
that navigates with `onClick` has no hover prefetch today; restore it at the element:

```tsx
const navigate = useNavigate();
const prefetch = usePrefetch();
<tr onMouseEnter={() => prefetch(`/tasks/${task.id}`)} onClick={() => navigate(`/tasks/${task.id}`)} />
```

The second case is idle warmup of the screen the user will most likely open next:

```tsx
const prefetch = usePrefetch();
useEffect(() => {
	if (!authReady) return;
	const id = requestIdleCallback(() => HEAVY.forEach(route => prefetch(route)));
	return () => cancelIdleCallback(id);
}, [authReady]);
```

`requestIdleCallback` is not decoration: without it the effect fires at mount and the loaders
compete with the page the user is looking at. Two currencies age differently: **code never goes
stale** (a preloaded lazy chunk stays preloaded — the always-worth part), **data goes stale on
the route's terms** (the entry is fresh for the 30s grace; warm long before the visit and the
loader ran for nobody).

Input: a string (pathname, optionally with `?query`) or a `Location` object; the function is
stable across renders, so it can live in effect dependency arrays; a second `AbortSignal`
argument cancels the flight (e.g. a controller aborted on unmount). Best-effort, not navigation:
invalid targets resolve quietly, loader errors are swallowed — do not build UI state on the
result.

Do not use `invalidate()` as a warmer: an invalidate-written entry gets the route's own
`staleTime` (no grace) — with the default `0` the warmed data is stale before the visit.

## Actions (mutations)

Per-leaf: `actions` live on the route that calls the hooks and are **not inherited** from
parents (unlike `layout`/`externalCache`) — declaring them on a section does nothing for its
leaves, and the hooks error with the fix in the message.

```tsx
// Route config
actions: ({ params, context, setContext, location }) => ({
	saveNote: async data => { ... },
}),
// Component — one hook per action
const { submit, isSubmitting, data, error } = useSubmitAction('saveNote');
submit(payload);   // runs the action, then invalidates the current route (+ cached children)
const saveNote = useAction('saveNote', { onSuccess, onError }); // raw call
```

Actions are route-owned mutations; after a successful action only the current
route's — plus its cached children's — loader data is invalidated automatically —
related screens are invalidated manually (see above), so the UI reflects the
mutation without manual refreshes on this screen.

## A mutation refreshing several screens

The full flow in one place: the entity route map next to the action, per-leaf `actions`,
automatic invalidation of the current route and its cached children, a manual list for related screens, and the
failure path.

```tsx
// One map per entity — the source of invalidation paths (never typed from memory).
const TASK_ROUTES = { list: '/tasks', detail: '/tasks/:taskId', project: '/projects/:projectId' };

// Route config — the leaf that hosts the form (actions are per-leaf).
{
  path: '/tasks/:taskId',
  element: <TaskPage />,
  actions: ({ params }) => ({
    setStatus: async ({ status }) => api.setStatus(params.taskId, status),
  }),
}

// Component rendered by that leaf.
const { submit, isSubmitting, error } = useSubmitAction<{ status: string }>('setStatus');
const invalidate = useInvalidate();

const setStatus = async (status: string) => {
  const { error } = await submit({ status }); // automatic invalidation covers /tasks/:taskId (+ cached children)
  if (error) return;                          // a failed action must not refresh screens
  await invalidate([TASK_ROUTES.list, TASK_ROUTES.project]); // related screens only
};
```

- `submit` resolves to `{ data, error }` and also fills the hook's `error` state — check it
  before invalidating, so a failed action does not refresh screens around data that never
  changed.
- An optimistic override on this screen is replaced by the automatic loader refetch; the
  recipe lives in `optimistic-mutations.md`.

## Scroll restoration

`scrollRestoration: true` (window) or an array of container ids (`'feed'`, `'gallery'`).
Router prop `defaultScrollRestorationBehavior: 'auto' | 'smooth' | 'instant'`. Paired with the
browser history so Back restores the scroll position of the previous entry.
