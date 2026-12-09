import { toCacheKey } from '../utils/utils';
import type { RouteData, RouterState } from '../types';

// The single publication gate for background refreshes (invalidate, polling).
// A pending or optimistic navigation owns the screen: its location already points
// at the target, so a same-path refresh would flip the status mid-flight and render
// before the navigation's own commit settles the screen. An active screen takes
// normal refreshes; an error/idle screen has no owner — a successful refresh
// revives it back to active. Every routeDataState.setState that happens outside
// a navigation commit must go through here.
export const createPublishRefresh = (routeDataState: RouterState['routeDataState']) => {
	const isActiveScreen = (path: string) => {
		const { location } = routeDataState.getState();
		return toCacheKey(`${location.pathname}${location.search ?? ''}`) === toCacheKey(path);
	};
	return {
		isActiveScreen,
		publish: (path: string, update: (prev: RouteData) => RouteData): boolean => {
			const { status } = routeDataState.getState();
			if (status === 'pending' || status === 'optimistic' || !isActiveScreen(path)) return false;
			routeDataState.setState(update);
			return true;
		},
	};
};

export type PublishRefresh = ReturnType<typeof createPublishRefresh>;
