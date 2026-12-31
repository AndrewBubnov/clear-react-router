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
	const interactiveLocation = useRef<Location | null>(null);
	useEffect(() => {
		// The initial and final renders of a navigation share a location object.
		// Once the page is interactive, a successful refresh must preserve live scroll.
		if (status === 'active' && interactiveLocation.current === location) return;

		const kept = keepsPreviousData && location.prevLocation?.pathname === location.pathname;
		interactiveLocation.current = kept || status === 'optimistic' ? location : null;
		// An optimistic return needs its initial restore. A kept query never left the page.
		if (!kept) restoreScroll();
	}, [location, status, keepsPreviousData, restoreScroll]);
};
