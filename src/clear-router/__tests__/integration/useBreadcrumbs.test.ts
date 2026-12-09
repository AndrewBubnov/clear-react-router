import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { useSyncExternalStore } from 'react';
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
		expect(instance.hooks.useBreadcrumbs()).toEqual([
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
		expect(instance.hooks.useBreadcrumbs()).toEqual([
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

		await instance.runtime.navigate({ pathname: '/products' });
		expect(instance.hooks.useBreadcrumbs()).toEqual([{ path: '/products', label: 'products' }]);

		await instance.runtime.navigate({ pathname: '/products/11' });
		expect(instance.hooks.useBreadcrumbs()).toEqual([
			{ path: '/products', label: 'products' },
			{ path: '/products/11' },
		]);
	});

	it('keeps the query string out of crumb paths', async () => {
		routerConfig.configure({
			routes: [createMockRouteItem({ path: '/products/:productId', pattern: '/products/:productId' })],
		});
		const instance = createRouterInstance(useSyncExternalStore);

		await instance.runtime.navigate({ pathname: '/products/11', search: '?tab=info' });
		expect(instance.hooks.useBreadcrumbs()).toEqual([{ path: '/products/11' }]);
	});

	it('returns no crumbs for the catch-all and for the root URL', async () => {
		routerConfig.configure({
			routes: [createMockRouteItem({ path: '*', pattern: '*' })],
		});
		const instance = createRouterInstance(useSyncExternalStore);

		await instance.runtime.navigate({ pathname: '/nowhere' });
		expect(instance.hooks.useBreadcrumbs()).toEqual([]);

		await instance.runtime.navigate({ pathname: '/' });
		expect(instance.hooks.useBreadcrumbs()).toEqual([]);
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
		expect(instance.hooks.useBreadcrumbs()).toEqual([{ path: '/files', label: 'files' }]);
	});
});
