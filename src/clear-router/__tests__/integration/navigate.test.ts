import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useSyncExternalStore } from 'react';
import { act, renderHook } from '@testing-library/react';
import { createRevalidateCache } from '../../runtime/revalidateCache';
import { browserHistory } from '../../utils/history';
import { createNavigate } from '../../runtime/navigate';
import { createPublishRefresh } from '../../runtime/publish';
import { createResetRouterState } from '../../runtime/resetRouterState';
import { createRouterInstance } from '../../creators/createRouterInstance';
import { create } from '../../create';
import { blockerEvaluatorRef, routerConfig } from '../../config/routerConfig';
import { createMockRouteItem, EMPTY_LOADER_STATE } from '../common';
import {
	BlockerState,
	CacheSnapshot,
	Flight,
	LoaderStateItem,
	Location,
	RouteData,
	RouterState,
	ScrollMap,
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

describe('navigate', () => {
	let state: RouterState;
	let revalidateCache: ReturnType<typeof createRevalidateCache>;
	let navigate: ReturnType<typeof createNavigate>;

	const mockStartViewTransition = (cb: () => void) => {
		cb();
		return { ready: Promise.resolve(), finished: Promise.resolve() } as unknown as ViewTransition;
	};

	// jsdom has no startViewTransition; patching the real document keeps every other DOM
	// member intact (a global `{...document}` stub degrades to an empty object).
	const setStartViewTransition = (value: Document['startViewTransition'] | undefined) => {
		if (value === undefined) Reflect.deleteProperty(document, 'startViewTransition');
		else
			Object.defineProperty(document, 'startViewTransition', {
				value,
				configurable: true,
			});
	};

	beforeEach(() => {
		state = createMockRouterState();
		routerConfig.configure({
			routes: [],
			maxCacheSize: 10,
			isAnimated: false,
		});
		vi.useFakeTimers();
		vi.spyOn(history, 'pushState').mockImplementation(() => {});
		setStartViewTransition(mockStartViewTransition);
	});

	afterEach(() => {
		vi.useRealTimers();
		setStartViewTransition(undefined);
		vi.restoreAllMocks();
	});

	it.each(['plain', 'pending', 'optimistic', 'animated', 'superseded'])(
		'restores the committed screen when history rejects a %s navigation',
		async mode => {
			const afterLoad = vi.fn();
			const target = createMockRouteItem({
				loader: mode === 'plain' ? undefined : async () => 'target',
				optimistic: mode === 'optimistic',
				afterLoad,
			});
			let release!: () => void;
			const slow = createMockRouteItem({
				path: '/slow',
				pattern: '/slow',
				loader: () => new Promise<void>(resolve => (release = resolve)),
			});
			const home = createMockRouteItem({ path: '/', pattern: '/', loader: async () => 'home' });
			routerConfig.configure({ routes: [home, slow, target], isAnimated: mode === 'animated' });
			revalidateCache = createRevalidateCache(state, syncCacheSnapshot);
			const publish = createPublishRefresh(state.routeDataState);
			navigate = createNavigate(state, revalidateCache, syncCacheSnapshot, publish);
			await navigate({ pathname: '/' });
			const origin = state.routeDataState.getState();
			if (mode === 'optimistic') await revalidateCache({ routeItem: target, location: { pathname: '/test' } });
			const pending = mode === 'superseded' ? navigate({ pathname: '/slow' }) : undefined;
			await vi.advanceTimersByTimeAsync(0);
			const replace = mode === 'pending';
			const error = new DOMException('Invalid history state', 'DataCloneError');
			vi.spyOn(state.history, replace ? 'replace' : 'push').mockImplementationOnce(() => {
				throw error;
			});
			try {
				await expect(navigate({ pathname: '/test', replace })).rejects.toBe(error);
				expect(state.routeDataState.getState()).toEqual(origin);
				expect(state.lastCommittedLocation?.pathname).toBe('/');
				expect(afterLoad).not.toHaveBeenCalled();
			} finally {
				release?.();
				await pending;
			}
		}
	);

	it('navigates to route and commits state', async () => {
		const loader = vi.fn().mockResolvedValue('route data');
		const routeItem = createMockRouteItem({ loader });
		routerConfig.configure({ routes: [routeItem] });

		revalidateCache = createRevalidateCache(state, syncCacheSnapshot);
		navigate = createNavigate(
			state,
			revalidateCache,
			syncCacheSnapshot,
			createPublishRefresh(state.routeDataState)
		);

		await navigate({ pathname: '/test' });

		expect(state.routeDataState.getState().location.pathname).toBe('/test');
		expect(state.routeDataState.getState().loaderState.data).toBe('route data');
		expect(state.routeDataState.getState().status).toBe('active');
	});

	it('catches updateCallbackDone rejections instead of leaking them unhandled', async () => {
		// The runner channel is the proof: without the catch inside commitNavigation
		// vitest reports an Unhandled Rejection for the promise below and the run fails.
		routerConfig.configure({ routes: [], isAnimated: true });
		setStartViewTransition((cb: () => void) => {
			cb();
			return {
				updateCallbackDone: Promise.reject(new Error('update callback rejected')),
				ready: Promise.resolve(),
				finished: Promise.resolve(),
			} as unknown as ViewTransition;
		});
		revalidateCache = createRevalidateCache(state, syncCacheSnapshot);
		navigate = createNavigate(
			state,
			revalidateCache,
			syncCacheSnapshot,
			createPublishRefresh(state.routeDataState)
		);

		await navigate({ pathname: '/x' });
		await Promise.resolve();

		expect(state.routeDataState.getState().location.pathname).toBe('/x');
	});

	it('derives prevLocation from the committed location when omitted', async () => {
		const routeA = createMockRouteItem({ path: '/a', pattern: '/a' });
		const routeB = createMockRouteItem({ path: '/b', pattern: '/b' });
		routerConfig.configure({ routes: [routeA, routeB] });
		revalidateCache = createRevalidateCache(state, syncCacheSnapshot);
		navigate = createNavigate(
			state,
			revalidateCache,
			syncCacheSnapshot,
			createPublishRefresh(state.routeDataState)
		);
		state.routeDataState.setState({ ...state.routeDataState.getState(), location: {} as Location });

		await navigate({ pathname: '/a', search: '?tab=1' });
		expect(state.routeDataState.getState().location.prevLocation).toBeUndefined();

		await navigate({ pathname: '/b' });
		expect(state.routeDataState.getState().location.prevLocation).toEqual({
			pathname: '/a',
			search: '?tab=1',
		});
	});

	it('keeps prevLocation on the last committed page when a pending navigation is superseded', async () => {
		const resolvers: Array<(value: string) => void> = [];
		const loader = vi.fn(() => new Promise<string>(resolve => resolvers.push(resolve)));
		const routes = [
			createMockRouteItem({ path: '/clients', pattern: '/clients' }),
			createMockRouteItem({ path: '/slow/1', pattern: '/slow/1', loader }),
			createMockRouteItem({ path: '/slow/2', pattern: '/slow/2', loader }),
		];
		routerConfig.configure({ routes });
		revalidateCache = createRevalidateCache(state, syncCacheSnapshot);
		navigate = createNavigate(
			state,
			revalidateCache,
			syncCacheSnapshot,
			createPublishRefresh(state.routeDataState)
		);

		await navigate({ pathname: '/clients' });
		const first = navigate({ pathname: '/slow/1' });
		await vi.advanceTimersByTimeAsync(0);
		expect(state.routeDataState.getState().status).toBe('pending');
		const second = navigate({ pathname: '/slow/2' });
		await vi.advanceTimersByTimeAsync(0);

		resolvers.forEach(resolve => resolve('data'));
		await Promise.all([first, second]);

		expect(state.routeDataState.getState().location.pathname).toBe('/slow/2');
		expect(state.routeDataState.getState().location.prevLocation).toEqual({
			pathname: '/clients',
			search: '',
		});
	});

	it('useNavigate keeps prevLocation on the last committed page across superseded pending navigations', async () => {
		const resolvers: Array<(value: string) => void> = [];
		const loader = vi.fn(() => new Promise<string>(resolve => resolvers.push(resolve)));
		routerConfig.configure({
			routes: [
				createMockRouteItem({ path: '/clients', pattern: '/clients' }),
				createMockRouteItem({ path: '/slow/1', pattern: '/slow/1', loader }),
				createMockRouteItem({ path: '/slow/2', pattern: '/slow/2', loader }),
			],
		});
		const instance = createRouterInstance(useSyncExternalStore);
		const { result } = renderHook(() => instance.hooks.useNavigate());

		await act(async () => {
			await result.current('/clients');
		});
		const first = result.current('/slow/1');
		await vi.advanceTimersByTimeAsync(0);
		const second = result.current('/slow/2');
		await vi.advanceTimersByTimeAsync(0);
		const third = result.current('/slow/1');
		await vi.advanceTimersByTimeAsync(0);

		resolvers.forEach(resolve => resolve('data'));
		await act(async () => {
			await Promise.all([first, second, third]);
		});

		const { location } = instance.hooks.useRouteData();
		expect(location.pathname).toBe('/slow/1');
		expect(location.prevLocation).toEqual({ pathname: '/clients', search: '' });
	});

	it.each(['guard', 'loader'])('lets a string return to the committed URL supersede a slow %s', async phase => {
		let release!: () => void;
		const slow = new Promise<void>(resolve => (release = resolve));
		const beforeLoad = vi.fn();
		routerConfig.configure({
			routes: [
				createMockRouteItem({ path: '/a', pattern: '/a', beforeLoad }),
				createMockRouteItem({
					path: '/b',
					pattern: '/b',
					beforeLoad: phase === 'guard' ? () => slow : undefined,
					loader: phase === 'loader' ? () => slow : undefined,
				}),
			],
		});
		const instance = createRouterInstance(useSyncExternalStore);
		const go = instance.hooks.useNavigate();
		await go('/a');
		await go('/a');
		expect(beforeLoad).toHaveBeenCalledOnce();
		const pending = go('/b');
		await vi.advanceTimersByTimeAsync(0);
		await go('/a');
		release();
		await pending;
		expect(instance.runtime.getRouteDataSnapshot()).toMatchObject({
			status: 'active',
			location: { pathname: '/a' },
		});
	});

	it('restarts the loader flight on a repeated string navigate to the pending target', async () => {
		// The string form compared against the published (pending) location
		// and skipped the second call entirely, while the object form (and
		// core navigate) restarted the flight — semantics depended on the
		// argument shape.
		let calls = 0;
		const resolvers: Array<(value: string) => void> = [];
		const loader = vi.fn(() => {
			calls += 1;
			const call = calls;
			return new Promise<string>(resolve => resolvers.push(() => resolve(`data-${call}`)));
		});
		routerConfig.configure({
			routes: [
				createMockRouteItem({ path: '/home', pattern: '/home' }),
				createMockRouteItem({ path: '/products', pattern: '/products', loader }),
			],
		});
		const instance = createRouterInstance(useSyncExternalStore);
		const { result } = renderHook(() => instance.hooks.useNavigate());

		await act(async () => {
			await result.current('/home');
		});
		const first = result.current('/products');
		await vi.advanceTimersByTimeAsync(0);
		expect(instance.hooks.useRouteData().status).toBe('pending');

		const second = result.current('/products');
		await vi.advanceTimersByTimeAsync(0);
		expect(loader).toHaveBeenCalledTimes(2);

		resolvers.forEach(resolve => resolve('ignored'));
		await act(async () => {
			await Promise.all([first, second]);
		});
		expect(instance.hooks.useRouteData().loaderState.data).toBe('data-2');
	});

	it('does not keep previous data when a pending navigation is superseded by the same route', async () => {
		const resolvers: Array<(value: string) => void> = [];
		const userLoader = vi.fn(
			() =>
				new Promise<string>(resolve => {
					resolvers.push(resolve);
				})
		);
		const routes = [
			createMockRouteItem({
				path: '/products',
				pattern: '/products',
				loader: vi.fn(async () => 'Products'),
			}),
			createMockRouteItem({
				path: '/users/:id',
				pattern: '/users/:id',
				loader: userLoader,
				keepPreviousData: true,
			}),
		];
		routerConfig.configure({ routes });
		revalidateCache = createRevalidateCache(state, syncCacheSnapshot);
		navigate = createNavigate(
			state,
			revalidateCache,
			syncCacheSnapshot,
			createPublishRefresh(state.routeDataState)
		);

		await navigate({ pathname: '/products' });
		expect(state.routeDataState.getState().loaderState.data).toBe('Products');

		const first = navigate({ pathname: '/users/1' });
		await vi.advanceTimersByTimeAsync(0);
		let current = state.routeDataState.getState();
		expect(current.status).toBe('pending');
		expect(current.keepsPreviousData).toBe(false);
		expect(current.loaderState.data).toBe('Products');

		const second = navigate({ pathname: '/users/2' });
		await vi.advanceTimersByTimeAsync(0);
		current = state.routeDataState.getState();
		expect(current.location.pathname).toBe('/users/2');
		expect(current.status).toBe('pending');
		// The pending screen still carries the products payload; the same-route
		// identity alone must not mark it as this route's previous data.
		expect(current.keepsPreviousData).toBe(false);

		resolvers.forEach(resolve => resolve('user data'));
		await Promise.all([first, second]);
	});

	it('keeps previous data across chained pending hops of the same committed route', async () => {
		const resolvers: Array<(value: string) => void> = [];
		const userLoader = vi
			.fn()
			.mockImplementationOnce(async () => 'user 1')
			.mockImplementation(
				() =>
					new Promise<string>(resolve => {
						resolvers.push(resolve);
					})
			);
		const routes = [
			createMockRouteItem({
				path: '/users/:id',
				pattern: '/users/:id',
				loader: userLoader,
				keepPreviousData: true,
			}),
		];
		routerConfig.configure({ routes });
		revalidateCache = createRevalidateCache(state, syncCacheSnapshot);
		navigate = createNavigate(
			state,
			revalidateCache,
			syncCacheSnapshot,
			createPublishRefresh(state.routeDataState)
		);

		await navigate({ pathname: '/users/1' });
		expect(state.routeDataState.getState().status).toBe('active');
		expect(state.routeDataState.getState().loaderState.data).toBe('user 1');

		const second = navigate({ pathname: '/users/2' });
		await vi.advanceTimersByTimeAsync(0);
		let current = state.routeDataState.getState();
		expect(current.status).toBe('pending');
		expect(current.keepsPreviousData).toBe(true);
		expect(current.loaderState.data).toBe('user 1');

		const third = navigate({ pathname: '/users/3' });
		await vi.advanceTimersByTimeAsync(0);
		current = state.routeDataState.getState();
		expect(current.location.pathname).toBe('/users/3');
		expect(current.status).toBe('pending');
		// Chained from a hop that legitimately kept this route's committed data.
		expect(current.keepsPreviousData).toBe(true);
		expect(current.loaderState.data).toBe('user 1');

		resolvers.forEach(resolve => resolve('later user'));
		await Promise.all([second, third]);
	});

	it('commits the retry attempt result when the first loader attempt fails', async () => {
		const loader = vi.fn((args: { attempt: number }) =>
			args.attempt === 1 ? Promise.reject(new Error('flaky')) : Promise.resolve('retry data')
		);
		const routeItem = createMockRouteItem({
			path: '/retry',
			pattern: '/retry',
			loader,
			retry: { count: 1, delay: 0 },
		});
		routerConfig.configure({ routes: [routeItem] });

		revalidateCache = createRevalidateCache(state, syncCacheSnapshot);
		navigate = createNavigate(
			state,
			revalidateCache,
			syncCacheSnapshot,
			createPublishRefresh(state.routeDataState)
		);

		await navigate({ pathname: '/retry' });

		expect(state.routeDataState.getState().loaderState.data).toBe('retry data');
		expect(state.routeDataState.getState().status).toBe('active');
	});

	it('warns in dev when no route matches', async () => {
		const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
		revalidateCache = createRevalidateCache(state, syncCacheSnapshot);
		navigate = createNavigate(
			state,
			revalidateCache,
			syncCacheSnapshot,
			createPublishRefresh(state.routeDataState)
		);

		await navigate({ pathname: '/missing/page' });

		expect(warn).toHaveBeenCalledWith(expect.stringContaining('No route matched'));
	});

	it('does not warn when a catch-all route matches', async () => {
		const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
		routerConfig.configure({ routes: [createMockRouteItem({ path: '*', pattern: '/*' })] });
		revalidateCache = createRevalidateCache(state, syncCacheSnapshot);
		navigate = createNavigate(
			state,
			revalidateCache,
			syncCacheSnapshot,
			createPublishRefresh(state.routeDataState)
		);

		await navigate({ pathname: '/missing/page' });

		expect(warn).not.toHaveBeenCalled();
	});

	it('sets pending status while loader is running', async () => {
		let resolveLoader!: (value: string) => void;
		const loader = vi.fn(
			() =>
				new Promise<string>(r => {
					resolveLoader = r;
				})
		);
		const routeItem = createMockRouteItem({ loader });
		routerConfig.configure({ routes: [routeItem] });

		revalidateCache = createRevalidateCache(state, syncCacheSnapshot);
		navigate = createNavigate(
			state,
			revalidateCache,
			syncCacheSnapshot,
			createPublishRefresh(state.routeDataState)
		);

		const navPromise = navigate({ pathname: '/test' });

		await vi.advanceTimersByTimeAsync(0);
		expect(state.routeDataState.getState().status).toBe('pending');

		resolveLoader('data');
		await navPromise;
		expect(state.routeDataState.getState().status).toBe('active');
	});

	it('skips navigation when blocked', async () => {
		const loader = vi.fn().mockResolvedValue('data');
		const routeItem = createMockRouteItem({ loader });
		routerConfig.configure({ routes: [routeItem] });

		revalidateCache = createRevalidateCache(state, syncCacheSnapshot);
		navigate = createNavigate(
			state,
			revalidateCache,
			syncCacheSnapshot,
			createPublishRefresh(state.routeDataState)
		);

		state.blockerState.setState('charged');
		await navigate({ pathname: '/test' });

		expect(state.blockerState.getState()).toBe('blocked');
		expect(state.routeDataState.getState().status).toBe('idle');
	});

	it('keeps the first target when navigation is attempted again while blocked', async () => {
		const loader = vi.fn().mockResolvedValue('data');
		const routeItem = createMockRouteItem({ loader });
		routerConfig.configure({ routes: [routeItem] });

		revalidateCache = createRevalidateCache(state, syncCacheSnapshot);
		navigate = createNavigate(
			state,
			revalidateCache,
			syncCacheSnapshot,
			createPublishRefresh(state.routeDataState)
		);

		state.blockerState.setState('charged');
		await navigate({ pathname: '/test' });
		expect(state.blockedTargetState.getState()?.pathname).toBe('/test');

		await navigate({ pathname: '/other' });

		expect(state.blockerState.getState()).toBe('blocked');
		expect(state.blockedTargetState.getState()?.pathname).toBe('/test');
		expect(state.routeDataState.getState().location.pathname).toBe('/');
		expect(state.routeDataState.getState().status).toBe('idle');
	});

	it('runs beforeLoad', async () => {
		const beforeLoad = vi.fn();
		const loader = vi.fn().mockResolvedValue('data');
		const routeItem = createMockRouteItem({ loader, beforeLoad });
		routerConfig.configure({ routes: [routeItem] });

		revalidateCache = createRevalidateCache(state, syncCacheSnapshot);
		navigate = createNavigate(
			state,
			revalidateCache,
			syncCacheSnapshot,
			createPublishRefresh(state.routeDataState)
		);

		await navigate({ pathname: '/test' });

		expect(beforeLoad).toHaveBeenCalled();
	});

	it('handles beforeLoad error', async () => {
		const beforeLoadError = new Error('auth failed');
		const beforeLoad = vi.fn().mockRejectedValue(beforeLoadError);
		const loader = vi.fn().mockResolvedValue('data');
		const routeItem = createMockRouteItem({ loader, beforeLoad });
		routerConfig.configure({ routes: [routeItem] });

		revalidateCache = createRevalidateCache(state, syncCacheSnapshot);
		navigate = createNavigate(
			state,
			revalidateCache,
			syncCacheSnapshot,
			createPublishRefresh(state.routeDataState)
		);

		await navigate({ pathname: '/test' });

		expect(state.routeDataState.getState().loaderState.beforeLoadError).toBe(beforeLoadError);
		expect(state.routeDataState.getState().status).toBe('error');
		expect(state.routeDataState.getState().routeItem).toBe(routeItem);
		expect(state.routeDataState.getState().location.pathname).toBe('/test');
	});

	it('treats a falsy beforeLoad rejection as a denial, not a pass', async () => {
		// Promise.reject() with no reason: the thrown value is undefined.
		// Normalized to an Error at the guard boundary — otherwise the
		// truthiness check reads it as success and the loader runs.
		const beforeLoad = vi.fn().mockRejectedValue(undefined);
		const loader = vi.fn().mockResolvedValue('data');
		const routeItem = createMockRouteItem({ loader, beforeLoad });
		routerConfig.configure({ routes: [routeItem] });

		revalidateCache = createRevalidateCache(state, syncCacheSnapshot);
		navigate = createNavigate(
			state,
			revalidateCache,
			syncCacheSnapshot,
			createPublishRefresh(state.routeDataState)
		);

		await navigate({ pathname: '/test' });

		expect(loader).not.toHaveBeenCalled();
		const routeData = state.routeDataState.getState();
		expect(routeData.status).toBe('error');
		expect(routeData.loaderState.beforeLoadError).toBeInstanceOf(Error);
	});

	it('treats a falsy loader rejection as a loader error', async () => {
		const loader = vi.fn().mockRejectedValue(false);
		const routeItem = createMockRouteItem({ loader });
		routerConfig.configure({ routes: [routeItem] });

		revalidateCache = createRevalidateCache(state, syncCacheSnapshot);
		navigate = createNavigate(
			state,
			revalidateCache,
			syncCacheSnapshot,
			createPublishRefresh(state.routeDataState)
		);

		await navigate({ pathname: '/test' });

		const routeData = state.routeDataState.getState();
		expect(routeData.status).toBe('error');
		expect(routeData.loaderState.loaderError).toBeInstanceOf(Error);
		expect(routeData.loaderState.loaderError?.message).toBe('false');
	});

	it('shows error state of the target route when leaving an active page', async () => {
		const beforeLoadError = new Error('auth failed');
		const routeA = createMockRouteItem({ path: '/a', pattern: '/a' });
		const routeB = createMockRouteItem({
			path: '/b',
			pattern: '/b',
			beforeLoad: vi.fn().mockRejectedValue(beforeLoadError),
		});
		routerConfig.configure({ routes: [routeA, routeB] });

		revalidateCache = createRevalidateCache(state, syncCacheSnapshot);
		navigate = createNavigate(
			state,
			revalidateCache,
			syncCacheSnapshot,
			createPublishRefresh(state.routeDataState)
		);

		await navigate({ pathname: '/a' });
		expect(state.routeDataState.getState().status).toBe('active');

		await navigate({ pathname: '/b' });

		const routeData = state.routeDataState.getState();
		expect(routeData.status).toBe('error');
		expect(routeData.routeItem).toBe(routeB);
		expect(routeData.location.pathname).toBe('/b');
		expect(state.routeDataState.getState().loaderState.beforeLoadError).toBe(beforeLoadError);
		expect(history.pushState).toHaveBeenCalledWith(null, '', '/b');
	});

	it('runs defaultBeforeLoad', async () => {
		const defaultBeforeLoad = vi.fn();
		const loader = vi.fn().mockResolvedValue('data');
		const routeItem = createMockRouteItem({ loader });
		routerConfig.configure({ routes: [routeItem], defaultBeforeLoad });

		revalidateCache = createRevalidateCache(state, syncCacheSnapshot);
		navigate = createNavigate(
			state,
			revalidateCache,
			syncCacheSnapshot,
			createPublishRefresh(state.routeDataState)
		);

		await navigate({ pathname: '/test' });

		expect(defaultBeforeLoad).toHaveBeenCalled();
	});

	it('handles loader error', async () => {
		const loaderError = new Error('server error');
		const loader = vi.fn().mockRejectedValue(loaderError);
		const routeItem = createMockRouteItem({ loader });
		routerConfig.configure({ routes: [routeItem] });

		revalidateCache = createRevalidateCache(state, syncCacheSnapshot);
		navigate = createNavigate(
			state,
			revalidateCache,
			syncCacheSnapshot,
			createPublishRefresh(state.routeDataState)
		);

		await navigate({ pathname: '/test' });

		expect(state.routeDataState.getState().loaderState.loaderError).toBe(loaderError);
		expect(state.routeDataState.getState().status).toBe('error');
	});

	it('skips stale loader when cache is fresh', async () => {
		const loader = vi.fn().mockResolvedValue('data');
		const routeItem = createMockRouteItem({ loader, staleTime: 10000 });
		routerConfig.configure({ routes: [routeItem] });

		revalidateCache = createRevalidateCache(state, syncCacheSnapshot);
		navigate = createNavigate(
			state,
			revalidateCache,
			syncCacheSnapshot,
			createPublishRefresh(state.routeDataState)
		);

		await navigate({ pathname: '/test' });
		const firstCallCount = loader.mock.calls.length;

		await navigate({ pathname: '/test' });

		expect(loader).toHaveBeenCalledTimes(firstCallCount);
	});

	it('restarts a cancelled loader when navigating to the same URL again', async () => {
		const loader = vi
			.fn()
			.mockImplementationOnce(
				({ signal }: { signal: AbortSignal }) =>
					new Promise<string>((_resolve, reject) => {
						signal.addEventListener('abort', () => reject(new DOMException('Aborted', 'AbortError')));
					})
			)
			.mockResolvedValueOnce('fresh data');
		const routeItem = createMockRouteItem({ loader });
		routerConfig.configure({ routes: [routeItem] });

		revalidateCache = createRevalidateCache(state, syncCacheSnapshot);
		navigate = createNavigate(
			state,
			revalidateCache,
			syncCacheSnapshot,
			createPublishRefresh(state.routeDataState)
		);

		const firstNavigation = navigate({ pathname: '/test' });
		await vi.advanceTimersByTimeAsync(0);
		const secondNavigation = navigate({ pathname: '/test' });
		await Promise.all([firstNavigation, secondNavigation]);

		expect(state.routeDataState.getState().loaderState.data).toBe('fresh data');
		expect(loader).toHaveBeenCalledTimes(2);
	});

	it('aborts previous navigation', async () => {
		let resolveFirst!: (value: string) => void;
		const loader = vi
			.fn()
			.mockImplementationOnce(
				() =>
					new Promise<string>(r => {
						resolveFirst = r;
					})
			)
			.mockResolvedValueOnce('second');
		const routeItem = createMockRouteItem({ loader });
		routerConfig.configure({ routes: [routeItem] });

		revalidateCache = createRevalidateCache(state, syncCacheSnapshot);
		navigate = createNavigate(
			state,
			revalidateCache,
			syncCacheSnapshot,
			createPublishRefresh(state.routeDataState)
		);

		const p1 = navigate({ pathname: '/test' });
		await vi.advanceTimersByTimeAsync(0);

		const p2 = navigate({ pathname: '/other' });
		resolveFirst('stale');
		await p1;
		await p2;

		expect(state.routeDataState.getState().location.pathname).toBe('/other');
	});

	it('navigates with search params', async () => {
		const loader = vi.fn().mockResolvedValue('data');
		const routeItem = createMockRouteItem({ loader });
		routerConfig.configure({ routes: [routeItem] });

		revalidateCache = createRevalidateCache(state, syncCacheSnapshot);
		navigate = createNavigate(
			state,
			revalidateCache,
			syncCacheSnapshot,
			createPublishRefresh(state.routeDataState)
		);

		await navigate({ pathname: '/test', search: '?foo=bar' });

		expect(state.routeDataState.getState().location.search).toBe('?foo=bar');
		expect(state.loaderMap.has('/test?foo=bar')).toBe(true);
	});

	it('calls afterLoad asynchronously', async () => {
		const afterLoad = vi.fn();
		const loader = vi.fn().mockResolvedValue('data');
		const routeItem = createMockRouteItem({ loader, afterLoad });
		routerConfig.configure({ routes: [routeItem] });

		revalidateCache = createRevalidateCache(state, syncCacheSnapshot);
		navigate = createNavigate(
			state,
			revalidateCache,
			syncCacheSnapshot,
			createPublishRefresh(state.routeDataState)
		);

		await navigate({ pathname: '/test' });

		expect(afterLoad).toHaveBeenCalled();
	});

	it('runs defaultAfterLoad and logs errors when route afterLoad fails', async () => {
		const routeError = new Error('route afterLoad failed');
		const defaultError = new Error('default afterLoad failed');
		const afterLoad = vi.fn().mockRejectedValue(routeError);
		const defaultAfterLoad = vi.fn().mockRejectedValue(defaultError);
		const consoleError = vi.spyOn(console, 'error').mockImplementation(() => {});
		const routeItem = createMockRouteItem({ afterLoad });
		routerConfig.configure({ routes: [routeItem], defaultAfterLoad });

		revalidateCache = createRevalidateCache(state, syncCacheSnapshot);
		navigate = createNavigate(
			state,
			revalidateCache,
			syncCacheSnapshot,
			createPublishRefresh(state.routeDataState)
		);

		await expect(navigate({ pathname: '/test' })).resolves.toEqual({ blocked: false });

		expect(afterLoad).toHaveBeenCalledOnce();
		expect(defaultAfterLoad).toHaveBeenCalledOnce();
		expect(consoleError).toHaveBeenCalledWith('[clear-router] Route afterLoad failed:', routeError);
		expect(consoleError).toHaveBeenCalledWith('[clear-router] Default afterLoad failed:', defaultError);
	});

	it('defaultAfterLoad is called', async () => {
		const defaultAfterLoad = vi.fn();
		const loader = vi.fn().mockResolvedValue('data');
		const routeItem = createMockRouteItem({ loader });
		routerConfig.configure({ routes: [routeItem], defaultAfterLoad });

		revalidateCache = createRevalidateCache(state, syncCacheSnapshot);
		navigate = createNavigate(
			state,
			revalidateCache,
			syncCacheSnapshot,
			createPublishRefresh(state.routeDataState)
		);

		await navigate({ pathname: '/test' });

		expect(defaultAfterLoad).toHaveBeenCalled();
	});

	it('skips afterLoad when the loader fails', async () => {
		const loadError = new Error('load failed');
		const afterLoad = vi.fn();
		const defaultAfterLoad = vi.fn();
		const loader = vi.fn().mockRejectedValue(loadError);
		const routeItem = createMockRouteItem({ loader, afterLoad });
		routerConfig.configure({ routes: [routeItem], defaultAfterLoad });

		revalidateCache = createRevalidateCache(state, syncCacheSnapshot);
		navigate = createNavigate(
			state,
			revalidateCache,
			syncCacheSnapshot,
			createPublishRefresh(state.routeDataState)
		);

		await navigate({ pathname: '/test' });

		expect(state.routeDataState.getState().status).toBe('error');
		expect(afterLoad).not.toHaveBeenCalled();
		expect(defaultAfterLoad).not.toHaveBeenCalled();
	});

	it('skips afterLoad when beforeLoad fails', async () => {
		const guardError = new Error('guard failed');
		const afterLoad = vi.fn();
		const defaultAfterLoad = vi.fn();
		const beforeLoad = vi.fn().mockRejectedValue(guardError);
		const routeItem = createMockRouteItem({ beforeLoad, afterLoad });
		routerConfig.configure({ routes: [routeItem], defaultAfterLoad });

		revalidateCache = createRevalidateCache(state, syncCacheSnapshot);
		navigate = createNavigate(
			state,
			revalidateCache,
			syncCacheSnapshot,
			createPublishRefresh(state.routeDataState)
		);

		await navigate({ pathname: '/test' });

		expect(state.routeDataState.getState().status).toBe('error');
		expect(afterLoad).not.toHaveBeenCalled();
		expect(defaultAfterLoad).not.toHaveBeenCalled();
	});

	it('redirect in beforeLoad triggers new navigation', async () => {
		const targetLoader = vi.fn().mockResolvedValue('redirect target data');
		const targetRoute = createMockRouteItem({
			path: '/target',
			pattern: '/target',
			loader: targetLoader,
		});
		const sourceRoute = createMockRouteItem({
			path: '/source',
			pattern: '/source',
			loader: vi.fn().mockResolvedValue('source data'),
			beforeLoad: async ({ redirect }: { redirect: (loc: Location | string) => Promise<void> }) => {
				await redirect('/target');
			},
		});
		routerConfig.configure({ routes: [targetRoute, sourceRoute] });

		revalidateCache = createRevalidateCache(state, syncCacheSnapshot);
		navigate = createNavigate(
			state,
			revalidateCache,
			syncCacheSnapshot,
			createPublishRefresh(state.routeDataState)
		);

		await navigate({ pathname: '/source' });

		expect(state.routeDataState.getState().location.pathname).toBe('/target');
	});

	it('restores the committed page when a blocked redirect supersedes a pending loader', async () => {
		let release!: () => void;
		const slow = new Promise<void>(resolve => (release = resolve));
		routerConfig.configure({
			routes: [
				createMockRouteItem({ path: '/home', pattern: '/home' }),
				createMockRouteItem({ path: '/slow', pattern: '/slow', loader: () => slow }),
				createMockRouteItem({
					path: '/vault',
					pattern: '/vault',
					beforeLoad: ({ redirect }) => redirect('/login'),
				}),
			],
		});
		const instance = createRouterInstance(useSyncExternalStore);
		const go = instance.hooks.useNavigate();
		await go('/home');
		const pending = go('/slow');
		await vi.advanceTimersByTimeAsync(0);
		expect(instance.runtime.getRouteDataSnapshot().status).toBe('pending');
		blockerEvaluatorRef.current = target => target.pathname === '/login';
		try {
			await go('/vault');
		} finally {
			blockerEvaluatorRef.current = null;
			release();
			await pending;
		}
		expect(instance.runtime.getRouteDataSnapshot()).toMatchObject({
			status: 'active',
			location: { pathname: '/home' },
		});
	});

	it('does not run the loader when the guard redirect target is blocked', async () => {
		// The redirect itself being blocked must still stop the originating
		// navigation: the call to redirect() ends this guard chain regardless
		// of the nested navigation's outcome. Previously the aborted nested
		// navigate never bumped the sequence, so /vault loaded as a pass.
		const vaultLoader = vi.fn().mockResolvedValue('private data');
		const vaultRoute = createMockRouteItem({
			path: '/vault',
			pattern: '/vault',
			loader: vaultLoader,
			beforeLoad: async ({ redirect }: { redirect: (loc: Location | string) => Promise<void> }) => {
				await redirect('/login');
			},
		});
		const loginRoute = createMockRouteItem({ path: '/login', pattern: '/login' });
		const homeRoute = createMockRouteItem({ path: '/home', pattern: '/home' });
		routerConfig.configure({ routes: [homeRoute, vaultRoute, loginRoute] });

		revalidateCache = createRevalidateCache(state, syncCacheSnapshot);
		navigate = createNavigate(
			state,
			revalidateCache,
			syncCacheSnapshot,
			createPublishRefresh(state.routeDataState)
		);

		await navigate({ pathname: '/home' });
		// Destination-aware owner: blocks only /login (registered the way
		// useBlocker does), so the outer /vault attempt passes checkBlocked
		// and only the guard's redirect is refused.
		blockerEvaluatorRef.current = nextLocation => nextLocation.pathname === '/login';
		try {
			await navigate({ pathname: '/vault' });
		} finally {
			blockerEvaluatorRef.current = null;
		}

		expect(vaultLoader).not.toHaveBeenCalled();
		expect(state.routeDataState.getState().location.pathname).toBe('/home');
		expect(state.routeDataState.getState().status).toBe('active');
	});

	it('does not let a superseded guard redirect', async () => {
		let resolveGuard!: () => void;
		const adminLoader = vi.fn().mockResolvedValue('admin data');
		const adminRoute = createMockRouteItem({
			path: '/admin',
			pattern: '/admin',
			loader: adminLoader,
			beforeLoad: async ({ redirect }: { redirect: (loc: Location | string) => Promise<void> }) => {
				await new Promise<void>(resolve => {
					resolveGuard = resolve;
				});
				await redirect('/login');
			},
		});
		const productsRoute = createMockRouteItem({ path: '/products', pattern: '/products' });
		const loginRoute = createMockRouteItem({ path: '/login', pattern: '/login' });
		routerConfig.configure({ routes: [adminRoute, productsRoute, loginRoute], defaultBeforeLoad: undefined });

		revalidateCache = createRevalidateCache(state, syncCacheSnapshot);
		navigate = createNavigate(
			state,
			revalidateCache,
			syncCacheSnapshot,
			createPublishRefresh(state.routeDataState)
		);

		const stale = navigate({ pathname: '/admin' });
		await vi.advanceTimersByTimeAsync(0);
		expect(typeof resolveGuard).toBe('function');
		await navigate({ pathname: '/products' });
		expect(state.routeDataState.getState().location.pathname).toBe('/products');

		resolveGuard();
		await stale;

		expect(state.routeDataState.getState().location.pathname).toBe('/products');
		expect(state.routeDataState.getState().status).toBe('active');
		expect(adminLoader).not.toHaveBeenCalled();
	});

	it('does not run the route guard after a superseded default guard', async () => {
		let resolveDefault!: () => void;
		const routeGuard = vi.fn();
		const adminRoute = createMockRouteItem({
			path: '/admin',
			pattern: '/admin',
			beforeLoad: routeGuard,
		});
		const productsRoute = createMockRouteItem({ path: '/products', pattern: '/products' });
		const loginRoute = createMockRouteItem({ path: '/login', pattern: '/login' });
		routerConfig.configure({
			routes: [adminRoute, productsRoute, loginRoute],
			defaultBeforeLoad: async ({
				location,
				redirect,
			}: {
				location: Location;
				redirect: (loc: Location | string) => Promise<void>;
			}) => {
				if (location.pathname !== '/admin') return;
				await new Promise<void>(resolve => {
					resolveDefault = resolve;
				});
				await redirect('/login');
			},
		});

		revalidateCache = createRevalidateCache(state, syncCacheSnapshot);
		navigate = createNavigate(
			state,
			revalidateCache,
			syncCacheSnapshot,
			createPublishRefresh(state.routeDataState)
		);

		try {
			const stale = navigate({ pathname: '/admin' });
			expect(typeof resolveDefault).toBe('function');
			await navigate({ pathname: '/products' });
			expect(state.routeDataState.getState().location.pathname).toBe('/products');

			resolveDefault();
			await stale;

			expect(routeGuard).not.toHaveBeenCalled();
			expect(state.routeDataState.getState().location.pathname).toBe('/products');
		} finally {
			routerConfig.defaultBeforeLoad = undefined;
		}
	});

	it('ignores setContext from a superseded guard', async () => {
		let resolveGuard!: () => void;
		const adminRoute = createMockRouteItem({
			path: '/admin',
			pattern: '/admin',
			beforeLoad: async ({ setContext }) => {
				await new Promise<void>(resolve => {
					resolveGuard = resolve;
				});
				setContext({ test: 'old' });
			},
		});
		const productsRoute = createMockRouteItem({ path: '/products', pattern: '/products' });
		routerConfig.configure({ routes: [adminRoute, productsRoute], defaultBeforeLoad: undefined });

		revalidateCache = createRevalidateCache(state, syncCacheSnapshot);
		navigate = createNavigate(
			state,
			revalidateCache,
			syncCacheSnapshot,
			createPublishRefresh(state.routeDataState)
		);

		const stale = navigate({ pathname: '/admin' });
		await vi.advanceTimersByTimeAsync(0);
		expect(typeof resolveGuard).toBe('function');
		await navigate({ pathname: '/products' });
		state.contextState.setState({ test: 'new' });

		resolveGuard();
		await stale;

		expect(state.contextState.getState()).toEqual({ test: 'new' });
	});

	it('sets GC timeout on previous route when navigating away', async () => {
		const loader = vi.fn().mockResolvedValue('data');
		const gcRoute = createMockRouteItem({ path: '/gc', pattern: '/gc', loader, gcTime: 5000 });
		const otherRoute = createMockRouteItem({ path: '/other', pattern: '/other', loader });
		routerConfig.configure({ routes: [gcRoute, otherRoute] });

		revalidateCache = createRevalidateCache(state, syncCacheSnapshot);
		navigate = createNavigate(
			state,
			revalidateCache,
			syncCacheSnapshot,
			createPublishRefresh(state.routeDataState)
		);

		await navigate({ pathname: '/gc' });
		expect(state.loaderMap.has('/gc')).toBe(true);

		await navigate({ pathname: '/other' });

		expect(state.loaderMap.has('/gc')).toBe(true);
		vi.advanceTimersByTime(5000);
		expect(state.loaderMap.has('/gc')).toBe(false);
	});

	it('arms the previous route GC only after the navigation commits', async () => {
		let resolveSlow!: (value: string) => void;
		const slowLoader = vi.fn(
			() =>
				new Promise<string>(resolve => {
					resolveSlow = resolve;
				})
		);
		const gcRoute = createMockRouteItem({ path: '/gc', pattern: '/gc', loader: vi.fn(), gcTime: 5000 });
		const slowRoute = createMockRouteItem({ path: '/slow', pattern: '/slow', loader: slowLoader });
		routerConfig.configure({ routes: [gcRoute, slowRoute] });

		revalidateCache = createRevalidateCache(state, syncCacheSnapshot);
		navigate = createNavigate(
			state,
			revalidateCache,
			syncCacheSnapshot,
			createPublishRefresh(state.routeDataState)
		);

		await navigate({ pathname: '/gc' });
		expect(state.loaderMap.get('/gc')?.gcTimeout).toBeUndefined();

		const pending = navigate({ pathname: '/slow' });
		await vi.advanceTimersByTimeAsync(0);
		expect(slowLoader).toHaveBeenCalledTimes(1);
		// Still displayed while the target loader is in flight: its cache entry
		// must not be collecting yet.
		expect(state.loaderMap.get('/gc')?.gcTimeout).toBeUndefined();

		resolveSlow('slow data');
		await pending;

		expect(state.loaderMap.get('/gc')?.gcTimeout).toBeDefined();
	});

	it('does not arm GC when a navigation is cancelled before committing', async () => {
		let resolveSlow!: (value: string) => void;
		const slowLoader = vi.fn(
			() =>
				new Promise<string>(resolve => {
					resolveSlow = resolve;
				})
		);
		const gcRoute = createMockRouteItem({ path: '/gc', pattern: '/gc', loader: vi.fn(), gcTime: 5000 });
		const slowRoute = createMockRouteItem({ path: '/slow', pattern: '/slow', loader: slowLoader });
		routerConfig.configure({ routes: [gcRoute, slowRoute] });

		revalidateCache = createRevalidateCache(state, syncCacheSnapshot);
		navigate = createNavigate(
			state,
			revalidateCache,
			syncCacheSnapshot,
			createPublishRefresh(state.routeDataState)
		);

		await navigate({ pathname: '/gc' });
		const pending = navigate({ pathname: '/slow' });
		await vi.advanceTimersByTimeAsync(0);
		navigate.cancelInFlight();
		resolveSlow('late data');
		await pending;

		expect(state.loaderMap.get('/gc')?.gcTimeout).toBeUndefined();
		expect(vi.getTimerCount()).toBe(0);
	});

	it('trims all excess LRU entries on the next write after lowering maxCacheSize', async () => {
		const routeItem = createMockRouteItem({ loader: async () => 'data' });
		const refresh = createRevalidateCache(state, syncCacheSnapshot);
		const warm = (pathname: string) => refresh({ routeItem, location: { pathname }, reason: 'prefetch' });
		for (const path of ['/', '/a', '/b', '/c']) await warm(path);
		routerConfig.configure({ maxCacheSize: 3 });
		await warm('/d');
		expect([...state.loaderMap.keys()]).toEqual(['/', '/c', '/d']);
	});

	it('tracks GC and scroll only for the committed page across interrupted loads', async () => {
		let release!: () => void;
		const slow = new Promise<void>(resolve => (release = resolve));
		routerConfig.configure({
			routes: [
				createMockRouteItem({ path: '/a', pattern: '/a', loader: async () => 'a', gcTime: 5000 }),
				createMockRouteItem({ path: '/b', pattern: '/b', loader: () => slow }),
				createMockRouteItem({ path: '/c', pattern: '/c' }),
			],
		});
		revalidateCache = createRevalidateCache(state, syncCacheSnapshot);
		navigate = createNavigate(
			state,
			revalidateCache,
			syncCacheSnapshot,
			createPublishRefresh(state.routeDataState)
		);

		await navigate({ pathname: '/a' });
		const pending = navigate({ pathname: '/b' });
		await vi.advanceTimersByTimeAsync(0);
		expect(state.routeDataState.getState().status).toBe('pending');
		expect(state.loaderMap.get('/a')?.gcTimeout).toBeUndefined();
		await navigate({ pathname: '/c' });
		release();
		await pending;
		expect(state.loaderMap.get('/a')?.gcTimeout).toBeDefined();
		expect(state.scrollMapState.getState()['/a']).toBeDefined();
		expect(state.scrollMapState.getState()['/b']).toBeUndefined();
		await vi.advanceTimersByTimeAsync(5000);
		expect(state.loaderMap.has('/a')).toBe(false);
	});

	it('a stale GC timer does not delete a re-created entry', async () => {
		const loaderA = vi.fn().mockResolvedValue('a');
		const loaderB = vi.fn().mockResolvedValue('b');
		routerConfig.configure({
			routes: [
				createMockRouteItem({ path: '/a', pattern: '/a', loader: loaderA, gcTime: 5000 }),
				createMockRouteItem({ path: '/b', pattern: '/b', loader: loaderB }),
			],
			maxCacheSize: 1,
		});
		revalidateCache = createRevalidateCache(state, syncCacheSnapshot);
		navigate = createNavigate(
			state,
			revalidateCache,
			syncCacheSnapshot,
			createPublishRefresh(state.routeDataState)
		);

		await navigate({ pathname: '/a' });
		await navigate({ pathname: '/b' });

		// /a is evicted by maxCacheSize while its GC timer is still armed.
		expect(state.loaderMap.has('/a')).toBe(false);

		await navigate({ pathname: '/a' });
		expect(state.loaderMap.has('/a')).toBe(true);

		vi.advanceTimersByTime(5000);
		// The old timer must not delete the fresh entry stored under the same path.
		expect(state.loaderMap.has('/a')).toBe(true);
	});

	it('clears pending gc timeouts on reset', async () => {
		const loader = vi.fn().mockResolvedValue('data');
		const gcRoute = createMockRouteItem({ path: '/gc', pattern: '/gc', loader, gcTime: 5000 });
		const otherRoute = createMockRouteItem({ path: '/other', pattern: '/other', loader });
		routerConfig.configure({ routes: [gcRoute, otherRoute] });
		revalidateCache = createRevalidateCache(state, syncCacheSnapshot);
		navigate = createNavigate(
			state,
			revalidateCache,
			syncCacheSnapshot,
			createPublishRefresh(state.routeDataState)
		);

		await navigate({ pathname: '/gc' });
		await navigate({ pathname: '/other' });
		expect(state.loaderMap.get('/gc')?.gcTimeout).toBeDefined();
		expect(vi.getTimerCount()).toBe(1);

		const reset = createResetRouterState(state, syncCacheSnapshot, navigate.cancelInFlight);
		reset();

		expect(state.loaderMap.size).toBe(0);
		expect(vi.getTimerCount()).toBe(0);
	});

	it('a navigation rides an abortable prefetch flight and falls back when it is aborted', async () => {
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

		// A third party kills the prefetch mid-ride; the navigation observes the
		// discarded flight and commits from its own fallback flight instead.
		controller.abort();
		resolvers[0]('late');
		await Promise.resolve();
		await Promise.resolve();
		await Promise.resolve();
		await Promise.resolve();
		resolvers[1]('own');

		expect(await prefetch).toBeNull();
		await navigation;
		expect(state.loaderMap.get('/test')?.state.data).toBe('own');
	});

	it('keeps separate cache entries across same-name parameter orderings', async () => {
		const loader = vi.fn().mockResolvedValue('data');
		routerConfig.configure({
			routes: [createMockRouteItem({ path: '/items', pattern: '/items', loader, staleTime: 10_000 })],
			maxCacheSize: 10,
		});
		revalidateCache = createRevalidateCache(state, syncCacheSnapshot);
		navigate = createNavigate(
			state,
			revalidateCache,
			syncCacheSnapshot,
			createPublishRefresh(state.routeDataState)
		);

		await navigate({ pathname: '/items', search: '?tag=a&tag=b' });
		await navigate({ pathname: '/items', search: '?tag=b&tag=a' });

		expect(loader).toHaveBeenCalledTimes(2);
		expect(state.loaderMap.size).toBe(2);
	});

	it('redirects by string with a query', async () => {
		const loginLoader = vi.fn().mockResolvedValue('login data');
		routerConfig.configure({
			routes: [
				createMockRouteItem({ path: '/login', pattern: '/login', loader: loginLoader }),
				createMockRouteItem({
					path: '/secret',
					pattern: '/secret',
					loader: vi.fn(),
					beforeLoad: ({ redirect }) => redirect('/login?next=/x'),
				}),
			],
			maxCacheSize: 10,
		});
		revalidateCache = createRevalidateCache(state, syncCacheSnapshot);
		navigate = createNavigate(
			state,
			revalidateCache,
			syncCacheSnapshot,
			createPublishRefresh(state.routeDataState)
		);

		await navigate({ pathname: '/secret' });

		expect(state.routeDataState.getState().location.pathname).toBe('/login');
		expect(state.routeDataState.getState().location.search).toBe('?next=/x');
	});

	it('reuses one cache entry across trailing-slash forms', async () => {
		const loader = vi.fn().mockResolvedValue('data');
		routerConfig.configure({
			routes: [createMockRouteItem({ path: '/users', pattern: '/users', loader, staleTime: 10_000 })],
			maxCacheSize: 10,
		});
		revalidateCache = createRevalidateCache(state, syncCacheSnapshot);
		navigate = createNavigate(
			state,
			revalidateCache,
			syncCacheSnapshot,
			createPublishRefresh(state.routeDataState)
		);

		await navigate({ pathname: '/users' });
		await navigate({ pathname: '/users/' });

		expect(loader).toHaveBeenCalledTimes(1);
		expect(state.loaderMap.size).toBe(1);
	});

	it('reuses one cache entry across search-parameter orderings', async () => {
		const loader = vi.fn().mockResolvedValue('data');
		routerConfig.configure({
			routes: [createMockRouteItem({ path: '/items', pattern: '/items', loader, staleTime: 10_000 })],
			maxCacheSize: 10,
		});
		revalidateCache = createRevalidateCache(state, syncCacheSnapshot);
		navigate = createNavigate(
			state,
			revalidateCache,
			syncCacheSnapshot,
			createPublishRefresh(state.routeDataState)
		);

		await navigate({ pathname: '/items', search: '?b=2&a=1' });
		await navigate({ pathname: '/items', search: '?a=1&b=2' });

		expect(loader).toHaveBeenCalledTimes(1);
		expect(state.loaderMap.size).toBe(1);
	});

	it('route without loader just commits state', async () => {
		const routeItem = createMockRouteItem({ loader: undefined });
		routerConfig.configure({ routes: [routeItem] });

		revalidateCache = createRevalidateCache(state, syncCacheSnapshot);
		navigate = createNavigate(
			state,
			revalidateCache,
			syncCacheSnapshot,
			createPublishRefresh(state.routeDataState)
		);

		await navigate({ pathname: '/test' });

		expect(state.routeDataState.getState().location.pathname).toBe('/test');
		expect(state.routeDataState.getState().status).toBe('active');
	});

	it('minLoaderDuration delays response', async () => {
		const loader = vi.fn().mockResolvedValue('fast data');
		const routeItem = createMockRouteItem({ loader, minLoaderDuration: 500 });
		routerConfig.configure({ routes: [routeItem] });

		revalidateCache = createRevalidateCache(state, syncCacheSnapshot);
		navigate = createNavigate(
			state,
			revalidateCache,
			syncCacheSnapshot,
			createPublishRefresh(state.routeDataState)
		);

		const navPromise = navigate({ pathname: '/test' });

		await vi.advanceTimersByTimeAsync(500);
		await navPromise;

		expect(state.routeDataState.getState().loaderState.data).toBe('fast data');
	});

	it('settles a superseded navigation without waiting for minLoaderDuration', async () => {
		const loader = vi.fn().mockResolvedValue('slow data');
		const slowRoute = createMockRouteItem({
			path: '/slow',
			pattern: '/slow',
			loader,
			minLoaderDuration: 5000,
		});
		const tasksRoute = createMockRouteItem({ path: '/tasks', pattern: '/tasks' });
		routerConfig.configure({ routes: [slowRoute, tasksRoute] });

		revalidateCache = createRevalidateCache(state, syncCacheSnapshot);
		navigate = createNavigate(
			state,
			revalidateCache,
			syncCacheSnapshot,
			createPublishRefresh(state.routeDataState)
		);

		const firstSettled = vi.fn();
		const first = navigate({ pathname: '/slow' }).then(firstSettled);
		await vi.advanceTimersByTimeAsync(0);
		expect(vi.getTimerCount()).toBe(1);

		await navigate({ pathname: '/tasks' });
		await vi.advanceTimersByTimeAsync(0);

		expect(firstSettled).toHaveBeenCalledTimes(1);
		expect(vi.getTimerCount()).toBe(0);
		await first;
	});

	it('does not apply minLoaderDuration when cache is fresh', async () => {
		const loader = vi.fn().mockResolvedValue('fresh');
		const routeItem = createMockRouteItem({ loader, staleTime: 10000 });
		routerConfig.configure({ routes: [routeItem] });

		revalidateCache = createRevalidateCache(state, syncCacheSnapshot);
		navigate = createNavigate(
			state,
			revalidateCache,
			syncCacheSnapshot,
			createPublishRefresh(state.routeDataState)
		);

		await navigate({ pathname: '/test' });
		expect(loader).toHaveBeenCalledOnce();

		loader.mockClear();

		await navigate({ pathname: '/test' });
		expect(loader).not.toHaveBeenCalled();
		expect(state.routeDataState.getState().loaderState.data).toBe('fresh');
	}, 10000);

	it('waits for the animated commit before resolving and running afterLoad', async () => {
		const transitionCallbacks: (() => void)[] = [];
		setStartViewTransition((cb: () => void) => {
			transitionCallbacks.push(cb);
			return { ready: Promise.resolve(), finished: Promise.resolve() } as unknown as ViewTransition;
		});
		const afterLoad = vi.fn();
		const loader = vi.fn().mockResolvedValue('animated data');
		const routeItem = createMockRouteItem({ loader, afterLoad });
		routerConfig.configure({ routes: [routeItem], isAnimated: true });

		revalidateCache = createRevalidateCache(state, syncCacheSnapshot);
		navigate = createNavigate(
			state,
			revalidateCache,
			syncCacheSnapshot,
			createPublishRefresh(state.routeDataState)
		);

		let resolved = false;
		const navigation = navigate({ pathname: '/test' }).then(() => {
			resolved = true;
		});
		await vi.advanceTimersByTimeAsync(0);

		expect(transitionCallbacks.length).toBeGreaterThan(0);
		expect(resolved).toBe(false);
		expect(afterLoad).not.toHaveBeenCalled();
		expect(state.routeDataState.getState().location.pathname).toBe('/');

		transitionCallbacks.at(-1)?.();
		await navigation;
		expect(resolved).toBe(true);
		expect(state.routeDataState.getState().location.pathname).toBe('/test');
		expect(afterLoad).toHaveBeenCalledOnce();
	});

	it('ignores a superseded animated commit when transitions flush out of order', async () => {
		const transitionCallbacks: (() => void)[] = [];
		setStartViewTransition((cb: () => void) => {
			transitionCallbacks.push(cb);
			return { ready: Promise.resolve(), finished: Promise.resolve() } as unknown as ViewTransition;
		});
		const afterA = vi.fn();
		const afterB = vi.fn();
		routerConfig.configure({
			routes: [
				createMockRouteItem({ path: '/a', pattern: '/a', afterLoad: afterA }),
				createMockRouteItem({ path: '/b', pattern: '/b', afterLoad: afterB }),
			],
			isAnimated: true,
		});

		revalidateCache = createRevalidateCache(state, syncCacheSnapshot);
		navigate = createNavigate(
			state,
			revalidateCache,
			syncCacheSnapshot,
			createPublishRefresh(state.routeDataState)
		);

		const first = navigate({ pathname: '/a' });
		await vi.advanceTimersByTimeAsync(0);
		expect(transitionCallbacks).toHaveLength(1);
		const second = navigate({ pathname: '/b' });
		await vi.advanceTimersByTimeAsync(0);
		expect(transitionCallbacks).toHaveLength(2);

		transitionCallbacks[1]();
		await second;
		expect(state.routeDataState.getState().location.pathname).toBe('/b');
		expect(afterB).toHaveBeenCalledOnce();

		transitionCallbacks[0]();
		await first;
		expect(state.routeDataState.getState().location.pathname).toBe('/b');
		expect(afterA).not.toHaveBeenCalled();
		expect(afterB).toHaveBeenCalledOnce();
	});

	it('runs afterLoad and arms GC when a skipped transition invokes its update late', async () => {
		const afterLoad = vi.fn();
		const a = createMockRouteItem({ path: '/a', pattern: '/a', loader: async () => 'a', gcTime: 5000 });
		const b = createMockRouteItem({ path: '/b', pattern: '/b', afterLoad });
		routerConfig.configure({ routes: [a, b] });
		revalidateCache = createRevalidateCache(state, syncCacheSnapshot);
		const publish = createPublishRefresh(state.routeDataState);
		navigate = createNavigate(state, revalidateCache, syncCacheSnapshot, publish);
		await navigate({ pathname: '/a' });

		let update!: () => void;
		setStartViewTransition((cb: () => void) => {
			const updateCallbackDone = new Promise<void>(resolve => {
				update = () => {
					cb();
					resolve();
				};
			});
			return {
				ready: Promise.reject(new Error('skipped')),
				updateCallbackDone,
				finished: updateCallbackDone,
			} as unknown as ViewTransition;
		});
		routerConfig.configure({ isAnimated: true });
		const visit = navigate({ pathname: '/b' });
		await vi.advanceTimersByTimeAsync(0);
		update();
		await visit;
		expect(state.routeDataState.getState().location.pathname).toBe('/b');
		expect(afterLoad).toHaveBeenCalledOnce();
		expect(state.loaderMap.get('/a')?.gcTimeout).toBeDefined();
	});

	it('settles without post-commit work if the transition fails before invoking the update', async () => {
		setStartViewTransition(
			() =>
				({
					ready: Promise.reject(new Error('AbortError')),
					finished: Promise.reject(new Error('AbortError')),
				}) as unknown as ViewTransition
		);
		const afterLoad = vi.fn();
		const loader = vi.fn().mockResolvedValue('animated data');
		const routeItem = createMockRouteItem({ loader, afterLoad });
		routerConfig.configure({ routes: [routeItem], isAnimated: true });

		revalidateCache = createRevalidateCache(state, syncCacheSnapshot);
		navigate = createNavigate(
			state,
			revalidateCache,
			syncCacheSnapshot,
			createPublishRefresh(state.routeDataState)
		);

		await navigate({ pathname: '/test' });

		expect(state.routeDataState.getState().location.pathname).toBe('/');
		expect(afterLoad).not.toHaveBeenCalled();
	});

	it('pairs optimistic route and loader commits inside a single view transition', async () => {
		// Regression: commitOptimisticState used to set loaderState synchronously while the route
		// change went through a deferred view transition. With animation enabled the new loader
		// data (object) landed while the old route (string page) still rendered — React crashed
		// on `<p>{data}</p>`. Both updates must share one transition callback.
		let transitionCb: (() => void) | null = null;
		setStartViewTransition((cb: () => void) => {
			transitionCb = cb;
			return { ready: Promise.resolve(), finished: Promise.resolve() } as unknown as ViewTransition;
		});
		const flushTransition = () => {
			transitionCb?.();
			transitionCb = null;
		};

		let resolveRevalidation!: (value: { value: number }) => void;
		const optimisticLoader = vi
			.fn()
			.mockResolvedValueOnce({ value: 1 })
			.mockImplementationOnce(
				() =>
					new Promise<{ value: number }>(resolve => {
						resolveRevalidation = resolve;
					})
			);
		const slowLoader = vi.fn().mockResolvedValue('slow payload');
		const slowRoute = createMockRouteItem({ path: '/slow', pattern: '/slow', loader: slowLoader });
		const optimisticRoute = createMockRouteItem({
			path: '/fast',
			pattern: '/fast',
			loader: optimisticLoader,
			staleTime: 100,
			optimistic: true,
		});
		routerConfig.configure({ routes: [slowRoute, optimisticRoute], isAnimated: true });

		revalidateCache = createRevalidateCache(state, syncCacheSnapshot);
		navigate = createNavigate(
			state,
			revalidateCache,
			syncCacheSnapshot,
			createPublishRefresh(state.routeDataState)
		);

		const fast = navigate({ pathname: '/fast' });
		await vi.advanceTimersByTimeAsync(0);
		flushTransition();
		await fast;
		const slow = navigate({ pathname: '/slow' });
		await vi.advanceTimersByTimeAsync(0);
		flushTransition();
		await slow;
		expect(state.routeDataState.getState().location.pathname).toBe('/slow');
		expect(state.routeDataState.getState().loaderState.data).toBe('slow payload');

		vi.advanceTimersByTime(200);
		const revisit = navigate({ pathname: '/fast' });
		await vi.advanceTimersByTimeAsync(0);
		// The view transition is still deferred: the old route must still see its own data.
		expect(state.routeDataState.getState().location.pathname).toBe('/slow');
		expect(state.routeDataState.getState().loaderState.data).toBe('slow payload');

		flushTransition();
		expect(state.routeDataState.getState().status).toBe('optimistic');
		expect(state.routeDataState.getState().loaderState.data).toEqual({ value: 1 });

		resolveRevalidation({ value: 2 });
		await vi.advanceTimersByTimeAsync(0);
		flushTransition();
		await revisit;
		expect(state.routeDataState.getState().status).toBe('active');
		expect(state.routeDataState.getState().loaderState.data).toEqual({ value: 2 });
	});

	it('commits navigation synchronously when startViewTransition throws', async () => {
		// commitNavigation's catch branch: unsupported/broken API must not drop the commit.
		setStartViewTransition(() => {
			throw new Error('startViewTransition is not supported');
		});
		const loader = vi.fn().mockResolvedValue('fallback data');
		const routeItem = createMockRouteItem({ loader });
		routerConfig.configure({ routes: [routeItem], isAnimated: true });

		revalidateCache = createRevalidateCache(state, syncCacheSnapshot);
		navigate = createNavigate(
			state,
			revalidateCache,
			syncCacheSnapshot,
			createPublishRefresh(state.routeDataState)
		);

		await navigate({ pathname: '/test' });

		expect(state.routeDataState.getState().status).toBe('active');
		expect(state.routeDataState.getState().loaderState.data).toBe('fallback data');
		expect(state.routeDataState.getState().location.pathname).toBe('/test');
	});

	it('rewrites the current history entry with replace: true instead of pushing', async () => {
		const routeA = createMockRouteItem({ path: '/a', pattern: '/a' });
		const routeB = createMockRouteItem({ path: '/b', pattern: '/b' });
		routerConfig.configure({ routes: [routeA, routeB] });
		const instance = createRouterInstance(useSyncExternalStore);

		await instance.runtime.navigate({ pathname: '/a' });
		const pushSpy = vi.spyOn(history, 'pushState');
		const replaceSpy = vi.spyOn(history, 'replaceState');
		pushSpy.mockClear();
		replaceSpy.mockClear();

		await instance.runtime.navigate({ pathname: '/b', replace: true });

		expect(window.location.pathname).toBe('/b');
		expect(replaceSpy).toHaveBeenCalledWith(null, '', '/b');
		expect(pushSpy).not.toHaveBeenCalled();
		replaceSpy.mockRestore();
	});

	describe('polling', () => {
		it.each(['push', 'replace', 'blocked redirect'])(
			'resumes one polling interval after rollback (%s)',
			async mode => {
				const loader = vi.fn().mockResolvedValueOnce('initial').mockResolvedValue('fresh');
				const page = createMockRouteItem({ loader, pollingInterval: 1000 });
				const target = createMockRouteItem({
					path: '/target',
					pattern: '/target',
					loader: async () => 'target',
					beforeLoad: ({ redirect }) => {
						if (mode === 'blocked redirect') return redirect('/login');
					},
				});
				const other = createMockRouteItem({ path: '/other', pattern: '/other' });
				routerConfig.configure({ routes: [page, target, other] });
				revalidateCache = createRevalidateCache(state, syncCacheSnapshot);
				navigate = createNavigate(
					state,
					revalidateCache,
					syncCacheSnapshot,
					createPublishRefresh(state.routeDataState)
				);

				await navigate({ pathname: '/test', search: '?tab=live', state: { id: 1 } });
				if (mode === 'blocked redirect') {
					blockerEvaluatorRef.current = next => next.pathname === '/login';
					try {
						await navigate({ pathname: '/target' });
						expect(state.blockerState.getState()).toBe('blocked');
					} finally {
						blockerEvaluatorRef.current = null;
					}
				} else {
					const error = new DOMException('Invalid history state', 'DataCloneError');
					vi.spyOn(state.history, mode === 'replace' ? 'replace' : 'push').mockImplementationOnce(() => {
						throw error;
					});
					await expect(navigate({ pathname: '/target', replace: mode === 'replace' })).rejects.toBe(error);
				}

				expect(state.routeDataState.getState().status).toBe('active');
				expect(loader).toHaveBeenCalledOnce();
				await vi.advanceTimersByTimeAsync(1000);
				expect(loader).toHaveBeenCalledTimes(2);
				expect(loader).toHaveBeenLastCalledWith(
					expect.objectContaining({
						location: expect.objectContaining({ pathname: '/test', search: '?tab=live', state: { id: 1 } }),
					})
				);
				expect(state.routeDataState.getState().loaderState.data).toBe('fresh');
				await vi.advanceTimersByTimeAsync(1000);
				expect(loader).toHaveBeenCalledTimes(3);
				if (mode === 'blocked redirect') state.blockerState.setState('unblocked');
				await navigate({ pathname: '/other' });
				await vi.advanceTimersByTimeAsync(2000);
				expect(loader).toHaveBeenCalledTimes(3);
			}
		);

		it('updates loader data on every polling tick while the route is active', async () => {
			const loader = vi.fn().mockResolvedValueOnce('v1').mockResolvedValue('v2');
			const routeItem = createMockRouteItem({ loader, pollingInterval: 1000, staleTime: 500 });
			routerConfig.configure({ routes: [routeItem] });

			revalidateCache = createRevalidateCache(state, syncCacheSnapshot);
			navigate = createNavigate(
				state,
				revalidateCache,
				syncCacheSnapshot,
				createPublishRefresh(state.routeDataState)
			);

			await navigate({ pathname: '/test' });
			expect(state.routeDataState.getState().loaderState.data).toBe('v1');
			expect(loader).toHaveBeenCalledTimes(1);

			await vi.advanceTimersByTimeAsync(1000);
			expect(loader).toHaveBeenCalledTimes(2);
			expect(state.routeDataState.getState().loaderState.data).toBe('v2');
		});

		it('keeps displayed data when a polling tick fails', async () => {
			const loadError = new Error('tick failed');
			const onBackgroundError = vi.fn();
			const loader = vi.fn().mockResolvedValueOnce('v1').mockRejectedValue(loadError);
			const routeItem = createMockRouteItem({ loader, pollingInterval: 1000, staleTime: 500 });
			routerConfig.configure({ routes: [routeItem], maxCacheSize: 10, onBackgroundError });

			revalidateCache = createRevalidateCache(state, syncCacheSnapshot);
			navigate = createNavigate(
				state,
				revalidateCache,
				syncCacheSnapshot,
				createPublishRefresh(state.routeDataState)
			);

			await navigate({ pathname: '/test' });
			expect(state.routeDataState.getState().loaderState.data).toBe('v1');

			await vi.advanceTimersByTimeAsync(1000);

			expect(loader).toHaveBeenCalledTimes(2);
			expect(state.routeDataState.getState().loaderState.data).toBe('v1');
			expect(state.routeDataState.getState().loaderState.loaderError).toBe(loadError);
			expect(state.routeDataState.getState().status).toBe('active');
			expect(onBackgroundError).toHaveBeenCalledWith(loadError, expect.objectContaining({ path: '/test' }));
			expect(state.loaderMap.get('/test')?.staleTime).toBe(0);
			routerConfig.configure({ onBackgroundError: undefined });
		});

		it('recovers from a failed first load when a polling tick succeeds', async () => {
			const loadError = new Error('first load failed');
			const loader = vi.fn().mockRejectedValueOnce(loadError).mockResolvedValue('recovered');
			const routeItem = createMockRouteItem({ loader, pollingInterval: 1000, staleTime: 500 });
			routerConfig.configure({ routes: [routeItem] });

			revalidateCache = createRevalidateCache(state, syncCacheSnapshot);
			navigate = createNavigate(
				state,
				revalidateCache,
				syncCacheSnapshot,
				createPublishRefresh(state.routeDataState)
			);

			await navigate({ pathname: '/test' });
			expect(state.routeDataState.getState().status).toBe('error');
			expect(state.routeDataState.getState().loaderState.loaderError).toBe(loadError);
			expect(loader).toHaveBeenCalledTimes(1);

			await vi.advanceTimersByTimeAsync(1000);

			expect(loader).toHaveBeenCalledTimes(2);
			expect(state.routeDataState.getState().loaderState.data).toBe('recovered');
			expect(state.routeDataState.getState().loaderState.loaderError).toBeNull();
			expect(state.routeDataState.getState().status).toBe('active');
		});

		it('refetches on every polling tick even with an always-fresh cache', async () => {
			// Regression (playground Live page): polling ticks kept returning the cached value
			// when the cache was fresh. Polling is an explicit refetch signal and must bypass freshness.
			const loader = vi.fn().mockResolvedValueOnce('v1').mockResolvedValue('v2');
			const routeItem = createMockRouteItem({ loader, pollingInterval: 1000, staleTime: Infinity });
			routerConfig.configure({ routes: [routeItem] });

			revalidateCache = createRevalidateCache(state, syncCacheSnapshot);
			navigate = createNavigate(
				state,
				revalidateCache,
				syncCacheSnapshot,
				createPublishRefresh(state.routeDataState)
			);

			await navigate({ pathname: '/test' });
			expect(state.routeDataState.getState().loaderState.data).toBe('v1');
			expect(loader).toHaveBeenCalledTimes(1);

			await vi.advanceTimersByTimeAsync(1000);
			expect(loader).toHaveBeenCalledTimes(2);
			expect(state.routeDataState.getState().loaderState.data).toBe('v2');
		});

		it('stops polling after leaving the route', async () => {
			const loader = vi.fn().mockResolvedValue('v1');
			const routeItem = createMockRouteItem({ loader, pollingInterval: 1000, staleTime: 500 });
			const plainItem = createMockRouteItem({ path: '/other', pattern: '/other' });
			routerConfig.configure({ routes: [routeItem, plainItem] });

			revalidateCache = createRevalidateCache(state, syncCacheSnapshot);
			navigate = createNavigate(
				state,
				revalidateCache,
				syncCacheSnapshot,
				createPublishRefresh(state.routeDataState)
			);

			await navigate({ pathname: '/test' });
			expect(loader).toHaveBeenCalledTimes(1);

			await navigate({ pathname: '/other' });
			await vi.advanceTimersByTimeAsync(5000);
			expect(loader).toHaveBeenCalledTimes(1);
		});
	});
});

describe('useAction', () => {
	beforeEach(() => {
		routerConfig.configure({
			routes: [],
			maxCacheSize: 10,
			isAnimated: false,
		});
		vi.spyOn(history, 'pushState').mockImplementation(() => {});
	});

	afterEach(() => {
		vi.restoreAllMocks();
	});

	it('calls the current route action after navigation', async () => {
		const actionA = vi.fn(async () => 'saved-a');
		const actionB = vi.fn(async () => 'saved-b');
		const routeA = createMockRouteItem({
			path: '/a',
			pattern: '/a',
			actions: () => ({ save: actionA }),
		});
		const routeB = createMockRouteItem({
			path: '/b',
			pattern: '/b',
			actions: () => ({ save: actionB }),
		});
		routerConfig.configure({ routes: [routeA, routeB] });
		const instance = createRouterInstance(useSyncExternalStore);

		await instance.runtime.navigate({ pathname: '/a' });
		const { result } = renderHook(() => instance.hooks.useAction('save'));
		await instance.runtime.navigate({ pathname: '/b' });

		let submitResult: unknown;
		await act(async () => {
			submitResult = await result.current({ title: 'hello' });
		});

		expect(actionB).toHaveBeenCalledWith({ title: 'hello' });
		expect(actionA).not.toHaveBeenCalled();
		expect(submitResult).toEqual({ data: 'saved-b', error: null });
	});

	it('returns error instead of crashing render when action is missing', async () => {
		const route = createMockRouteItem({
			path: '/a',
			pattern: '/a',
			actions: () => ({}),
		});
		routerConfig.configure({ routes: [route] });
		const instance = createRouterInstance(useSyncExternalStore);

		await instance.runtime.navigate({ pathname: '/a' });

		let submit!: (input: Record<string, unknown>) => Promise<{ data: unknown; error: Error | null }>;
		expect(() => {
			const { result } = renderHook(() => instance.hooks.useAction('missing'));
			submit = result.current;
		}).not.toThrow();

		let submitResult: { data: unknown; error: unknown } | undefined;
		await act(async () => {
			submitResult = await submit({});
		});

		expect(submitResult?.data).toBeNull();
		expect(submitResult?.error).toBeInstanceOf(Error);
	});

	it('allows action context writes after navigation but ignores them after reset', async () => {
		let release!: () => void;
		const login = createMockRouteItem({
			path: '/login',
			pattern: '/login',
			actions: ({ setContext }) => ({
				save: async () => {
					await new Promise<void>(resolve => (release = resolve));
					setContext(prev => ({ ...prev, signedIn: true }));
				},
			}),
		});
		routerConfig.configure({ routes: [login, createMockRouteItem({ path: '/', pattern: '/' })] });
		const instance = createRouterInstance(useSyncExternalStore);
		const save = instance.hooks.useAction('save');
		const { result } = renderHook(() => instance.hooks.useContextState());
		await instance.runtime.navigate({ pathname: '/login' });
		const first = save({});
		await instance.runtime.navigate({ pathname: '/' });
		await act(async () => {
			release();
			await first;
		});
		expect(result.current[0].signedIn).toBe(true);

		await instance.runtime.navigate({ pathname: '/login' });
		const second = save({});
		await act(async () => {
			instance.runtime.resetRouterState();
			release();
			await second;
		});
		expect(result.current[0].signedIn).toBeUndefined();
	});

	it('invalidates the route where the action started after navigating away mid-flight', async () => {
		let resolveAction!: (value: string) => void;
		const action = vi.fn(
			() =>
				new Promise<string>(resolve => {
					resolveAction = resolve;
				})
		);
		const loaderA = vi.fn().mockResolvedValueOnce('a1').mockResolvedValueOnce('a2');
		const loaderB = vi.fn(async () => 'b1');
		const routeA = createMockRouteItem({
			path: '/a',
			pattern: '/a',
			loader: loaderA,
			actions: () => ({ save: action }),
		});
		const routeB = createMockRouteItem({ path: '/b', pattern: '/b', loader: loaderB });
		routerConfig.configure({ routes: [routeA, routeB] });
		const instance = createRouterInstance(useSyncExternalStore);

		await instance.runtime.navigate({ pathname: '/a', search: '?tab=1' });
		const { result } = renderHook(() => instance.hooks.useAction('save'));

		let submitPromise!: Promise<unknown>;
		await act(async () => {
			submitPromise = result.current({});
		});
		await instance.runtime.navigate({ pathname: '/b' });

		await act(async () => {
			resolveAction('saved');
			await submitPromise;
		});

		expect(loaderA).toHaveBeenCalledTimes(2);
		expect(loaderB).toHaveBeenCalledTimes(1);
	});

	it('rejects a throwing onSuccess without reporting a failed action', async () => {
		const save = vi.fn(async () => 'saved');
		const loader = vi.fn(async () => 'data');
		const onError = vi.fn();
		const error = new Error('analytics failed');
		const onSuccess = vi.fn(() => {
			throw error;
		});
		routerConfig.configure({ routes: [createMockRouteItem({ loader, actions: () => ({ save }) })] });
		const instance = createRouterInstance(useSyncExternalStore);
		await instance.runtime.navigate({ pathname: '/test' });
		const { result } = renderHook(() => instance.hooks.useAction('save', { onSuccess, onError }));
		await expect(result.current({})).rejects.toBe(error);
		expect(save).toHaveBeenCalledOnce();
		expect(loader).toHaveBeenCalledTimes(2);
		expect(onSuccess).toHaveBeenCalledWith('saved');
		expect(onError).not.toHaveBeenCalled();
	});

	it('invalidates current route and calls onSuccess after submit', async () => {
		const loader = vi.fn(async () => 'v1');
		const action = vi.fn(async () => 'saved');
		const onSuccess = vi.fn();
		const route = createMockRouteItem({
			path: '/a',
			pattern: '/a',
			loader,
			actions: () => ({ save: action }),
		});
		routerConfig.configure({ routes: [route] });
		const instance = createRouterInstance(useSyncExternalStore);

		await instance.runtime.navigate({ pathname: '/a' });
		expect(loader).toHaveBeenCalledTimes(1);

		const { result } = renderHook(() => instance.hooks.useAction('save', { onSuccess }));

		let submitResult: unknown;
		await act(async () => {
			submitResult = await result.current({});
		});

		expect(submitResult).toEqual({ data: 'saved', error: null });
		expect(onSuccess).toHaveBeenCalledWith('saved');
		expect(loader).toHaveBeenCalledTimes(2);
	});
});

describe('useNavigate path params', () => {
	beforeEach(() => {
		routerConfig.configure({
			routes: [],
			maxCacheSize: 10,
			isAnimated: false,
		});
		vi.spyOn(history, 'pushState').mockImplementation(() => {});
	});

	afterEach(() => {
		vi.restoreAllMocks();
	});

	it('returns a stable navigate identity across renders', () => {
		const instance = createRouterInstance(useSyncExternalStore);
		const { result, rerender } = renderHook(() => instance.hooks.useNavigate());
		const first = result.current;

		rerender();

		expect(result.current).toBe(first);
	});

	it('navigates by path template and params', async () => {
		const loader = vi.fn(async () => 'user data');
		const routeItem = createMockRouteItem({ path: '/user/:id', pattern: '/user/:id', loader });
		routerConfig.configure({ routes: [routeItem] });
		const instance = createRouterInstance(useSyncExternalStore);

		const { result: navigateResult } = renderHook(() => instance.hooks.useNavigate());
		await act(async () => {
			await navigateResult.current({ path: '/user/:id', params: { id: '7' } });
		});

		const { result: locationResult } = renderHook(() =>
			instance.hooks.useRouteDataSelector(state => state.location.pathname)
		);
		expect(locationResult.current).toBe('/user/7');
		const { result: paramsResult } = renderHook(() => instance.hooks.useParams<{ id: string }>());
		expect(paramsResult.current).toEqual({ id: '7' });
		expect(history.pushState).toHaveBeenCalledWith(null, '', '/user/7');
	});
});
