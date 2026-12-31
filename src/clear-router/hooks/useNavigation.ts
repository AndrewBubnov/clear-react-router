import { useEffect, useRef } from 'react';
import { router } from '../instance';
import { confirmedTraversalRef } from '../config/routerConfig';
import type { Location, RouterHistory } from '../types';

const urlOf = (location: Pick<Location, 'pathname' | 'search'>) =>
	`${location.pathname ?? ''}${location.search ?? ''}`;

export const useNavigation = (history: RouterHistory) => {
	const { navigate, cancelInFlight } = router.runtime;
	const { useRouteDataSelector } = router.hooks;
	const location = useRouteDataSelector(state => state.location);
	// Model of the session-history entries this router has committed (URLs +
	// index), used ONLY for history implementations without an actual index
	// (plain browser History API): direction/magnitude of a compensating
	// traversal cannot be derived from URLs alone there. Implementations
	// exposing `index()` (memory, Navigation API) bypass the model entirely
	// — deltas come from the real indices. Entries created before this hook
	// mounted (or outside the router) are simply not in the model; traversals
	// to them rebase it on landing.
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
			historyStackRef.current = [urlOf(history.location())];
			historyIndexRef.current = 0;
			actualIndexRef.current = history.index?.() ?? null;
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
			const actualNow = history.index?.();
			const actualBefore = actualIndexRef.current;
			if (actualNow !== undefined && actualBefore !== null) {
				actualIndexRef.current = actualNow;
				const nextIndex = index + (actualNow - actualBefore);
				if (stack[nextIndex] === url) {
					historyIndexRef.current = nextIndex;
					return;
				}
				// The model drifted from the implementation stack — fall
				// through to the URL heuristic/rebase below.
			}
			const found = findInModel(url);
			if (found >= 0) historyIndexRef.current = found;
			else {
				historyStackRef.current = [url];
				historyIndexRef.current = 0;
			}
			return;
		}
		if (stack[index] === url) {
			const actualNow = history.index?.();
			if (actualNow !== undefined) actualIndexRef.current = actualNow;
			return;
		}
		stack.length = index + 1;
		stack.push(url);
		historyIndexRef.current = index + 1;
		const actualNow = history.index?.();
		if (actualNow !== undefined) actualIndexRef.current = actualNow;
	}, [location.pathname, location.search, location.state, history]);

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
