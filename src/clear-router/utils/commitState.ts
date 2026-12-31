import { LoaderState, Location, RouteData, RouteItem, RouterState } from '../types';

type CommitState = {
	location: Location;
	previous: RouteData;
	loaderStateValue: LoaderState;
	routeItem?: RouteItem;
	replace?: boolean;
};

export const createCommitState =
	(state: RouterState) =>
	({ routeItem, loaderStateValue, location, replace, previous }: CommitState) => {
		const { routeDataState, blockerState } = state;
		const fullPath = location.search ? `${location.pathname}${location.search}` : location.pathname;
		try {
			const current = state.history.location();
			const isSameUrl = fullPath === current.pathname + (current.search ?? '');
			// A same-URL navigation keeps its history entry, but its state must still
			// match routeDataState or reload/Back-Forward would restore stale state.
			if (replace || isSameUrl) {
				state.history.replace(fullPath, location.state ?? null);
			} else {
				state.history.push(fullPath, location.state ?? null);
			}
		} catch (error) {
			// A pending or optimistic screen may already have replaced the committed one.
			routeDataState.setState(previous);
			throw error;
		}
		const isError = loaderStateValue.loaderError || loaderStateValue.beforeLoadError;
		routeDataState.setState({
			routeItem,
			location,
			status: isError ? 'error' : 'active',
			loaderState: loaderStateValue,
		});
		state.lastCommittedLocation = { pathname: location.pathname, search: location.search ?? '' };
		if (blockerState.getState() === 'blocked') blockerState.setState('unblocked');
	};
