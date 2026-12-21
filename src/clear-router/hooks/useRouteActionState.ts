import { useCallback, useRef, useState } from 'react';
import { router } from '../instance';

type Options = {
	onSuccess?(arg: unknown): void;
	onError?(arg: unknown): void;
};

// useAction keeps its bare-function shape for event-handler ergonomics; this hook
// is its stateful sibling: run + reactive isPending, like useSubmitAction without
// the form bindings.
export const useRouteActionState = <Payload = Record<string, unknown>>(action: string, options?: Options) => {
	const currentAction = router.hooks.useAction<Payload>(action);
	const [data, setData] = useState<unknown>();
	const [error, setError] = useState<Error | null>(null);
	const [isPending, setIsPending] = useState(false);
	const attemptRef = useRef(0);
	const activeRunsRef = useRef(0);

	const run = useCallback(
		async (data: Payload) => {
			const attempt = ++attemptRef.current;
			activeRunsRef.current += 1;
			setIsPending(true);
			try {
				const result = await currentAction(data);
				// Older runs may settle after a newer one: only the latest attempt may
				// publish its result. Pending tracks all active runs, so a slow older
				// run keeps the indicator on until it actually settles.
				if (attempt === attemptRef.current) {
					// Publish before firing callbacks: a throwing onSuccess/onError must
					// not lose the settled result (its throw still rejects run()).
					setData(result.data);
					setError(result.error);
					if (result.error) options?.onError?.(result.error);
					else options?.onSuccess?.(result.data);
				}
				return result;
			} finally {
				activeRunsRef.current -= 1;
				if (activeRunsRef.current === 0) setIsPending(false);
			}
		},
		[currentAction, options]
	);

	return { run, isPending, data, error };
};
