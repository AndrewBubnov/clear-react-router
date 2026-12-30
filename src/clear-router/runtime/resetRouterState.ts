import { blockerBypassRef, routerConfig } from '../config/routerConfig';
import type { Location, RouterState } from '../types';
import { resetMissedInvalidationWarnings } from './invalidate';
import { navigationSeqRef } from './publish';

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
	state.loadingPromises.clear();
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
	// A confirmed chain suspended across the reset must not keep bypassing
	// attempts in the successor generation.
	blockerBypassRef.current = null;
	state.lastCommittedLocation = undefined;
	state.cacheSnapshotState.setState([]);
	resetMissedInvalidationWarnings();
	routerConfig.resetGeneration++;
	navigationSeqRef.current++;
	syncCacheSnapshot();
	cancelWork();
};
