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
navigate(-1);                                // browser back
```

`search` carries its leading `?` everywhere downstream (Location, cache keys). Same
`path + search` navigations are skipped: nothing is pushed and no loader runs.

## Blocking (useBlocker)

```tsx
const { state, process, reset } = useBlocker(() => dirty);
// state: 'unblocked' → 'charged' (armed) → 'blocked' (a navigation was intercepted)
```

The callback receives `{ location, nextLocation, context }` and returns whether navigation
should be blocked — re-evaluated on every render, so plain booleans work. When armed,
the next navigation (links, programmatic, browser Back) suspends; show a dialog on
`state === 'blocked'`, then `process()` to continue to the target or `reset()` to stay
armed. Use for dirty forms.

## Invalidation (useInvalidate)

```tsx
const invalidate = useInvalidate();
await invalidate(); // current route (children included by default)
await invalidate('/users'); // concrete path + cached children
await invalidate('/users', { withChildren: false }); // the route itself only
await invalidate('/users/:id'); // pattern → every matching cache entry
await invalidate('*'); // every cache entry (cache-only, never fetches unvisited routes)
await invalidate(undefined, { staleOnly: true }); // mark stale, refetch lazily
```

Invalidation deletes the cache entry and re-runs the loader; only the result matching
the currently active `pathname + search` updates the on-screen loader state. Use for
post-mutation refreshes; every action hook (`useSubmitAction`, `useAction`,
`useActionState`) invalidates the route it ran on automatically — never add that route
to a manual `invalidate([...])` (double refetch; it can swallow a one-shot failure and
make a rollback look broken). List related routes only.

## Prefetch

Router prop `defaultPrefetch: 'hover' | 'render' | 'viewport' | 'none'` (device-aware default).
`<Link>` options: `prefetch` (per-link override), `hoverPrefetchDelay` (ms),
`preloadElement` runs the lazy import early. Concurrency: 4 desktop / 2 mobile.
A prefetch is never a superseder: it rides an already running flight for the same key
and never aborts it — safe to hover aggressively.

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
submit(payload);   // runs the action, then invalidates affected cache
const saveNote = useAction('saveNote', { onSuccess, onError }); // raw call
```

Actions are route-owned mutations; after a successful action the affected loader data is
invalidated so the UI reflects the mutation without manual refreshes.

## A mutation refreshing several screens

The full flow in one place: the entity route map next to the action, per-leaf `actions`,
automatic invalidation of the current route, a manual list for related screens, and the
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
  const { error } = await submit({ status }); // automatic invalidation covers /tasks/:taskId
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
Router prop `defaultScrollRestorationBehavior: 'auto' | 'smooth'`. Paired with the
browser history so Back restores the scroll position of the previous entry.
