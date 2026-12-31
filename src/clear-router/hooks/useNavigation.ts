import { useEffect, useRef } from 'react';
import { browserHistory } from '../utils/history';
import { router } from '../instance';
import { confirmedTraversalRef } from '../config/routerConfig';
import type { Location, RouterHistory } from '../types';

const urlOf = (location: Pick<Location, 'pathname' | 'search'>) => `${location.pathname ?? ''}${location.search ?? ''}`;

export const useNavigation = (history: RouterHistory) => {
	const { navigate, cancelInFlight } = router.runtime;
	const { useRouteDataSelector } = router.hooks;
	const location = useRouteDataSelector(state => state.location);
	// Two position sources, exactly one active per history implementation:
	// - implementations exposing `index()` (memory, Navigation API): deltas
	//   come from the real indices (`actualIndexRef`), the model below is
	//   never maintained or consulted;
	// - plain browser History API (no index): a modelled stack of committed
	//   URLs, because direction/magnitude of a compensating traversal cannot
	//   be derived from URLs alone.
	// Entries created before this hook mounted (or outside the router) are
	// simply not in the model; traversals to them rebase it on landing.
	const hasActualIndex = history.index !== undefined;
	const historyStackRef = useRef<string[]>([]);
	const historyIndexRef = useRef(0);
	// An entry index disambiguates repeated URLs on either side of the current page.
	const actualIndexRef = useRef<number | null>(null);

	// The one model lookup: where does `targetUrl` sit relative to the current
	// modelled index? Neighbours first (the common Back/Forward step), then
	// a full scan; -1 when the model does not contain it.
	const findInModel = (targetUrl: string): number => {
		const stack = historyStackRef.current;
		const index = historyIndexRef.current;
		if (stack[index - 1] === targetUrl) return index - 1;
		if (stack[index + 1] === targetUrl) return index + 1;
		return stack.indexOf(targetUrl);
	};
	// URLs the pending compensating traversals are expected to land on.
	const suppressRef = useRef<string[]>([]);
	// URL a popstate-driven navigation is expected to commit next.
	const popstateLandingRef = useRef<string | null>(null);
	const seededHistoryRef = useRef<RouterHistory | null>(null);

	// Seed (or re-seed on history swap) the model from wherever the active
	// history currently is.
	useEffect(() => {
		if (seededHistoryRef.current !== history) {
			seededHistoryRef.current = history;
			if (!hasActualIndex) {
				historyStackRef.current = [urlOf(history.location())];
				historyIndexRef.current = 0;
			}
			actualIndexRef.current = history.index?.() ?? null;
			suppressRef.current = [];
			popstateLandingRef.current = null;
		}
	}, [history, hasActualIndex]);

	// Keep the model in sync with committed locations (no-index histories
	// only): popstate landings move the index to the matched entry;
	// everything else is a push (replace-to a new URL models as a push too —
	// neighbour relations stay correct). With an actual index this effect
	// only keeps `actualIndexRef` current.
	useEffect(() => {
		if (hasActualIndex) {
			const actualNow = history.index?.();
			if (actualNow !== undefined) actualIndexRef.current = actualNow;
			return;
		}
		if (!location.pathname) return;
		const url = `${location.pathname}${location.search ?? ''}`;
		const stack = historyStackRef.current;
		const index = historyIndexRef.current;
		if (popstateLandingRef.current === url) {
			popstateLandingRef.current = null;
			const found = findInModel(url);
			if (found >= 0) historyIndexRef.current = found;
			else {
				historyStackRef.current = [url];
				historyIndexRef.current = 0;
			}
			return;
		}
		if (stack[index] === url) return;
		stack.length = index + 1;
		stack.push(url);
		historyIndexRef.current = index + 1;
	}, [location.pathname, location.search, location.state, history, hasActualIndex]);

	useEffect(() => {
		const readHash = () => (history === browserHistory ? window.location.hash : '');
		let hash = readHash();
		const handler = async () => {
			const previousHash = hash;
			hash = readHash();
			const newLocation = history.location();
			const newUrl = urlOf(newLocation);
			// A compensating traversal landing back on the origin is not a user
			// navigation — swallow it. A different URL means the revert raced a
			// real user move: drop the stale expectation and process this event.
			if (suppressRef.current.length > 0) {
				const expected = suppressRef.current[0]!;
				if (newUrl === expected) {
					suppressRef.current.shift();
					const actualNow = history.index?.();
					if (actualNow !== undefined) actualIndexRef.current = actualNow;
					return;
				}
				suppressRef.current = [];
			}
			popstateLandingRef.current = null;

			const committedLocation = router.runtime.getLastCommittedLocation();
			const prevLocation = committedLocation && { ...committedLocation };

			// A confirmation belongs to one landing. A different traversal still needs a verdict.
			const replay = confirmedTraversalRef.current;
			confirmedTraversalRef.current = null;
			const actualNow = history.index?.();
			// Native anchors also emit popstate. Track the new position for blocker
			// compensation, but leave scrolling to the browser on fragment-only moves.
			if (
				previousHash !== hash &&
				!replay &&
				committedLocation &&
				urlOf(committedLocation) === newUrl &&
				location.state == null &&
				newLocation.state == null
			) {
				actualIndexRef.current = actualNow ?? null;
				return;
			}
			const origin = actualIndexRef.current;
			const confirmed =
				replay !== null &&
				urlOf(replay) === newUrl &&
				(actualNow === undefined || origin === null || actualNow - origin === replay.traversalDelta);

			// navigate() is the SINGLE decision point for blocking: it receives
			// the fully-shaped location (prevLocation attached) and reports
			// back whether it refused. This handler never re-decides with a
			// differently-shaped location — two verdicts can disagree (a
			// prevLocation-based predicate) and desync history from screen.
			// Compensation delta is computed up front (needed as the stored
			// target's traversalDelta when blocked); the go() itself happens
			// only on a blocked outcome.
			let delta = actualNow !== undefined && origin !== null ? origin - actualNow : 0;
			if (delta === 0) {
				const found = findInModel(newUrl);
				if (found >= 0 && found !== historyIndexRef.current) delta = historyIndexRef.current - found;
			}
			if (delta === 0) delta = 1;
			popstateLandingRef.current = newUrl;
			const outcome = await navigate({ ...newLocation, prevLocation, traversalDelta: -delta }, confirmed);
			if (!outcome.blocked) return;
			popstateLandingRef.current = null;

			// Blocked: the history already moved — traverse back to the origin.
			// actualIndexRef is deliberately not updated here: it still names
			// the origin, so a raced second move recomputes from the same
			// origin; the suppressed landing syncs it.
			suppressRef.current.push(
				urlOf(committedLocation ?? { pathname: location.pathname, search: location.search })
			);
			history.go(delta);
		};
		return history.listen(handler);
	}, [location.pathname, location.search, location.state, navigate, history]);

	useEffect(() => {
		navigate(history.location());
		return cancelInFlight;
	}, [navigate, cancelInFlight, history]);
};
