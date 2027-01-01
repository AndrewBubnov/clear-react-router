/**
 * Test utilities for the singleton router — the shipped version of the
 * history/reset/config boilerplate every test suite otherwise copies by
 * hand (and gets subtly wrong: reset order, config restore, waiting).
 * Observing state needs no probe components: `snapshot`/`subscribe` and
 * the `waitFor*` helpers read the same store the hooks render from.
 *
 * This entry targets DOM test environments (jsdom, happy-dom, real
 * browsers). `createWindowHistory` wraps `window.history` for suites driving
 * a mounted <Router>; stack-based memory histories for the router itself
 * come from the main entry (`createMemoryHistory`) and can be installed here
 * via `setupTestRouter({ history })`. Headless handles drive
 * `navigate`/`invalidate`/`prefetch` directly; rendered setups mount
 * <Router> as usual on top of the same singleton. This entry is never
 * imported by the main bundle.
 */
import { router } from './instance';
import { routerConfig } from './config/routerConfig';
import { browserHistory } from './utils/history';
import { encodePathname, encodeSearch, resolveDefaultMaxCacheSize, splitPathAndSearch } from './utils/utils';
import type { RouteData, RouteItem, RouterHistory, RouterType, Status } from './types';

export type { RouteData };

/** Current route-data snapshot of the singleton (same object the hooks render from). */
export const snapshot = (): RouteData => router.runtime.getRouteDataSnapshot();

/** Subscribe to route-data publishes; returns the unsubscribe function. */
export const subscribe = (listener: (snapshot: RouteData) => void): (() => void) =>
	router.runtime.subscribeRouteData(state => listener(state));

export type WaitForSnapshotOptions = {
	/** Milliseconds to wait before rejecting. Under fake timers the caller
	 * advances clocks itself; the timeout only fires when timers advance. */
	timeout?: number;
};

/**
 * Resolve with the first snapshot satisfying `predicate` (checked immediately
 * and on every publish). Rejects after the timeout with the last observed
 * status/location, plus the predicate's own error if it kept throwing.
 */
const waitForSnapshotWithSignal = (
	predicate: (snapshot: RouteData) => boolean,
	options: WaitForSnapshotOptions = {},
	signal?: AbortSignal
): Promise<RouteData> => {
	const timeoutMs = options.timeout ?? 1000;
	return new Promise<RouteData>((resolve, reject) => {
		const rejectDisposed = () => reject(new Error('Test router has been disposed'));
		if (signal?.aborted) {
			rejectDisposed();
			return;
		}
		let settled = false;
		let predicateError: unknown;
		// `timer`/`unsubscribe` are initialized before the first check() below,
		// so finish() can reference them safely from any callback path.
		const finish = (action: () => void) => {
			if (settled) return;
			settled = true;
			clearTimeout(timer);
			unsubscribe();
			signal?.removeEventListener('abort', onAbort);
			action();
		};
		const onAbort = () => finish(rejectDisposed);
		const check = () => {
			if (settled) return;
			const current = snapshot();
			let ok = false;
			try {
				ok = predicate(current);
			} catch (error) {
				predicateError = error;
			}
			if (ok) finish(() => resolve(current));
		};
		const timer = setTimeout(() => {
			const current = snapshot();
			const detail =
				predicateError !== undefined
					? ` (predicate threw: ${predicateError instanceof Error ? predicateError.message : String(predicateError)})`
					: '';
			finish(() =>
				reject(
					new Error(
						`waitForSnapshot timed out after ${timeoutMs}ms ` +
							`(status=${current.status}, location=${current.location.pathname ?? ''}${current.location.search ?? ''})${detail}`
					)
				)
			);
		}, timeoutMs);
		const unsubscribe = subscribe(check);
		signal?.addEventListener('abort', onAbort, { once: true });
		check();
	});
};

const createSnapshotWaiters = (signal?: AbortSignal) => {
	const waitForSnapshot = (predicate: (snapshot: RouteData) => boolean, options?: WaitForSnapshotOptions) =>
		waitForSnapshotWithSignal(predicate, options, signal);

	const waitForLocation = (
		location: string | { pathname: string; search?: string },
		options?: WaitForSnapshotOptions
	) => {
		// The router stores locations percent-encoded; normalize the target
		// the same way (both argument forms) so a raw non-ASCII target waits
		// for the page it actually opened instead of timing out.
		const target =
			typeof location === 'string'
				? (() => {
						const [pathname, search] = splitPathAndSearch(location);
						return { pathname: encodePathname(pathname), search: encodeSearch(search) };
					})()
				: { pathname: encodePathname(location.pathname), search: encodeSearch(location.search ?? '') };
		return waitForSnapshot(
			current =>
				current.location.pathname === target.pathname && (current.location.search ?? '') === target.search,
			options
		);
	};

	const waitForStatus = (status: Status, options?: WaitForSnapshotOptions) =>
		waitForSnapshot(current => current.status === status, options);

	return { waitForSnapshot, waitForLocation, waitForStatus };
};

/** Snapshot subscriptions that resolve on a matching publish or reject on timeout. */
export const { waitForSnapshot, waitForLocation, waitForStatus } = createSnapshotWaiters();

export type WindowHistoryEntry = {
	pathname: string;
	search: string;
	state: unknown;
};

/**
 * History controls backed by `window.history`. Browsers do not expose the
 * session-history entry list, so this offers the current entry, the entry
 * count, and a log of operations performed through the helper itself
 * (router-driven pushes are observed via `waitForLocation` instead).
 * `back`/`forward` traverse asynchronously like the real thing — await a
 * waiter (or a mounted <Router>'s popstate handling) for the result.
 * (For a stack-based `RouterHistory` the router drives itself, use
 * `createMemoryHistory` from the main entry under the same name this helper
 * used to have — the rename keeps the two from being confused.)
 */
export type WindowHistory = {
	current(): WindowHistoryEntry;
	length(): number;
	/** Operation log: `push:<url>` / `replace:<url>` / `back` / `forward`
	 * for calls made through this helper. */
	log(): readonly string[];
	push(url: string, state?: unknown): void;
	replace(url: string, state?: unknown): void;
	back(): void;
	forward(): void;
	/** Rewrite the current entry in place without logging (external change). */
	setCurrent(url: string, state?: unknown): void;
	/** Fire a popstate event on `window` (pairs with `setCurrent`). */
	emitPopState(): void;
};

export const createWindowHistory = (initialUrl?: string): WindowHistory => {
	const logArr: string[] = [];
	if (initialUrl !== undefined) {
		window.history.pushState(null, '', initialUrl);
		logArr.push(`push:${initialUrl}`);
	}
	return {
		current: () => ({
			pathname: window.location.pathname,
			search: window.location.search,
			state: window.history.state ?? null,
		}),
		length: () => window.history.length,
		log: () => [...logArr],
		push: (url, state) => {
			window.history.pushState(state ?? null, '', url);
			logArr.push(`push:${url}`);
		},
		replace: (url, state) => {
			window.history.replaceState(state ?? null, '', url);
			logArr.push(`replace:${url}`);
		},
		back: () => {
			logArr.push('back');
			window.history.back();
		},
		forward: () => {
			logArr.push('forward');
			window.history.forward();
		},
		setCurrent: (url, state) => {
			window.history.replaceState(state ?? null, '', url);
		},
		emitPopState: () => {
			window.dispatchEvent(new PopStateEvent('popstate'));
		},
	};
};

export type SetupTestRouterOptions = {
	/** Normalized routes (`createRouter([...])` result) registered for the test. */
	routes: RouteItem[];
	/** URL seeded before the reset; the current URL is kept when omitted. */
	initialUrl?: string;
	/** Session history installed for the test (e.g. `createMemoryHistory()` from the main entry); the previous history is restored on dispose. */
	history?: RouterHistory;
	/** Router context applied after the reset (reset restores the prop baseline first). */
	context?: Record<string, unknown>;
	/** Cache size for the test; defaults to the device-based size a mounted <Router> applies. */
	maxCacheSize?: number;
};

export type TestRouterHandle = {
	/** Reject pending waits, restore the previous URL and `routerConfig`
	 * (including removing keys added while set up), then reset. Idempotent. */
	dispose(): void;
	getSnapshot(): RouteData;
	waitForSnapshot: typeof waitForSnapshot;
	waitForLocation: typeof waitForLocation;
	waitForStatus: typeof waitForStatus;
	/** Same grammar as `useNavigate()` — string, path object, or `-1`. */
	navigate: ReturnType<RouterType['hooks']['useNavigate']>;
	invalidate: typeof router.runtime.invalidate;
	/** Same grammar as `usePrefetch()` — string path or `Location`. */
	prefetch: ReturnType<RouterType['hooks']['usePrefetch']>;
};

/**
 * Set up an isolated singleton router for one test, in the only order that
 * works: save config + URL → seed history → `resetRouterState()` → apply
 * context → register routes. Pair with `handle.dispose()` in `afterEach`.
 * Rendering a <Router> remains the caller's own setup step (e.g. Testing
 * Library) — this helper drives the same singleton either way.
 */
export const setupTestRouter = (options: SetupTestRouterOptions): TestRouterHandle => {
	const previousConfig = { ...routerConfig };
	const previousHistory = router.runtime.getHistory();
	const previousUrl = window.location.href;
	const previousHistoryState = window.history.state ?? null;
	if (options.history) router.runtime.setHistory(options.history);
	if (options.initialUrl !== undefined) {
		if (options.history) options.history.replace(options.initialUrl, null);
		else window.history.pushState(null, '', options.initialUrl);
	}
	router.runtime.resetRouterState();
	if (options.context) router.runtime.setContextState(options.context);
	routerConfig.configure({
		routes: options.routes,
		// Same device-based default a mounted <Router> resolves — without it
		// the config default (0) would evict every entry on write, making
		// headless tests cache differently from the app.
		maxCacheSize: resolveDefaultMaxCacheSize(options.maxCacheSize),
	});
	const lifetime = new AbortController();
	let disposed = false;
	const dispose = () => {
		if (disposed) return;
		disposed = true;
		lifetime.abort();
		// Restore the host URL and config before resetting, so the idle
		// snapshot and the context baseline rebuild from the restored values.
		router.runtime.setHistory(previousHistory);
		if (previousHistory === browserHistory) window.history.replaceState(previousHistoryState, '', previousUrl);
		const resetGenerationAtDispose = routerConfig.resetGeneration;
		const currentConfig = routerConfig as unknown as Record<string, unknown>;
		for (const key of Object.keys(currentConfig)) if (!(key in previousConfig)) delete currentConfig[key];
		Object.assign(routerConfig, previousConfig);
		// resetGeneration is monotonic: restoring the saved config must not
		// rewind it, or pre-dispose flights captured against it look current.
		routerConfig.resetGeneration = resetGenerationAtDispose;
		router.runtime.resetRouterState();
	};
	return {
		dispose,
		getSnapshot: snapshot,
		...createSnapshotWaiters(lifetime.signal),
		// useNavigate() only hands back the stable navigateFromHook (no hooks
		// run inside it), so calling it here is safe outside React and keeps
		// the string/path grammar identical to the hook's.
		navigate: router.hooks.useNavigate(),
		invalidate: router.runtime.invalidate,
		// Same reasoning as navigate above: usePrefetch() hands back the stable
		// prefetchTarget (string | Location), no hooks run inside it.
		prefetch: router.hooks.usePrefetch(),
	};
};
