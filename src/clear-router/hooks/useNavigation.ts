import { useEffect, useRef } from 'react';
import { router } from '../instance';
import { blockerBypassRef, evaluateBlocker, navigationSeqRef } from '../config/routerConfig';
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
	// Last known index inside the history implementation itself (memory
	// histories expose one; the browser API does not). Synced at every
	// commit, it makes traversal deltas exact even when URLs repeat —
	// the URL model alone cannot tell a Forward to /a from a Back to /a
	// when both neighbours of the origin entry are /a.
	const actualIndexRef = useRef<number | null>(null);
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

			// Attempt-time verdict for this candidate — destination-aware
			// predicates (block only /checkout, allow /safe) are invisible to
			// the render-time armed state; fall back to it when no owner is
			// mounted. A confirmed chain's bypass (process() replaying a
			// traversal in the same tick that set `unblocked` — this closure
			// may still say `blocked` on synchronous histories) is scoped to
			// that chain's sequence and passes before stickiness; any other
			// traversal is evaluated normally.
			const verdict = blockerState === 'blocked' ? null : evaluateBlocker(newLocation, navigationSeqRef.current);
			const shouldBlockAttempt =
				!(blockerBypassRef.current?.seqs.has(navigationSeqRef.current) ?? false) &&
				(blockerState === 'blocked' || (verdict ?? blockerState === 'charged'));
			if (shouldBlockAttempt) {
				// The history already moved; traverse back to the origin entry.
				// When the implementation exposes its actual index (memory),
				// the compensation delta is exact — origin index minus
				// destination index — even when neighbouring entries share a
				// URL and direction is ambiguous from the URL alone. The URL
				// model is only the fallback for implementations without an
				// index (browser), defaulting to the legacy single forward
				// step when the target entry is not in the model.
				// actualIndexRef is deliberately not updated here: it still
				// names the origin, so a raced second move recomputes from
				// the same origin; the suppressed landing syncs it.
				let delta = 0;
				const actualNow = history.index?.();
				if (actualNow !== undefined && actualIndexRef.current !== null) {
					delta = actualIndexRef.current - actualNow;
				}
				if (delta === 0) {
					const stack = historyStackRef.current;
					const index = historyIndexRef.current;
					if (stack[index - 1] === newUrl) delta = 1;
					else if (stack[index + 1] === newUrl) delta = -1;
					else {
						const found = stack.indexOf(newUrl);
						if (found >= 0 && found !== index) delta = index - found;
					}
				}
				if (delta === 0) delta = 1;
				// Let navigate() register the block + target (it re-evaluates
				// and refuses) — unless already blocked, where it keeps the
				// first target untouched. The stored target carries the
				// ORIGINAL traversal delta (-compensation) so process() can
				// replay this very Back/Forward instead of pushing the
				// destination as a new entry.
				if (blockerState !== 'blocked')
					await navigate({ ...newLocation, prevLocation, traversalDelta: -delta });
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
