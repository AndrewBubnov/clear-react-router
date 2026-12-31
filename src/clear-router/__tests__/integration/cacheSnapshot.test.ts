import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createElement, useSyncExternalStore } from 'react';
import { act, render, renderHook, waitFor } from '@testing-library/react';
import { createRouterInstance } from '../../creators/createRouterInstance';
import { routerConfig } from '../../config/routerConfig';
import { createMockRouteItem } from '../common';
import { Router, useCacheSnapshot } from '../../index';

describe('cache snapshot', () => {
	beforeEach(() => {
		window.history.pushState({}, '', '/');
		vi.spyOn(history, 'pushState').mockImplementation(() => {});
		routerConfig.configure({ routes: [], maxCacheSize: 10, isAnimated: false, enableCacheSnapshot: false });
	});

	afterEach(() => {
		vi.restoreAllMocks();
	});

	it('exposes entries after navigation when enableCacheSnapshot is true', async () => {
		const route = createMockRouteItem({ loader: vi.fn().mockResolvedValue('data') });
		routerConfig.configure({ routes: [route], enableCacheSnapshot: true });
		const instance = createRouterInstance(useSyncExternalStore);
		const { result } = renderHook(() => instance.hooks.useCacheSnapshot());

		await act(async () => {
			await instance.runtime.navigate({ pathname: '/test' });
		});

		expect(result.current).toContainEqual(
			expect.objectContaining({ path: '/test', data: 'data', staleTime: 0, isCached: true, isLoading: false })
		);
	});

	it('does not resurrect loading entries in the snapshot after reset', async () => {
		// Regression: reset synced the snapshot BEFORE cancelWork() cleared
		// the flights map, so cancelled flights re-entered the snapshot as
		// isLoading:true and nothing ever synced again to remove them.
		let releaseLoader!: (value: string) => void;
		const loader = vi.fn(
			() =>
				new Promise<string>(resolve => {
					releaseLoader = resolve;
				})
		);
		const route = createMockRouteItem({ loader });
		routerConfig.configure({ routes: [route], enableCacheSnapshot: true });
		const instance = createRouterInstance(useSyncExternalStore);
		const { result } = renderHook(() => instance.hooks.useCacheSnapshot());

		const navigation = instance.runtime.navigate({ pathname: '/test' });
		await act(async () => {
			await Promise.resolve();
		});
		expect(result.current).toContainEqual(expect.objectContaining({ path: '/test', isLoading: true }));

		act(() => {
			instance.runtime.resetRouterState();
		});

		expect(result.current).toEqual([]);
		releaseLoader('late');
		await act(async () => {
			await navigation;
		});
		expect(result.current).toEqual([]);
	});

	it('shows the built-in grace on prefetched entries of ordinary routes', async () => {
		const route = createMockRouteItem({
			loader: vi.fn().mockResolvedValue('data'),
		});
		routerConfig.configure({ routes: [route], enableCacheSnapshot: true });
		const instance = createRouterInstance(useSyncExternalStore);
		const { result } = renderHook(() => instance.hooks.useCacheSnapshot());

		await act(async () => {
			await instance.runtime.prefetch({ pathname: '/test' });
		});

		// The router treats this entry as fresh for the built-in 30s grace; the
		// snapshot must agree with the resolver, not understate the window.
		expect(result.current).toContainEqual(
			expect.objectContaining({ path: '/test', staleTime: 30_000, reason: 'prefetch', isCached: true })
		);
	});

	it('shows staleTime 0 on externalCache entries', async () => {
		const route = createMockRouteItem({
			loader: vi.fn().mockResolvedValue('data'),
			externalCache: true,
		});
		routerConfig.configure({ routes: [route], enableCacheSnapshot: true });
		const instance = createRouterInstance(useSyncExternalStore);
		const { result } = renderHook(() => instance.hooks.useCacheSnapshot());

		await act(async () => {
			await instance.runtime.prefetch({ pathname: '/test' });
		});

		expect(result.current).toContainEqual(
			expect.objectContaining({ path: '/test', staleTime: 0, reason: 'prefetch', isCached: true })
		);
	});

	it('shows a canonical cache key for a trailing-slash pathname', async () => {
		const route = createMockRouteItem({ loader: vi.fn().mockResolvedValue('data') });
		routerConfig.configure({ routes: [route], enableCacheSnapshot: true });
		const instance = createRouterInstance(useSyncExternalStore);
		const { result } = renderHook(() => instance.hooks.useCacheSnapshot());

		await act(async () => {
			await instance.runtime.prefetch({ pathname: '/test/' });
		});

		expect(result.current).toContainEqual(expect.objectContaining({ path: '/test', isCached: true }));
	});

	it('distinguishes a first load from a cached entry being revalidated', async () => {
		let resolveFirst!: (value: string) => void;
		let resolveSecond!: (value: string) => void;
		const loader = vi
			.fn()
			.mockImplementationOnce(() => new Promise<string>(resolve => (resolveFirst = resolve)))
			.mockImplementationOnce(() => new Promise<string>(resolve => (resolveSecond = resolve)));
		const route = createMockRouteItem({ loader });
		routerConfig.configure({ routes: [route], enableCacheSnapshot: true });
		const instance = createRouterInstance(useSyncExternalStore);
		const { result } = renderHook(() => instance.hooks.useCacheSnapshot());

		let navigation: Promise<{ blocked: boolean }> = Promise.resolve({ blocked: false });
		act(() => {
			navigation = instance.runtime.navigate({ pathname: '/test' });
		});
		await act(async () => {
			await Promise.resolve();
		});
		expect(result.current).toContainEqual(
			expect.objectContaining({ path: '/test', data: undefined, isCached: false, isLoading: true })
		);

		await act(async () => {
			resolveFirst('first');
			await navigation;
		});
		expect(result.current).toContainEqual(
			expect.objectContaining({ path: '/test', data: 'first', isCached: true, isLoading: false })
		);

		act(() => {
			navigation = instance.runtime.navigate({ pathname: '/test' });
		});
		await act(async () => {
			await Promise.resolve();
		});
		expect(result.current).toContainEqual(
			expect.objectContaining({ path: '/test', data: 'first', isCached: true, isLoading: true })
		);

		await act(async () => {
			resolveSecond('second');
			await navigation;
		});
		expect(result.current).toContainEqual(
			expect.objectContaining({ path: '/test', data: 'second', isCached: true, isLoading: false })
		);
	});

	it('stays empty when enableCacheSnapshot is false', async () => {
		const route = createMockRouteItem({ loader: vi.fn().mockResolvedValue('data') });
		routerConfig.configure({ routes: [route], enableCacheSnapshot: false });
		const instance = createRouterInstance(useSyncExternalStore);
		const { result } = renderHook(() => instance.hooks.useCacheSnapshot());

		await act(async () => {
			await instance.runtime.navigate({ pathname: '/test' });
		});

		expect(result.current).toEqual([]);
	});

	it('clears the snapshot when enableCacheSnapshot is turned off and rebuilds it when turned on', async () => {
		const route = createMockRouteItem({ loader: vi.fn().mockResolvedValue('data') });
		routerConfig.configure({ routes: [route], enableCacheSnapshot: true });
		const instance = createRouterInstance(useSyncExternalStore);
		const { result } = renderHook(() => instance.hooks.useCacheSnapshot());

		await act(async () => {
			await instance.runtime.navigate({ pathname: '/test' });
		});
		expect(result.current).toContainEqual(expect.objectContaining({ path: '/test', data: 'data' }));

		act(() => {
			routerConfig.configure({ enableCacheSnapshot: false });
		});
		expect(result.current).toEqual([]);

		await act(async () => {
			await instance.runtime.navigate({ pathname: '/test' });
		});
		expect(result.current).toEqual([]);

		act(() => {
			routerConfig.configure({ enableCacheSnapshot: true });
		});
		expect(result.current).toContainEqual(expect.objectContaining({ path: '/test', data: 'data' }));
	});

	it('clears the snapshot when the Router enableCacheSnapshot prop is turned off', async () => {
		const loader = vi.fn().mockResolvedValue('router data');
		let snapshot: ReturnType<typeof useCacheSnapshot> = [];
		function Probe() {
			snapshot = useCacheSnapshot();
			return null;
		}
		const route = createMockRouteItem({
			path: '/',
			pattern: '/',
			loader,
			element: createElement(Probe),
		});
		routerConfig.configure({ routes: [route], enableCacheSnapshot: true });
		const view = render(createElement(Router, { routes: [route], enableCacheSnapshot: true }));

		await waitFor(() =>
			expect(snapshot).toContainEqual(expect.objectContaining({ path: '/', data: 'router data' }))
		);

		view.rerender(createElement(Router, { routes: [route], enableCacheSnapshot: false }));
		await waitFor(() => expect(snapshot).toEqual([]));

		view.rerender(createElement(Router, { routes: [route], enableCacheSnapshot: true }));
		await waitFor(() =>
			expect(snapshot).toContainEqual(expect.objectContaining({ path: '/', data: 'router data' }))
		);
	});

	it('syncs existing entries on demand', async () => {
		const route = createMockRouteItem({ loader: vi.fn().mockResolvedValue('data') });
		routerConfig.configure({ routes: [route], enableCacheSnapshot: false });
		const instance = createRouterInstance(useSyncExternalStore);
		const { result } = renderHook(() => instance.hooks.useCacheSnapshot());

		await act(async () => {
			await instance.runtime.navigate({ pathname: '/test' });
		});
		expect(result.current).toEqual([]);

		act(() => {
			routerConfig.configure({ enableCacheSnapshot: true });
			instance.runtime.syncCacheSnapshot();
		});

		expect(result.current).toContainEqual(expect.objectContaining({ path: '/test', data: 'data' }));
	});

	it('clears the GC deadline in the snapshot when returning before the timer fires', async () => {
		vi.useFakeTimers();
		try {
			const gcRoute = createMockRouteItem({
				path: '/gc',
				pattern: '/gc',
				loader: vi.fn().mockResolvedValue('gc data'),
				staleTime: Infinity,
				gcTime: 5000,
			});
			const otherRoute = createMockRouteItem({
				path: '/other',
				pattern: '/other',
				loader: vi.fn().mockResolvedValue('other data'),
			});
			routerConfig.configure({ routes: [gcRoute, otherRoute], enableCacheSnapshot: true });
			const instance = createRouterInstance(useSyncExternalStore);
			const { result } = renderHook(() => instance.hooks.useCacheSnapshot());

			await act(async () => {
				await instance.runtime.navigate({ pathname: '/gc' });
			});
			await act(async () => {
				await instance.runtime.navigate({ pathname: '/other' });
			});
			expect(result.current).toContainEqual(
				expect.objectContaining({
					path: '/gc',
					gcExpiresAt: Date.now() + 5000,
					gcDuration: 5000,
				})
			);

			await act(async () => {
				await instance.runtime.navigate({ pathname: '/gc' });
			});

			expect(result.current).toContainEqual(
				expect.objectContaining({
					path: '/gc',
					data: 'gc data',
					gcExpiresAt: undefined,
					gcDuration: undefined,
				})
			);
			expect(vi.getTimerCount()).toBe(0);
		} finally {
			vi.useRealTimers();
		}
	});
});
