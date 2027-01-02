import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { useSyncExternalStore } from 'react';
import { createRevalidateCache } from '../../runtime/revalidateCache';
import { browserHistory } from '../../utils/history';
import { createInvalidate, resetMissedInvalidationWarnings } from '../../runtime/invalidate';
import { createPublishRefresh } from '../../runtime/publish';
import { createNavigate } from '../../runtime/navigate';
import { createRouter } from '../../creators/createRouter';
import { createRouterInstance } from '../../creators/createRouterInstance';
import { create } from '../../create';
import { routerConfig } from '../../config/routerConfig';
import { createMockRouteItem, EMPTY_LOADER_STATE, TestElement } from '../common';
import {
	LoaderStateItem,
	Flight,
	Location,
	RouteData,
	RouterState,
	ScrollMap,
	BlockerState,
	ClientRouteItem,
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
	flights: new Map<string, Flight>(),
});

describe('invalidate', () => {
	let state: RouterState;
	let revalidateCache: ReturnType<typeof createRevalidateCache>;
	let invalidate: ReturnType<typeof createInvalidate>;
	let loader: ClientRouteItem['loader'];

	beforeEach(() => {
		state = createMockRouterState();
		loader = vi.fn().mockResolvedValue('fresh data');
		routerConfig.configure({
			routes: [
				createMockRouteItem({ path: '/users', pattern: '/users', loader }),
				createMockRouteItem({ path: '/users/:id', pattern: '/users/:id', loader }),
				createMockRouteItem({ path: '/posts', pattern: '/posts', loader }),
			],
			maxCacheSize: 10,
		});
		revalidateCache = createRevalidateCache(state, syncCacheSnapshot);
		invalidate = createInvalidate(
			state,
			revalidateCache,
			syncCacheSnapshot,
			createPublishRefresh(state.routeDataState)
		);
	});

	const seedCache = (pathname: string, data = `old ${pathname}`) => {
		state.loaderMap.set(pathname, {
			state: { data, loaderError: null, beforeLoadError: null },
			timestamp: Date.now(),
			staleTime: 10000,
		});
	};

	const createDynamicLoader = () =>
		vi.fn(
			async ({
				params,
				location,
				searchParams,
			}: {
				params: Record<string, string>;
				location: Location;
				searchParams: Record<string, string>;
			}) => `user:${params.id}@${location.pathname}${searchParams.tab ? `?tab=${searchParams.tab}` : ''}`
		);

	const configureDynamicRoute = (loader: ClientRouteItem['loader']) => {
		routerConfig.configure({
			routes: [createMockRouteItem({ path: '/users/:id', pattern: '/users/:id', loader })],
			maxCacheSize: 10,
		});
	};

	it('invalidates children of a parent with relative child paths', async () => {
		const parentLoader = vi.fn().mockResolvedValue('parent data');
		const childLoader = vi.fn().mockResolvedValue('child data');
		routerConfig.configure({
			routes: createRouter([
				{
					path: '/users',
					loader: parentLoader,
					children: [{ path: 'details', loader: childLoader }],
				},
			] as unknown as ClientRouteItem[]),
			maxCacheSize: 10,
		});
		revalidateCache = createRevalidateCache(state, syncCacheSnapshot);
		invalidate = createInvalidate(
			state,
			revalidateCache,
			syncCacheSnapshot,
			createPublishRefresh(state.routeDataState)
		);
		seedCache('/users');
		seedCache('/users/details');

		await invalidate('/users', { withChildren: true });

		expect(parentLoader).toHaveBeenCalledTimes(1);
		expect(childLoader).toHaveBeenCalledTimes(1);
	});

	it('a breadcrumbs chain refresh needs withChildren:false to leave siblings alone', async () => {
		// The documented precise-chain recipe: cache holds /p, /p/1, /p/2 and
		// the chain for /p/1 is [/p, /p/1]. force:false alone still recurses
		// into the :id child pattern and refreshes the /p/2 sibling too.
		const parentLoader = vi.fn().mockResolvedValue('parent data');
		const childLoader = vi.fn(async ({ params }: { params: Record<string, string> }) => `child ${params.id}`);
		routerConfig.configure({
			routes: createRouter([
				{
					path: '/p',
					loader: parentLoader,
					children: [{ path: ':id', loader: childLoader }],
				},
			] as unknown as ClientRouteItem[]),
			maxCacheSize: 10,
		});
		revalidateCache = createRevalidateCache(state, syncCacheSnapshot);
		invalidate = createInvalidate(
			state,
			revalidateCache,
			syncCacheSnapshot,
			createPublishRefresh(state.routeDataState)
		);
		seedCache('/p');
		seedCache('/p/1');
		seedCache('/p/2');

		await invalidate(['/p', '/p/1'], { force: false });
		const refreshedIds = childLoader.mock.calls.map(call => call[0].params.id).sort();
		expect(parentLoader).toHaveBeenCalledTimes(1);
		expect(refreshedIds).toEqual(['1', '2']);

		parentLoader.mockClear();
		childLoader.mockClear();
		const result = await invalidate(['/p', '/p/1'], { force: false, withChildren: false });

		expect(result.map(entry => entry.path).sort()).toEqual(['/p', '/p/1']);
		expect(parentLoader).toHaveBeenCalledTimes(1);
		expect(childLoader).toHaveBeenCalledTimes(1);
		expect(childLoader.mock.calls[0][0].params.id).toBe('1');
	});

	it('keeps a left route GC-armed when refreshed through invalidate()', async () => {
		routerConfig.configure({
			routes: [createMockRouteItem({ path: '/a', pattern: '/a', loader, gcTime: 60 })],
			maxCacheSize: 10,
		});
		seedCache('/a', 'old a');
		// Arm the entry as navigate's createGcTimeout does when leaving /a.
		const firstTimer = window.setTimeout(() => {
			if (state.loaderMap.get('/a')?.gcTimeout !== firstTimer) return;
			state.loaderMap.delete('/a');
		}, 60);
		state.loaderMap.set('/a', {
			...state.loaderMap.get('/a')!,
			gcTimeout: firstTimer,
			gcExpiresAt: Date.now() + 60,
			gcDuration: 60,
		});

		await invalidate('/a');

		// The rewrite re-arms GC from the refresh: a fresh timer owns the entry.
		const refreshed = state.loaderMap.get('/a');
		expect(refreshed?.state.data).toBe('fresh data');
		expect(refreshed?.gcTimeout).toBeDefined();
		expect(refreshed?.gcTimeout).not.toBe(firstTimer);
		expect(refreshed?.gcDuration).toBe(60);

		await vi.waitFor(() => expect(state.loaderMap.has('/a')).toBe(false), { timeout: 3000 });
	});

	it.each(['success', 'cancel', 'failure'])('keeps invalidated data stale across navigation takeover: %s', async mode => {
		let started!: () => void;
		const refreshing = new Promise<void>(resolve => (started = resolve));
		let calls = 0;
		const route = createMockRouteItem({
			loader: ({ signal }) => {
				calls++;
				if (calls === 1 || (calls === 2 && mode === 'cancel')) {
					return new Promise<string>(resolve => {
						signal.addEventListener('abort', () => resolve('discarded'), { once: true });
						started();
					});
				}
				if (calls === 2 && mode === 'failure') throw new Error('offline');
				return 'new';
			},
		});
		routerConfig.configure({
			routes: [route, createMockRouteItem({ pattern: '/other', path: '/other' })],
		});
		const publish = createPublishRefresh(state.routeDataState);
		const navigate = createNavigate(state, revalidateCache, syncCacheSnapshot, publish);
		seedCache('/test', 'old');
		const refresh = invalidate('/test');
		await refreshing;
		const visit = navigate({ pathname: '/test' });
		await refresh;
		if (mode === 'cancel') await navigate({ pathname: '/other' });
		await visit;
		if (mode !== 'success') await navigate({ pathname: '/test' });
		expect(state.routeDataState.getState().loaderState.data).toBe('new');
	});

	it('invalidates cached path and re-fetches', async () => {
		state.loaderMap.set('/users', {
			state: { data: 'old data', loaderError: null, beforeLoadError: null },
			timestamp: Date.now(),
			staleTime: 10000,
		});
		state.routeDataState.setState({
			routeItem: createMockRouteItem({ loader }),
			location: { pathname: '/users', search: '' },
			status: 'active',
			loaderState: EMPTY_LOADER_STATE,
		});

		const result = await invalidate('/users');

		expect(result).toHaveLength(1);
		expect(result[0].data).toBe('fresh data');
		expect(state.loaderMap.get('/users')?.state.data).toBe('fresh data');
	});

	it('does not delete cache when staleOnly', async () => {
		state.loaderMap.set('/users', {
			state: { data: 'old data', loaderError: null, beforeLoadError: null },
			timestamp: Date.now(),
			staleTime: 10000,
		});
		state.routeDataState.setState({
			routeItem: createMockRouteItem({ loader }),
			location: { pathname: '/users', search: '' },
			status: 'active',
			loaderState: EMPTY_LOADER_STATE,
		});

		await invalidate('/users', { staleOnly: true });

		expect(state.loaderMap.has('/users')).toBe(true);
	});

	it('waits for an in-flight load and refetches instead of returning it', async () => {
		let resolvePrefetch!: (value: string) => void;
		const flightLoader = vi
			.fn()
			.mockImplementationOnce(
				() =>
					new Promise<string>(resolve => {
						resolvePrefetch = resolve;
					})
			)
			.mockResolvedValueOnce('fresh data');
		const routeItem = createMockRouteItem({ path: '/users', pattern: '/users', loader: flightLoader });
		routerConfig.configure({ routes: [routeItem], maxCacheSize: 10 });
		state.routeDataState.setState({
			routeItem,
			location: { pathname: '/users', search: '' },
			status: 'active',
			loaderState: EMPTY_LOADER_STATE,
		});

		const prefetchPromise = revalidateCache({
			routeItem,
			location: { pathname: '/users' },
			reason: 'prefetch',
		});
		const invalidatePromise = invalidate('/users');
		resolvePrefetch('stale prefetch');
		await prefetchPromise;

		const result = await invalidatePromise;

		expect(result[0].data).toBe('fresh data');
		expect(state.loaderMap.get('/users')?.state.data).toBe('fresh data');
		expect(flightLoader).toHaveBeenCalledTimes(2);
	});

	it('drops the cache entry when the forced refresh after an in-flight prefetch fails', async () => {
		let resolvePrefetch!: (value: string) => void;
		const flightLoader = vi
			.fn()
			.mockImplementationOnce(
				() =>
					new Promise<string>(resolve => {
						resolvePrefetch = resolve;
					})
			)
			.mockRejectedValueOnce(new Error('refresh failed'));
		const routeItem = createMockRouteItem({ path: '/users', pattern: '/users', loader: flightLoader });
		routerConfig.configure({ routes: [routeItem], maxCacheSize: 10 });
		// The route is NOT active: invalidate targets an unmounted screen.
		state.routeDataState.setState({
			routeItem: undefined,
			location: { pathname: '/other', search: '' },
			status: 'active',
			loaderState: EMPTY_LOADER_STATE,
		});

		const prefetchPromise = revalidateCache({
			routeItem,
			location: { pathname: '/users' },
			reason: 'prefetch',
		});
		const invalidatePromise = invalidate('/users');
		resolvePrefetch('stale prefetch');
		await prefetchPromise;

		const result = await invalidatePromise;

		expect(result[0].error).toBeTruthy();
		// The invalidated entry must not come back fresh: the completing prefetch
		// writes its (pre-mutation) result mid-flight, and a failed forced refresh
		// must not leave it in the cache.
		expect(state.loaderMap.has('/users')).toBe(false);
	});

	it('force adds path even if not in cache', async () => {
		state.routeDataState.setState({
			routeItem: createMockRouteItem({ loader }),
			location: { pathname: '/users', search: '' },
			status: 'active',
			loaderState: EMPTY_LOADER_STATE,
		});

		const result = await invalidate('/users', { force: true });

		expect(result).toHaveLength(1);
		expect(result[0].data).toBe('fresh data');
	});

	it('reports a miss for an unknown path instead of returning an empty list', async () => {
		state.routeDataState.setState({
			routeItem: undefined,
			location: { pathname: '/', search: '' },
			status: 'idle',
			loaderState: EMPTY_LOADER_STATE,
		});

		const result = await invalidate('/nonexistent');
		expect(result).toEqual([{ path: '/nonexistent', matched: false, data: null, error: null }]);
	});

	it('returns the full result shape for a route without a loader', async () => {
		routerConfig.configure({
			routes: [createMockRouteItem({ path: '/about', pattern: '/about' })],
			maxCacheSize: 10,
		});

		const result = await invalidate('/about');

		expect(result).toEqual([{ path: '/about', matched: true, data: null, error: null }]);
	});

	it('warns in dev when a path matches no route, once per path', async () => {
		resetMissedInvalidationWarnings();
		const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
		state.routeDataState.setState({
			routeItem: undefined,
			location: { pathname: '/', search: '' },
			status: 'idle',
			loaderState: EMPTY_LOADER_STATE,
		});

		await invalidate('/nonexistent');
		await invalidate('/nonexistent');
		await invalidate('/also-missing');

		expect(warn).toHaveBeenCalledTimes(2);
		expect(warn.mock.calls[0][0]).toContain('/nonexistent');
		expect(warn.mock.calls[1][0]).toContain('/also-missing');
		// Concrete URLs are supported targets — the hint must not claim otherwise.
		expect(warn.mock.calls[0][0]).not.toContain('not concrete URLs');
		warn.mockRestore();
	});

	it('re-caches a revalidated search path under the real key', async () => {
		state.loaderMap.set('/users?page=1', {
			state: { data: 'old', loaderError: null, beforeLoadError: null },
			timestamp: Date.now(),
			staleTime: 10000,
		});

		await invalidate('/users?page=1');

		expect(state.loaderMap.has('/users?page=1')).toBe(true);
		expect(state.loaderMap.has('/userspage=1')).toBe(false);
	});

	it('invalidates multiple paths', async () => {
		state.loaderMap.set('/users', {
			state: { data: 'old', loaderError: null, beforeLoadError: null },
			timestamp: Date.now(),
			staleTime: 10000,
		});
		state.loaderMap.set('/posts', {
			state: { data: 'old', loaderError: null, beforeLoadError: null },
			timestamp: Date.now(),
			staleTime: 10000,
		});
		state.routeDataState.setState({
			routeItem: createMockRouteItem({ loader }),
			location: { pathname: '/users', search: '' },
			status: 'active',
			loaderState: EMPTY_LOADER_STATE,
		});

		const result = await invalidate(['/users', '/posts']);

		expect(result).toHaveLength(2);
	});

	it('invalidates current route when no pathList', async () => {
		state.loaderMap.set('/users', {
			state: { data: 'old', loaderError: null, beforeLoadError: null },
			timestamp: Date.now(),
			staleTime: 10000,
		});
		state.routeDataState.setState({
			routeItem: createMockRouteItem({ loader }),
			location: { pathname: '/users', search: '' },
			status: 'active',
			loaderState: EMPTY_LOADER_STATE,
		});

		const result = await invalidate();

		expect(result).toHaveLength(1);
	});

	it('updates loaderState when invalidating current route', async () => {
		state.loaderMap.set('/users', {
			state: { data: 'old', loaderError: null, beforeLoadError: null },
			timestamp: Date.now(),
			staleTime: 10000,
		});
		state.routeDataState.setState({
			routeItem: createMockRouteItem({ loader }),
			location: { pathname: '/users', search: '' },
			status: 'active',
			loaderState: EMPTY_LOADER_STATE,
		});

		await invalidate('/users');

		expect(state.routeDataState.getState().loaderState.data).toBe('fresh data');
	});

	it('handles path with search params', async () => {
		state.loaderMap.set('/users?page=1', {
			state: { data: 'old', loaderError: null, beforeLoadError: null },
			timestamp: Date.now(),
			staleTime: 10000,
		});
		state.routeDataState.setState({
			routeItem: createMockRouteItem({ loader }),
			location: { pathname: '/users', search: '?page=1' },
			status: 'active',
			loaderState: EMPTY_LOADER_STATE,
		});

		const result = await invalidate('/users?page=1');

		expect(result).toHaveLength(1);
		expect(result[0].path).toBe('/users?page=1');
	});

	it('does not apply a revalidated search variant to a different active search', async () => {
		const pageLoader = vi.fn(
			async ({ searchParams }: { searchParams: Record<string, string> }) => `page:${searchParams.page}`
		);
		const routeItem = createMockRouteItem({ path: '/users', pattern: '/users', loader: pageLoader });
		routerConfig.configure({ routes: [routeItem], maxCacheSize: 10 });
		state.loaderMap.set('/users?page=1', {
			state: { data: 'old page 1', loaderError: null, beforeLoadError: null },
			timestamp: Date.now(),
			staleTime: 10000,
		});
		state.routeDataState.setState({
			routeItem,
			location: { pathname: '/users', search: '?page=2' },
			status: 'active',
			loaderState: { data: 'current page 2', loaderError: null, beforeLoadError: null },
		});

		const result = await invalidate('/users?page=1');

		expect(result[0]?.data).toBe('page:1');
		expect(state.routeDataState.getState().loaderState.data).toBe('current page 2');
		expect(state.routeDataState.getState().status).toBe('active');
	});

	it('fetches uncached path by default (implicit force)', async () => {
		state.routeDataState.setState({
			routeItem: createMockRouteItem({ loader }),
			location: { pathname: '/users', search: '' },
			status: 'active',
			loaderState: EMPTY_LOADER_STATE,
		});

		const result = await invalidate('/users');

		expect(result).toHaveLength(1);
		expect(result[0].data).toBe('fresh data');
		expect(loader).toHaveBeenCalledTimes(1);
	});

	it('does not fetch uncached path with explicit force: false', async () => {
		state.routeDataState.setState({
			routeItem: createMockRouteItem({ loader }),
			location: { pathname: '/users', search: '' },
			status: 'active',
			loaderState: EMPTY_LOADER_STATE,
		});

		const result = await invalidate('/users', { force: false });

		expect(result).toEqual([]);
		expect(loader).not.toHaveBeenCalled();
	});

	it('does not fetch uncached path with staleOnly', async () => {
		state.routeDataState.setState({
			routeItem: createMockRouteItem({ loader }),
			location: { pathname: '/users', search: '' },
			status: 'active',
			loaderState: EMPTY_LOADER_STATE,
		});

		const result = await invalidate('/users', { staleOnly: true });

		expect(result).toEqual([]);
		expect(loader).not.toHaveBeenCalled();
	});

	it('recovers error page without cache and sets status to active', async () => {
		const loadError = new Error('first load failed');
		state.routeDataState.setState({
			routeItem: createMockRouteItem({ loader }),
			location: { pathname: '/users', search: '' },
			status: 'error',
			loaderState: EMPTY_LOADER_STATE,
		});
		state.routeDataState.setState(prevState => ({
			...prevState,
			loaderState: { data: null, loaderError: loadError, beforeLoadError: null },
		}));

		const result = await invalidate();

		expect(result).toHaveLength(1);
		expect(result[0].data).toBe('fresh data');
		expect(state.routeDataState.getState().status).toBe('active');
		expect(state.routeDataState.getState().loaderState).toEqual({
			data: 'fresh data',
			loaderError: null,
			beforeLoadError: null,
		});
	});

	it('passes the active location state to the loader on invalidate()', async () => {
		const seenStates: unknown[] = [];
		const loader = vi.fn(async ({ location }: { location: Location }) => {
			seenStates.push(location.state);
			return (location.state as { mode?: string } | undefined)?.mode ?? 'no-state';
		});
		const instance = createRouterInstance(useSyncExternalStore);
		routerConfig.configure({
			routes: createRouter([{ path: '/editor', element: TestElement, loader }]),
			maxCacheSize: 10,
		});

		await instance.runtime.navigate({ pathname: '/editor', state: { mode: 'draft' } });
		expect(instance.hooks.useRouteData().loaderState.data).toBe('draft');

		await instance.runtime.invalidate();

		expect(seenStates).toEqual([{ mode: 'draft' }, { mode: 'draft' }]);
		expect(instance.hooks.useRouteData().loaderState.data).toBe('draft');
	});

	it('recovers from a failed invalidate() on a later staleOnly pass (reconnect)', async () => {
		// Regression for the shared root cause of the GC-timer loss: the entry
		// must survive a failed forced refresh (demoted to stale while staying
		// in the map), or a staleOnly pass afterwards finds nothing to reload.
		let online = true;
		const loader = vi.fn(async () => {
			if (!online) throw new Error('offline');
			return 'data';
		});
		const instance = createRouterInstance(useSyncExternalStore);
		routerConfig.configure({
			routes: createRouter([{ path: '/editor', element: TestElement, loader }]),
			maxCacheSize: 10,
		});

		await instance.runtime.navigate({ pathname: '/editor' });
		expect(instance.hooks.useRouteData().loaderState.data).toBe('data');
		expect(loader).toHaveBeenCalledTimes(1);

		online = false;
		await instance.runtime.invalidate();
		let routeData = instance.hooks.useRouteData();
		expect(routeData.status).toBe('active');
		expect(routeData.loaderState.data).toBe('data');
		expect(routeData.loaderState.loaderError?.message).toBe('offline');
		expect(loader).toHaveBeenCalledTimes(2);

		// The reconnect pass (useReload calls exactly this) must reach the
		// loader a third time and clear the error.
		online = true;
		await instance.runtime.invalidate(undefined, { staleOnly: true });

		routeData = instance.hooks.useRouteData();
		expect(loader).toHaveBeenCalledTimes(3);
		expect(routeData.loaderState.data).toBe('data');
		expect(routeData.loaderState.loaderError).toBeNull();
		expect(routeData.status).toBe('active');
	});

	describe('beforeLoad error retry', () => {
		beforeEach(() => {
			window.history.pushState({}, '', '/vault');
		});

		afterEach(() => {
			window.history.pushState({}, '', '/');
		});

		it('reruns the guards through navigation and never loads protected data while the guard denies', async () => {
			let authorized = false;
			const beforeLoad = vi.fn(async () => {
				if (!authorized) throw new Error('denied');
			});
			const loader = vi.fn(async () => 'vault 7');
			const instance = createRouterInstance(useSyncExternalStore);
			routerConfig.configure({
				routes: createRouter([{ path: '/vault', element: TestElement, loader, beforeLoad }]),
				maxCacheSize: 10,
			});

			await instance.runtime.navigate({ pathname: '/vault' });
			let routeData = instance.hooks.useRouteData();
			expect(routeData.status).toBe('error');
			expect(routeData.loaderState.beforeLoadError?.message).toBe('denied');
			expect(beforeLoad).toHaveBeenCalledTimes(1);
			expect(loader).not.toHaveBeenCalled();

			await instance.runtime.invalidate();

			routeData = instance.hooks.useRouteData();
			expect(beforeLoad).toHaveBeenCalledTimes(2);
			expect(loader).not.toHaveBeenCalled();
			expect(routeData.status).toBe('error');
			expect(routeData.loaderState.beforeLoadError?.message).toBe('denied');
			expect(routeData.loaderState.data).toBeNull();

			authorized = true;
			await instance.runtime.invalidate();

			routeData = instance.hooks.useRouteData();
			expect(beforeLoad).toHaveBeenCalledTimes(3);
			expect(loader).toHaveBeenCalledTimes(1);
			expect(routeData.status).toBe('active');
			expect(routeData.loaderState).toEqual({
				data: 'vault 7',
				loaderError: null,
				beforeLoadError: null,
			});
		});

		it('keeps location state through the guard retry — in the loader and in history', async () => {
			let authorized = false;
			const beforeLoad = vi.fn(async () => {
				if (!authorized) throw new Error('denied');
			});
			const loader = vi.fn(async ({ location }: { location: Location }) => {
				return (location.state as { mode?: string } | undefined)?.mode ?? 'no-state';
			});
			const instance = createRouterInstance(useSyncExternalStore);
			routerConfig.configure({
				routes: createRouter([{ path: '/editor', element: TestElement, loader, beforeLoad }]),
				maxCacheSize: 10,
			});

			await instance.runtime.navigate({ pathname: '/editor', state: { mode: 'draft' } });
			expect(instance.hooks.useRouteData().status).toBe('error');
			expect(loader).not.toHaveBeenCalled();
			expect(window.history.state).toEqual({ mode: 'draft' });

			authorized = true;
			await instance.runtime.invalidate();

			expect(loader).toHaveBeenCalledTimes(1);
			expect(instance.hooks.useRouteData().loaderState.data).toBe('draft');
			// The retry replaces the error entry in place — with the state kept.
			expect(window.history.state).toEqual({ mode: 'draft' });
			expect(instance.hooks.useRouteData().location.state).toEqual({ mode: 'draft' });
		});

		it('does not revive a beforeLoad error screen from a lingering fresh cache entry', async () => {
			let authorized = true;
			const beforeLoad = vi.fn(async () => {
				if (!authorized) throw new Error('denied');
			});
			const loader = vi.fn(async () => 'vault 7');
			const instance = createRouterInstance(useSyncExternalStore);
			routerConfig.configure({
				routes: createRouter([
					{ path: '/vault', element: TestElement, loader, beforeLoad, staleTime: Infinity },
				]),
				maxCacheSize: 10,
			});

			await instance.runtime.navigate({ pathname: '/vault' });
			expect(instance.hooks.useRouteData().loaderState.data).toBe('vault 7');

			authorized = false;
			await instance.runtime.navigate({ pathname: '/vault' });
			expect(instance.hooks.useRouteData().status).toBe('error');

			await instance.runtime.invalidate('/vault', { staleOnly: true });

			const routeData = instance.hooks.useRouteData();
			expect(beforeLoad).toHaveBeenCalledTimes(3);
			expect(loader).toHaveBeenCalledTimes(1);
			expect(routeData.status).toBe('error');
			expect(routeData.loaderState.beforeLoadError?.message).toBe('denied');
			expect(routeData.loaderState.data).toBeNull();
		});

		it('does not let a late invalidation publish over a guard denial that landed after it started', async () => {
			let authorized = true;
			const beforeLoad = vi.fn(async () => {
				if (!authorized) throw new Error('denied');
			});
			let resolveLate!: (value: string) => void;
			const loader = vi
				.fn()
				.mockImplementationOnce(async () => 'vault 1')
				.mockImplementation(
					() =>
						new Promise<string>(resolve => {
							resolveLate = resolve;
						})
				);
			const instance = createRouterInstance(useSyncExternalStore);
			routerConfig.configure({
				routes: createRouter([
					{ path: '/vault', element: TestElement, loader, beforeLoad, staleTime: Infinity },
					{ path: '/other', element: TestElement },
				]),
				maxCacheSize: 10,
			});

			await instance.runtime.navigate({ pathname: '/vault' });
			expect(instance.hooks.useRouteData().loaderState.data).toBe('vault 1');

			const invalidating = instance.runtime.invalidate('/vault');
			await vi.waitFor(() => expect(loader).toHaveBeenCalledTimes(2));

			await instance.runtime.navigate({ pathname: '/other' });
			authorized = false;
			await instance.runtime.navigate({ pathname: '/vault' });
			let routeData = instance.hooks.useRouteData();
			expect(routeData.status).toBe('error');
			expect(routeData.loaderState.beforeLoadError?.message).toBe('denied');
			expect(routeData.loaderState.data).toBeNull();

			resolveLate('late data');
			await invalidating;

			routeData = instance.hooks.useRouteData();
			expect(routeData.status).toBe('error');
			expect(routeData.loaderState.beforeLoadError?.message).toBe('denied');
			expect(routeData.loaderState.data).toBeNull();

			// The late result must not linger in the cache either: once authorized
			// again, the visit refetches instead of serving the stale flight's data.
			authorized = true;
			const revisit = instance.runtime.navigate({ pathname: '/vault' });
			await vi.waitFor(() => expect(loader).toHaveBeenCalledTimes(3));
			resolveLate('vault 2');
			await revisit;
			expect(instance.hooks.useRouteData().loaderState.data).toBe('vault 2');
		});

		it('does not let a late invalidation failure clear a guard denial', async () => {
			let authorized = true;
			const beforeLoad = vi.fn(async () => {
				if (!authorized) throw new Error('denied');
			});
			let rejectLate!: (error: Error) => void;
			const loader = vi
				.fn()
				.mockImplementationOnce(async () => 'vault 1')
				.mockImplementation(
					() =>
						new Promise<string>((_, reject) => {
							rejectLate = reject;
						})
				);
			const instance = createRouterInstance(useSyncExternalStore);
			routerConfig.configure({
				routes: createRouter([
					{ path: '/vault', element: TestElement, loader, beforeLoad },
					{ path: '/other', element: TestElement },
				]),
				maxCacheSize: 10,
			});

			await instance.runtime.navigate({ pathname: '/vault' });
			expect(instance.hooks.useRouteData().loaderState.data).toBe('vault 1');

			const invalidating = instance.runtime.invalidate('/vault');
			await vi.waitFor(() => expect(loader).toHaveBeenCalledTimes(2));

			await instance.runtime.navigate({ pathname: '/other' });
			authorized = false;
			await instance.runtime.navigate({ pathname: '/vault' });
			expect(instance.hooks.useRouteData().status).toBe('error');

			rejectLate(new Error('late fail'));
			await invalidating;

			const routeData = instance.hooks.useRouteData();
			expect(routeData.status).toBe('error');
			expect(routeData.loaderState.beforeLoadError?.message).toBe('denied');
			expect(routeData.loaderState.loaderError).toBeNull();
			expect(routeData.loaderState.data).toBeNull();
		});
	});

	it('keeps displayed data when a background revalidation fails', async () => {
		const loadError = new Error('refetch failed');
		const failingLoader = vi.fn().mockRejectedValue(loadError);
		routerConfig.configure({
			routes: [createMockRouteItem({ path: '/users', pattern: '/users', loader: failingLoader })],
			maxCacheSize: 10,
		});
		state.loaderMap.set('/users', {
			state: { data: 'old data', loaderError: null, beforeLoadError: null },
			timestamp: Date.now(),
			staleTime: 10000,
		});
		state.routeDataState.setState({
			routeItem: createMockRouteItem({ loader: failingLoader }),
			location: { pathname: '/users', search: '' },
			status: 'active',
			loaderState: { data: 'old data', loaderError: null, beforeLoadError: null },
		});

		const result = await invalidate('/users');

		expect(result).toHaveLength(1);
		expect(result[0].error).toBe(loadError);
		expect(state.routeDataState.getState().status).toBe('active');
		expect(state.routeDataState.getState().loaderState).toEqual({
			data: 'old data',
			loaderError: loadError,
			beforeLoadError: null,
		});
	});

	it('keeps a successfully displayed null when a background revalidation fails', async () => {
		// null is a legal successful loader result (e.g. no active
		// subscription) — the screen is displayed, so a failed background
		// refresh must keep it active instead of swapping to errorElement.
		const loadError = new Error('refetch failed');
		const failingLoader = vi.fn().mockRejectedValue(loadError);
		routerConfig.configure({
			routes: [createMockRouteItem({ path: '/users', pattern: '/users', loader: failingLoader })],
			maxCacheSize: 10,
		});
		state.loaderMap.set('/users', {
			state: { data: null, loaderError: null, beforeLoadError: null },
			timestamp: Date.now(),
			staleTime: 10000,
		});
		state.routeDataState.setState({
			routeItem: createMockRouteItem({ loader: failingLoader }),
			location: { pathname: '/users', search: '' },
			status: 'active',
			loaderState: { data: null, loaderError: null, beforeLoadError: null },
		});

		await invalidate('/users');

		expect(state.routeDataState.getState().status).toBe('active');
		expect(state.routeDataState.getState().loaderState).toEqual({
			data: null,
			loaderError: loadError,
			beforeLoadError: null,
		});
	});

	it('shows the error page when a background revalidation fails and nothing is displayed', async () => {
		const loadError = new Error('refetch failed');
		const failingLoader = vi.fn().mockRejectedValue(loadError);
		routerConfig.configure({
			routes: [createMockRouteItem({ path: '/users', pattern: '/users', loader: failingLoader })],
			maxCacheSize: 10,
		});
		// Nothing displayed: the first load failed, so the screen is in its
		// error state (an `active` screen counts as successfully displayed
		// whatever its data — including null).
		state.routeDataState.setState({
			routeItem: createMockRouteItem({ loader: failingLoader }),
			location: { pathname: '/users', search: '' },
			status: 'error',
			loaderState: EMPTY_LOADER_STATE,
		});

		await invalidate('/users');

		expect(state.routeDataState.getState().status).toBe('error');
		expect(state.routeDataState.getState().loaderState.loaderError).toBe(loadError);
	});

	it('reports background revalidation failures to onBackgroundError and warns in dev', async () => {
		const loadError = new Error('refetch failed');
		const failingLoader = vi.fn().mockRejectedValue(loadError);
		const onBackgroundError = vi.fn();
		const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
		routerConfig.configure({
			routes: [createMockRouteItem({ path: '/users', pattern: '/users', loader: failingLoader })],
			maxCacheSize: 10,
			onBackgroundError,
		});
		state.routeDataState.setState({
			routeItem: createMockRouteItem({ loader: failingLoader }),
			location: { pathname: '/users', search: '' },
			status: 'active',
			loaderState: { data: 'old data', loaderError: null, beforeLoadError: null },
		});

		await invalidate('/users');

		expect(onBackgroundError).toHaveBeenCalledWith(loadError, expect.objectContaining({ path: '/users' }));
		expect(warn).toHaveBeenCalledWith(expect.stringContaining('/users'));
		warn.mockRestore();
		routerConfig.configure({ onBackgroundError: undefined });
	});

	it('demotes the cache entry to stale when a staleOnly background revalidation fails', async () => {
		const loadError = new Error('refetch failed');
		const failingLoader = vi.fn().mockRejectedValue(loadError);
		routerConfig.configure({
			routes: [createMockRouteItem({ path: '/users', pattern: '/users', loader: failingLoader })],
			maxCacheSize: 10,
		});
		state.loaderMap.set('/users', {
			state: { data: 'old data', loaderError: null, beforeLoadError: null },
			timestamp: Date.now() - 20000,
			staleTime: 10000,
		});
		state.routeDataState.setState({
			routeItem: createMockRouteItem({ loader: failingLoader }),
			location: { pathname: '/users', search: '' },
			status: 'active',
			loaderState: { data: 'old data', loaderError: null, beforeLoadError: null },
		});

		await invalidate('/users', { staleOnly: true });

		expect(state.loaderMap.get('/users')?.staleTime).toBe(0);
		expect(state.routeDataState.getState().status).toBe('active');
	});

	it('does not touch current status when revalidating another route', async () => {
		state.loaderMap.set('/posts', {
			state: { data: 'old', loaderError: null, beforeLoadError: null },
			timestamp: Date.now(),
			staleTime: 10000,
		});
		state.routeDataState.setState({
			routeItem: createMockRouteItem({ loader }),
			location: { pathname: '/users', search: '' },
			status: 'active',
			loaderState: EMPTY_LOADER_STATE,
		});
		state.routeDataState.setState(prevState => ({
			...prevState,
			loaderState: { data: 'users data', loaderError: null, beforeLoadError: null },
		}));

		const result = await invalidate('/posts');

		expect(result).toHaveLength(1);
		expect(state.routeDataState.getState().status).toBe('active');
		expect(state.routeDataState.getState().loaderState.data).toBe('users data');
	});

	it('invalidates only the exact cached dynamic path', async () => {
		const dynamicLoader = createDynamicLoader();
		configureDynamicRoute(dynamicLoader);
		seedCache('/users/1');
		seedCache('/users/2');
		seedCache('/users/3');
		state.routeDataState.setState({
			routeItem: createMockRouteItem({ loader: dynamicLoader }),
			location: { pathname: '/users/1', search: '' },
			status: 'active',
			loaderState: EMPTY_LOADER_STATE,
		});

		const result = await invalidate('/users/1');

		expect(result).toHaveLength(1);
		expect(result[0]).toMatchObject({ path: '/users/1', data: 'user:1@/users/1' });
		expect(dynamicLoader).toHaveBeenCalledTimes(1);
		expect(dynamicLoader.mock.calls[0]?.[0]).toMatchObject({
			params: { id: '1' },
			location: { pathname: '/users/1' },
		});
		expect(state.loaderMap.get('/users/2')?.state.data).toBe('old /users/2');
		expect(state.loaderMap.get('/users/3')?.state.data).toBe('old /users/3');
	});

	it('treats a trailing slash as the same pathname but still not a sibling', async () => {
		const dynamicLoader = createDynamicLoader();
		configureDynamicRoute(dynamicLoader);
		seedCache('/users/1');
		seedCache('/users/2');

		const result = await invalidate('/users/1/');

		expect(result).toHaveLength(1);
		expect(result[0].path).toBe('/users/1');
		expect(dynamicLoader).toHaveBeenCalledTimes(1);
		expect(state.loaderMap.get('/users/2')?.state.data).toBe('old /users/2');
	});

	it('force revalidates an uncached dynamic path without touching its siblings', async () => {
		const dynamicLoader = createDynamicLoader();
		configureDynamicRoute(dynamicLoader);
		seedCache('/users/2');

		const result = await invalidate('/users/4', { force: true });

		expect(result).toHaveLength(1);
		expect(result[0]).toMatchObject({ path: '/users/4', data: 'user:4@/users/4' });
		expect(dynamicLoader).toHaveBeenCalledTimes(1);
		expect(dynamicLoader.mock.calls[0]?.[0]).toMatchObject({ params: { id: '4' } });
		expect(state.loaderMap.get('/users/2')?.state.data).toBe('old /users/2');
	});

	it('invalidates all search variants of one dynamic path only', async () => {
		const dynamicLoader = createDynamicLoader();
		configureDynamicRoute(dynamicLoader);
		seedCache('/users/1?tab=a');
		seedCache('/users/1?tab=b');
		seedCache('/users/2');

		const result = await invalidate('/users/1?tab=a');

		expect(result.map(entry => entry.path).sort()).toEqual(['/users/1?tab=a', '/users/1?tab=b']);
		expect(dynamicLoader).toHaveBeenCalledTimes(2);
		const calls = dynamicLoader.mock.calls.map(([args]) => args);
		expect(calls.map(args => args.params.id)).toEqual(['1', '1']);
		expect(calls.map(args => args.location.pathname)).toEqual(['/users/1', '/users/1']);
		expect(calls.map(args => args.searchParams.tab).sort()).toEqual(['a', 'b']);
		expect(state.loaderMap.get('/users/2')?.state.data).toBe('old /users/2');
	});

	it('invalidates a pattern target through cached paths without fetching the pattern', async () => {
		const dynamicLoader = createDynamicLoader();
		configureDynamicRoute(dynamicLoader);
		seedCache('/users/1');
		seedCache('/users/2');

		const result = await invalidate('/users/:id');

		expect(result.map(entry => entry.path).sort()).toEqual(['/users/1', '/users/2']);
		expect(dynamicLoader).toHaveBeenCalledTimes(2);
		const requestedPaths = dynamicLoader.mock.calls.map(([args]) => args.location.pathname).sort();
		expect(requestedPaths).toEqual(['/users/1', '/users/2']);
		expect(requestedPaths.some(path => path.includes(':') || path.includes('['))).toBe(false);
	});

	it('matches bracket patterns against cached concrete paths only', async () => {
		const dynamicLoader = createDynamicLoader();
		configureDynamicRoute(dynamicLoader);
		seedCache('/users/1');
		seedCache('/users/2');

		const result = await invalidate('/users/[id]', { force: true });

		expect(result.map(entry => entry.path).sort()).toEqual(['/users/1', '/users/2']);
		expect(dynamicLoader).toHaveBeenCalledTimes(2);
		const requestedPaths = dynamicLoader.mock.calls.map(([args]) => args.location.pathname);
		expect(requestedPaths).not.toContain('/users/[id]');
		expect(requestedPaths).not.toContain('/users/:id');
	});

	it('runs each cached key through its own route when a pattern also matches a more specific route', async () => {
		const newProductLoader = vi.fn(async () => 'new product form');
		const productLoader = vi.fn(async ({ params }: { params: Record<string, string> }) => `product:${params.id}`);
		const newRoute = createMockRouteItem({
			path: '/products/new',
			pattern: '/products/new',
			loader: newProductLoader,
		});
		const productRoute = createMockRouteItem({
			path: '/products/:id',
			pattern: '/products/:id',
			loader: productLoader,
		});
		routerConfig.configure({ routes: [newRoute, productRoute], maxCacheSize: 10 });
		seedCache('/products/new');
		seedCache('/products/42');
		state.routeDataState.setState({
			routeItem: newRoute,
			location: { pathname: '/products/new', search: '' },
			status: 'active',
			loaderState: { data: 'old /products/new', loaderError: null, beforeLoadError: null },
		});

		const result = await invalidate('/products/:id');

		expect(newProductLoader).toHaveBeenCalledTimes(1);
		expect(productLoader).toHaveBeenCalledTimes(1);
		expect(productLoader.mock.calls[0][0].params).toEqual({ id: '42' });
		expect(state.loaderMap.get('/products/new')?.state.data).toBe('new product form');
		expect(state.loaderMap.get('/products/42')?.state.data).toBe('product:42');
		expect(state.routeDataState.getState().loaderState.data).toBe('new product form');
		expect(result.map(entry => entry.path).sort()).toEqual(['/products/42', '/products/new']);
	});

	it('invalidates a subtree catch-all route by pattern, wildcard and concrete path', async () => {
		const loader = vi.fn(async () => 'file data');
		routerConfig.configure({
			routes: [createMockRouteItem({ path: '/files/*', pattern: '/files/*', loader })],
			maxCacheSize: 10,
		});
		seedCache('/files/document');

		const byPattern = await invalidate('/files/*');
		expect(byPattern.map(entry => entry.path)).toEqual(['/files/document']);
		expect(loader).toHaveBeenCalledTimes(1);

		const byEverything = await invalidate('*');
		expect(byEverything.map(entry => entry.path)).toEqual(['/files/document']);
		expect(loader).toHaveBeenCalledTimes(2);

		const byConcrete = await invalidate('/files/document');
		expect(byConcrete.map(entry => entry.path)).toEqual(['/files/document']);
		expect(loader).toHaveBeenCalledTimes(3);
	});

	it('invalidates a cached subtree with a trailing wildcard pattern', async () => {
		const dynamicLoader = createDynamicLoader();
		configureDynamicRoute(dynamicLoader);
		seedCache('/users/1');
		seedCache('/users/2');
		seedCache('/posts');

		const result = await invalidate('/users/*');

		expect(result.map(entry => entry.path).sort()).toEqual(['/users/1', '/users/2']);
		expect(dynamicLoader).toHaveBeenCalledTimes(2);
		const requestedPaths = dynamicLoader.mock.calls.map(([args]) => args.location.pathname);
		expect(requestedPaths).not.toContain('/users/*');
	});

	it('does not fetch an uncached pattern, even with force', async () => {
		const dynamicLoader = createDynamicLoader();
		configureDynamicRoute(dynamicLoader);

		for (const pattern of ['/users/:id', '/users/[id]']) {
			const result = await invalidate(pattern, { force: true });
			expect(result).toEqual([]);
		}

		expect(dynamicLoader).not.toHaveBeenCalled();
	});

	it('withChildren revalidates nested entries without fetching literal param paths', async () => {
		const nestLoader = vi.fn(async ({ params }: { params: Record<string, string> }) => `nest:${params.nestId}`);
		const itemLoader = vi.fn(
			async ({ params }: { params: Record<string, string> }) => `item:${params.nestId}/${params.itemId}`
		);
		const itemRoute = createMockRouteItem({
			path: '/nest/:nestId/item/:itemId',
			pattern: '/nest/:nestId/item/:itemId',
			loader: itemLoader,
		});
		const nestRoute = createMockRouteItem({
			path: '/nest/:nestId',
			pattern: '/nest/:nestId',
			loader: nestLoader,
			children: [{ path: '/item/:itemId' }] as never,
		});
		const parentRoute = createMockRouteItem({
			path: '/nest',
			pattern: '/nest',
			children: [{ path: '/:nestId', children: [{ path: '/item/:itemId' }] }] as never,
		});
		routerConfig.configure({ routes: [parentRoute, nestRoute, itemRoute], maxCacheSize: 10 });
		for (const key of ['/nest/abc', '/nest/abc/item/def']) {
			state.loaderMap.set(key, {
				state: { data: 'old data', loaderError: null, beforeLoadError: null },
				timestamp: Date.now(),
				staleTime: 10000,
			});
		}

		const result = await invalidate('/nest', { withChildren: true });

		expect(nestLoader).toHaveBeenCalledTimes(1);
		expect(itemLoader).toHaveBeenCalledTimes(1);
		expect(nestLoader.mock.calls[0]?.[0]).toMatchObject({ params: { nestId: 'abc' } });
		expect(itemLoader.mock.calls[0]?.[0]).toMatchObject({ params: { nestId: 'abc', itemId: 'def' } });
		expect(result.every(entry => !entry.path.includes(':') && !entry.path.includes('['))).toBe(true);
		expect(result.map(entry => entry.path).sort()).toEqual(['/nest', '/nest/abc', '/nest/abc/item/def']);
	});

	it('withChildren still recurses when the parent route has no loader', async () => {
		const childLoader = vi.fn(async ({ params }: { params: Record<string, string> }) => `child:${params.nestId}`);
		const nestRoute = createMockRouteItem({
			path: '/nest/:nestId',
			pattern: '/nest/:nestId',
			loader: childLoader,
		});
		const parentRoute = createMockRouteItem({
			path: '/nest',
			pattern: '/nest',
			children: [{ path: '/:nestId' }] as never,
		});
		routerConfig.configure({ routes: [parentRoute, nestRoute], maxCacheSize: 10 });
		state.loaderMap.set('/nest/abc', {
			state: { data: 'old data', loaderError: null, beforeLoadError: null },
			timestamp: Date.now(),
			staleTime: 10000,
		});

		const result = await invalidate('/nest', { withChildren: true });

		expect(childLoader).toHaveBeenCalledTimes(1);
		expect(childLoader.mock.calls[0]?.[0]).toMatchObject({ params: { nestId: 'abc' } });
		expect(result.map(entry => entry.path).sort()).toEqual(['/nest', '/nest/abc']);
	});

	it('includes cached children by default', async () => {
		const parentLoader = vi.fn().mockResolvedValue('parent data');
		const childLoader = vi.fn().mockResolvedValue('child data');
		routerConfig.configure({
			routes: createRouter([
				{
					path: '/users',
					loader: parentLoader,
					children: [{ path: 'details', loader: childLoader }],
				},
			] as unknown as ClientRouteItem[]),
			maxCacheSize: 10,
		});
		revalidateCache = createRevalidateCache(state, syncCacheSnapshot);
		invalidate = createInvalidate(
			state,
			revalidateCache,
			syncCacheSnapshot,
			createPublishRefresh(state.routeDataState)
		);
		seedCache('/users');
		seedCache('/users/details');

		const result = await invalidate('/users');

		expect(parentLoader).toHaveBeenCalledTimes(1);
		expect(childLoader).toHaveBeenCalledTimes(1);
		expect(result.map(entry => entry.path).sort()).toEqual(['/users', '/users/details']);
	});

	it('invalidates an index child under a parent with its own element without looping', async () => {
		const parentLoader = vi.fn().mockResolvedValue('parent data');
		const indexLoader = vi.fn().mockResolvedValue('index data');
		routerConfig.configure({
			routes: createRouter([
				{
					path: '/users',
					element: TestElement,
					loader: parentLoader,
					children: [{ path: '', element: TestElement, loader: indexLoader }],
				},
			] as unknown as ClientRouteItem[]),
			maxCacheSize: 10,
		});
		revalidateCache = createRevalidateCache(state, syncCacheSnapshot);
		invalidate = createInvalidate(
			state,
			revalidateCache,
			syncCacheSnapshot,
			createPublishRefresh(state.routeDataState)
		);
		seedCache('/users');

		const result = await invalidate('/users', { withChildren: true });

		expect(parentLoader).toHaveBeenCalledTimes(1);
		expect(indexLoader).not.toHaveBeenCalled();
		expect(result.map(entry => entry.path)).toEqual(['/users']);
	});

	it('invalidates an index child under an element-less parent', async () => {
		const indexLoader = vi.fn().mockResolvedValue('index data');
		routerConfig.configure({
			routes: createRouter([
				{
					path: '/users',
					children: [{ path: '', element: TestElement, loader: indexLoader }],
				},
			] as unknown as ClientRouteItem[]),
			maxCacheSize: 10,
		});
		revalidateCache = createRevalidateCache(state, syncCacheSnapshot);
		invalidate = createInvalidate(
			state,
			revalidateCache,
			syncCacheSnapshot,
			createPublishRefresh(state.routeDataState)
		);
		seedCache('/users');

		const result = await invalidate('/users', { withChildren: true });

		expect(indexLoader).toHaveBeenCalledTimes(1);
		expect(result.map(entry => entry.path)).toEqual(['/users']);
	});

	it('withChildren reaches cached details through a layout-only parent matched by its index child', async () => {
		const indexLoader = vi.fn().mockResolvedValue('index data');
		const detailLoader = vi.fn(async ({ params }: { params: Record<string, string> }) => `detail:${params.id}`);
		routerConfig.configure({
			routes: createRouter([
				{
					path: '/users',
					children: [
						{ path: '', element: TestElement, loader: indexLoader },
						{ path: ':id', element: TestElement, loader: detailLoader },
					],
				},
			] as unknown as ClientRouteItem[]),
			maxCacheSize: 10,
		});
		revalidateCache = createRevalidateCache(state, syncCacheSnapshot);
		invalidate = createInvalidate(
			state,
			revalidateCache,
			syncCacheSnapshot,
			createPublishRefresh(state.routeDataState)
		);
		seedCache('/users');
		seedCache('/users/1');

		const result = await invalidate('/users');

		expect(indexLoader).toHaveBeenCalledTimes(1);
		expect(detailLoader).toHaveBeenCalledTimes(1);
		expect(detailLoader.mock.calls[0]?.[0]).toMatchObject({ params: { id: '1' } });
		expect(result.map(entry => entry.path).sort()).toEqual(['/users', '/users/1']);
	});

	it('withChildren: false keeps the invalidation peer-only', async () => {
		const parentLoader = vi.fn().mockResolvedValue('parent data');
		const childLoader = vi.fn().mockResolvedValue('child data');
		routerConfig.configure({
			routes: createRouter([
				{
					path: '/users',
					loader: parentLoader,
					children: [{ path: 'details', loader: childLoader }],
				},
			] as unknown as ClientRouteItem[]),
			maxCacheSize: 10,
		});
		revalidateCache = createRevalidateCache(state, syncCacheSnapshot);
		invalidate = createInvalidate(
			state,
			revalidateCache,
			syncCacheSnapshot,
			createPublishRefresh(state.routeDataState)
		);
		seedCache('/users');
		seedCache('/users/details');

		const result = await invalidate('/users', { withChildren: false });

		expect(parentLoader).toHaveBeenCalledTimes(1);
		expect(childLoader).not.toHaveBeenCalled();
		expect(result.map(entry => entry.path)).toEqual(['/users']);
	});

	it('withChildren never fetches uncached children, even with force', async () => {
		const parentLoader = vi.fn().mockResolvedValue('parent data');
		const childLoader = vi.fn().mockResolvedValue('child data');
		routerConfig.configure({
			routes: createRouter([
				{
					path: '/users',
					loader: parentLoader,
					children: [{ path: 'details', loader: childLoader }],
				},
			] as unknown as ClientRouteItem[]),
			maxCacheSize: 10,
		});
		revalidateCache = createRevalidateCache(state, syncCacheSnapshot);
		invalidate = createInvalidate(
			state,
			revalidateCache,
			syncCacheSnapshot,
			createPublishRefresh(state.routeDataState)
		);
		seedCache('/users');

		const result = await invalidate('/users', { force: true });

		expect(parentLoader).toHaveBeenCalledTimes(1);
		expect(childLoader).not.toHaveBeenCalled();
		expect(result.map(entry => entry.path)).toEqual(['/users']);
	});

	describe('per-call deduplication', () => {
		it('revalidates each cached key once when explicit parent and detail paths overlap', async () => {
			const listLoader = vi.fn().mockResolvedValue('fresh list');
			const detailLoader = vi.fn().mockResolvedValue('fresh detail');
			const listRoute = createMockRouteItem({
				path: '/invoices',
				pattern: '/invoices',
				loader: listLoader,
				children: [{ path: ':id' }] as never,
			});
			const detailRoute = createMockRouteItem({
				path: '/invoices/:id',
				pattern: '/invoices/:id',
				loader: detailLoader,
			});
			routerConfig.configure({ routes: [listRoute, detailRoute], maxCacheSize: 10 });
			revalidateCache = createRevalidateCache(state, syncCacheSnapshot);
			invalidate = createInvalidate(
				state,
				revalidateCache,
				syncCacheSnapshot,
				createPublishRefresh(state.routeDataState)
			);
			seedCache('/invoices', 'old list');
			seedCache('/invoices/1', 'old detail');

			const result = await invalidate(['/invoices', '/invoices/1'], { force: false });

			expect(listLoader).toHaveBeenCalledTimes(1);
			expect(detailLoader).toHaveBeenCalledTimes(1);
			expect(result.map(entry => entry.path).sort()).toEqual(['/invoices', '/invoices/1']);
		});

		it('revalidates each cached breadcrumb once across a deep route chain', async () => {
			const paths = ['/deep', '/deep/a', '/deep/a/b', '/deep/a/b/c', '/deep/a/b/c/d', '/deep/a/b/c/d/e'];
			const loaders = new Map<string, ReturnType<typeof vi.fn>>();
			const routes = paths.map((path, index) => {
				const loader = vi.fn().mockResolvedValue(`fresh ${path}`);
				loaders.set(path, loader);
				const childSegment = paths[index + 1]?.slice(path.length + 1);
				return createMockRouteItem({
					path,
					pattern: path,
					loader,
					...(childSegment ? { children: [{ path: childSegment }] as never } : {}),
				});
			});
			routerConfig.configure({ routes, maxCacheSize: 10 });
			revalidateCache = createRevalidateCache(state, syncCacheSnapshot);
			invalidate = createInvalidate(
				state,
				revalidateCache,
				syncCacheSnapshot,
				createPublishRefresh(state.routeDataState)
			);
			for (const path of paths) seedCache(path, `old ${path}`);

			const result = await invalidate(paths, { force: false });

			for (const path of paths) expect(loaders.get(path)).toHaveBeenCalledTimes(1);
			expect(result).toHaveLength(paths.length);
			expect(result.map(entry => entry.path).sort()).toEqual([...paths].sort());
		});
	});

	it("invalidate('*') revalidates every cache entry", async () => {
		const usersLoader = vi.fn().mockResolvedValue('users');
		const userLoader = vi.fn().mockResolvedValue('user');
		const postsLoader = vi.fn().mockResolvedValue('posts');
		routerConfig.configure({
			routes: [
				createMockRouteItem({ path: '/users', pattern: '/users', loader: usersLoader }),
				createMockRouteItem({ path: '/users/:id', pattern: '/users/:id', loader: userLoader }),
				createMockRouteItem({ path: '/posts', pattern: '/posts', loader: postsLoader }),
			],
			maxCacheSize: 10,
		});
		revalidateCache = createRevalidateCache(state, syncCacheSnapshot);
		invalidate = createInvalidate(
			state,
			revalidateCache,
			syncCacheSnapshot,
			createPublishRefresh(state.routeDataState)
		);
		seedCache('/users');
		seedCache('/users/7');
		seedCache('/posts');

		const result = await invalidate('*');

		expect(usersLoader).toHaveBeenCalledTimes(1);
		expect(userLoader).toHaveBeenCalledTimes(1);
		expect(postsLoader).toHaveBeenCalledTimes(1);
		expect(result).toHaveLength(3);
		expect(result.every(entry => entry.matched)).toBe(true);
		expect(result.map(entry => entry.path).sort()).toEqual(['/posts', '/users', '/users/7']);
	});

	it("invalidate('*') catches a first load still in flight (no cache entry yet)", async () => {
		// Regression: key selection read only loaderMap, so a page on its first
		// load (flight registered, entry not yet written) was invisible to '*'
		// and to patterns — its pre-mutation response then landed as fresh.
		const resolvers: Array<(value: string) => void> = [];
		const loader = vi.fn(() => new Promise<string>(resolve => resolvers.push(resolve)));
		const instance = createRouterInstance(useSyncExternalStore);
		routerConfig.configure({
			routes: createRouter([{ path: '/item/:id', element: TestElement, loader, staleTime: 60_000 }]),
			maxCacheSize: 10,
		});

		const navigation = instance.runtime.navigate({ pathname: '/item/1' });
		await vi.waitFor(() => expect(loader).toHaveBeenCalledTimes(1));
		expect(state.loaderMap.has('/item/1')).toBe(false);

		const invalidation = instance.runtime.invalidate('*');
		resolvers[0]('stale response');
		await vi.waitFor(() => expect(loader).toHaveBeenCalledTimes(2));
		resolvers[1]('fresh response');
		await invalidation;
		await navigation;

		expect(instance.hooks.useRouteData().loaderState.data).toBe('fresh response');
	});

	it("invalidate('/item/:id') catches a first load still in flight", async () => {
		const resolvers: Array<(value: string) => void> = [];
		const loader = vi.fn(() => new Promise<string>(resolve => resolvers.push(resolve)));
		const instance = createRouterInstance(useSyncExternalStore);
		routerConfig.configure({
			routes: createRouter([{ path: '/item/:id', element: TestElement, loader, staleTime: 60_000 }]),
			maxCacheSize: 10,
		});

		const navigation = instance.runtime.navigate({ pathname: '/item/1' });
		await vi.waitFor(() => expect(loader).toHaveBeenCalledTimes(1));

		const invalidation = instance.runtime.invalidate('/item/:id');
		resolvers[0]('stale response');
		await vi.waitFor(() => expect(loader).toHaveBeenCalledTimes(2));
		resolvers[1]('fresh response');
		await invalidation;
		await navigation;

		expect(instance.hooks.useRouteData().loaderState.data).toBe('fresh response');
	});

	it("invalidate('*') on an empty cache resolves without fetching or warning", async () => {
		resetMissedInvalidationWarnings();
		const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});

		const result = await invalidate('*');

		expect(result).toEqual([]);
		expect(loader).not.toHaveBeenCalled();
		expect(warn).not.toHaveBeenCalled();
		warn.mockRestore();
	});

	it('a superseded invalidation does not commit null data over the navigation result', async () => {
		const resolvers: ((value: string) => void)[] = [];
		const deferredLoader = vi.fn(() => new Promise<string>(resolve => resolvers.push(resolve)));
		routerConfig.configure({
			routes: [createMockRouteItem({ path: '/users', pattern: '/users', loader: deferredLoader })],
			maxCacheSize: 10,
		});
		state = createMockRouterState();
		revalidateCache = createRevalidateCache(state, syncCacheSnapshot);
		invalidate = createInvalidate(
			state,
			revalidateCache,
			syncCacheSnapshot,
			createPublishRefresh(state.routeDataState)
		);
		const navigate = createNavigate(
			state,
			revalidateCache,
			syncCacheSnapshot,
			createPublishRefresh(state.routeDataState)
		);

		// Seed: the navigation's flight resolves first.
		const seeded = navigate({ pathname: '/users' });
		await new Promise(resolve => setTimeout(resolve, 0));
		resolvers[0]('v1');
		await seeded;

		// Invalidate starts its own deferred flight.
		const invalidation = invalidate();
		await new Promise(resolve => setTimeout(resolve, 0));

		// A navigation to the same path takes the invalidation's flight over.
		const navigation = navigate({ pathname: '/users' });
		await new Promise(resolve => setTimeout(resolve, 0));
		resolvers[2]('v2');
		await navigation;

		// The superseded invalidation flight resolves late: it is no longer the
		// owner, so its result must never reach the committed loader state.
		resolvers[1]('v1-bis');
		await invalidation;

		expect(state.routeDataState.getState().loaderState.data).toBe('v2');
	});

	// A navigation owns the screen while it is pending: its location already
	// points at the target, so `isActive` passes for an invalidate on that same
	// URL. Publishing the invalidation result would flip pending -> active
	// mid-flight and render the route before its own loader commits (visible
	// whenever the commit is padded, e.g. minLoaderDuration). The refresh must
	// still land in the cache for the next mount.
	it('does not flip a pending navigation to active when a same-target invalidate lands', async () => {
		vi.useFakeTimers();
		try {
			const localState = createMockRouterState();
			const resolvers: Array<(value: string) => void> = [];
			const localLoader = vi.fn(() => new Promise<string>(resolve => resolvers.push(resolve)));
			routerConfig.configure({
				routes: [
					createMockRouteItem({
						path: '/users',
						pattern: '/users',
						loader: localLoader,
						minLoaderDuration: 500,
					}),
				],
				maxCacheSize: 10,
			});
			const localRevalidate = createRevalidateCache(localState, syncCacheSnapshot);
			const localInvalidate = createInvalidate(
				localState,
				localRevalidate,
				syncCacheSnapshot,
				createPublishRefresh(localState.routeDataState)
			);
			const navigate = createNavigate(
				localState,
				localRevalidate,
				syncCacheSnapshot,
				createPublishRefresh(localState.routeDataState)
			);

			// The navigation starts its flight and stays pending: the loader is
			// deferred and minLoaderDuration pads the spinner for another 500ms.
			const navigation = navigate({ pathname: '/users' });
			await vi.advanceTimersByTimeAsync(0);
			expect(localState.routeDataState.getState().status).toBe('pending');
			expect(resolvers).toHaveLength(1);

			// An invalidate on the same (still pending) target arrives mid-flight.
			const invalidation = localInvalidate('/users');
			await vi.advanceTimersByTimeAsync(0);

			// Settle the navigation's own flight; invalidate then force-refetches.
			resolvers[0]('nav data');
			await vi.advanceTimersByTimeAsync(0);
			expect(resolvers).toHaveLength(2);

			// The invalidate lands well before minLoaderDuration elapses.
			resolvers[1]('inv data');
			await vi.advanceTimersByTimeAsync(0);
			await invalidation;

			// The pending navigation still owns the screen: no premature active flip.
			expect(localState.routeDataState.getState().status).toBe('pending');
			// The refreshed data is available in the cache for the next mount.
			expect(localState.loaderMap.get('/users')?.state.data).toBe('inv data');

			await vi.advanceTimersByTimeAsync(500);
			await navigation;
			expect(localState.routeDataState.getState().status).toBe('active');
			expect(localState.routeDataState.getState().loaderState.data).toBe('nav data');
		} finally {
			vi.useRealTimers();
		}
	});

	// The optimistic commit shows cached data while the navigation revalidates in the
	// background — the screen still belongs to that navigation until its own commit.
	// A same-target invalidate riding the flight must not publish mid-flight: it would
	// flip optimistic -> active before minLoaderDuration elapses and drop the padding.
	it('does not flip an optimistic navigation to active when a same-target invalidate lands', async () => {
		vi.useFakeTimers();
		try {
			const localState = createMockRouterState();
			const resolvers: Array<(value: string) => void> = [];
			const localLoader = vi.fn(() => new Promise<string>(resolve => resolvers.push(resolve)));
			routerConfig.configure({
				routes: [
					createMockRouteItem({
						path: '/users',
						pattern: '/users',
						loader: localLoader,
						optimistic: true,
						minLoaderDuration: 500,
					}),
				],
				maxCacheSize: 10,
			});
			const localRevalidate = createRevalidateCache(localState, syncCacheSnapshot);
			const localInvalidate = createInvalidate(
				localState,
				localRevalidate,
				syncCacheSnapshot,
				createPublishRefresh(localState.routeDataState)
			);
			const navigate = createNavigate(
				localState,
				localRevalidate,
				syncCacheSnapshot,
				createPublishRefresh(localState.routeDataState)
			);

			// A stale cache entry: the optimistic commit shows it while the loader
			// revalidates for real.
			localState.loaderMap.set('/users', {
				state: { data: 'stale', loaderError: null, beforeLoadError: null },
				timestamp: 0,
				staleTime: 0,
			});

			const navigation = navigate({ pathname: '/users' });
			await vi.advanceTimersByTimeAsync(0);
			expect(localState.routeDataState.getState().status).toBe('optimistic');
			expect(localState.routeDataState.getState().loaderState.data).toBe('stale');
			expect(resolvers).toHaveLength(1);

			// An invalidate on the same target rides the navigation's flight.
			const invalidation = localInvalidate('/users');
			await vi.advanceTimersByTimeAsync(0);
			expect(resolvers).toHaveLength(1);

			// The flight resolves; the invalidate then force-refetches its own entry
			// and minLoaderDuration still pads the navigation commit.
			resolvers[0]('fresh');
			await vi.advanceTimersByTimeAsync(0);
			expect(resolvers).toHaveLength(2);
			resolvers[1]('inv data');
			await vi.advanceTimersByTimeAsync(0);
			await invalidation;

			// The optimistic navigation still owns the screen: no premature active flip.
			expect(localState.routeDataState.getState().status).toBe('optimistic');

			// The gate blocked the state write, but the refresh still landed in the cache.
			expect(localState.loaderMap.get('/users')?.state.data).toBe('inv data');

			await vi.advanceTimersByTimeAsync(500);
			await navigation;
			expect(localState.routeDataState.getState().status).toBe('active');
			expect(localState.routeDataState.getState().loaderState.data).toBe('fresh');
		} finally {
			vi.useRealTimers();
		}
	});

	// A failed refresh while a navigation owns the screen must not be swallowed:
	// reporting (onBackgroundError, dev warning) and cache demotion run ungated;
	// only the loaderState/status write waits for the gate.
	it('reports and demotes the cache when a same-target invalidate fails during a pending navigation', async () => {
		vi.useFakeTimers();
		try {
			const localState = createMockRouterState();
			const resolvers: Array<(value: string) => void> = [];
			const rejects: Array<(error: Error) => void> = [];
			const localLoader = vi.fn(
				() =>
					new Promise<string>((resolve, reject) => {
						resolvers.push(resolve);
						rejects.push(reject);
					})
			);
			const onBackgroundError = vi.fn();
			const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
			routerConfig.configure({
				routes: [
					createMockRouteItem({
						path: '/users',
						pattern: '/users',
						loader: localLoader,
						minLoaderDuration: 500,
					}),
				],
				maxCacheSize: 10,
				onBackgroundError,
			});
			const localRevalidate = createRevalidateCache(localState, syncCacheSnapshot);
			const localInvalidate = createInvalidate(
				localState,
				localRevalidate,
				syncCacheSnapshot,
				createPublishRefresh(localState.routeDataState)
			);
			const navigate = createNavigate(
				localState,
				localRevalidate,
				syncCacheSnapshot,
				createPublishRefresh(localState.routeDataState)
			);

			const navigation = navigate({ pathname: '/users' });
			await vi.advanceTimersByTimeAsync(0);
			expect(localState.routeDataState.getState().status).toBe('pending');
			expect(resolvers).toHaveLength(1);

			// The invalidate rides the flight, then force-refetches — and that
			// forced flight fails while the navigation is still pending.
			const invalidation = localInvalidate('/users');
			await vi.advanceTimersByTimeAsync(0);
			resolvers[0]('nav data');
			await vi.advanceTimersByTimeAsync(0);
			expect(resolvers).toHaveLength(2);
			const refreshError = new Error('backend down');
			rejects[1](refreshError);
			await vi.advanceTimersByTimeAsync(0);
			await invalidation;

			// Ungated: telemetry saw the failure, the cache entry was demoted.
			expect(onBackgroundError).toHaveBeenCalledWith(refreshError, expect.objectContaining({ path: '/users' }));
			expect(localState.loaderMap.get('/users')?.staleTime).toBe(0);

			// Gated: the pending navigation keeps the screen; the failed refresh
			// must not flip it to error or plant its error into the loader state.
			expect(localState.routeDataState.getState().status).toBe('pending');
			expect(localState.routeDataState.getState().loaderState.loaderError ?? null).toBeNull();

			// The navigation's own commit still goes through with its own data.
			await vi.advanceTimersByTimeAsync(500);
			await navigation;
			expect(localState.routeDataState.getState().status).toBe('active');
			expect(localState.routeDataState.getState().loaderState.data).toBe('nav data');
			warn.mockRestore();
		} finally {
			vi.useRealTimers();
		}
	});
});
