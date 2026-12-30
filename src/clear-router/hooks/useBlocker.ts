import { useCallback, useEffect, useMemo, useRef } from 'react';
import { router } from '../instance';
import { useLocation } from './useLocation';
import { blockerBypassRef, blockerEvaluatorRef, navigationSeqRef } from '../config/routerConfig';
import { BlockerCallback, BlockerState, Location, SetStateFn } from '../types';

type UseBlockerReturnValue = {
	state: BlockerState;
	process(): void;
	reset(): void;
};

type BlockerOwner = {
	shouldBlock: boolean;
	/** Attempt-time evaluation: this owner's latest callback against a candidate target. */
	evaluate: (nextLocation: Location) => boolean;
};

/** Point the core's attempt-time registry at the topmost owner (or clear it). */
const syncTopBlockerEvaluator = () => {
	const top = blockerOwners[blockerOwners.length - 1];
	blockerEvaluatorRef.current = top ? nextLocation => top.evaluate(nextLocation) : null;
};

// The last-mounted blocker owns the shared state ("last mounted wins"). Keep the
// mounted instances in order so removing or updating a lower one cannot release
// the block held by the topmost remaining owner.
const blockerOwners: BlockerOwner[] = [];

const applyTopBlocker = (setBlockerState: SetStateFn<BlockerState>, setNextLocation: SetStateFn<Location | null>) => {
	const shouldBlock = blockerOwners[blockerOwners.length - 1]?.shouldBlock ?? false;
	setBlockerState(shouldBlock ? 'charged' : 'unblocked');
	// Any pending target belonged to the previous effective blocker.
	setNextLocation(null);
};

export const useBlocker = (blockerFn: BlockerCallback): UseBlockerReturnValue => {
	const {
		hooks: { useBlockerState, useContextState, useBlockedTargetState },
		runtime: { navigate },
	} = router;

	const [blockerState, setBlockerState] = useBlockerState();
	const [nextLocation, setNextLocation] = useBlockedTargetState();
	const [context] = useContextState();
	const location = useLocation();

	const args = useMemo(() => ({ location, nextLocation, context }), [context, location, nextLocation]);

	const shouldBlock = blockerFn(args);
	// The owner object is stable for the component's lifetime; effects update its
	// latest decision after commit so an aborted render never mutates the stack.
	// `evaluate` starts from this render's values and is refreshed by the update
	// effect below — the core only ever reads it through the registry that the
	// same effects maintain for the topmost owner.
	const ownerRef = useRef<BlockerOwner>({
		shouldBlock,
		evaluate: nextLocation => blockerFn({ location, nextLocation, context }),
	});

	useEffect(() => {
		const owner = ownerRef.current;
		blockerOwners.push(owner);
		applyTopBlocker(setBlockerState, setNextLocation);
		syncTopBlockerEvaluator();
		return () => {
			const index = blockerOwners.lastIndexOf(owner);
			if (index === -1) return;
			const wasTop = index === blockerOwners.length - 1;
			blockerOwners.splice(index, 1);
			if (wasTop) {
				applyTopBlocker(setBlockerState, setNextLocation);
				syncTopBlockerEvaluator();
			}
		};
	}, [setBlockerState, setNextLocation]);

	useEffect(() => {
		const owner = ownerRef.current;
		owner.shouldBlock = shouldBlock;
		owner.evaluate = nextLocation => blockerFn({ location, nextLocation, context });
		if (blockerOwners[blockerOwners.length - 1] === owner) {
			syncTopBlockerEvaluator();
			// A blocked attempt is sticky: re-evaluating the predicate against
			// the now-known target (destination predicates flip exactly here)
			// must not release it — only process()/reset() settle a block.
			if (blockerState !== 'blocked') applyTopBlocker(setBlockerState, setNextLocation);
		}
	}, [setBlockerState, setNextLocation, shouldBlock, blockerState, blockerFn, location, context]);

	const processHandler = useCallback(async () => {
		if (blockerOwners[blockerOwners.length - 1] !== ownerRef.current) return;
		if (!nextLocation) return;
		const target = nextLocation;
		setBlockerState('unblocked');
		// The confirmed navigation bypasses attempt-time re-evaluation (the
		// predicate would block it all over again) — including any redirect
		// the confirmed target itself launches while it settles. The bypass
		// is scoped to this chain's navigation sequence (registered by
		// navigate() as it bumps): unrelated attempts made while the
		// confirmed flight is still pending are evaluated normally.
		// Seed the chain with the last issued navigation sequence, and pass
		// it explicitly as the parent of the confirmed navigate() below:
		// membership is by explicit parentage, never by inheriting whatever
		// the global sequence currently holds.
		const chainSeed = navigationSeqRef.current;
		const chain = { seqs: new Set<number>([chainSeed]) };
		blockerBypassRef.current = chain;
		try {
			if (target.traversalDelta) {
				// The blocked attempt came from Back/Forward: replay that very
				// traversal against the existing entries instead of navigating
				// to the target as a fresh push (which would add a duplicate
				// entry and make the next Back reopen the page just left).
				// Navigate only once the traversal lands (history already on
				// the target entry), so the commit rewrites that entry in
				// place; the popstate handler's own navigation to the same
				// target is superseded by sequence, as usual.
				const history = router.runtime.getHistory();
				await new Promise<void>((resolve, reject) => {
					const unlisten = history.listen(() => {
						unlisten();
						navigate(target, chainSeed).then(resolve, reject);
					});
					history.go(target.traversalDelta!);
				});
			} else {
				await navigate(target, chainSeed);
			}
		} finally {
			// Clear only this chain — a reset or a newer confirmation may have
			// replaced it meanwhile, and that successor is never clobbered.
			if (blockerBypassRef.current === chain) blockerBypassRef.current = null;
			setNextLocation(null);
		}
	}, [navigate, nextLocation, setBlockerState, setNextLocation]);

	const resetHandler = useCallback(() => {
		if (blockerOwners[blockerOwners.length - 1] !== ownerRef.current) return;
		setBlockerState('charged');
		setNextLocation(null);
	}, [setBlockerState, setNextLocation]);

	return {
		state: blockerState,
		process: processHandler,
		reset: resetHandler,
	};
};
