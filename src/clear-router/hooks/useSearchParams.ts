import { useCallback, useEffect, useMemo, useRef } from 'react';
import { router } from '../instance';
import { navigationSeqRef } from '../config/routerConfig';
import { toCacheKey } from '../utils/utils';

type SetSearchParamsOptions = {
	/** Rewrite the current history entry instead of pushing a new one. */
	replace?: boolean;
};

type UseSearchParamsReturn = {
	searchParams: URLSearchParams;
	getSearchParams(arg: string): string | string[];
	setSearchParams: {
		/** Absolute form: sets `param` to `value` (an array appends repeated keys). In a same-tick burst the last call wins. */
		(param: string, value: string | string[], options?: SetSearchParamsOptions): void;
		/** Functional form: receives the latest committed params. Use for read-modify-write intents (toggles, multi-select) — a value precomputed from a render snapshot overwrites sibling intents in a burst. */
		(
			param: (prevState: URLSearchParams) => URLSearchParams,
			options?: SetSearchParamsOptions
		): void;
	};
};

// Same-tick calls must not stack parallel navigations built from the same
// render-stale search: each launch would race its own flight, the last commit
// would win, and an intermediate value would freeze the URL (earlier intents
// lost). The chain is module-wide because sibling components each own a hook
// instance but share the one router store; chaining through the committed
// search lets every call compose with the previous one.
let searchParamsChain = { seq: navigationSeqRef.current, tail: Promise.resolve() };

export const useSearchParams = (): UseSearchParamsReturn => {
	const { useRouteDataSelector, useNavigate } = router.hooks;
	const location = useRouteDataSelector(state => state.location);
	const { search = router.runtime.getHistory().location().search ?? '' } = location;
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
		(
			param: string | ((prevState: URLSearchParams) => URLSearchParams),
			valueOrOptions?: string | string[] | SetSearchParamsOptions,
			maybeOptions?: SetSearchParamsOptions
		) => {
			const value = typeof param === 'string' ? (valueOrOptions as string | string[] | undefined) : undefined;
			const options = typeof param === 'string' ? maybeOptions : (valueOrOptions as SetSearchParamsOptions | undefined);
			// A separate navigation or reset supersedes the whole queue, even if
			// its loader ignores abort and never settles.
			if (searchParamsChain.seq !== navigationSeqRef.current) {
				searchParamsChain = { seq: navigationSeqRef.current, tail: Promise.resolve() };
			}
			const chain = searchParamsChain;
			const run = async () => {
				if (cancelledRef.current || chain.seq !== navigationSeqRef.current) return;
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
				// Identical params are a no-op: the navigation would only push a
				// duplicate history entry. Compare canonical keys, not raw strings,
				// so `%20` vs `+` and reordered params do not count as a change.
				// The previous chained call has committed by now, so the live store
				// location is the right comparison basis.
				if (
					toCacheKey(`${live.pathname}${live.search ?? ''}`) ===
					toCacheKey(`${live.pathname}${targetSearch}`)
				)
					return;
				const navigation = navigate({
					pathname: live.pathname,
					search: targetSearch,
					state: live.state,
					prevLocation: router.runtime.getLastCommittedLocation(),
					replace: options?.replace,
				});
				// One accepted navigation advances the sequence synchronously once.
				// A synchronous redirect advances it again and owns a different queue.
				if (navigationSeqRef.current === chain.seq + 1) chain.seq = navigationSeqRef.current;
				await navigation;
			};
			// A throwing updater must not poison the chain: on a rejected chain
			// every later call would skip its runner and silently stop working.
			// The API returns void, so there is no caller to throw to — log and
			// keep the chain resolved for the next call.
			chain.tail = chain.tail.then(run).catch((error: unknown) => {
				console.error('[clear-router] setSearchParams failed:', error);
			});
		},
		[navigate]
	);

	return { searchParams, getSearchParams, setSearchParams };
};
