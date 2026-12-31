import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import {
	getParams,
	comparePaths,
	formatSearchObject,
	parseWindowLocation,
	isMobile,
	isDev,
	resolveDefaultMaxCacheSize,
	toCacheKey,
	sleep,
	getPartialLoaderArgs,
	interpolatePath,
	isVerticalScroll,
	updateScrollMap,
	isParamSegment,
	matchPathPattern,
	toError,
} from '../../utils/utils';
import { findRoute } from '../../utils/findRoute';
import { routerConfig } from '../../config/routerConfig';
import { create } from '../../create';
import { createMockRouteItem, TestElement, EMPTY_LOADER_STATE } from '../common';
import { Location, RouteItem, RouteData, ScrollMap } from '../../types';

describe('utils', () => {
	describe('findRoute', () => {
		afterEach(() => routerConfig.configure({ routes: [] }));

		it('scopes a nested catch-all to its own subtree', () => {
			const nested = createMockRouteItem({ path: '*', pattern: '/playground/*' });
			const about = createMockRouteItem({ path: '/about', pattern: '/about' });
			routerConfig.configure({ routes: [nested, about] });

			// Under its parent it matches, including deeper paths...
			expect(findRoute('/playground', true)).toBe(nested);
			expect(findRoute('/playground/deep/page', true)).toBe(nested);
			// ...but it must not leak outside that subtree.
			expect(findRoute('/other', true)).toBe(undefined);
			expect(findRoute('/about', true)).toBe(about);
		});

		it('lets a specific route win over a nested catch-all', () => {
			const nested = createMockRouteItem({ path: '*', pattern: '/playground/*' });
			const index = createMockRouteItem({ path: '', pattern: '/playground' });
			routerConfig.configure({ routes: [nested, index] });

			expect(findRoute('/playground', true)).toBe(index);
		});

		it('keeps a top-level catch-all global', () => {
			const notFound = createMockRouteItem({ path: '*', pattern: '/*' });
			routerConfig.configure({ routes: [notFound] });

			expect(findRoute('/anything/at/all', true)).toBe(notFound);
			expect(findRoute('/', true)).toBe(notFound);
		});

		it('does not resolve a catch-all when includeAll is false', () => {
			const notFound = createMockRouteItem({ path: '*', pattern: '/*' });
			routerConfig.configure({ routes: [notFound] });

			expect(findRoute('/anything')).toBe(undefined);
		});
	});

	describe('getParams', () => {
		it('extracts params from matching route pattern', () => {
			const location: Location = { pathname: '/user/123' };
			const routeItem: RouteItem = {
				path: '/user/:userId',
				element: TestElement,
				pattern: '/user/:userId',
			} as RouteItem;

			const params = getParams(location, routeItem);
			expect(params).toEqual({ userId: '123' });
		});

		it('returns empty object when routeItem is undefined', () => {
			const location: Location = { pathname: '/user/123' };
			const params = getParams(location, undefined);
			expect(params).toEqual({});
		});

		it('handles multiple params', () => {
			const location: Location = { pathname: '/post/456/comment/789' };
			const routeItem: RouteItem = {
				path: '/post/:postId/comment/:commentId',
				element: TestElement,
				pattern: '/post/:postId/comment/:commentId',
			} as RouteItem;

			const params = getParams(location, routeItem);
			expect(params).toEqual({ postId: '456', commentId: '789' });
		});

		it('decodes encoded dynamic segments', () => {
			const location: Location = { pathname: '/user/john%20doe' };
			const routeItem: RouteItem = {
				path: '/user/:userId',
				element: TestElement,
				pattern: '/user/:userId',
			} as RouteItem;

			const params = getParams(location, routeItem);
			expect(params).toEqual({ userId: 'john doe' });
		});

		it('extracts params from a pathname with collapsed double slashes', () => {
			const location: Location = { pathname: '/user//123' };
			const routeItem: RouteItem = {
				path: '/user/:userId',
				element: TestElement,
				pattern: '/user/:userId',
			} as RouteItem;

			const params = getParams(location, routeItem);
			expect(params).toEqual({ userId: '123' });
		});

		it('extracts bracket params and ignores a catch-all segment', () => {
			const bracket = createMockRouteItem({ path: '/user/[userId]', pattern: '/user/[userId]' });
			expect(getParams({ pathname: '/user/123' }, bracket)).toEqual({ userId: '123' });

			const catchAll = createMockRouteItem({ path: '*', pattern: '/files/*' });
			expect(getParams({ pathname: '/files/a/b' }, catchAll)).toEqual({});
		});
	});

	describe('comparePaths', () => {
		const routeItem: RouteItem = {
			path: '/user/:userId',
			element: TestElement,
			pattern: '/user/:userId',
		} as RouteItem;

		it('returns true for matching paths', () => {
			expect(comparePaths(routeItem, '/user/123')).toBe(true);
			expect(comparePaths(routeItem, '/user/abc')).toBe(true);
		});

		it('returns false for non-matching paths', () => {
			expect(comparePaths(routeItem, '/user')).toBe(false);
			expect(comparePaths(routeItem, '/user/123/extra')).toBe(false);
			expect(comparePaths(routeItem, '/post/123')).toBe(false);
		});

		it('treats bracket segments as params like colon segments', () => {
			const bracket = createMockRouteItem({ path: '/user/[id]', pattern: '/user/[id]' });
			expect(comparePaths(bracket, '/user/123')).toBe(true);
			expect(comparePaths(bracket, '/user')).toBe(false);
		});

		it('matches a trailing catch-all segment', () => {
			const catchAll = createMockRouteItem({ path: '*', pattern: '/files/*' });
			expect(comparePaths(catchAll, '/files')).toBe(true);
			expect(comparePaths(catchAll, '/files/a/b')).toBe(true);
			expect(comparePaths(catchAll, '/other/a')).toBe(false);
		});
	});

	describe('isParamSegment', () => {
		it('recognizes colon and bracket params', () => {
			expect(isParamSegment(':id')).toBe(true);
			expect(isParamSegment('[id]')).toBe(true);
		});

		it('rejects static and empty segments', () => {
			expect(isParamSegment('id')).toBe(false);
			expect(isParamSegment('')).toBe(false);
			expect(isParamSegment('[]')).toBe(false);
		});
	});

	describe('matchPathPattern', () => {
		it('matches cached paths for colon and bracket patterns', () => {
			expect(matchPathPattern('/user/:id', '/user/123')).toBe(true);
			expect(matchPathPattern('/user/[id]', '/user/123')).toBe(true);
		});

		it('requires the same segment count', () => {
			expect(matchPathPattern('/user/:id', '/user')).toBe(false);
			expect(matchPathPattern('/user/:id', '/user/123/extra')).toBe(false);
		});

		it('does not match a sibling static segment', () => {
			expect(matchPathPattern('/user/me', '/user/123')).toBe(false);
		});

		it('matches multiple params', () => {
			expect(matchPathPattern('/nest/:nestId/item/:itemId', '/nest/a/item/b')).toBe(true);
			expect(matchPathPattern('/nest/:nestId/item/:itemId', '/nest/a/item')).toBe(false);
		});

		it('matches a trailing catch-all segment at any depth', () => {
			expect(matchPathPattern('/files/*', '/files')).toBe(true);
			expect(matchPathPattern('/files/*', '/files/a')).toBe(true);
			expect(matchPathPattern('/files/*', '/files/a/b/c')).toBe(true);
			expect(matchPathPattern('/files/*', '/other/a')).toBe(false);
			expect(matchPathPattern('/*', '/anything/at/all')).toBe(true);
		});
	});

	describe('formatSearchObject', () => {
		it('formats simple search object', () => {
			expect(formatSearchObject({ foo: 'bar', baz: 'qux' })).toBe('?foo=bar&baz=qux');
		});

		it('handles empty object', () => {
			expect(formatSearchObject({})).toBe('');
		});

		it('skips null and undefined values', () => {
			expect(formatSearchObject({ foo: 'bar', baz: null, qux: undefined })).toBe('?foo=bar');
		});

		it('converts numbers and booleans to strings', () => {
			expect(formatSearchObject({ count: 42, active: true })).toBe('?count=42&active=true');
		});
	});

	describe('parseWindowLocation', () => {
		it('parses location object', () => {
			const mockLocation = { pathname: '/test', search: '?foo=bar' };
			const result = parseWindowLocation(mockLocation as typeof window.location);
			expect(result).toEqual({ pathname: '/test', search: '?foo=bar' });
		});
	});

	describe('toCacheKey', () => {
		it('normalizes Unicode without decoding reserved or malformed escapes', () => {
			expect(toCacheKey('/caf\u00e9/%2F/%25/%zz')).toBe('/caf%C3%A9/%2F/%25/%zz');
			expect(matchPathPattern('/caf\u00e9/%2F', '/caf%C3%A9/%2F')).toBe(true);
			expect(matchPathPattern('/caf\u00e9/%2F', '/caf%C3%A9//')).toBe(false);
			expect(toCacheKey('/a%252Fb')).not.toBe(toCacheKey('/a%2Fb'));
		});

		it('canonicalizes distinct params regardless of order', () => {
			expect(toCacheKey('/items?b=2&a=1')).toBe(toCacheKey('/items?a=1&b=2'));
		});

		it('preserves the order of repeated params', () => {
			expect(toCacheKey('/items?sort=price&sort=name')).not.toBe(toCacheKey('/items?sort=name&sort=price'));
			expect(toCacheKey('/items?sort=price&sort=name')).toBe('/items?sort=price&sort=name');
		});

		it('sorts by name while keeping repeated values in their original relative order', () => {
			expect(toCacheKey('/items?b=2&a=1&b=1')).toBe('/items?a=1&b=2&b=1');
		});
	});

	describe('isMobile', () => {
		beforeEach(() => {
			vi.restoreAllMocks();
		});

		it('returns true when both coarse pointer and small screen', () => {
			window.matchMedia = vi
				.fn()
				.mockImplementationOnce(() => ({ matches: true }))
				.mockImplementationOnce(() => ({ matches: true }));

			expect(isMobile()).toBe(true);
		});

		it('returns false when not coarse pointer', () => {
			window.matchMedia = vi
				.fn()
				.mockImplementationOnce(() => ({ matches: false }))
				.mockImplementationOnce(() => ({ matches: true }));

			expect(isMobile()).toBe(false);
		});

		it('returns false when not small screen', () => {
			window.matchMedia = vi
				.fn()
				.mockImplementationOnce(() => ({ matches: true }))
				.mockImplementationOnce(() => ({ matches: false }));

			expect(isMobile()).toBe(false);
		});

		it('returns false when matchMedia is unavailable', () => {
			const originalMatchMedia = window.matchMedia;
			(window as { matchMedia?: typeof window.matchMedia }).matchMedia = undefined;
			try {
				expect(isMobile()).toBe(false);
			} finally {
				window.matchMedia = originalMatchMedia;
			}
		});
	});

	describe('resolveDefaultMaxCacheSize', () => {
		it('returns the explicit value as-is', () => {
			expect(resolveDefaultMaxCacheSize(42)).toBe(42);
			expect(resolveDefaultMaxCacheSize(0)).toBe(0);
		});

		it('uses the mobile default on small touch devices', () => {
			window.matchMedia = vi
				.fn()
				.mockImplementationOnce(() => ({ matches: true }))
				.mockImplementationOnce(() => ({ matches: true }));
			expect(resolveDefaultMaxCacheSize()).toBe(60);
		});

		it('uses the desktop default otherwise', () => {
			window.matchMedia = vi
				.fn()
				.mockImplementationOnce(() => ({ matches: false }))
				.mockImplementationOnce(() => ({ matches: true }));
			expect(resolveDefaultMaxCacheSize()).toBe(150);
		});
	});

	describe('isDev', () => {
		// isDev is a bare constant evaluated once at module load so a consumer
		// bundler's NODE_ENV substitution folds to a constant the minifier can
		// drop the warning surface through. Which value it lands on therefore depends
		// on the environment the module was imported under — the test runner
		// here is not production, so the constant is true; the production and
		// missing-process behaviors are pinned against dist by
		// check-library-dist (one import per NODE_ENV).
		it('is a boolean constant fixed at import time', () => {
			expect(isDev).toBe(true);
		});
	});

	describe('toError', () => {
		it('preserves Error instances by identity', () => {
			const error = new Error('boom');
			expect(toError(error)).toBe(error);
		});

		it('wraps strings keeping the message', () => {
			const wrapped = toError('boom');
			expect(wrapped).toBeInstanceOf(Error);
			expect(wrapped.message).toBe('boom');
			expect(toError('').message).toBe('');
		});

		it('normalizes falsy thrown values to truthy Errors', () => {
			// Promise.reject(), throw null/false/'' — every falsy throw must
			// become a real Error or downstream truthiness checks read it as
			// success (a guard denial that lets the navigation through).
			for (const [thrown, message] of [
				[undefined, 'undefined'],
				[null, 'null'],
				[false, 'false'],
				[0, '0'],
			] as const) {
				const wrapped = toError(thrown);
				expect(wrapped).toBeInstanceOf(Error);
				expect(wrapped.message).toBe(message);
			}
		});

		it('never throws, even for values whose String() throws', () => {
			const hostile = {
				toString: () => {
					throw new Error('nope');
				},
			};
			expect(toError(hostile)).toBeInstanceOf(Error);
		});
	});

	describe('sleep', () => {
		it('resolves after specified time', async () => {
			const start = Date.now();
			await sleep(50);
			expect(Date.now() - start).toBeGreaterThanOrEqual(40);
		});
	});

	describe('getPartialLoaderArgs', () => {
		it('returns correct loader args', () => {
			const contextState = create({ foo: 'bar' } as Record<string, unknown>);
			const location: Location = { pathname: '/user/123', search: '?q=test' };
			const routeItem: RouteItem = {
				path: '/user/:userId',
				element: TestElement,
				pattern: '/user/:userId',
			} as RouteItem;

			const args = getPartialLoaderArgs(contextState, location, routeItem);
			expect(args.params).toEqual({ userId: '123' });
			expect(args.context).toEqual({ foo: 'bar' });
			expect(args.setContext).toBeDefined();
			expect(args.searchParams).toEqual({ q: 'test' });
			expect(args.location).toBe(location);
		});

		it('exposes every value of repeated keys via urlSearchParams', () => {
			const contextState = create({} as Record<string, unknown>);
			const location: Location = { pathname: '/items', search: '?tag=a&tag=b&q=x' };

			const args = getPartialLoaderArgs(contextState, location);

			expect(args.urlSearchParams.getAll('tag')).toEqual(['a', 'b']);
			expect(args.urlSearchParams.get('q')).toBe('x');
			// The record keeps its last-wins single-value contract (unchanged).
			expect(args.searchParams).toEqual({ tag: 'b', q: 'x' });
		});
	});

	describe('isVerticalScroll', () => {
		it('returns true for vertically scrollable element', () => {
			const el = document.createElement('div');
			el.style.height = '100px';
			el.style.overflow = 'auto';
			const child = document.createElement('div');
			child.style.height = '200px';
			el.appendChild(child);
			document.body.appendChild(el);

			Object.defineProperty(el, 'scrollHeight', { value: 200, configurable: true });
			Object.defineProperty(el, 'clientHeight', { value: 100, configurable: true });

			expect(isVerticalScroll(el)).toBe(true);
			document.body.removeChild(el);
		});

		it('returns false for non-scrollable element', () => {
			const el = document.createElement('div');
			el.style.height = '100px';
			el.style.overflow = 'hidden';
			document.body.appendChild(el);

			Object.defineProperty(el, 'scrollHeight', { value: 100, configurable: true });
			Object.defineProperty(el, 'clientHeight', { value: 100, configurable: true });

			expect(isVerticalScroll(el)).toBe(false);
			document.body.removeChild(el);
		});

		it('returns false for null', () => {
			expect(isVerticalScroll(null)).toBe(false);
		});
	});

	describe('interpolatePath', () => {
		it('replaces a single param', () => {
			expect(interpolatePath('/user/:id', { id: '42' })).toBe('/user/42');
		});

		it('replaces multiple params', () => {
			expect(interpolatePath('/nest/:nestId/item/:itemId', { nestId: 'a', itemId: 'b' })).toBe('/nest/a/item/b');
		});

		it('returns the pattern untouched without segments', () => {
			expect(interpolatePath('/about', { id: '42' })).toBe('/about');
		});

		it('encodes values and coerces numbers', () => {
			expect(interpolatePath('/user/:id', { id: 'a b' })).toBe('/user/a%20b');
			expect(interpolatePath('/user/:id', { id: 42 })).toBe('/user/42');
		});

		it('interpolates bracket params like colon params', () => {
			expect(interpolatePath('/user/[id]', { id: 'a b' })).toBe('/user/a%20b');
			expect(() => interpolatePath('/user/[id]', {})).toThrow('Missing param "id"');
		});

		it('ignores extra params', () => {
			expect(interpolatePath('/user/:id', { id: '42', tab: 'info' })).toBe('/user/42');
		});

		it('throws on missing params', () => {
			expect(() => interpolatePath('/user/:id', {})).toThrow('Missing param "id" for path "/user/:id"');
		});
	});

	describe('updateScrollMap', () => {
		it('updates scroll map with window scroll position', () => {
			const routeDataState = create<RouteData>({
				routeItem: { scrollRestoration: true } as RouteItem,
				location: { pathname: '/test' },
				status: 'idle',
				loaderState: EMPTY_LOADER_STATE,
			});
			const scrollMapState = create({});

			Object.defineProperty(document, 'scrollingElement', {
				value: { scrollTop: 100, scrollLeft: 50 },
				writable: true,
			});

			updateScrollMap(routeDataState, scrollMapState);

			const map: ScrollMap = scrollMapState.getState();
			expect(map['/test']).toEqual([
				['__window_top__', 100],
				['__window_left__', 50],
			]);
		});

		it('overwrites a saved window position when the page is left at the top', () => {
			const routeDataState = create<RouteData>({
				routeItem: { scrollRestoration: true } as RouteItem,
				location: { pathname: '/test' },
				status: 'idle',
				loaderState: EMPTY_LOADER_STATE,
			});
			const scrollMapState = create<ScrollMap>({
				'/test': [
					['__window_top__', 100],
					['__window_left__', 50],
				],
			});

			Object.defineProperty(document, 'scrollingElement', {
				value: { scrollTop: 0, scrollLeft: 0 },
				writable: true,
			});

			updateScrollMap(routeDataState, scrollMapState);

			const map: ScrollMap = scrollMapState.getState();
			expect(map['/test']).toEqual([
				['__window_top__', 0],
				['__window_left__', 0],
			]);
		});

		it('skips routes with scrollRestoration opted out', () => {
			const routeDataState = create<RouteData>({
				routeItem: { scrollRestoration: false } as RouteItem,
				location: { pathname: '/test' },
				status: 'idle',
				loaderState: EMPTY_LOADER_STATE,
			});
			const scrollMapState = create<ScrollMap>({});

			updateScrollMap(routeDataState, scrollMapState);

			expect(scrollMapState.getState()).toEqual({});
		});

		it('bounds the map, evicting the oldest entries beyond the cache size', () => {
			const previousMaxCacheSize = routerConfig.maxCacheSize;
			routerConfig.configure({ maxCacheSize: 2 });
			try {
				const routeDataState = create<RouteData>({
					routeItem: { scrollRestoration: true } as RouteItem,
					location: { pathname: '/c' },
					status: 'idle',
					loaderState: EMPTY_LOADER_STATE,
				});
				const scrollMapState = create<ScrollMap>({
					'/a': [['__window_top__', 1]],
					'/b': [['__window_top__', 2]],
				});
				Object.defineProperty(document, 'scrollingElement', {
					value: { scrollTop: 3, scrollLeft: 0 },
					writable: true,
				});

				updateScrollMap(routeDataState, scrollMapState);

				expect(Object.keys(scrollMapState.getState())).toEqual(['/b', '/c']);
				expect(scrollMapState.getState()['/c']).toEqual([
					['__window_top__', 3],
					['__window_left__', 0],
				]);
			} finally {
				routerConfig.configure({ maxCacheSize: previousMaxCacheSize });
			}
		});
	});
});
