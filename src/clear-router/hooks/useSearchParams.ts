import { useCallback, useEffect, useMemo, useRef } from 'react';
import { router } from '../instance';
import { routerConfig } from '../config/routerConfig';

type UseSearchParamsReturn = {
	searchParams: URLSearchParams;
	getSearchParams(arg: string): string | string[];
	setSearchParams: {
		/** Absolute form: sets `param` to `value` (an array appends repeated keys). In a same-tick burst the last call wins. */
		(param: string, value: string | string[]): void;
		/** Functional form: receives the latest committed params. Use for read-modify-write intents (toggles, multi-select) — a value precomputed from a render snapshot overwrites sibling intents in a burst. */
		(param: (prevState: URLSearchParams) => URLSearchParams): void;
	};
};

// Same-tick calls must not stack parallel navigations built from the same
// render-stale search: each launch would race its own flight, the last commit
// would win, and an intermediate value would freeze the URL (earlier intents
// lost). The chain is module-wide because sibling components each own a hook
// instance but share the one router store; chaining through the committed
// search lets every call compose with the previous one.
let searchParamsChain: Promise<void> = Promise.resolve();
let searchParamsChainGeneration = routerConfig.resetGeneration;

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

	// Queued chain runs must not outlive this hook instance (unmount) or the
	// router reset: otherwise they navigate against whatever mount/live
	// location exists by the time they finally execute.
	const cancelledRef = useRef(false);
	useEffect(() => {
		cancelledRef.current = false;
		return () => {
			cancelledRef.current = true;
		};
	}, []);
	const setSearchParams = useCallback(
		(param: string | ((prevState: URLSearchParams) => URLSearchParams), value?: string | string[]) => {
			const resetGeneration = routerConfig.resetGeneration;
			const run = async () => {
				if (cancelledRef.current || resetGeneration !== routerConfig.resetGeneration) return;
				const { location: live } = router.hooks.useRouteData();
				let currentParams = new URLSearchParams(live.search);
				if (typeof param === 'string' && value !== undefined) {
					currentParams.delete(param);
					const values = Array.isArray(value) ? value : [value];
					values.forEach(v => currentParams.append(param, v));
				} else if (typeof param === 'function') {
					// The updater may return a fresh URLSearchParams or mutate and
					// return prev — either way its result is the next search state.
					currentParams = param(currentParams);
				} else {
					throw new Error('useSearchParams first argument must be either function or string');
				}
				const newSearch = currentParams.toString();
				const targetSearch = newSearch ? `?${newSearch}` : '';
				// Identical parameters are a no-op: the navigation would only push a
				// duplicate history entry. The previous chained call has committed by
				// now, so the live store location is the right comparison basis.
				if (targetSearch === (live.search ?? '')) return;
				await navigate({
					pathname: live.pathname,
					search: targetSearch,
					state: live.state,
					prevLocation: { pathname: live.pathname, search: live.search },
				});
			};
			if (resetGeneration !== searchParamsChainGeneration) {
				searchParamsChain = Promise.resolve();
				searchParamsChainGeneration = resetGeneration;
			}
			// A throwing updater must not poison the chain: on a rejected chain
			// every later call would skip its runner and silently stop working.
			// The API returns void, so there is no caller to throw to �?" log and
			// keep the chain resolved for the next call.
			searchParamsChain = searchParamsChain.then(run).catch((error: unknown) => {
				console.error('[clear-router] setSearchParams failed:', error);
			});
		},
		[navigate]
	);

	return { searchParams, getSearchParams, setSearchParams };
};
