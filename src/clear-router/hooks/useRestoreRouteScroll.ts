import { useEffect } from 'react';
import { useRestoreScroll } from './useRestoreScroll';
import { useLocation } from './useLocation';
import { useRouteStatus } from './useRouteStatus';
import { ScrollRestorationBehavior } from '../types';

export const useRestoreRouteScroll = (behavior?: ScrollRestorationBehavior) => {
	const restoreScroll = useRestoreScroll(behavior);
	const location = useLocation();
	const status = useRouteStatus();
	// Restore on navigation commits (location/status transitions), not on every
	// Router render: replaying the saved position over scroll the user has done
	// since arriving would yank the page back on unrelated re-renders.
	useEffect(() => {
		restoreScroll();
	}, [location, status, restoreScroll]);
};
