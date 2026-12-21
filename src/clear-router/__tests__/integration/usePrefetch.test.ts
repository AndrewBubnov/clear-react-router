import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { useSyncExternalStore } from 'react';
import { createRouterInstance } from '../../creators/createRouterInstance';
import { routerConfig } from '../../config/routerConfig';
import { createMockRouteItem } from '../common';

describe('usePrefetch', () => {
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
		routerConfig.configure({ routes: [], maxCacheSize: 10 });
		vi.spyOn(history, 'pushState').mockImplementation(() => {});
		setStartViewTransition(mockStartViewTransition);
	});

	afterEach(() => {
		vi.restoreAllMocks();
		setStartViewTransition(undefined);
	});

	it('accepts a string and warms the cache so the first navigation reuses it without running the loader', async () => {
		const loader = vi.fn().mockResolvedValue('heavy data');
		routerConfig.configure({ routes: [createMockRouteItem({ path: '/heavy', pattern: '/heavy', loader })] });
		const instance = createRouterInstance(useSyncExternalStore);

		await instance.hooks.usePrefetch()('/heavy');
		expect(loader).toHaveBeenCalledTimes(1);

		// The warmup payoff: the prefetched entry keeps the 30s grace even with the
		// route's default staleTime, so the visit right after does not refetch.
		await instance.runtime.navigate({ pathname: '/heavy' });
		expect(loader).toHaveBeenCalledTimes(1);
	});

	it('accepts a Location object', async () => {
		const loader = vi.fn().mockResolvedValue('heavy data');
		routerConfig.configure({ routes: [createMockRouteItem({ path: '/heavy', pattern: '/heavy', loader })] });
		const instance = createRouterInstance(useSyncExternalStore);

		await instance.hooks.usePrefetch()({ pathname: '/heavy' });
		expect(loader).toHaveBeenCalledTimes(1);
	});

	it('keeps the query string from a string target', async () => {
		const loader = vi.fn().mockResolvedValue('heavy data');
		routerConfig.configure({ routes: [createMockRouteItem({ path: '/heavy', pattern: '/heavy', loader })] });
		const instance = createRouterInstance(useSyncExternalStore);

		await instance.hooks.usePrefetch()('/heavy?filter=1');
		expect(loader).toHaveBeenCalledWith(
			expect.objectContaining({ location: { pathname: '/heavy', search: '?filter=1' } })
		);
	});

	it('runs guards before the loader and skips a denied route', async () => {
		const beforeLoad = vi.fn(({ redirect }) => redirect('/login'));
		const loader = vi.fn().mockResolvedValue('secret');
		routerConfig.configure({
			routes: [
				createMockRouteItem({ path: '/admin', pattern: '/admin', beforeLoad, loader }),
				createMockRouteItem({ path: '/login', pattern: '/login' }),
			],
		});
		const instance = createRouterInstance(useSyncExternalStore);

		await instance.hooks.usePrefetch()('/admin');

		expect(beforeLoad).toHaveBeenCalledTimes(1);
		expect(loader).not.toHaveBeenCalled();
	});

	it('does not prefetch the current location', async () => {
		const loader = vi.fn().mockResolvedValue('heavy data');
		routerConfig.configure({ routes: [createMockRouteItem({ path: '/heavy', pattern: '/heavy', loader })] });
		const instance = createRouterInstance(useSyncExternalStore);

		await instance.runtime.navigate({ pathname: '/heavy' });
		await instance.hooks.usePrefetch()('/heavy');

		expect(loader).toHaveBeenCalledTimes(1);
	});

	it('returns a stable function identity across calls', () => {
		const instance = createRouterInstance(useSyncExternalStore);

		expect(instance.hooks.usePrefetch()).toBe(instance.hooks.usePrefetch());
	});

	it('resolves quietly for an unknown target — prefetch is best-effort, not navigation', async () => {
		const instance = createRouterInstance(useSyncExternalStore);

		await expect(instance.hooks.usePrefetch()('/no-such-route')).resolves.toBeUndefined();
	});

	it('honors an aborted signal by skipping the flight', async () => {
		const loader = vi.fn().mockResolvedValue('heavy data');
		routerConfig.configure({ routes: [createMockRouteItem({ path: '/heavy', pattern: '/heavy', loader })] });
		const instance = createRouterInstance(useSyncExternalStore);
		const controller = new AbortController();
		controller.abort();

		await instance.hooks.usePrefetch()('/heavy', controller.signal);
		expect(loader).not.toHaveBeenCalled();
	});
});
