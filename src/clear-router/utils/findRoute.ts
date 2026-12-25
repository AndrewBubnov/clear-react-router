import { matchPathSegments } from './utils';
import { routerConfig } from '../config/routerConfig';
import type { RouteItem } from '../types';

export const NOT_FOUND = '*';

// Pattern segments are split once per route object (routes are immutable
// config; a reconfigured tree brings fresh objects): matching then only
// walks pre-split segments instead of re-splitting every pattern and the
// pathname on every comparison (mass invalidation is keys × routes).
const compiledCache = new WeakMap<RouteItem, { segments: string[]; isCatchAll: boolean }>();
const compileRoute = (route: RouteItem) => {
	let compiled = compiledCache.get(route);
	if (!compiled) {
		const segments = route.pattern.split('/').filter(Boolean);
		compiled = { segments, isCatchAll: segments.includes('*') };
		compiledCache.set(route, compiled);
	}
	return compiled;
};

// Every specific (non-catch-all) route matching the pathname, declaration order
// preserved. A layout-only parent and its index child both match the section URL.
const findAllRoutesBySegments = (pathSegments: string[]) =>
	routerConfig.routes.filter(route => {
		const compiled = compileRoute(route);
		return !compiled.isCatchAll && matchPathSegments(compiled.segments, pathSegments);
	});

export const findAllRoutes = (pathname: string) => findAllRoutesBySegments(pathname.split('/').filter(Boolean));

export const findRoute = (pathname: string, includeAll?: boolean) => {
	const pathSegments = pathname.split('/').filter(Boolean);
	const specific = findAllRoutesBySegments(pathSegments);
	const catchAll = includeAll
		? routerConfig.routes.find(route => {
				const compiled = compileRoute(route);
				return compiled.isCatchAll && matchPathSegments(compiled.segments, pathSegments);
			})
		: undefined;
	// A catch-all only renders when nothing more specific matched. Among specific
	// matches a renderable route beats an element-less layout/redirect node, which
	// is why the first pass asks for an element before falling back to declaration order.
	return specific.find(route => route.element) ?? specific[0] ?? catchAll;
};
