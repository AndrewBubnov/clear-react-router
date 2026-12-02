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
import { useLoaderState, useActionState, useInvalidate } from 'clear-react-router';

type Task = { id: string; title: string; done: boolean };

const TaskRow = ({ task }: { task: Task }) => {
	const { data } = useLoaderState<{ tasks: Task[] }>();
	const { run, isPending } = useActionState('toggleTask');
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
2. **The action runs the invalidation.** `useSubmitAction`/`useActionState` invalidate the
   route after success, so the loader refetch replaces the optimistic value with server
   truth. Do not add a second `invalidate()` for the success path.
3. **Roll back before you give up.** Clear the override in the `onError` branch; the user
   sees the checkbox snap back. Surface `error` (toast/banner) — silent rollbacks read as
   flaky UI.
4. **Drop the override after the refetch lands**, not before — otherwise the loader's
   stale data may flash between action success and refetch completion. With
   `keepPreviousData: true` on the route the old data stays on screen during that refetch,
   which is usually what you want.

## Races and gotchas

- **Two rapid toggles of one row.** Each run sets the override from the *current* value at
  click time. Keep the override as the single derived value (as above); do not compute it
  from `props` mid-flight — the second click's optimistic value would overwrite the first's.
- **The loader refetch can overwrite your override.** `revalidateOnFocus`, polling or
  another invalidation may re-run the loader while the action is in flight. The override
  survives that (it lives in component state, above the loader data), but if the refetch
  returns a *new* server value, your optimistic value is based on the old one. Acceptable
  for toggles; for long mutations prefer disabling the control (`isPending`).
- **Optimism is per screen.** The override lives in one component. Another screen showing
  the same entity does not update until its own loader refetches (navigate or
  `invalidate()`). If a mutation must update several live screens at once, that is a client
  store's job — see `externalCache: true` and the external-cache recipe: TanStack Query (or
  your store) owns the mutation and the router owns the URL.
- **Never write into `useLoaderState().data`.** It is the cache projection; mutating it does
  nothing and the next render discards it.

## Position statement: no `setQueryData`

The router cache has no public write API. Keeping the cache read-through means the loader
stays the single source of truth, the revalidation pipeline can never be overwritten by
userland, and there is no second state manager living inside the router. Cross-screen
mutations belong to an external cache wired via `externalCache: true`; in-screen optimism
is this recipe.
