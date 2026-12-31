import { useEffect, useRef } from 'react';
import { useRestoreScroll } from './useRestoreScroll';
import type { Location, ScrollRestorationBehavior, Status } from '../types';

export const useRestoreRouteScroll = (
	location: Location,
	status: Status,
	keepsPreviousData: boolean,
	behavior?: ScrollRestorationBehavior
) => {
	const restoreScroll = useRestoreScroll(behavior);
	const kept = useRef<Location | null>(null);
	// Restore on navigation commits (location/status transitions), not on every
	// Router render: replaying the saved position over scroll the user has done
	// since arriving would yank the page back on unrelated re-renders.
	useEffect(() => {
		// Pending and final commits share the same location object. On a query
		// change the kept page stays interactive, so its live scroll position wins.
		if (keepsPreviousData && location.prevLocation?.pathname === location.pathname) {
			kept.current = location;
			return;
		}
		const wasKept = kept.current === location;
		kept.current = null;
		if (!wasKept || status !== 'active') restoreScroll();
	}, [location, status, keepsPreviousData, restoreScroll]);
};
