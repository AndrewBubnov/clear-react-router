import { toCacheKey } from '../utils/utils';
import type { RouteData, RouterState } from '../types';

/** Monotonic navigation generation, bumped by every navigate() and reset.
 * Background publishers capture it when their work starts; a newer value at
 * publish time means a newer navigation owns (or owned) the screen, even
 * when the URL matches again — URL equality alone cannot tell whose screen
 * is showing. */
export const navigationSeqRef = { current: 0 };

// The single publication gate for background refreshes (invalidate, polling).
// A pending or optimistic navigation owns the screen: its location already points
// at the target, so a same-path refresh would flip the status mid-flight and render
// before the navigation's own commit settles the screen. A screen showing a
// beforeLoad error is likewise owned by its denying navigation: a refresh that
// started before the denial must neither revive it with late data nor replace
// the guard error with its own failure. An active screen takes normal refreshes;
// a loader-error/idle screen has no owner — a successful refresh revives it back
// to active. Every routeDataState.setState that happens outside a navigation
// commit must go through here.
export const createPublishRefresh = (routeDataState: RouterState['routeDataState']) => {
	const isActiveScreen = (path: string) => {
		const { location } = routeDataState.getState();
		return toCacheKey(`${location.pathname}${location.search ?? ''}`) === toCacheKey(path);
	};
	return {
		isActiveScreen,
		publish: (path: string, update: (prev: RouteData) => RouteData, navigationSeqAtStart?: number): boolean => {
			const state = routeDataState.getState();
			if (state.status === 'pending' || state.status === 'optimistic' || !isActiveScreen(path)) return false;
			if (state.loaderState.beforeLoadError) return false;
			if (navigationSeqAtStart !== undefined && navigationSeqAtStart !== navigationSeqRef.current) return false;
			routeDataState.setState(update);
			return true;
		},
	};
};

export type PublishRefresh = ReturnType<typeof createPublishRefresh>;
