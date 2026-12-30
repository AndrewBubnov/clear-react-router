import { useCallback, useRef, useState } from 'react';

export type ActionAttemptOptions = {
	onSuccess?(arg: unknown): void;
	onError?(arg: unknown): void;
};

export type ActionAttemptResult = { data: unknown; error: Error | null };

/**
 * Shared attempt tracking for the stateful action hooks. Monotonic attempt
 * ids: only the latest attempt publishes `data`/`error` and fires callbacks
 * (after publishing, so a throwing callback cannot lose the settled result —
 * its throw still rejects the run). An active-run counter drives the pending
 * flag, so a slow older run keeps it on until it actually settles instead of
 * clearing it when a newer run finishes first. Callers pass a callback-free
 * action from `useAction` so stale runs cannot emit callbacks from inside it.
 */
export const useActionAttempts = <Payload>(
	currentAction: (data: Payload) => Promise<ActionAttemptResult>,
	options?: ActionAttemptOptions
) => {
	const [data, setData] = useState<unknown>();
	const [error, setError] = useState<Error | null>(null);
	const [isActive, setIsActive] = useState(false);
	const attemptRef = useRef(0);
	const activeRunsRef = useRef(0);

	const runAttempt = useCallback(
		async (payload: Payload): Promise<{ result: ActionAttemptResult; isLatest: boolean }> => {
			const attempt = ++attemptRef.current;
			activeRunsRef.current += 1;
			setIsActive(true);
			try {
				const result = await currentAction(payload);
				const isLatest = attempt === attemptRef.current;
				if (isLatest) {
					// Wrap in an updater: a function result is a legal `unknown`
					// payload and must reach the caller untouched, never be
					// invoked by React as a state updater.
					setData(() => result.data);
					setError(result.error);
					if (result.error) options?.onError?.(result.error);
					else options?.onSuccess?.(result.data);
				}
				return { result, isLatest };
			} finally {
				activeRunsRef.current -= 1;
				if (activeRunsRef.current === 0) setIsActive(false);
			}
		},
		[currentAction, options]
	);

	return { runAttempt, data, error, isActive };
};
