import { LoaderState, Location, RouteItem, RouterState } from '../types';

type CommitState = {
	location: Location;
	loaderStateValue: LoaderState;
	routeItem?: RouteItem;
	replace?: boolean;
};

export const createCommitState =
	(state: RouterState) =>
	({ routeItem, loaderStateValue, location, replace }: CommitState) => {
		const { routeDataState, blockerState } = state;
		const isError = loaderStateValue.loaderError || loaderStateValue.beforeLoadError;
		routeDataState.setState({
			routeItem,
			location,
			status: isError ? 'error' : 'active',
			loaderState: loaderStateValue,
		});
		state.lastCommittedLocation = { pathname: location.pathname, search: location.search ?? '' };
		if (blockerState.getState() === 'blocked') blockerState.setState('unblocked');
		const fullPath = location.search ? `${location.pathname}${location.search}` : location.pathname;
		const isSameUrl = fullPath === window.location.pathname + window.location.search;
		// A same-URL navigation keeps its history entry, but its state must still
		// match routeDataState or reload/Back-Forward would restore stale state.
		if (replace || isSameUrl) {
			history.replaceState(location.state ?? null, '', fullPath);
		} else {
			history.pushState(location.state ?? null, '', fullPath);
		}
	};
