import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { createRevalidateCache } from '../../runtime/revalidateCache';
import { browserHistory } from '../../utils/history';
import { createPrefetch } from '../../runtime/prefetch';
import { create } from '../../create';
import { routerConfig } from '../../config/routerConfig';
import { createMockRouteItem, EMPTY_LOADER_STATE } from '../common';
import {
	LoaderStateItem,
	LoadingPromise,
	Location,
	RouteData,
	RouterState,
	ScrollMap,
	BlockerState,
	CacheSnapshot,
} from '../../types';

const syncCacheSnapshot = () => {};

const createMockRouterState = (): RouterState => ({
	routeDataState: create<RouteData>({
		routeItem: undefined,
		location: { pathname: '/', search: '' },
		status: 'idle',
		loaderState: EMPTY_LOADER_STATE,
	}),
	scrollMapState: create<ScrollMap>({}),
	contextState: create<Record<string, unknown>>({}),
	blockerState: create<BlockerState>('unblocked'),
	blockedTargetState: create<Location | null>(null),
	history: browserHistory,
	lastCommittedLocation: undefined,
	cacheSnapshotState: create<CacheSnapshot>([]),
	loaderMap: new Map<string, LoaderStateItem>(),
	loadingPromises: new Map<string, LoadingPromise>(),
});

describe('prefetch', () => {
	let state: RouterState;
	let revalidateCache: ReturnType<typeof createRevalidateCache>;
	let prefetch: ReturnType<typeof createPrefetch>;

	beforeEach(() => {
		state = createMockRouterState();
		const loader = vi.fn().mockResolvedValue('prefetched');
		routerConfig.configure({
			routes: [createMockRouteItem({ path: '/test', pattern: '/test', loader })],
			maxCacheSize: 10,
		});
		revalidateCache = createRevalidateCache(state, syncCacheSnapshot);
		prefetch = createPrefetch(state, revalidateCache);
	});

	afterEach(() => {
		routerConfig.defaultBeforeLoad = undefined;
	});

	it('runs defaultBeforeLoad before the leaf beforeLoad and loads when allowed', async () => {
		const calls: string[] = [];
		const loader = vi.fn().mockResolvedValue('prefetched');
		const routeItem = createMockRouteItem({
			loader,
			beforeLoad: () => {
				calls.push('leaf');
			},
		});
		routerConfig.configure({
			routes: [routeItem],
			defaultBeforeLoad: () => {
				calls.push('default');
			},
		});

		await prefetch({ pathname: '/test' });

		expect(calls).toEqual(['default', 'leaf']);
		expect(loader).toHaveBeenCalledTimes(1);
		expect(state.loaderMap.has('/test')).toBe(true);
	});

	it('passes the last committed location as prevLocation to prefetch guards', async () => {
		state.lastCommittedLocation = { pathname: '/tasks', search: '?filter=open' };
		let guardLocation: Location | undefined;
		const routeItem = createMockRouteItem({
			loader: vi.fn().mockResolvedValue('prefetched'),
			beforeLoad: ({ location }) => {
				guardLocation = location;
			},
		});
		routerConfig.configure({ routes: [routeItem] });

		await prefetch({ pathname: '/test' });

		expect(guardLocation?.prevLocation).toEqual({ pathname: '/tasks', search: '?filter=open' });
	});

	it('keeps an explicit prevLocation on a prefetch target', async () => {
		state.lastCommittedLocation = { pathname: '/tasks', search: '' };
		let guardLocation: Location | undefined;
		const routeItem = createMockRouteItem({
			loader: vi.fn().mockResolvedValue('prefetched'),
			beforeLoad: ({ location }) => {
				guardLocation = location;
			},
		});
		routerConfig.configure({ routes: [routeItem] });

		await prefetch({ pathname: '/test', prevLocation: { pathname: '/custom', search: '?x=1' } });

		expect(guardLocation?.prevLocation).toEqual({ pathname: '/custom', search: '?x=1' });
	});

	it('skips the loader, preload and cache when beforeLoad redirects', async () => {
		const loader = vi.fn().mockResolvedValue('secret');
		const preloadElement = vi.fn().mockResolvedValue({ default: () => null });
		const beforeLoad = vi.fn(({ redirect }) => redirect('/login'));
		const routeItem = createMockRouteItem({ loader, preloadElement, beforeLoad });
		const loginRoute = createMockRouteItem({ path: '/login', pattern: '/login' });
		routerConfig.configure({ routes: [routeItem, loginRoute] });

		await expect(prefetch({ pathname: '/test' })).resolves.toBeUndefined();

		expect(beforeLoad).toHaveBeenCalledTimes(1);
		expect(preloadElement).not.toHaveBeenCalled();
		expect(loader).not.toHaveBeenCalled();
		expect(state.loaderMap.size).toBe(0);
		expect(state.routeDataState.getState().location.pathname).toBe('/');
	});

	it('resolves quietly and caches nothing when beforeLoad throws', async () => {
		const loader = vi.fn().mockResolvedValue('secret');
		const routeItem = createMockRouteItem({
			loader,
			beforeLoad: async () => {
				throw new Error('denied');
			},
		});
		routerConfig.configure({ routes: [routeItem] });

		await expect(prefetch({ pathname: '/test' })).resolves.toBeUndefined();

		expect(loader).not.toHaveBeenCalled();
		expect(state.loaderMap.size).toBe(0);
	});

	it('skips the loader when the prefetch is aborted during beforeLoad', async () => {
		let resolveGuard!: () => void;
		const loader = vi.fn().mockResolvedValue('secret');
		const routeItem = createMockRouteItem({
			loader,
			beforeLoad: () => new Promise<void>(resolve => (resolveGuard = resolve)),
		});
		routerConfig.configure({ routes: [routeItem] });
		const controller = new AbortController();

		const pending = prefetch({ pathname: '/test' }, controller.signal);
		await vi.waitFor(() => expect(resolveGuard).toBeDefined());
		controller.abort();
		resolveGuard();
		await pending;

		expect(loader).not.toHaveBeenCalled();
		expect(state.loaderMap.size).toBe(0);
	});

	it('aborts the guard signal and drops its setContext after cancel', async () => {
		let resolveGuard!: () => void;
		let guardSignal: AbortSignal | undefined;
		const loader = vi.fn().mockResolvedValue('secret');
		const routeItem = createMockRouteItem({
			loader,
			beforeLoad: async ({ setContext, signal }) => {
				guardSignal = signal;
				await new Promise<void>(resolve => (resolveGuard = resolve));
				setContext({ test: 'old' });
			},
		});
		routerConfig.configure({ routes: [routeItem] });

		const pending = prefetch({ pathname: '/test' });
		await vi.waitFor(() => expect(resolveGuard).toBeDefined());
		prefetch.cancel();
		expect(guardSignal?.aborted).toBe(true);

		state.contextState.setState({ test: 'new' });
		resolveGuard();
		await pending;

		expect(loader).not.toHaveBeenCalled();
		expect(state.contextState.getState()).toEqual({ test: 'new' });
	});

	it('does not start the route guard after cancel during defaultBeforeLoad', async () => {
		let resolveDefault!: () => void;
		const seenContextIds: unknown[] = [];
		const defaultBeforeLoad = vi.fn(async () => {
			await new Promise<void>(resolve => (resolveDefault = resolve));
		});
		const routeBeforeLoad = vi.fn(async ({ context }) => {
			seenContextIds.push(context.id);
		});
		const loader = vi.fn().mockResolvedValue('secret');
		const routeItem = createMockRouteItem({ loader, beforeLoad: routeBeforeLoad });
		routerConfig.configure({ routes: [routeItem], defaultBeforeLoad });
		state.contextState.setState({ id: 1 });

		const pending = prefetch({ pathname: '/test' });
		await vi.waitFor(() => expect(resolveDefault).toBeDefined());

		// Dispose (cancel) and a successor setup land while the default guard
		// is suspended: the route guard must never start under the new context.
		prefetch.cancel();
		state.contextState.setState({ id: 2 });
		resolveDefault();
		await pending;

		expect(routeBeforeLoad).not.toHaveBeenCalled();
		expect(seenContextIds).toEqual([]);
		expect(loader).not.toHaveBeenCalled();
	});

	it('does not start the route guard after the caller signal aborts during defaultBeforeLoad', async () => {
		let resolveDefault!: () => void;
		const defaultBeforeLoad = vi.fn(async () => {
			await new Promise<void>(resolve => (resolveDefault = resolve));
		});
		const routeBeforeLoad = vi.fn(async () => {});
		const loader = vi.fn().mockResolvedValue('secret');
		const routeItem = createMockRouteItem({ loader, beforeLoad: routeBeforeLoad });
		routerConfig.configure({ routes: [routeItem], defaultBeforeLoad });

		const controller = new AbortController();
		const pending = prefetch({ pathname: '/test' }, controller.signal);
		await vi.waitFor(() => expect(resolveDefault).toBeDefined());

		controller.abort();
		resolveDefault();
		await pending;

		expect(routeBeforeLoad).not.toHaveBeenCalled();
		expect(loader).not.toHaveBeenCalled();
	});

	it('cancel frees the concurrency budget for the next generation', async () => {
		const resolvers: Array<() => void> = [];
		const loader = vi.fn().mockResolvedValue('data');
		const routes = ['/a', '/b', '/c', '/d', '/e', '/f'].map(path =>
			createMockRouteItem({
				path,
				pattern: path,
				loader,
				beforeLoad: () =>
					new Promise<void>(resolve => {
						resolvers.push(resolve);
					}),
			})
		);
		routerConfig.configure({ routes });
		// Six prefetches: the first four run (desktop cap), the rest queue.
		const first = routes.map(route => prefetch({ pathname: route.path }));
		await vi.waitFor(() => expect(resolvers).toHaveLength(4));
		const queuedSettled = vi.fn();
		first[5].then(queuedSettled);

		prefetch.cancel();
		// Queued attempts resolve immediately instead of hanging behind
		// guards that may never settle.
		await vi.waitFor(() => expect(queuedSettled).toHaveBeenCalled());

		// The next generation starts at once, without waiting for old guards.
		const freshLoader = vi.fn().mockResolvedValue('fresh');
		routerConfig.configure({
			routes: [createMockRouteItem({ path: '/fresh', pattern: '/fresh', loader: freshLoader })],
		});
		await prefetch({ pathname: '/fresh' });
		expect(freshLoader).toHaveBeenCalledTimes(1);

		// Old guards settling late must not load anything.
		resolvers.forEach(resolve => resolve());
		await Promise.all(first);
		expect(loader).not.toHaveBeenCalled();
	});

	it('falls back to the catch-all route like navigation does', async () => {
		const loader = vi.fn().mockResolvedValue('file data');
		const routeItem = createMockRouteItem({ path: '/files/*', pattern: '/files/*', loader });
		routerConfig.configure({ routes: [routeItem] });

		await prefetch({ pathname: '/files/document' });

		expect(loader).toHaveBeenCalledTimes(1);
		expect(state.loaderMap.get('/files/document')?.state.data).toBe('file data');
	});

	it('fetches data for valid route', async () => {
		const loader = vi.fn().mockResolvedValue('prefetched');
		const routeItem = createMockRouteItem({ loader });
		routerConfig.configure({ routes: [routeItem] });

		state.routeDataState.setState({
			routeItem: undefined,
			location: { pathname: '/', search: '' },
			status: 'idle',
			loaderState: EMPTY_LOADER_STATE,
		});

		await prefetch({ pathname: '/test' });

		expect(state.loaderMap.has('/test')).toBe(true);
	});

	it('stops an aborted prefetch before it writes the cache', async () => {
		let resolveLoader!: (value: string) => void;
		const loader = vi.fn(() => new Promise<string>(resolve => (resolveLoader = resolve)));
		routerConfig.configure({
			routes: [createMockRouteItem({ path: '/test', pattern: '/test', loader })],
			maxCacheSize: 10,
		});
		revalidateCache = createRevalidateCache(state, syncCacheSnapshot);
		prefetch = createPrefetch(state, revalidateCache);

		const controller = new AbortController();
		const promise = prefetch({ pathname: '/test' }, controller.signal);
		// Abort mid-flight: wait until the loader is running, then abort.
		await vi.waitFor(() => expect(loader).toHaveBeenCalled());
		controller.abort();
		resolveLoader('late');
		await promise;

		expect(state.loaderMap.has('/test')).toBe(false);
	});

	it('skips when already at same location', async () => {
		const loader = vi.fn().mockResolvedValue('data');
		const routeItem = createMockRouteItem({ loader });
		routerConfig.configure({ routes: [routeItem] });

		state.routeDataState.setState({
			routeItem,
			location: { pathname: '/test', search: '' },
			status: 'active',
			loaderState: EMPTY_LOADER_STATE,
		});

		await prefetch({ pathname: '/test', search: '' });

		expect(loader).not.toHaveBeenCalled();
	});

	it('fetches when search differs', async () => {
		const loader = vi.fn().mockResolvedValue('data');
		const routeItem = createMockRouteItem({ loader });
		routerConfig.configure({ routes: [routeItem] });

		state.routeDataState.setState({
			routeItem,
			location: { pathname: '/test', search: '?a=1' },
			status: 'active',
			loaderState: EMPTY_LOADER_STATE,
		});

		await prefetch({ pathname: '/test', search: '?b=2' });

		expect(loader).toHaveBeenCalled();
	});

	it('does nothing for unknown route', async () => {
		routerConfig.configure({ routes: [] });

		await prefetch({ pathname: '/nonexistent' });

		expect(state.loaderMap.size).toBe(0);
	});

	it('runs prefetches through the concurrency queue and drains it', async () => {
		const resolvers: Array<() => void> = [];
		const loader = vi.fn(
			() =>
				new Promise<string>(resolve => {
					resolvers.push(() => resolve('data'));
				})
		);
		const routeItems = [0, 1, 2, 3, 4].map(i => createMockRouteItem({ path: `/p${i}`, pattern: `/p${i}`, loader }));
		routerConfig.configure({ routes: routeItems, maxCacheSize: 10 });
		prefetch = createPrefetch(state, revalidateCache);

		const flush = () => new Promise(resolve => setTimeout(resolve, 0)); // all queued microtasks settle
		const all = Promise.all(routeItems.map((_, i) => prefetch({ pathname: `/p${i}` })));
		await flush();

		// desktop width (jsdom matchMedia reports "no coarse pointer") caps at 4 concurrently
		expect(loader).toHaveBeenCalledTimes(4);
		expect(resolvers.length).toBe(4);

		resolvers[0]();
		await flush(); // the freed slot drains the queue

		expect(loader).toHaveBeenCalledTimes(5);
		resolvers.slice(1).forEach(resolve => resolve());
		await all;

		expect(state.loaderMap.size).toBe(5);
	});

	it('calls preloadElement if available', async () => {
		const preloadElement = vi.fn().mockResolvedValue({ default: () => null });
		const loader = vi.fn().mockResolvedValue('data');
		const routeItem = createMockRouteItem({ loader, preloadElement });
		routerConfig.configure({ routes: [routeItem] });

		state.routeDataState.setState({
			routeItem: undefined,
			location: { pathname: '/', search: '' },
			status: 'idle',
			loaderState: EMPTY_LOADER_STATE,
		});

		await prefetch({ pathname: '/test' });

		expect(preloadElement).toHaveBeenCalled();
	});
});
