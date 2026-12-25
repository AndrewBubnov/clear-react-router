import { useCallback } from 'react';
import { router } from '../instance';
import { useActionAttempts } from './useActionAttempts';

type Options = {
	onSuccess?(arg: unknown): void;
	onError?(arg: unknown): void;
};

// useAction keeps its bare-function shape for event-handler ergonomics; this hook
// is its stateful sibling: run + reactive isPending, like useSubmitAction without
// the form bindings. Attempt tracking (latest-only publish + callbacks, pending
// across overlapping runs) lives in useActionAttempts, shared with useSubmitAction.
export const useRouteActionState = <Payload = Record<string, unknown>>(action: string, options?: Options) => {
	const currentAction = router.hooks.useAction<Payload>(action);
	const { runAttempt, data, error, isActive } = useActionAttempts(currentAction, options);

	const run = useCallback(async (payload: Payload) => (await runAttempt(payload)).result, [runAttempt]);

	return { run, isPending: isActive, data, error };
};
