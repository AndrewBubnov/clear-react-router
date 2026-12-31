import { createLazyComponent } from '../utils/createLazyComponent';
import { NOT_FOUND } from '../utils/findRoute';
import { isDev } from '../utils/utils';
import { ClientRouteItem, LAZY_MARKER, LazyComponent, RenderElement, RouteItem } from '../types';

const isLazy = (component: unknown): component is LazyComponent =>
	typeof component === 'object' && component !== null && LAZY_MARKER in component;

const resolve = (component: RenderElement | LazyComponent | undefined, fallback: RenderElement): RenderElement =>
	isLazy(component) ? createLazyComponent(component.importFn, fallback).Component : component;

const warnAboutRepeatedParentPath = (parentPattern: string, el: ClientRouteItem) => {
	if (!isDev || !parentPattern || parentPattern === '/') return;
	const repeatsParent = el.path === parentPattern || el.path.startsWith(`${parentPattern}/`);
	if (!repeatsParent) return;
	const suggestion = el.path.slice(parentPattern.length) || '/<segment>';
	console.warn(
		`[clear-router] Child route "${el.path}" under "${parentPattern}" repeats the parent prefix. ` +
			`Child paths are appended to the parent pattern — write only the new segment(s), e.g. "${suggestion}".`
	);
};

const parseClientRouteItem = (
	el: ClientRouteItem,
	parentPattern = '',
	inheritedLayouts: RenderElement[] = [],
	inheritedExternalCache?: boolean
): RouteItem[] => {
	warnAboutRepeatedParentPath(parentPattern, el);
	const pattern = `${parentPattern}/${el.path}`.replace(/\/+/g, '/');
	if (isDev && el.loader && el.children?.length) {
		console.warn(
			`[clear-router] Route "${pattern}" declares a loader and children — a parent loader runs only when the parent itself is the matched route: ` +
				"on child navigations only the matched leaf's loader loads (the cache is one entry per pathname+search). " +
				'Move the loader to the leaf; the layout can read its data via useLoaderState or context.'
		);
	}
	// One factory call per lazy element: Component and preloadElement come
	// from the same wrapper (calling twice built two lazy components over
	// one importFn — preloading warmed one, rendering used the other).
	const lazyElement = isLazy(el.element) ? createLazyComponent(el.element.importFn, el.fallback) : undefined;
	const layouts = el.layout ? [...inheritedLayouts, el.layout] : inheritedLayouts;
	const externalCache = el.externalCache ?? inheritedExternalCache;
	const currentRoute: RouteItem = {
		...el,
		externalCache,
		pattern,
		element: lazyElement ? lazyElement.Component : el.element,
		// Parse boundary: the declared contract type was checked on the client item;
		// resolve() only swaps a lazy component in.
		errorElement: resolve(el.errorElement, el.fallback) as RouteItem['errorElement'],
		preloadElement: lazyElement?.preloadElement,
		layouts,
	};

	const childRoutes =
		el.children?.flatMap(child => parseClientRouteItem(child, pattern, layouts, externalCache)) ?? [];

	return [currentRoute, ...childRoutes];
};

const warnAboutShadowedRoutes = (routes: RouteItem[]) => {
	if (!isDev) return;
	const segments = (pattern: string) => pattern.split('/').filter(Boolean);
	const isParam = (segment: string) => segment.startsWith(':');
	// Two same-length patterns overlap in matched pathnames when every position
	// pair is (param, anything) or equal statics.
	const isMoreSpecific = (a: string[], b: string[]) => a.some((segment, k) => !isParam(segment) && isParam(b[k]));
	// Strict coverage: `earlier` shadows `later` only if every pathname `later`
	// matches also matches `earlier`. A mere overlap (/a/:x/b vs /a/c/:y both
	// match /a/c/b) is not shadowing — `later` stays reachable elsewhere.
	const covers = (earlier: string[], later: string[]) =>
		earlier.every((segment, k) => isParam(segment) || segment === later[k]);

	for (let j = 1; j < routes.length; j++) {
		const later = segments(routes[j].pattern);
		for (let i = 0; i < j; i++) {
			if (routes[i].path === NOT_FOUND || routes[j].path === NOT_FOUND) continue;
			// An element-less route renders nothing, so it cannot shadow a
			// renderable sibling — findRoute prefers the renderable match anyway.
			if (!routes[i].element || !routes[j].element) continue;
			const earlier = segments(routes[i].pattern);
			if (earlier.length !== later.length) continue;
			if (!covers(earlier, later)) continue;
			if (routes[j].pattern === `${routes[i].pattern}/`) {
				console.warn(
					`[clear-router] Index child "${routes[j].pattern}" never matches: the parent route "${routes[i].pattern}" has its own element. ` +
						"Move the parent page to the index child (path: ') or drop the parent element."
				);
				break;
			}
			if (isMoreSpecific(later, earlier)) {
				console.warn(
					`[clear-router] Route "${routes[j].pattern}" is shadowed by "${routes[i].pattern}" declared earlier ` +
						'(the first matching route wins) and is therefore unreachable. ' +
						'Declare the more specific/static route first.'
				);
				break;
			}
			if (!isMoreSpecific(earlier, later)) {
				console.warn(
					`[clear-router] Routes "${routes[i].pattern}" and "${routes[j].pattern}" have the same match shape — ` +
						'the second one is unreachable. Remove the duplicate.'
				);
				break;
			}
		}
	}

	// Only a top-level catch-all (pattern "/*") is global; a nested "*" merely
	// catches its own subtree.
	// A catch-all shadows only its own subtree: warn when a later route shares
	// its parent prefix. A top-level '*' (pattern "/*") covers '' — every later
	// route. A nested "*" only shadows siblings under its own parent.
	routes.forEach((route, index) => {
		if (!route.pattern.endsWith('/*')) return;
		const parent = route.pattern.slice(0, -2);
		const shadowsLater = routes.slice(index + 1).some(next => next.pattern.startsWith(`${parent}/`));
		if (shadowsLater)
			console.warn(
				`[clear-router] Catch-all route "${route.pattern}" is not declared last: it matches every remaining ` +
					'pathname under its parent and shadows the routes declared after it.'
			);
	});
};

export const createRouter = (clientList: ClientRouteItem[]) => {
	const routes = clientList.flatMap(el => parseClientRouteItem(el));
	warnAboutShadowedRoutes(routes);
	return routes;
};
