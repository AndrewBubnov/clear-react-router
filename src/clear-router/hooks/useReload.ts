import { useEffect } from 'react';
import { router } from '../instance';
import { routerConfig } from '../config/routerConfig';

// Listeners stay registered for the mounted tree's lifetime and consult the
// live config at fire time: toggling `revalidateOnFocus`/`revalidateOnReconnect`
// props after mount (which only rewrites routerConfig) must start/stop
// revalidation without remounting.
export const useReload = () => {
	const { invalidate } = router.runtime;

	useEffect(() => {
		const handler = () => {
			if (routerConfig.revalidateOnFocus && document.visibilityState === 'visible')
				invalidate(undefined, { staleOnly: true });
		};
		document.addEventListener('visibilitychange', handler);
		return () => document.removeEventListener('visibilitychange', handler);
	}, [invalidate]);

	useEffect(() => {
		const handler = () => {
			if (routerConfig.revalidateOnReconnect) invalidate(undefined, { staleOnly: true });
		};
		window.addEventListener('online', handler);
		return () => window.removeEventListener('online', handler);
	}, [invalidate]);
};
