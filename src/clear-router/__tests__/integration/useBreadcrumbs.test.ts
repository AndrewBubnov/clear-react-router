import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { useSyncExternalStore } from 'react';
import { act, renderHook } from '@testing-library/react';
import { createRouterInstance } from '../../creators/createRouterInstance';
import { routerConfig } from '../../config/routerConfig';
import { createMockRouteItem } from '../common';

describe('useBreadcrumbs', () => {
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

	it('returns the matched chain as concrete paths, leaf last, with labels for static segments', async () => {
		routerConfig.configure({
			routes: [
				createMockRouteItem({ path: '/products', pattern: '/products' }),
				createMockRouteItem({ path: '/products/:productId', pattern: '/products/:productId' }),
				createMockRouteItem({
					path: '/products/:productId/review/:reviewId',
					pattern: '/products/:productId/review/:reviewId',
				}),
			],
		});
		const instance = createRouterInstance(useSyncExternalStore);

		await instance.runtime.navigate({ pathname: '/products/11/review/2' });
		const { result } = renderHook(() => instance.hooks.useBreadcrumbs());
		expect(result.current).toEqual([
			{ path: '/products', label: 'products' },
			{ path: '/products/11' },
			{ path: '/products/11/review/2' },
		]);
	});

	it('skips prefixes that are not declared routes — only real graph nodes become crumbs', async () => {
		routerConfig.configure({
			routes: [
				createMockRouteItem({ path: '/products', pattern: '/products' }),
				createMockRouteItem({
					path: '/products/:productId/review/:reviewId',
					pattern: '/products/:productId/review/:reviewId',
				}),
			],
		});
		const instance = createRouterInstance(useSyncExternalStore);

		await instance.runtime.navigate({ pathname: '/products/11/review/2' });
		const { result } = renderHook(() => instance.hooks.useBreadcrumbs());
		expect(result.current).toEqual([
			{ path: '/products', label: 'products' },
			{ path: '/products/11/review/2' },
		]);
	});

	it('follows navigation reactively on the same instance', async () => {
		routerConfig.configure({
			routes: [
				createMockRouteItem({ path: '/products', pattern: '/products' }),
				createMockRouteItem({ path: '/products/:productId', pattern: '/products/:productId' }),
			],
		});
		const instance = createRouterInstance(useSyncExternalStore);
		const { result } = renderHook(() => instance.hooks.useBreadcrumbs());

		await act(async () => {
			await instance.runtime.navigate({ pathname: '/products' });
		});
		expect(result.current).toEqual([{ path: '/products', label: 'products' }]);

		await act(async () => {
			await instance.runtime.navigate({ pathname: '/products/11' });
		});
		expect(result.current).toEqual([
			{ path: '/products', label: 'products' },
			{ path: '/products/11' },
		]);
	});

	it('re-renders mounted consumers on navigation (params and breadcrumbs)', async () => {
		routerConfig.configure({
			routes: [
				createMockRouteItem({ path: '/products', pattern: '/products' }),
				createMockRouteItem({ path: '/products/:productId', pattern: '/products/:productId' }),
			],
		});
		const instance = createRouterInstance(useSyncExternalStore);

		await act(async () => {
			await instance.runtime.navigate({ pathname: '/products/11' });
		});
		const paramsView = renderHook(() => instance.hooks.useParams<{ productId: string }>());
		const crumbsView = renderHook(() => instance.hooks.useBreadcrumbs());
		expect(paramsView.result.current).toEqual({ productId: '11' });
		expect(crumbsView.result.current).toEqual([{ path: '/products', label: 'products' }, { path: '/products/11' }]);

		await act(async () => {
			await instance.runtime.navigate({ pathname: '/products/22' });
		});
		expect(paramsView.result.current).toEqual({ productId: '22' });
		expect(crumbsView.result.current).toEqual([{ path: '/products', label: 'products' }, { path: '/products/22' }]);
	});

	it('keeps the query string out of crumb paths', async () => {
		routerConfig.configure({
			routes: [createMockRouteItem({ path: '/products/:productId', pattern: '/products/:productId' })],
		});
		const instance = createRouterInstance(useSyncExternalStore);

		await instance.runtime.navigate({ pathname: '/products/11', search: '?tab=info' });
		const { result } = renderHook(() => instance.hooks.useBreadcrumbs());
		expect(result.current).toEqual([{ path: '/products/11' }]);
	});

	it('returns no crumbs for the catch-all and for the root URL', async () => {
		routerConfig.configure({
			routes: [createMockRouteItem({ path: '*', pattern: '*' })],
		});
		const instance = createRouterInstance(useSyncExternalStore);

		const { result } = renderHook(() => instance.hooks.useBreadcrumbs());

		await act(async () => {
			await instance.runtime.navigate({ pathname: '/nowhere' });
		});
		expect(result.current).toEqual([]);

		await act(async () => {
			await instance.runtime.navigate({ pathname: '/' });
		});
		expect(result.current).toEqual([]);
	});

	// A subtree catch-all is a wildcard segment, not a place: '/files/*' as a crumb
	// links nowhere and its label '*' says nothing. Crumbs name the branch up to it.
	it('skips a subtree catch-all segment and keeps the crumbs before it', async () => {
		routerConfig.configure({
			routes: [
				createMockRouteItem({ path: '/files', pattern: '/files' }),
				createMockRouteItem({ path: '/files/*', pattern: '/files/*' }),
			],
		});
		const instance = createRouterInstance(useSyncExternalStore);

		await instance.runtime.navigate({ pathname: '/files/a/b' });
		const { result } = renderHook(() => instance.hooks.useBreadcrumbs());
		expect(result.current).toEqual([{ path: '/files', label: 'files' }]);
	});
});
