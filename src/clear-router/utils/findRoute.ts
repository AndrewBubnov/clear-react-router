import { matchPathPattern } from './utils';
import { routerConfig } from '../config/routerConfig';

export const NOT_FOUND = '*';

const isCatchAllPattern = (pattern: string) => pattern.split('/').filter(Boolean).includes('*');

export const findRoute = (pathname: string, includeAll?: boolean) => {
	const matches = routerConfig.routes.filter(
		route => matchPathPattern(route.pattern, pathname) && (includeAll || !isCatchAllPattern(route.pattern))
	);
	// A catch-all only renders when nothing more specific matched. Among specific
	// matches a renderable route beats an element-less layout/redirect node, which
	// is why the first pass asks for an element before falling back to declaration order.
	const specific = matches.filter(route => !isCatchAllPattern(route.pattern));
	return (
		specific.find(route => route.element) ?? specific[0] ?? matches.find(route => isCatchAllPattern(route.pattern))
	);
};
