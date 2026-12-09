import { useCallback, useEffect, useRef } from 'react';
import { router } from '../instance';
import { routerConfig } from '../config/routerConfig';
import { ScrollRestorationBehavior } from '../types';

export const useRestoreScroll = (behavior?: ScrollRestorationBehavior) => {
	const { useScrollRestoration } = router.hooks;
	const { defaultScrollRestorationBehavior = 'auto' } = routerConfig;
	const restore = useScrollRestoration(behavior ?? defaultScrollRestorationBehavior);
	// The instance hook returns a fresh closure per call (it reads the stores
	// live), so forward through a ref to keep this hook's identity stable:
	// consumers put the returned function in effect dependency arrays.
	const restoreRef = useRef(restore);
	useEffect(() => {
		restoreRef.current = restore;
	});
	return useCallback(() => restoreRef.current(), []);
};
