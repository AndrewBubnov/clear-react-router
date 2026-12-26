import { useEffect, useRef } from 'react';
import { router } from '../instance';
import type { Location, RouterHistory } from '../types';

const urlOf = (location: Pick<Location, 'pathname' | 'search'>) =>
	`${location.pathname ?? ''}${location.search ?? ''}`;

export const useNavigation = (history: RouterHistory) => {
	const { navigate, cancelInFlight } = router.runtime;
	const { useRouteDataSelector, useBlockerState } = router.hooks;
	const location = useRouteDataSelector(state => state.location);
	// Model of the session-history entries this router has committed (URLs +
	// index), used to compute the direction/magnitude of the compensating
	// traversal when a blocker vetoes a popstate: always going forward only
	// undoes Back — a vetoed Forward needs the way back. Entries created
	// before this hook mounted (or outside the router) are simply not in the
	// model; traversals to them rebase it on landing.
	const historyStackRef = useRef<string[]>([]);
	const historyIndexRef = useRef(0);
	// URLs the pending compensating traversals are expected to land on.
	const suppressRef = useRef<string[]>([]);
	// URL a popstate-driven navigation is expected to commit next.
	const popstateLandingRef = useRef<string | null>(null);
	const seededHistoryRef = useRef<RouterHistory | null>(null);

	const [blockerState] = useBlockerState();

	// Seed (or re-seed on history swap) the model from wherever the active
	// history currently is.
	useEffect(() => {
		if (seededHistoryRef.current !== history) {
			seededHistoryRef.current = history;
			historyStackRef.current = [urlOf(history.location())];
			historyIndexRef.current = 0;
			suppressRef.current = [];
			popstateLandingRef.current = null;
		}
	}, [history]);

	// Keep the model in sync with committed locations: popstate landings move
	// the index to the matched entry; everything else is a push (replace-to a
	// new URL models as a push too — neighbour relations stay correct).
	useEffect(() => {
		if (!location.pathname) return;
		const url = `${location.pathname}${location.search ?? ''}`;
		const stack = historyStackRef.current;
		const index = historyIndexRef.current;
		if (popstateLandingRef.current === url) {
			popstateLandingRef.current = null;
			if (stack[index - 1] === url) historyIndexRef.current = index - 1;
			else if (stack[index + 1] === url) historyIndexRef.current = index + 1;
			else {
				const found = stack.indexOf(url);
				if (found >= 0) historyIndexRef.current = found;
				else {
					historyStackRef.current = [url];
					historyIndexRef.current = 0;
				}
			}
			return;
		}
		if (stack[index] === url) return;
		stack.length = index + 1;
		stack.push(url);
		historyIndexRef.current = index + 1;
	}, [location.pathname, location.search, location.state]);

	useEffect(() => {
		const handler = async () => {
			const newLocation = history.location();
			const newUrl = urlOf(newLocation);
			// A compensating traversal landing back on the origin is not a user
			// navigation — swallow it. A different URL means the revert raced a
			// real user move: drop the stale expectation and process this event.
			if (suppressRef.current.length > 0) {
				const expected = suppressRef.current[0]!;
				if (newUrl === expected) {
					suppressRef.current.shift();
					return;
				}
				suppressRef.current = [];
			}
			popstateLandingRef.current = null;

			const committedLocation = router.runtime.getLastCommittedLocation();
			const prevLocation = committedLocation && { ...committedLocation };

			if (blockerState === 'charged' || blockerState === 'blocked') {
				if (blockerState === 'charged') await navigate({ ...newLocation, prevLocation });
				// The browser already moved; traverse back to the origin entry.
				// Direction/magnitude come from the model (Back: +N, Forward: −N),
				// defaulting to the legacy single forward step when the target
				// entry is not in the model.
				const stack = historyStackRef.current;
				const index = historyIndexRef.current;
				let delta = 0;
				if (stack[index - 1] === newUrl) delta = 1;
				else if (stack[index + 1] === newUrl) delta = -1;
				else {
					const found = stack.indexOf(newUrl);
					if (found >= 0 && found !== index) delta = index - found;
				}
				if (delta === 0) delta = 1;
				suppressRef.current.push(
					urlOf(committedLocation ?? { pathname: location.pathname, search: location.search })
				);
				history.go(delta);
				return;
			}

			popstateLandingRef.current = newUrl;
			await navigate({ ...newLocation, prevLocation });
		};
		return history.listen(handler);
	}, [blockerState, location.pathname, location.search, location.state, navigate, history]);

	useEffect(() => {
		navigate(history.location());
		return cancelInFlight;
	}, [navigate, cancelInFlight, history]);
};
