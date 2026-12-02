import { comparePaths } from './utils';
import { routerConfig } from '../config/routerConfig';

export const NOT_FOUND = '*';

export const findRoute = (pathname: string, includeAll?: boolean) => {
	const matches = routerConfig.routes.filter(el =>
		includeAll ? el.path === NOT_FOUND || comparePaths(el, pathname) : comparePaths(el, pathname)
	);
	// A layout-only route (no element) renders nothing, so it must not shadow a
	// renderable route matching the same pathname — its index child. It still
	// wins when it is the sole match, e.g. an element-less redirect route.
	const renderable = matches.filter(el => el.path !== NOT_FOUND && el.element);
	return renderable[0] ?? matches.find(el => el.path !== NOT_FOUND) ?? matches.find(el => el.path === NOT_FOUND);
};
