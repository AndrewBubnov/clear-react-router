import { useCallback, useState } from 'react';
import { router } from '../instance';

type Options = {
	onSuccess?(arg: unknown): void;
	onError?(arg: unknown): void;
};

// useAction keeps its bare-function shape for event-handler ergonomics; this hook
// is its stateful sibling: run + reactive isPending, like useSubmitAction without
// the form bindings.
export const useRouteActionState = <Payload = Record<string, unknown>>(action: string, options?: Options) => {
	const currentAction = router.hooks.useAction<Payload>(action, options);
	const [data, setData] = useState<unknown>();
	const [error, setError] = useState<Error | null>(null);
	const [isPending, setIsPending] = useState(false);

	const run = useCallback(
		async (data: Payload) => {
			setIsPending(true);
			const result = await currentAction(data);
			setIsPending(false);
			setData(result.data);
			setError(result.error);
			return result;
		},
		[currentAction]
	);

	return { run, isPending, data, error };
};
