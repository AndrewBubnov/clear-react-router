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
		if (fullPath === window.location.pathname + window.location.search) return;
		if (replace) {
			history.replaceState(location.state ?? null, '', `${location.pathname}${location.search}`);
		} else {
			history.pushState(location.state ?? null, '', `${location.pathname}${location.search}`);
		}
	};
