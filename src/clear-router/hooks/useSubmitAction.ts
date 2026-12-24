import { SubmitEvent, useCallback } from 'react';
import { router } from '../instance';
import { useActionAttempts } from './useActionAttempts';

type Options = {
	onSuccess?(arg: unknown): void;
	onError?(arg: unknown): void;
	autoReset?: boolean;
};

export const useSubmitAction = <Payload = Record<string, unknown>>(action: string, options?: Options) => {
	// Callback-free action: the shared attempt tracker fires onSuccess/onError
	// itself, only for the latest attempt (stale completions stay silent).
	const currentAction = router.hooks.useAction<Payload>(action);
	const { runAttempt, data, error, isActive } = useActionAttempts(currentAction, options);

	const submit = useCallback(async (payload: Payload) => (await runAttempt(payload)).result, [runAttempt]);

	const onSubmit = useCallback(
		async (evt: SubmitEvent<HTMLFormElement>) => {
			evt.preventDefault();
			const target = evt.target as HTMLFormElement;
			// FormData carries untyped string fields; the caller owns the shape they
			// promised with the Payload type argument.
			const { result, isLatest } = await runAttempt(Object.fromEntries(new FormData(target)) as Payload);
			const preventReset = options?.autoReset === false;
			// Only the latest submit may reset: a stale success landing after the
			// user started typing again must not wipe the form.
			if (!preventReset && isLatest && !result.error) target.reset();
		},
		[options?.autoReset, runAttempt]
	);

	return { submit, onSubmit, data, error, isSubmitting: isActive };
};
