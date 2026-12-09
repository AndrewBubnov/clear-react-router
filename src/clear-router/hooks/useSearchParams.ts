import { useCallback, useMemo, useRef } from 'react';
import { router } from '../instance';

type UseSearchParamsReturn = {
	searchParams: URLSearchParams;
	getSearchParams(arg: string): string | string[];
	setSearchParams: {
		(param: string, value: string | string[]): void;
		(param: (prevState: URLSearchParams) => URLSearchParams): void;
	};
};

export const useSearchParams = (): UseSearchParamsReturn => {
	const { useRouteDataSelector, useNavigate } = router.hooks;
	const location = useRouteDataSelector(state => state.location);
	const { search = window.location.search } = location;
	const navigate = useNavigate();

	const searchParams = useMemo(() => new URLSearchParams(search), [search]);

	const getSearchParams = useCallback(
		(param: string) => {
			const allValues = searchParams.getAll(param);
			return allValues.length > 1 ? allValues : (allValues[0] ?? '');
		},
		[searchParams]
	);

	// Same-tick calls must not stack parallel navigations built from the same
	// render-stale search: each launch would race its own flight, the last commit
	// would win, and an intermediate value would freeze the URL (earlier intents
	// lost). Chained through the store promise, every call reads the committed
	// search of the previous call, so intents compose and the last one wins.
	const chainRef = useRef<Promise<void>>(Promise.resolve());
	const setSearchParams = useCallback(
		(param: string | ((prevState: URLSearchParams) => URLSearchParams), value?: string | string[]) => {
			chainRef.current = chainRef.current.then(async () => {
				const { location: live } = router.hooks.useRouteData();
				const currentParams = new URLSearchParams(live.search);
				if (typeof param === 'string' && value !== undefined) {
					currentParams.delete(param);
					const values = Array.isArray(value) ? value : [value];
					values.forEach(v => currentParams.append(param, v));
				} else if (typeof param === 'function') {
					const next = param(currentParams);
					if (next !== currentParams) Object.assign(currentParams, next);
				} else {
					throw new Error('useSearchParams first argument must be either function or string');
				}
				const newSearch = currentParams.toString();
				const targetSearch = newSearch ? `?${newSearch}` : '';
				// Identical parameters are a no-op: the navigation would only push a
				// duplicate history entry. The previous chained call has committed by
				// now, so the live store location is the right comparison basis.
				if (targetSearch === (live.search ?? '')) return;
				await navigate({ ...live, search: targetSearch });
			});
		},
		[navigate]
	);

	return { searchParams, getSearchParams, setSearchParams };
};
