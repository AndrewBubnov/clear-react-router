import { matchPathPattern } from './utils';
import { routerConfig } from '../config/routerConfig';

export const NOT_FOUND = '*';

const isCatchAllPattern = (pattern: string) => pattern.split('/').filter(Boolean).includes('*');

// Every specific (non-catch-all) route matching the pathname, declaration order
// preserved. A layout-only parent and its index child both match the section URL.
export const findAllRoutes = (pathname: string) =>
	routerConfig.routes.filter(route => matchPathPattern(route.pattern, pathname) && !isCatchAllPattern(route.pattern));

export const findRoute = (pathname: string, includeAll?: boolean) => {
	const specific = findAllRoutes(pathname);
	const catchAll = includeAll
		? routerConfig.routes.find(route => isCatchAllPattern(route.pattern) && matchPathPattern(route.pattern, pathname))
		: undefined;
	// A catch-all only renders when nothing more specific matched. Among specific
	// matches a renderable route beats an element-less layout/redirect node, which
	// is why the first pass asks for an element before falling back to declaration order.
	return specific.find(route => route.element) ?? specific[0] ?? catchAll;
};
