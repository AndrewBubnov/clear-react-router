# Optimistic mutations

The router cache is **read-through**: it is only ever filled by the loader pipeline
(navigation, prefetch, invalidate, polling). There is no public write API (`setQueryData`
from TanStack Query has no equivalent here — see the position statement at the end). The
optimistic pattern therefore lives in the component, backed by the router's invalidation
for the authoritative refresh.

## The recipe

Apply the change to local state immediately, run the action, invalidate on success (the
action already does this), roll back on failure:

```tsx
import { useLoaderState, useRouteActionState, useInvalidate } from 'clear-react-router';

type Task = { id: string; title: string; done: boolean };

const TaskRow = ({ task }: { task: Task }) => {
	const { data } = useLoaderState<{ tasks: Task[] }>();
	const { run, isPending } = useRouteActionState('toggleTask');
	const invalidate = useInvalidate();

	// Local mirror: the only place the optimistic value lives.
	const [override, setOverride] = useState<boolean | null>(null);

	const current = override ?? data.tasks.find(t => t.id === task.id)!.done;

	const toggle = async () => {
		setOverride(!current); // 1. apply optimistically
		const { error } = await run({ id: task.id }); // 2. mutate
		if (error) {
			setOverride(null); // 3. roll back
			return;
		}
		setOverride(null); // 4. drop the mirror — invalidate() (automatic)
		// has refreshed the loader data; the server value now rules.
	};

	return (
		<label>
			<input type="checkbox" checked={current} disabled={isPending} onChange={toggle} />
			{task.title}
		</label>
	);
};
```

## Why each step

1. **Snapshot is free.** The "previous value" is the loader data already on screen; the
   override is a delta, not a copy. Nothing to restore manually — clearing the override
   reverts to whatever is authoritative.
2. **The action runs the invalidation.** Every action hook (`useSubmitAction`, `useAction`,
   `useRouteActionState`) invalidates the route it ran on (plus its cached children) after success, so the loader refetch
   replaces the optimistic value with server truth. Do not add a second `invalidate()` for the success path — and never add the
   current route to a manual `invalidate([...])`: the action has already covered it, and
   the double refetch can swallow a one-shot server failure, making the rollback *look*
   broken when the recipe itself is fine (verified in a real project test). Manual lists
   are for related routes only.
3. **Roll back before you give up.** Clear the override in the `onError` branch; the user
   sees the checkbox snap back. Surface `error` (toast/banner) — silent rollbacks read as
   flaky UI.
4. **Drop the override after the refetch lands** (`await run()` resolves only once it has), not before — otherwise the loader's
   stale data may flash between action success and refetch completion. With
   `keepPreviousData: true` on the route the old data stays on screen during that refetch,
   which is usually what you want.

## Variant: one hook for the whole list (keyed override map)

The recipe above extracts a row component so each row owns its hook and override. When
rows share one page-level hook instead, keep the overrides in a map keyed by entity id
and drop only that entity's key when the run settles:

```tsx
const { run } = useRouteActionState('setPriority');
const [override, setOverride] = useState<Record<number, string>>({});
const [pendingId, setPendingId] = useState<number | null>(null);

const change = async (invoice: Invoice, next: string) => {
	setOverride(prev => ({ ...prev, [invoice.id]: next }));
	setPendingId(invoice.id);
	try {
		await run({ id: invoice.id, priority: next });
	} finally {
		// Success: run() resolved only after the automatic invalidation landed
		// the confirmed value, so dropping the key reveals it. Failure: the
		// loader value was never touched, so dropping the key is the rollback.
		setOverride(prev => {
			const { [invoice.id]: _dropped, ...rest } = prev;
			return rest;
		});
		setPendingId(null);
	}
};
// Render: shown = override[invoice.id] ?? invoice.priority,
// disabled = pendingId === invoice.id
```

Rules of this variant:

- **Per-key functional updates only.** Never replace the whole map with a snapshot taken
  at click time — a second row's in-flight override would be lost when the first settles.
  The "roll back one key, not the map" rule below applies verbatim.
- **Pending is per hook instance.** A page-level hook's `isPending` covers every row;
  track the pending id (as above) to disable only the row being mutated — or use the
  per-row recipe above, where each row's hook instance carries its own pending.
- **Unmounting mid-flight is safe:** the action still completes server-side and its
  automatic invalidation refreshes the route cache regardless of the override state,
  which simply dies with the component.

## Races and gotchas

- **Two rapid toggles of one row.** Each run sets the override from the *current* value at
  click time. Keep the override as the single derived value (as above); do not compute it
  from `props` mid-flight — the second click's optimistic value would overwrite the first's.
- **The loader refetch can overwrite your override.** `revalidateOnFocus`, polling or
  another invalidation may re-run the loader while the action is in flight. The override
  survives that (it lives in component state, above the loader data), but if the refetch
  returns a *new* server value, your optimistic value is based on the old one. Acceptable
  for toggles; for long mutations prefer disabling the control (`isPending`).
- **Overlapping `useRouteActionState().run()` calls are last-write-wins by start order.**
  Only the latest run may update `data`/`error` or fire `onSuccess`/`onError`; an older slow
  run settling later is ignored. `isPending` stays true while any run is still active, so it
  turns false only after the last in-flight run settles. The result publishes before the callbacks
  fire, so a throwing `onSuccess`/`onError` does not lose it (its throw rejects `run()`).
- **Optimism is per screen.** The override lives in one component. Another screen showing
  the same entity does not update until its own loader refetches (navigate or
  `invalidate()`). If a mutation must update several live screens at once, that is a client
  store's job — see `externalCache: true` and the external-cache recipe: TanStack Query (or
  your store) owns the mutation and the router owns the URL.
- **Never write into `useLoaderState().data`.** It is the cache projection; mutating it does
  nothing and the next render discards it.

- **Roll back one key, not the map.** On failure, remove the entry for the mutated `id`
  (functional `setOverrides(prev => ...)`); never `setOverrides({})` — that reverts
  unrelated rows other in-flight mutations are still optimistic about. If controls on a
  row stay live while its mutation is in flight, a second toggle races the first
  rollback; disable or ignore the row until the run settles.
- **Test related-screen refresh inside `staleTime`.** Navigate via SPA navigation
  (clicks, `navigate()`), never a full reload (`page.goto`, `location.href`) — a reload
  resets the in-memory cache and the bug disappears. If you assert that a mutation
  updated a list or detail screen, navigate within `staleTime` — otherwise the test
  passes because the cache simply expired, and you may have verified nothing.

## When to extract a local hook

If the recipe repeats across a project, extract it locally — the router intentionally
ships no `useOptimisticValue`. The local hook owns the optimistic value, pending and
rollback, and nothing else:

```tsx
// App-local; not part of the library API.
const { value, isPending } = useOptimisticValue(task.done, next => run({ id: task.id, done: next }));
```

The action lookup, the payload typing and the invalidation lists stay at the call site —
those are the parts that differ between call sites and between routers, and hiding them
would make the abstraction leak the router's semantics. Signals that the extraction is
worth it: a fourth mutation point, the same entity changing on two live screens, parallel
mutations or a queue, or a rollback bug caused by hand-rolled state. Until then the
explicit recipe is the better documentation of what actually happens.

## Position statement: no `setQueryData`

The router cache has no public write API. Keeping the cache read-through means the loader
stays the single source of truth, the revalidation pipeline can never be overwritten by
userland, and there is no second state manager living inside the router. Cross-screen
mutations belong to an external cache wired via `externalCache: true`; in-screen optimism
is this recipe.
