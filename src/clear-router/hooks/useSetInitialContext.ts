import { useEffect } from 'react';
import { router } from '../instance';
import { routerConfig } from '../config/routerConfig';
import { RouterProps } from '../types';

export const useSetInitialContext = (initialContext?: RouterProps['context']) => {
	const [, setContext] = router.hooks.useContextState();

	useEffect(() => {
		routerConfig.initialContext = initialContext;
		if (initialContext) setContext(prev => ({ ...prev, ...initialContext }));
		return () => {
			if (routerConfig.initialContext === initialContext) routerConfig.initialContext = undefined;
		};
	}, [initialContext, setContext]);
};
