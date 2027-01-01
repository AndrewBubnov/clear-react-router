import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createRevalidateCache } from '../../runtime/revalidateCache';
import { browserHistory } from '../../utils/history';
import { createCacheSnapshot } from '../../runtime/syncCacheSnapshot';
import { createRouter } from '../../creators/createRouter';
import { create } from '../../create';
import { routerConfig } from '../../config/routerConfig';
import {
	BlockerState,
	CacheSnapshot,
	ClientRouteItem,
	LoaderStateItem,
	Flight,
	Location,
	RouteData,
	RouterState,
	ScrollMap,
} from '../../types';
import { createMockRouteItem, EMPTY_LOADER_STATE } from '../common.tsx';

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
	flights: new Map<string, Flight>(),
});

describe('revalidateCache', () => {
	let state: RouterState;
	let revalidateCache: ReturnType<typeof createRevalidateCache>;

	beforeEach(() => {
		state = createMockRouterState();
		routerConfig.configure({
			routes: [],
			maxCacheSize: 10,
			defaultRetry: undefined,
			defaultStaleTime: undefined,
			defaultExternalCache: undefined,
		});
		vi.useFakeTimers();
	});

	afterEach(() => {
		vi.useRealTimers();
		vi.restoreAllMocks();
	});

	it('returns undefined when no loader', async () => {
		revalidateCache = createRevalidateCache(state, syncCacheSnapshot);
		const routeItem = createMockRouteItem({ loader: undefined });
		const result = await revalidateCache({
			routeItem,
			location: { pathname: '/test' },
		});
		expect(result).toBeUndefined();
	});

	it('calls loader and caches result', async () => {
		const loader = vi.fn().mockResolvedValue('test data');
		revalidateCache = createRevalidateCache(state, syncCacheSnapshot);
		const routeItem = createMockRouteItem({ loader });

		const result = await revalidateCache({
			routeItem,
			location: { pathname: '/test' },
		});

		expect(result).toEqual({ data: 'test data', error: null });
		expect(loader).toHaveBeenCalledOnce();
		expect(state.loaderMap.has('/test')).toBe(true);
		expect(state.loaderMap.get('/test')?.state.data).toBe('test data');
	});

	it('re-arms GC on an armed entry rewritten by a background refresh', async () => {
		const loader = vi.fn().mockResolvedValueOnce('v1').mockResolvedValueOnce('v2');
		revalidateCache = createRevalidateCache(state, syncCacheSnapshot);
		const routeItem = createMockRouteItem({ loader, gcTime: 5000 });
		routerConfig.configure({ routes: [routeItem] });

		await revalidateCache({ routeItem, location: { pathname: '/test' }, reason: 'navigation' });
		// Leaving the route armed this entry (as navigate's createGcTimeout does).
		const firstTimer = window.setTimeout(() => {
			if (state.loaderMap.get('/test')?.gcTimeout !== firstTimer) return;
			state.loaderMap.delete('/test');
		}, 5000);
		state.loaderMap.set('/test', {
			...state.loaderMap.get('/test')!,
			gcTimeout: firstTimer,
			gcExpiresAt: Date.now() + 5000,
			gcDuration: 5000,
		});
		await vi.advanceTimersByTimeAsync(3000);

		const result = await revalidateCache({
			routeItem,
			location: { pathname: '/test' },
			reason: 'invalidate',
			force: true,
		});
		expect(result).toEqual({ data: 'v2', error: null });

		const refreshed = state.loaderMap.get('/test');
		expect(refreshed?.state.data).toBe('v2');
		expect(refreshed?.gcTimeout).toBeDefined();
		expect(refreshed?.gcTimeout).not.toBe(firstTimer);
		expect(refreshed?.gcDuration).toBe(5000);
		// Re-armed from the refresh, not the original deadline.
		expect(refreshed?.gcExpiresAt).toBe(Date.now() + 5000);

		await vi.advanceTimersByTimeAsync(4999);
		expect(state.loaderMap.has('/test')).toBe(true);
		await vi.advanceTimersByTimeAsync(1);
		expect(state.loaderMap.has('/test')).toBe(false);
	});

	it('re-arms GC when an interrupted refresh never rewrites the entry', async () => {
		// Regression: invalidate() clears the armed GC timer so it cannot fire
		// mid-flight; the re-arm lived only on the rewrite path. A refresh
		// interrupted before writing (superseded here) left the entry alive
		// with no timer — gcExpiresAt in the past, eviction only via LRU.
		const resolvers: Array<(value: string) => void> = [];
		const loader = vi.fn(() => new Promise<string>(resolve => resolvers.push(resolve)));
		revalidateCache = createRevalidateCache(state, syncCacheSnapshot);
		const routeItem = createMockRouteItem({ loader, gcTime: 5000 });
		routerConfig.configure({ routes: [routeItem] });

		const seed = revalidateCache({ routeItem, location: { pathname: '/test' }, reason: 'navigation' });
		resolvers[0]('v1');
		await seed;
		// Leaving armed this entry (as navigate's createGcTimeout does).
		const firstTimer = window.setTimeout(() => {
			if (state.loaderMap.get('/test')?.gcTimeout !== firstTimer) return;
			state.loaderMap.delete('/test');
		}, 5000);
		state.loaderMap.set('/test', {
			...state.loaderMap.get('/test')!,
			gcTimeout: firstTimer,
			gcExpiresAt: Date.now() + 5000,
			gcDuration: 5000,
		});

		// Mirror invalidate()'s pre-flight step: park the timer while refreshing.
		const entry = state.loaderMap.get('/test')!;
		window.clearTimeout(entry.gcTimeout);

		const refreshController = new AbortController();
		const refresh = revalidateCache({
			routeItem,
			location: { pathname: '/test' },
			reason: 'invalidate',
			force: true,
			signal: refreshController.signal,
		});
		// Interrupt the refresh before it writes (supersede / caller abort).
		refreshController.abort();
		resolvers[1]('discarded');
		expect(await refresh).toBeNull();

		// The entry survived (same data), and GC is armed again from the
		// interruption — it must still expire on schedule.
		const survivor = state.loaderMap.get('/test');
		expect(survivor?.state.data).toBe('v1');
		expect(survivor?.gcTimeout).toBeDefined();
		expect(survivor?.gcDuration).toBe(5000);

		await vi.advanceTimersByTimeAsync(4999);
		expect(state.loaderMap.has('/test')).toBe(true);
		await vi.advanceTimersByTimeAsync(1);
		expect(state.loaderMap.has('/test')).toBe(false);
	});

	it('caches repeated search params in their given order', async () => {
		const loader = vi.fn(async ({ urlSearchParams }: { urlSearchParams: URLSearchParams }) =>
			urlSearchParams.getAll('sort').join(',')
		);
		revalidateCache = createRevalidateCache(state, syncCacheSnapshot);
		const routeItem = createMockRouteItem({ loader, staleTime: 10000 });
		routerConfig.configure({ routes: [routeItem], maxCacheSize: 10 });

		const first = await revalidateCache({
			routeItem,
			location: { pathname: '/items', search: '?sort=price&sort=name' },
		});
		const second = await revalidateCache({
			routeItem,
			location: { pathname: '/items', search: '?sort=name&sort=price' },
		});

		expect(first).toEqual({ data: 'price,name', error: null });
		expect(second).toEqual({ data: 'name,price', error: null });
		expect(loader).toHaveBeenCalledTimes(2);
	});

	it('returns cached data on second call (fresh cache)', async () => {
		const loader = vi.fn().mockResolvedValue('test data');
		revalidateCache = createRevalidateCache(state, syncCacheSnapshot);
		const routeItem = createMockRouteItem({ loader, staleTime: 10000 });

		await revalidateCache({
			routeItem,
			location: { pathname: '/test' },
		});

		const result = await revalidateCache({
			routeItem,
			location: { pathname: '/test' },
		});

		expect(result).toEqual({ data: 'test data', error: null });
		expect(loader).toHaveBeenCalledOnce();
	});

	it('refetches when no staleTime is configured', async () => {
		const loader = vi.fn().mockResolvedValueOnce('data v1').mockResolvedValueOnce('data v2');
		revalidateCache = createRevalidateCache(state, syncCacheSnapshot);
		const routeItem = createMockRouteItem({ loader });

		await revalidateCache({
			routeItem,
			location: { pathname: '/test' },
		});

		const result = await revalidateCache({
			routeItem,
			location: { pathname: '/test' },
		});

		expect(result).toEqual({ data: 'data v2', error: null });
		expect(loader).toHaveBeenCalledTimes(2);
	});

	it('keeps prefetched data fresh for the preload window', async () => {
		const loader = vi.fn().mockResolvedValueOnce('prefetched').mockResolvedValueOnce('navigation data');
		revalidateCache = createRevalidateCache(state, syncCacheSnapshot);
		const routeItem = createMockRouteItem({ loader });

		await revalidateCache({
			routeItem,
			location: { pathname: '/test' },
			reason: 'prefetch',
		});

		vi.advanceTimersByTime(29_000);

		const result = await revalidateCache({
			routeItem,
			location: { pathname: '/test' },
			reason: 'navigation',
		});

		expect(result).toEqual({ data: 'prefetched', error: null });
		expect(loader).toHaveBeenCalledOnce();
	});

	it('consumes prefetch freshness on the first navigation', async () => {
		const loader = vi.fn().mockResolvedValueOnce('prefetched').mockResolvedValueOnce('navigation data');
		revalidateCache = createRevalidateCache(state, syncCacheSnapshot);
		const routeItem = createMockRouteItem({ loader });

		await revalidateCache({
			routeItem,
			location: { pathname: '/test' },
			reason: 'prefetch',
		});

		await revalidateCache({
			routeItem,
			location: { pathname: '/test' },
			reason: 'navigation',
		});

		const result = await revalidateCache({
			routeItem,
			location: { pathname: '/test' },
			reason: 'navigation',
		});

		expect(result).toEqual({ data: 'navigation data', error: null });
		expect(loader).toHaveBeenCalledTimes(2);
	});

	it('expires prefetched data after the preload window', async () => {
		const loader = vi.fn().mockResolvedValueOnce('prefetched').mockResolvedValueOnce('navigation data');
		revalidateCache = createRevalidateCache(state, syncCacheSnapshot);
		const routeItem = createMockRouteItem({ loader });

		await revalidateCache({
			routeItem,
			location: { pathname: '/test' },
			reason: 'prefetch',
		});

		vi.advanceTimersByTime(30_001);

		const result = await revalidateCache({
			routeItem,
			location: { pathname: '/test' },
			reason: 'navigation',
		});

		expect(result).toEqual({ data: 'navigation data', error: null });
		expect(loader).toHaveBeenCalledTimes(2);
	});

	it('an externalCache route re-runs the loader on the first navigation after prefetch', async () => {
		const loader = vi.fn().mockResolvedValueOnce('prefetched').mockResolvedValueOnce('navigation data');
		revalidateCache = createRevalidateCache(state, syncCacheSnapshot);
		const routeItem = createMockRouteItem({ loader, externalCache: true });

		await revalidateCache({
			routeItem,
			location: { pathname: '/test' },
			reason: 'prefetch',
		});

		const result = await revalidateCache({
			routeItem,
			location: { pathname: '/test' },
			reason: 'navigation',
		});

		expect(result).toEqual({ data: 'navigation data', error: null });
		expect(loader).toHaveBeenCalledTimes(2);
	});

	it('an externalCache route ignores defaultStaleTime', async () => {
		routerConfig.configure({ defaultStaleTime: 60_000 });
		const loader = vi.fn().mockResolvedValueOnce('prefetched').mockResolvedValueOnce('navigation data');
		revalidateCache = createRevalidateCache(state, syncCacheSnapshot);
		const routeItem = createMockRouteItem({ loader, externalCache: true });

		await revalidateCache({
			routeItem,
			location: { pathname: '/test' },
			reason: 'prefetch',
		});

		const result = await revalidateCache({
			routeItem,
			location: { pathname: '/test' },
			reason: 'navigation',
		});

		expect(result).toEqual({ data: 'navigation data', error: null });
		expect(loader).toHaveBeenCalledTimes(2);
	});

	it('an externalCache route ignores its own staleTime', async () => {
		const loader = vi.fn().mockResolvedValueOnce('prefetched').mockResolvedValueOnce('navigation data');
		revalidateCache = createRevalidateCache(state, syncCacheSnapshot);
		const routeItem = createMockRouteItem({ loader, externalCache: true, staleTime: Infinity });

		await revalidateCache({
			routeItem,
			location: { pathname: '/test' },
			reason: 'prefetch',
		});

		const result = await revalidateCache({
			routeItem,
			location: { pathname: '/test' },
			reason: 'navigation',
		});

		expect(result).toEqual({ data: 'navigation data', error: null });
		expect(loader).toHaveBeenCalledTimes(2);
	});

	it('navigation entries of an externalCache route are never fresh', async () => {
		routerConfig.configure({ defaultStaleTime: 60_000 });
		const loader = vi.fn().mockResolvedValueOnce('v1').mockResolvedValueOnce('v2');
		revalidateCache = createRevalidateCache(state, syncCacheSnapshot);
		const routeItem = createMockRouteItem({ loader, externalCache: true });

		await revalidateCache({ routeItem, location: { pathname: '/test' } });

		const result = await revalidateCache({ routeItem, location: { pathname: '/test' } });

		expect(result).toEqual({ data: 'v2', error: null });
		expect(loader).toHaveBeenCalledTimes(2);
	});

	it('defaultExternalCache: true marks every route', async () => {
		routerConfig.configure({ defaultExternalCache: true });
		const loader = vi.fn().mockResolvedValueOnce('prefetched').mockResolvedValueOnce('navigation data');
		revalidateCache = createRevalidateCache(state, syncCacheSnapshot);
		const routeItem = createMockRouteItem({ loader });

		await revalidateCache({
			routeItem,
			location: { pathname: '/test' },
			reason: 'prefetch',
		});

		const result = await revalidateCache({
			routeItem,
			location: { pathname: '/test' },
			reason: 'navigation',
		});

		expect(result).toEqual({ data: 'navigation data', error: null });
		expect(loader).toHaveBeenCalledTimes(2);
	});

	it('keeps a globally external route stale after a prefetch demotion', async () => {
		// Regression: demotePrefetchToNavigation read routeItem.externalCache
		// directly and dropped the global default, so a route under
		// defaultExternalCache: true got staleTime from its own staleTime on
		// demotion and its next visit served it fresh (1 loader call).
		routerConfig.configure({ defaultExternalCache: true });
		const resolvers: Array<(value: string) => void> = [];
		const loader = vi.fn(() => new Promise<string>(resolve => resolvers.push(resolve)));
		revalidateCache = createRevalidateCache(state, syncCacheSnapshot);
		const routeItem = createMockRouteItem({ loader, staleTime: 60_000 });

		const prefetch = revalidateCache({
			routeItem,
			location: { pathname: '/test' },
			reason: 'prefetch',
		});
		const navigation = revalidateCache({
			routeItem,
			location: { pathname: '/test' },
			reason: 'navigation',
			signal: new AbortController().signal,
		});
		resolvers[0]('prefetched');
		await Promise.all([prefetch, navigation]);
		expect(loader).toHaveBeenCalledTimes(1);
		expect(state.loaderMap.get('/test')?.staleTime).toBe(0);

		// Returning must re-run the loader, not serve the demoted entry fresh.
		const revisit = revalidateCache({
			routeItem,
			location: { pathname: '/test' },
			reason: 'navigation',
			signal: new AbortController().signal,
		});
		resolvers[1]('navigation data');
		await revisit;
		expect(loader).toHaveBeenCalledTimes(2);
	});

	it('defaultStaleTime does not shorten the built-in prefetch grace', async () => {
		routerConfig.configure({ defaultStaleTime: 0 });
		const loader = vi.fn().mockResolvedValue('prefetched');
		revalidateCache = createRevalidateCache(state, syncCacheSnapshot);
		const routeItem = createMockRouteItem({ loader });

		await revalidateCache({
			routeItem,
			location: { pathname: '/test' },
			reason: 'prefetch',
		});

		const result = await revalidateCache({
			routeItem,
			location: { pathname: '/test' },
			reason: 'navigation',
		});

		expect(result).toEqual({ data: 'prefetched', error: null });
		expect(loader).toHaveBeenCalledOnce();
	});

	it('prefetch then navigation re-run the loader on a leaf inheriting externalCache', async () => {
		const loader = vi.fn().mockResolvedValueOnce('prefetched').mockResolvedValueOnce('navigation data');
		const [, leaf] = createRouter([
			{ path: '/external', externalCache: true, children: [{ path: '/:extId', loader }] },
		] as unknown as ClientRouteItem[]);

		revalidateCache = createRevalidateCache(state, syncCacheSnapshot);

		await revalidateCache({
			routeItem: leaf,
			location: { pathname: '/external/CLR' },
			reason: 'prefetch',
		});

		const result = await revalidateCache({
			routeItem: leaf,
			location: { pathname: '/external/CLR' },
			reason: 'navigation',
		});

		expect(result).toEqual({ data: 'navigation data', error: null });
		expect(loader).toHaveBeenCalledTimes(2);
	});

	it('does not shorten a longer route staleTime when prefetching', async () => {
		const loader = vi.fn().mockResolvedValue('prefetched');
		revalidateCache = createRevalidateCache(state, syncCacheSnapshot);
		const routeItem = createMockRouteItem({ loader, staleTime: 60_000 });

		await revalidateCache({
			routeItem,
			location: { pathname: '/test' },
			reason: 'prefetch',
		});

		vi.advanceTimersByTime(40_000);

		const result = await revalidateCache({
			routeItem,
			location: { pathname: '/test' },
			reason: 'navigation',
		});

		expect(result).toEqual({ data: 'prefetched', error: null });
		expect(loader).toHaveBeenCalledOnce();
	});

	it('uses defaultStaleTime when the route does not set staleTime', async () => {
		routerConfig.configure({ defaultStaleTime: 10000 });
		const loader = vi.fn().mockResolvedValue('test data');
		revalidateCache = createRevalidateCache(state, syncCacheSnapshot);
		const routeItem = createMockRouteItem({ loader });

		await revalidateCache({
			routeItem,
			location: { pathname: '/test' },
		});

		const result = await revalidateCache({
			routeItem,
			location: { pathname: '/test' },
		});

		expect(result).toEqual({ data: 'test data', error: null });
		expect(loader).toHaveBeenCalledOnce();
	});

	it('treats staleTime: 0 as always stale', async () => {
		const loader = vi.fn().mockResolvedValueOnce('data v1').mockResolvedValueOnce('data v2');
		revalidateCache = createRevalidateCache(state, syncCacheSnapshot);
		const routeItem = createMockRouteItem({ loader, staleTime: 0 });

		await revalidateCache({
			routeItem,
			location: { pathname: '/test' },
		});

		const result = await revalidateCache({
			routeItem,
			location: { pathname: '/test' },
		});

		expect(result).toEqual({ data: 'data v2', error: null });
		expect(loader).toHaveBeenCalledTimes(2);
	});

	it('keeps data fresh forever with staleTime: Infinity', async () => {
		const loader = vi.fn().mockResolvedValue('test data');
		revalidateCache = createRevalidateCache(state, syncCacheSnapshot);
		const routeItem = createMockRouteItem({ loader, staleTime: Infinity });

		await revalidateCache({
			routeItem,
			location: { pathname: '/test' },
		});

		vi.advanceTimersByTime(1_000_000);

		const result = await revalidateCache({
			routeItem,
			location: { pathname: '/test' },
		});

		expect(result).toEqual({ data: 'test data', error: null });
		expect(loader).toHaveBeenCalledOnce();
	});

	it('refetches when cache is stale', async () => {
		const loader = vi.fn().mockResolvedValueOnce('data v1').mockResolvedValueOnce('data v2');
		revalidateCache = createRevalidateCache(state, syncCacheSnapshot);
		const routeItem = createMockRouteItem({ loader, staleTime: 100 });

		await revalidateCache({
			routeItem,
			location: { pathname: '/test' },
		});

		vi.advanceTimersByTime(200);

		const result = await revalidateCache({
			routeItem,
			location: { pathname: '/test' },
		});

		expect(result).toEqual({ data: 'data v2', error: null });
		expect(loader).toHaveBeenCalledTimes(2);
	});

	it('deduplicates in-flight requests', async () => {
		let resolveLoader!: (value: string) => void;
		const loader = vi.fn(
			() =>
				new Promise<string>(r => {
					resolveLoader = r;
				})
		);
		revalidateCache = createRevalidateCache(state, syncCacheSnapshot);
		const routeItem = createMockRouteItem({ loader });

		const p1 = revalidateCache({ routeItem, location: { pathname: '/test' } });
		const p2 = revalidateCache({ routeItem, location: { pathname: '/test' } });

		resolveLoader('data');
		const [r1, r2] = await Promise.all([p1, p2]);

		expect(r1).toEqual(r2);
		expect(loader).toHaveBeenCalledOnce();
	});

	it('a repeated prefetch does not ride a cancelled prefetch flight', async () => {
		// Regression: decideExistingFlight checked `reason === 'prefetch'`
		// before the aborted-owner check, so a second prefetch joined a flight
		// whose owner had already aborted (loader called once, outcome lost).
		// The pre-refactor order took over aborted flights for every reason.
		const resolvers: Array<(value: string) => void> = [];
		const loader = vi.fn(() => new Promise<string>(resolve => resolvers.push(resolve)));
		revalidateCache = createRevalidateCache(state, syncCacheSnapshot);
		const routeItem = createMockRouteItem({ loader });

		const firstController = new AbortController();
		const first = revalidateCache({
			routeItem,
			location: { pathname: '/test' },
			reason: 'prefetch',
			signal: firstController.signal,
		});
		firstController.abort();

		const second = revalidateCache({
			routeItem,
			location: { pathname: '/test' },
			reason: 'prefetch',
		});
		resolvers[0]('cancelled');
		resolvers[1]('fresh prefetch');
		const [, secondResult] = await Promise.all([first, second]);

		expect(loader).toHaveBeenCalledTimes(2);
		expect(secondResult).toEqual({ data: 'fresh prefetch', error: null });
	});

	it('an invalidate over a live prefetch takes over instead of riding it', async () => {
		// The ride-navigation-over-prefetch exception is navigation-only: an
		// invalidate must run its own forced flight and must not demote the
		// entry to 'navigation' for a page nobody visited.
		const resolvers: Array<(value: string) => void> = [];
		const loader = vi.fn(() => new Promise<string>(resolve => resolvers.push(resolve)));
		revalidateCache = createRevalidateCache(state, syncCacheSnapshot);
		const routeItem = createMockRouteItem({ loader, staleTime: 10_000 });
		routerConfig.configure({ routes: [routeItem], maxCacheSize: 10 });
		state.loaderMap.set('/test', {
			state: { data: 'stale', loaderError: null, beforeLoadError: null },
			timestamp: Date.now() - 20_000,
			staleTime: 10_000,
			reason: 'prefetch',
		});

		const prefetch = revalidateCache({
			routeItem,
			location: { pathname: '/test' },
			reason: 'prefetch',
		});
		const invalidate = revalidateCache({
			routeItem,
			location: { pathname: '/test' },
			reason: 'invalidate',
			force: true,
		});
		resolvers[0]('prefetch data');
		resolvers[1]?.('invalidate data');
		const [, invalidateResult] = await Promise.all([prefetch, invalidate]);

		expect(loader).toHaveBeenCalledTimes(2);
		expect(invalidateResult).toEqual({ data: 'invalidate data', error: null });
		expect(state.loaderMap.get('/test')?.reason).toBe('invalidate');
	});

	it('a navigation rides an in-flight prefetch instead of restarting it', async () => {
		const resolvers: ((value: string) => void)[] = [];
		const loader = vi.fn(() => new Promise<string>(resolve => resolvers.push(resolve)));
		revalidateCache = createRevalidateCache(state, syncCacheSnapshot);
		const routeItem = createMockRouteItem({ loader, staleTime: 10_000 });
		routerConfig.configure({ routes: [routeItem], maxCacheSize: 10 });

		const prefetch = revalidateCache({
			routeItem,
			location: { pathname: '/test' },
			reason: 'prefetch',
			signal: new AbortController().signal,
		});
		const navigation = revalidateCache({ routeItem, location: { pathname: '/test' }, reason: 'navigation' });

		// resolvers[1] only exists when the navigation restarted the flight (red).
		resolvers[0]('v1');
		resolvers[1]?.('duplicate flight');
		const [, navigationResult] = await Promise.all([prefetch, navigation]);

		expect(navigationResult).toEqual({ data: 'v1', error: null });
		expect(loader).toHaveBeenCalledTimes(1);
		// The visit demotes the prefetch entry to the route's own policy.
		const entry = state.loaderMap.get('/test');
		expect(entry?.reason).toBe('navigation');
		expect(entry?.staleTime).toBe(10_000);
	});

	it('a cancelled riding navigation keeps the prefetch grace (demotion requires a landing visit)', async () => {
		const resolvers: ((value: string) => void)[] = [];
		const loader = vi.fn(() => new Promise<string>(resolve => resolvers.push(resolve)));
		revalidateCache = createRevalidateCache(state, syncCacheSnapshot);
		const routeItem = createMockRouteItem({ loader, staleTime: 0 });
		routerConfig.configure({ routes: [routeItem], maxCacheSize: 10 });

		const prefetch = revalidateCache({ routeItem, location: { pathname: '/test' }, reason: 'prefetch' });
		const navController = new AbortController();
		const navigation = revalidateCache({
			routeItem,
			location: { pathname: '/test' },
			reason: 'navigation',
			signal: navController.signal,
		});

		// The navigation is superseded before the shared flight settles: the page
		// is never visited, so the entry must keep its full prefetch grace.
		navController.abort();
		resolvers[0]('v1');
		await Promise.all([prefetch, navigation]);

		const entry = state.loaderMap.get('/test');
		expect(entry?.reason).toBe('prefetch');
		expect(entry?.staleTime).toBe(30_000);

		// A later visit inside the grace is a cache hit — one wire total.
		const visit = await revalidateCache({ routeItem, location: { pathname: '/test' }, reason: 'navigation' });
		expect(visit).toEqual({ data: 'v1', error: null });
		expect(loader).toHaveBeenCalledTimes(1);
	});

	it('syncs the snapshot after a navigation demotes a ridden prefetch entry', async () => {
		const resolvers: ((value: string) => void)[] = [];
		const loader = vi.fn(() => new Promise<string>(resolve => resolvers.push(resolve)));
		const routeItem = createMockRouteItem({ loader, staleTime: 10_000 });
		const snapshots: CacheSnapshot[] = [];
		const sync = vi.fn(() => snapshots.push(createCacheSnapshot(state.loaderMap, state.flights)));
		revalidateCache = createRevalidateCache(state, sync);
		routerConfig.configure({ routes: [routeItem], maxCacheSize: 10 });

		const prefetch = revalidateCache({
			routeItem,
			location: { pathname: '/test' },
			reason: 'prefetch',
			signal: new AbortController().signal,
		});
		const navigation = revalidateCache({ routeItem, location: { pathname: '/test' }, reason: 'navigation' });

		resolvers[0]('v1');
		await Promise.all([prefetch, navigation]);

		const lastSnapshot = snapshots[snapshots.length - 1];
		expect(lastSnapshot?.find(entry => entry.path === '/test')).toMatchObject({
			reason: 'navigation',
			staleTime: 10_000,
		});
	});

	// The fallback is the ride's edge path, not a regression probe: without the
	// ride the navigation always owns its flight, so this scenario cannot occur.
	it('a navigation falls back to its own flight when the ridden prefetch is aborted', async () => {
		const resolvers: ((value: string) => void)[] = [];
		const loader = vi.fn(() => new Promise<string>(resolve => resolvers.push(resolve)));
		revalidateCache = createRevalidateCache(state, syncCacheSnapshot);
		const routeItem = createMockRouteItem({ loader, staleTime: 10_000 });
		routerConfig.configure({ routes: [routeItem], maxCacheSize: 10 });

		const controller = new AbortController();
		const prefetch = revalidateCache({
			routeItem,
			location: { pathname: '/test' },
			reason: 'prefetch',
			signal: controller.signal,
		});
		const navigation = revalidateCache({ routeItem, location: { pathname: '/test' }, reason: 'navigation' });

		// A third party (e.g. an unmounted Link) kills the prefetch mid-ride; the
		// rider observes the null on the next microtasks and starts its own flight.
		controller.abort();
		resolvers[0]('ignored');
		await Promise.resolve();
		await Promise.resolve();
		await Promise.resolve();
		await Promise.resolve();
		resolvers[1]('fresh own flight');

		expect(await prefetch).toBeNull();
		expect(await navigation).toEqual({ data: 'fresh own flight', error: null });
		expect(loader).toHaveBeenCalledTimes(2);
	});

	it('a superseded rider does not start a fresh flight when the ridden prefetch aborts', async () => {
		const resolvers: ((value: string) => void)[] = [];
		const loader = vi.fn(() => new Promise<string>(resolve => resolvers.push(resolve)));
		revalidateCache = createRevalidateCache(state, syncCacheSnapshot);
		const routeItem = createMockRouteItem({ loader, staleTime: 10_000 });
		routerConfig.configure({ routes: [routeItem], maxCacheSize: 10 });

		const prefetchController = new AbortController();
		const prefetch = revalidateCache({
			routeItem,
			location: { pathname: '/test' },
			reason: 'prefetch',
			signal: prefetchController.signal,
		});
		const navigationController = new AbortController();
		const navigation = revalidateCache({
			routeItem,
			location: { pathname: '/test' },
			reason: 'navigation',
			signal: navigationController.signal,
		});

		// The rider is parked on the prefetch flight when a reset lands: the
		// generation bumps and both signals abort (cancelFlights +
		// cancelInFlight), then the prefetch loader settles.
		revalidateCache.cancelFlights();
		navigationController.abort();
		prefetchController.abort();
		resolvers[0]('ignored');
		for (let i = 0; i < 5; i++) await Promise.resolve();

		// No fresh flight may start for a rider that is no longer current.
		expect(loader).toHaveBeenCalledTimes(1);
		expect(await navigation).toBeNull();
		expect(await prefetch).toBeNull();
	});

	it('a prefetch does not supersede an in-flight invalidation', async () => {
		let resolveLoader!: (value: string) => void;
		const loader = vi.fn(() => new Promise<string>(resolve => (resolveLoader = resolve)));
		revalidateCache = createRevalidateCache(state, syncCacheSnapshot);
		const routeItem = createMockRouteItem({ loader, staleTime: 10_000 });
		routerConfig.configure({ routes: [routeItem], maxCacheSize: 10 });

		const invalidation = revalidateCache({
			routeItem,
			location: { pathname: '/test' },
			reason: 'invalidate',
			force: true,
		});

		revalidateCache({
			routeItem,
			location: { pathname: '/test' },
			reason: 'prefetch',
			signal: new AbortController().signal,
		});

		resolveLoader('fresh');

		expect(await invalidation).toEqual({ data: 'fresh', error: null });
	});

	it('an already-aborted call starts no flight', async () => {
		const loader = vi.fn().mockResolvedValue('data');
		revalidateCache = createRevalidateCache(state, syncCacheSnapshot);
		const routeItem = createMockRouteItem({ loader });
		routerConfig.configure({ routes: [routeItem], maxCacheSize: 10 });

		const controller = new AbortController();
		controller.abort();
		const result = await revalidateCache({
			routeItem,
			location: { pathname: '/test' },
			reason: 'prefetch',
			signal: controller.signal,
		});

		expect(result).toBeNull();
		expect(loader).not.toHaveBeenCalled();
		expect(state.loaderMap.size).toBe(0);
	});

	it('caches loader error', async () => {
		const error = new Error('load failed');
		const loader = vi.fn().mockRejectedValue(error);
		revalidateCache = createRevalidateCache(state, syncCacheSnapshot);
		const routeItem = createMockRouteItem({ loader });

		const result = await revalidateCache({
			routeItem,
			location: { pathname: '/test' },
		});

		expect(result).toEqual({ data: null, error });
	});

	it('retries on failure', async () => {
		const error = new Error('fail');
		const loader = vi.fn().mockRejectedValueOnce(error).mockResolvedValueOnce('retry success');
		revalidateCache = createRevalidateCache(state, syncCacheSnapshot);
		const routeItem = createMockRouteItem({ loader, retry: 2 });

		const result = await revalidateCache({
			routeItem,
			location: { pathname: '/test' },
		});

		expect(result).toEqual({ data: 'retry success', error: null });
		expect(loader).toHaveBeenCalledTimes(2);
		expect(loader.mock.calls[0][0]).toMatchObject({ attempt: 1 });
		expect(loader.mock.calls[1][0]).toMatchObject({ attempt: 2 });
	});

	it('retries with delay', async () => {
		const error = new Error('fail');
		const loader = vi.fn().mockRejectedValueOnce(error).mockResolvedValueOnce('retry success');
		revalidateCache = createRevalidateCache(state, syncCacheSnapshot);
		const routeItem = createMockRouteItem({ loader, retry: { count: 2, delay: 100 } });

		const resultPromise = revalidateCache({
			routeItem,
			location: { pathname: '/test' },
		});

		await vi.advanceTimersByTimeAsync(100);
		const result = await resultPromise;

		expect(result).toEqual({ data: 'retry success', error: null });
		expect(loader).toHaveBeenCalledTimes(2);
	});

	it('cancels retry backoff when the signal aborts', async () => {
		const loader = vi.fn().mockRejectedValue(new Error('fail'));
		revalidateCache = createRevalidateCache(state, syncCacheSnapshot);
		const routeItem = createMockRouteItem({ loader, retry: { count: 2, delay: 10_000 } });
		const controller = new AbortController();
		const settled = vi.fn();

		const resultPromise = revalidateCache({
			routeItem,
			location: { pathname: '/test' },
			signal: controller.signal,
		});
		resultPromise.then(settled);
		await vi.advanceTimersByTimeAsync(0);
		expect(vi.getTimerCount()).toBe(1);

		controller.abort();
		await vi.advanceTimersByTimeAsync(0);

		expect(settled).toHaveBeenCalledWith(null);
		expect(loader).toHaveBeenCalledTimes(1);
		expect(vi.getTimerCount()).toBe(0);
	});

	it('gives up after max retries', async () => {
		const error = new Error('persistent fail');
		const loader = vi.fn().mockRejectedValue(error);
		revalidateCache = createRevalidateCache(state, syncCacheSnapshot);
		const routeItem = createMockRouteItem({ loader, retry: 1 });

		const result = await revalidateCache({
			routeItem,
			location: { pathname: '/test' },
		});

		expect(result).toEqual({ data: null, error });
		expect(loader).toHaveBeenCalledTimes(2);
	});

	it('evicts oldest entry when cache exceeds maxCacheSize', async () => {
		routerConfig.configure({ maxCacheSize: 2 });
		revalidateCache = createRevalidateCache(state, syncCacheSnapshot);
		const loader = vi.fn().mockResolvedValue('data');
		const routeItem = createMockRouteItem({ loader, staleTime: 10000 });

		await revalidateCache({ routeItem, location: { pathname: '/a' } });
		await revalidateCache({ routeItem, location: { pathname: '/b' } });
		await revalidateCache({ routeItem, location: { pathname: '/c' } });

		expect(state.loaderMap.size).toBe(2);
		expect(state.loaderMap.has('/a')).toBe(false);
		expect(state.loaderMap.has('/b')).toBe(true);
		expect(state.loaderMap.has('/c')).toBe(true);
	});

	it('does not evict the current route when a prefetch fills the cache', async () => {
		routerConfig.configure({ maxCacheSize: 2 });
		revalidateCache = createRevalidateCache(state, syncCacheSnapshot);
		const loader = vi.fn().mockResolvedValue('new data');
		const routeItem = createMockRouteItem({ loader, staleTime: 10000 });

		state.routeDataState.setState({
			routeItem: undefined,
			location: { pathname: '/live', search: '?tab=1' },
			status: 'active',
			loaderState: EMPTY_LOADER_STATE,
		});
		state.loaderMap.set('/live?tab=1', {
			state: { data: 'live data', beforeLoadError: null, loaderError: null },
			timestamp: Date.now(),
			staleTime: 10000,
			reason: 'navigation',
		});
		state.loaderMap.set('/other', {
			state: { data: 'other data', beforeLoadError: null, loaderError: null },
			timestamp: Date.now(),
			staleTime: 10000,
			reason: 'navigation',
		});

		await revalidateCache({ routeItem, location: { pathname: '/new' }, reason: 'prefetch' });

		expect(state.loaderMap.has('/live?tab=1')).toBe(true);
		expect(state.loaderMap.has('/other')).toBe(false);
		expect(state.loaderMap.has('/new')).toBe(true);
	});

	it('evicts the least recently used entry after a stale entry is revalidated', async () => {
		routerConfig.configure({ maxCacheSize: 2 });
		revalidateCache = createRevalidateCache(state, syncCacheSnapshot);
		const loader = vi.fn().mockResolvedValue('data');
		const routeItem = createMockRouteItem({ loader, staleTime: 0 });

		await revalidateCache({ routeItem, location: { pathname: '/a' } });
		await revalidateCache({ routeItem, location: { pathname: '/b' } });
		// Revalidation writes a fresh entry for /a: /a is now most recently used,
		// so the next overflow must evict /b, not the just-refreshed /a.
		await revalidateCache({ routeItem, location: { pathname: '/a' }, force: true });
		await revalidateCache({ routeItem, location: { pathname: '/c' } });

		expect(state.loaderMap.size).toBe(2);
		expect(state.loaderMap.has('/a')).toBe(true);
		expect(state.loaderMap.has('/b')).toBe(false);
		expect(state.loaderMap.has('/c')).toBe(true);
	});

	it('returns cached error state from cache', async () => {
		const error = new Error('cached error');
		revalidateCache = createRevalidateCache(state, syncCacheSnapshot);
		state.loaderMap.set('/test', {
			state: { data: null, loaderError: error, beforeLoadError: null },
			timestamp: Date.now(),
			staleTime: 10000,
		});

		const routeItem = createMockRouteItem({ loader: vi.fn() });
		const result = await revalidateCache({
			routeItem,
			location: { pathname: '/test' },
		});

		expect(result).toEqual({ data: null, error });
	});

	it('returns undefined when cache fresh but no state', async () => {
		revalidateCache = createRevalidateCache(state, syncCacheSnapshot);
		state.loaderMap.set('/test', {
			state: undefined as unknown as LoaderStateItem['state'],
			timestamp: Date.now(),
			staleTime: 10000,
		});

		const routeItem = createMockRouteItem({ loader: vi.fn() });
		const result = await revalidateCache({
			routeItem,
			location: { pathname: '/test' },
		});

		expect(result).toBeUndefined();
	});

	it('does not cache when signal is aborted', async () => {
		const loader = vi.fn().mockImplementation(
			(_args: { signal: AbortSignal }) =>
				new Promise((resolve, reject) => {
					const timer = setTimeout(() => resolve('data'), 1000);
					_args.signal.addEventListener('abort', () => {
						clearTimeout(timer);
						reject(new DOMException('Aborted', 'AbortError'));
					});
				})
		);
		revalidateCache = createRevalidateCache(state, syncCacheSnapshot);
		const routeItem = createMockRouteItem({ loader });

		const controller = new AbortController();
		const promise = revalidateCache({ routeItem, location: { pathname: '/test' }, signal: controller.signal });

		controller.abort();
		vi.advanceTimersByTime(100);

		// An aborted flight has no result at all — null, not an empty-looking {null, null}.
		const result = await promise;
		expect(result).toBeNull();
		expect(state.loaderMap.has('/test')).toBe(false);
	});

	it('uses default retry from routerConfig', async () => {
		routerConfig.configure({ defaultRetry: { count: 1, delay: 0 } });
		const error = new Error('fail');
		const loader = vi.fn().mockRejectedValueOnce(error).mockResolvedValueOnce('success');
		revalidateCache = createRevalidateCache(state, syncCacheSnapshot);
		const routeItem = createMockRouteItem({ loader });

		const result = await revalidateCache({
			routeItem,
			location: { pathname: '/test' },
		});

		expect(result).toEqual({ data: 'success', error: null });
		expect(loader).toHaveBeenCalledTimes(2);
	});

	it('route retry overrides global retry', async () => {
		routerConfig.configure({ defaultRetry: { count: 5, delay: 0 } });
		const loader = vi.fn().mockRejectedValue(new Error('fail'));
		revalidateCache = createRevalidateCache(state, syncCacheSnapshot);
		const routeItem = createMockRouteItem({ loader, retry: 1 });

		await revalidateCache({
			routeItem,
			location: { pathname: '/test' },
		});

		expect(loader).toHaveBeenCalledTimes(2);
	});

	it('does not retry when shouldRetry rejects the error', async () => {
		const error = new Error('forbidden');
		const loader = vi.fn().mockRejectedValue(error);
		const shouldRetry = vi.fn(() => false);
		revalidateCache = createRevalidateCache(state, syncCacheSnapshot);
		const routeItem = createMockRouteItem({ loader, retry: { count: 3, delay: 0, shouldRetry } });

		const result = await revalidateCache({
			routeItem,
			location: { pathname: '/test' },
		});

		expect(result).toEqual({ data: null, error });
		expect(loader).toHaveBeenCalledTimes(1);
		expect(shouldRetry).toHaveBeenCalledWith(error, 1);
	});

	it('retries while shouldRetry accepts, with the failed attempt number', async () => {
		const error = new Error('fail');
		const shouldRetry = vi.fn((_error: Error, attempt: number) => attempt < 2);
		routerConfig.configure({ defaultRetry: { count: 5, delay: 0, shouldRetry } });
		const loader = vi.fn().mockRejectedValue(error);
		revalidateCache = createRevalidateCache(state, syncCacheSnapshot);
		// Number-form route retry inherits the global predicate.
		const routeItem = createMockRouteItem({ loader, retry: 4 });

		const result = await revalidateCache({
			routeItem,
			location: { pathname: '/test' },
		});

		expect(result).toEqual({ data: null, error });
		expect(loader).toHaveBeenCalledTimes(2);
		expect(shouldRetry.mock.calls).toEqual([
			[error, 1],
			[error, 2],
		]);
	});

	it('treats a throwing shouldRetry as do-not-retry', async () => {
		const error = new Error('fail');
		const loader = vi.fn().mockRejectedValue(error);
		revalidateCache = createRevalidateCache(state, syncCacheSnapshot);
		const routeItem = createMockRouteItem({
			loader,
			retry: {
				count: 2,
				delay: 0,
				shouldRetry: () => {
					throw new Error('predicate bug');
				},
			},
		});

		const result = await revalidateCache({
			routeItem,
			location: { pathname: '/test' },
		});

		expect(result).toEqual({ data: null, error });
		expect(loader).toHaveBeenCalledTimes(1);
	});

	it('navigation cancels in-flight prefetch for the same path', async () => {
		const loader = vi
			.fn()
			.mockImplementationOnce(
				(args: { signal: AbortSignal }) =>
					new Promise<string>((_resolve, reject) => {
						args.signal.addEventListener('abort', () => reject(new DOMException('Aborted', 'AbortError')));
					})
			)
			.mockResolvedValueOnce('navigation data');
		revalidateCache = createRevalidateCache(state, syncCacheSnapshot);
		const routeItem = createMockRouteItem({ loader });

		// Prefetch without a navigation signal hangs in flight
		const prefetchPromise = revalidateCache({ routeItem, location: { pathname: '/test' } });
		const controller = new AbortController();
		const navPromise = revalidateCache({
			routeItem,
			location: { pathname: '/test' },
			signal: controller.signal,
		});

		const [prefetchResult, navResult] = await Promise.all([prefetchPromise, navPromise]);

		// The superseded prefetch flight's result is 'nothing happened'.
		expect(prefetchResult).toBeNull();
		expect(navResult).toEqual({ data: 'navigation data', error: null });
		expect(loader).toHaveBeenCalledTimes(2);
	});

	it('deduplicates concurrent navigations with different signals', async () => {
		let resolveLoader!: (value: string) => void;
		const loader = vi.fn(
			() =>
				new Promise<string>(r => {
					resolveLoader = r;
				})
		);
		revalidateCache = createRevalidateCache(state, syncCacheSnapshot);
		const routeItem = createMockRouteItem({ loader });

		const p1 = revalidateCache({
			routeItem,
			location: { pathname: '/test' },
			signal: new AbortController().signal,
		});
		const p2 = revalidateCache({
			routeItem,
			location: { pathname: '/test' },
			signal: new AbortController().signal,
		});

		resolveLoader('data');
		const [r1, r2] = await Promise.all([p1, p2]);

		expect(r1).toEqual({ data: 'data', error: null });
		expect(r1).toEqual(r2);
		expect(loader).toHaveBeenCalledOnce();
	});

	it('survives a loader that synchronously resets the router', async () => {
		// Regression: the flight record was registered with an undefined
		// promise and wired after the loader ran via a fresh map lookup —
		// a loader that synchronously resets (test dispose pattern) cleared
		// the map first, and the wiring threw TypeError.
		const { createResetRouterState } = await import('../../runtime/resetRouterState');
		const { createNavigate } = await import('../../runtime/navigate');
		const resetRouterState = createResetRouterState(state, syncCacheSnapshot, () => {
			// Mirror the instance wiring: flights cleared by cancelFlights.
			for (const flight of state.flights.values()) flight.controller?.abort();
			state.flights.clear();
		});
		void createNavigate;
		const loader = vi.fn(() => {
			resetRouterState();
			return Promise.resolve('late data');
		});
		revalidateCache = createRevalidateCache(state, syncCacheSnapshot);
		const routeItem = createMockRouteItem({ loader });

		const result = await revalidateCache({
			routeItem,
			location: { pathname: '/test' },
			reason: 'navigation',
			signal: new AbortController().signal,
		});

		// The reset discarded the flight (generation moved on): no result,
		// no cache entry, and crucially no TypeError from the wiring.
		expect(result).toBeNull();
		expect(state.loaderMap.has('/test')).toBe(false);
		expect(state.flights.has('/test')).toBe(false);
	});

	it('does not let a cancelled prefetch overwrite newer navigation data', async () => {
		let resolvePrefetch!: (value: string) => void;
		let resolveNavigation!: (value: string) => void;
		const loader = vi
			.fn()
			.mockImplementationOnce(
				() =>
					new Promise<string>(resolve => {
						resolvePrefetch = resolve;
					})
			)
			.mockImplementationOnce(
				() =>
					new Promise<string>(resolve => {
						resolveNavigation = resolve;
					})
			);
		revalidateCache = createRevalidateCache(state, syncCacheSnapshot);
		const routeItem = createMockRouteItem({ loader });

		const prefetchPromise = revalidateCache({
			routeItem,
			location: { pathname: '/test' },
			reason: 'prefetch',
		});
		const navPromise = revalidateCache({
			routeItem,
			location: { pathname: '/test' },
			signal: new AbortController().signal,
		});
		resolveNavigation('new data');
		await navPromise;
		resolvePrefetch('old data');
		await prefetchPromise;

		expect(state.loaderMap.get('/test')?.state.data).toBe('new data');
	});

	it('aborted prefetch cleanup does not remove the navigation entry', async () => {
		let resolveNav!: (value: string) => void;
		const loader = vi
			.fn()
			.mockImplementationOnce(
				(args: { signal: AbortSignal }) =>
					new Promise<string>((_resolve, reject) => {
						args.signal.addEventListener('abort', () => reject(new DOMException('Aborted', 'AbortError')));
					})
			)
			.mockImplementationOnce(
				() =>
					new Promise<string>(r => {
						resolveNav = r;
					})
			);
		revalidateCache = createRevalidateCache(state, syncCacheSnapshot);
		const routeItem = createMockRouteItem({ loader });

		const prefetchPromise = revalidateCache({ routeItem, location: { pathname: '/test' } });
		const navPromise = revalidateCache({
			routeItem,
			location: { pathname: '/test' },
			signal: new AbortController().signal,
		});

		// Let the aborted prefetch settle (including its finally block)
		await prefetchPromise;
		expect(state.flights.has('/test')).toBe(true);

		resolveNav('nav data');
		const navResult = await navPromise;

		expect(navResult).toEqual({ data: 'nav data', error: null });
		expect(state.flights.has('/test')).toBe(false);
	});

	it('recovers after a loader throws synchronously without leaving a stale in-flight entry', async () => {
		let fail = true;
		const loader = vi.fn(() => {
			if (fail) throw new Error('sync boom');
			return Promise.resolve('recovered');
		});
		revalidateCache = createRevalidateCache(state, syncCacheSnapshot);
		const routeItem = createMockRouteItem({ loader });

		const failed = await revalidateCache({
			routeItem,
			location: { pathname: '/test' },
			reason: 'navigation',
			force: true,
		});

		expect(failed).toMatchObject({ data: null, error: expect.any(Error) });
		expect(loader).toHaveBeenCalledTimes(1);
		expect(state.flights.has('/test')).toBe(false);
		expect(createCacheSnapshot(state.loaderMap, state.flights)).toEqual([]);

		fail = false;
		const recovered = await revalidateCache({
			routeItem,
			location: { pathname: '/test' },
			reason: 'invalidate',
			force: true,
		});

		expect(loader).toHaveBeenCalledTimes(2);
		expect(recovered).toEqual({ data: 'recovered', error: null });
		expect(state.loaderMap.get('/test')?.state.data).toBe('recovered');
	});
});
