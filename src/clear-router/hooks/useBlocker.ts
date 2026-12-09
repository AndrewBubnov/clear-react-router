import { useCallback, useEffect, useMemo, useRef } from 'react';
import { router } from '../instance';
import { useLocation } from './useLocation';
import { BlockerState, Location } from '../types';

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

export const useBlocker = (blockerFn: (args: BlockerCallback) => boolean): UseBlockerReturnValue => {
	const {
		hooks: { useBlockerState, useContextState, useBlockedTargetState },
		runtime: { navigate },
	} = router;

	const [blockerState, setBlockerState] = useBlockerState();
	const [nextLocation, setNextLocation] = useBlockedTargetState();
	const [context] = useContextState();
	const location = useLocation();
	const wasArmedRef = useRef(false);

	const args = useMemo(() => ({ location, nextLocation, context }), [context, location, nextLocation]);

	const shouldBlock = blockerFn(args);

	// The blocker state is a shared singleton: with several blockers mounted
	// the last effect wins, so one armed blocker per screen is the contract.
	useEffect(() => {
		wasArmedRef.current = shouldBlock;
		setBlockerState(shouldBlock ? 'charged' : 'unblocked');
	}, [setBlockerState, shouldBlock]);

	// An armed blocker that unmounts must release the shared state: otherwise
	// it stays 'charged' (or 'blocked' with a pending target) with no dialog
	// owner left to process/reset, cancelling every later navigation forever.
	useEffect(
		() => () => {
			if (!wasArmedRef.current) return;
			setBlockerState('unblocked');
			setNextLocation(null);
		},
		[setBlockerState, setNextLocation]
	);

	const processHandler = useCallback(async () => {
		if (!nextLocation) return;
		const target = nextLocation;
		setBlockerState('unblocked');
		await navigate(target);
		setNextLocation(null);
	}, [navigate, nextLocation, setBlockerState, setNextLocation]);

	const resetHandler = useCallback(() => {
		setBlockerState('charged');
		setNextLocation(null);
	}, [setBlockerState, setNextLocation]);

	return {
		state: blockerState,
		process: processHandler,
		reset: resetHandler,
	};
};
