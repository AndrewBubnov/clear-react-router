import { useCallback, useEffect, useMemo, useRef } from 'react';
import { router } from '../instance';
import { useLocation } from './useLocation';
import { BlockerState, Location, SetStateFn } from '../types';

type UseBlockerReturnValue = {
	state: BlockerState;
	process(): void;
	reset(): void;
};

type BlockerCallback = {
	location: Location;
	nextLocation: Location | null;
	context: Record<string, unknown>;
};

type BlockerOwner = { shouldBlock: boolean };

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

export const useBlocker = (blockerFn: (args: BlockerCallback) => boolean): UseBlockerReturnValue => {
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
	const ownerRef = useRef<BlockerOwner>({ shouldBlock });

	useEffect(() => {
		const owner = ownerRef.current;
		blockerOwners.push(owner);
		applyTopBlocker(setBlockerState, setNextLocation);
		return () => {
			const index = blockerOwners.lastIndexOf(owner);
			if (index === -1) return;
			const wasTop = index === blockerOwners.length - 1;
			blockerOwners.splice(index, 1);
			if (wasTop) applyTopBlocker(setBlockerState, setNextLocation);
		};
	}, [setBlockerState, setNextLocation]);

	useEffect(() => {
		const owner = ownerRef.current;
		owner.shouldBlock = shouldBlock;
		if (blockerOwners[blockerOwners.length - 1] === owner) applyTopBlocker(setBlockerState, setNextLocation);
	}, [setBlockerState, setNextLocation, shouldBlock]);

	const processHandler = useCallback(async () => {
		if (blockerOwners[blockerOwners.length - 1] !== ownerRef.current) return;
		if (!nextLocation) return;
		const target = nextLocation;
		setBlockerState('unblocked');
		await navigate(target);
		setNextLocation(null);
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
