import { routerConfig } from '../config/routerConfig';
import type { Location, RouterState } from '../types';
import { resetMissedInvalidationWarnings } from './invalidate';

// Returns every store to its pristine initial value and cancels in-flight
// work (polling, loader flights, the pending navigation) so nothing started
// before the reset can write into the cleared state. Test/Storybook DX: a
// scenario starts from a clean singleton (cache, context, blocker, scroll
// positions) without remounting the app. Call it in beforeEach, before any
// history setup.
export const createResetRouterState =
	(state: RouterState, syncCacheSnapshot: () => void, cancelWork: () => void) => () => {
		for (const { gcTimeout } of state.loaderMap.values()) {
			if (gcTimeout) window.clearTimeout(gcTimeout);
		}
		state.loaderMap.clear();
		// Flights are cleared by cancelWork() -> cancelFlights() below, which
		// aborts each flight's own controller first. Clearing the map here would
		// orphan those controllers (the loaders would keep running), which the
		// pre-Flight split maps accidentally avoided.
		state.routeDataState.setState({
			routeItem: undefined,
			location: {} as Location,
			status: 'idle',
			loaderState: { data: undefined, loaderError: null, beforeLoadError: null },
		});
		state.scrollMapState.setState({});
		state.contextState.setState(routerConfig.initialContext ? { ...routerConfig.initialContext } : {});
		state.blockerState.setState('unblocked');
		state.blockedTargetState.setState(null);
		state.lastCommittedLocation = undefined;
		state.cacheSnapshotState.setState([]);
		resetMissedInvalidationWarnings();
		// The navigation sequence is bumped exactly once, by cancelWork() below
		// (navigate.cancelInFlight supersedes the pending navigation) — a second
		// increment here would be the leftover of the old dual-counter scheme.
		routerConfig.resetGeneration++;
		cancelWork();
		syncCacheSnapshot();
	};
