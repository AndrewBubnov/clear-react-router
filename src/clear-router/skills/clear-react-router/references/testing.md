# Testing (`clear-react-router/testing`)

Consumer test suites drive the singleton directly — no probe components to
observe it, no hand-rolled reset order:

```tsx
import { setupTestRouter } from 'clear-react-router/testing';

let handle;
beforeEach(() => {
	handle = setupTestRouter({
		routes, // createRouter([...]) result
		initialUrl: '/',
		context: { queryClient },
	});
});
afterEach(() => handle.dispose());

await handle.navigate('/products/42');
const snap = await handle.waitForLocation('/products/42');
expect(snap.loaderState.data).toBe(/* ... */);
```

## What the handle owns

- **Order** — `setupTestRouter` saves the current `routerConfig` and URL,
  seeds history (`initialUrl`), calls `resetRouterState()`, applies
  `context`, then registers `routes`. Getting this order wrong is the usual
  source of "previous test leaks into this one" flakes.
- **Dispose** — rejects pending handle-scoped waits, restores the URL and
  the saved config (keys added during setup are removed), then resets
  again. Idempotent. Session history itself is not rewound — entries pushed
  during the test stay in the stack; set up the next test's URL explicitly.
- **Cache size defaults match the app** — without `maxCacheSize`, setup
  resolves the same device-based default a mounted `<Router>` applies
  (60 mobile / 150 desktop, one shared resolver), so eviction in headless
  tests behaves like the app; a mounted `<Router>` re-applies its own
  `maxCacheSize` prop/default on mount.
- **Waiters** — `waitForSnapshot(predicate)`, `waitForLocation(path)`,
  `waitForStatus(status)` resolve on the first matching publish (checked
  immediately and on every store write) and reject after `timeout`
  (default 1000ms) with the last status/location. Under fake timers the
  caller advances clocks; the timeout only fires when timers advance.
- **Headless driving** — `handle.navigate` / `handle.invalidate` /
  `handle.prefetch` call the runtime directly; no React render needed.
  Global `snapshot()` / `subscribe(listener)` / `waitFor*` (same names,
  no handle) observe the same singleton.
- **Custom history** — pass `history: createMemoryHistory()` (from the main
  entry) to run the test on an in-memory stack instead of `window.history`
  (`initialUrl` seeds it via replace); the previous history is restored on
  dispose.

## Caveats

- A **DOM test environment is required** (jsdom/happy-dom/browser):
  `createWindowHistory()` is backed by `window.history`. Session-history
  entries are not enumerable through the History API, so it offers
  `current()` / `length()` / an own-operations `log()` instead of an entry
  list. `back()`/`forward()` traverse asynchronously like the real thing —
  await a waiter for the result. (The stack-based `createMemoryHistory()`
  from the main entry is the `RouterHistory` implementation for
  `<Router history>` / `setupTestRouter({ history })` — different tool.)
- **Popstate handling lives in a mounted `<Router>`** (`useNavigation`).
  Headless handles navigate imperatively; rendered setups mount `<Router>`
  as usual — both drive the same singleton, so mixing is fine.
- `dispose()` also cancels queued/running prefetches (via the reset), so a
  previous test's warmup cannot refill the next test's cache.
