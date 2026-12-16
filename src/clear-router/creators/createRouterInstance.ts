import { create, useGlobalState } from '../create';
import { createNavigate } from '../runtime/navigate';
import { createInvalidate } from '../runtime/invalidate';
import { createPublishRefresh } from '../runtime/publish';
import { createPrefetch } from '../runtime/prefetch';
import { createRevalidateCache } from '../runtime/revalidateCache';
import { createCacheSnapshot } from '../runtime/syncCacheSnapshot';
import { createResetRouterState } from '../runtime/resetRouterState';
import {
	formatSearchObject,
	getParams,
	getBreadcrumbs,
	getPartialLoaderArgs,
	interpolatePath,
	isVerticalScroll,
	splitPathAndSearch,
	toCacheKey,
} from '../utils/utils';
import { EMPTY_LOADER_STATE, WINDOW_LEFT, WINDOW_TOP } from '../constants';
import { routerConfig } from '../config/routerConfig';
import {
	BlockerState,
	CacheSnapshot,
	LoaderStateItem,
	LoadingPromise,
	Location,
	NavigatePathInput,
	NavigationLocation,
	Options,
	RouteData,
	RouterState,
	RouterType,
	ScrollMap,
	ScrollRestorationBehavior,
	Synchronizer,
} from '../types';

export const createRouterInstance = (synchronizer: Synchronizer): RouterType => {
	const loaderMap = new Map<string, LoaderStateItem>();
	const loadingPromises = new Map<string, LoadingPromise>();
	const cacheSnapshotState = create<CacheSnapshot>([]);

	const routerState: RouterState = {
		routeDataState: create<RouteData>({
			routeItem: undefined,
			location: {} as Location,
			status: 'idle',
			loaderState: EMPTY_LOADER_STATE,
		}),
		scrollMapState: create<ScrollMap>({}),
		contextState: create<Record<string, unknown>>({}),
		blockerState: create<BlockerState>('unblocked'),
		blockedTargetState: create<Location | null>(null),
		cacheSnapshotState,
		loaderMap,
		loadingPromises,
	};

	const syncCacheSnapshot = () => {
		if (routerConfig.enableCacheSnapshot)
			cacheSnapshotState.setState(createCacheSnapshot(loaderMap, loadingPromises));
	};
	const revalidateCache = createRevalidateCache(routerState, syncCacheSnapshot);
	// One publication gate for the whole instance: background refreshes may not
	// create their own copy of the ownership rule.
	const publish = createPublishRefresh(routerState.routeDataState);
	const navigate = createNavigate(routerState, revalidateCache, syncCacheSnapshot, publish);
	const invalidate = createInvalidate(routerState, revalidateCache, syncCacheSnapshot, publish);
	const resetRouterState = createResetRouterState(routerState, syncCacheSnapshot, () => {
		revalidateCache.cancelFlights();
		navigate.cancelInFlight();
	});

	const prefetch = createPrefetch(routerState, revalidateCache);

	const getCurrentAction = (actionKey: string) => {
		const { routeItem, location } = routerState.routeDataState.getState();
		if (!routeItem)
			throw new Error(
				`Route not found: useSubmitAction/useAction can only be called from a rendered route — no route matches "${location.pathname}".`
			);
		if (!routeItem.actions)
			throw new Error(
				`Route "${routeItem.pattern}" declares no actions — actions are per-leaf and are not inherited ` +
					'from parent routes (unlike layout/externalCache); declare them on the route that calls the hook.'
			);
		const action = routeItem.actions(getPartialLoaderArgs(routerState.contextState, location, routeItem))[
			actionKey
		];
		if (!action) throw new Error(`Action "${actionKey}" not found`);
		return action;
	};

	// One function per instance: usePrefetch() must return a stable identity so
	// the result can live in effect dependency arrays.
	const prefetchTarget = (arg: string | Location, signal?: AbortSignal) => {
		if (typeof arg === 'string') {
			const [pathname, search] = splitPathAndSearch(arg);
			return prefetch({ pathname, search }, signal);
		}
		return prefetch(arg, signal);
	};

	// One function per instance: useNavigate() must be stable so handlers and
	// effect dependencies do not churn on every render.
	const navigateFromHook = async (arg: NavigationLocation | NavigatePathInput | string | -1) => {
		const { location } = routerState.routeDataState.getState();
		const prevLocation = { pathname: location.pathname, search: location.search };
		if (arg === -1) return history.go(arg);
		if (typeof arg === 'string') {
			// The search part keeps its leading '?' - Location.search carries
			// it everywhere (Link, window.location, cache keys).
			const [pathname, search] = splitPathAndSearch(arg);
			if (pathname !== location.pathname || search !== location.search) {
				await navigate({ pathname, search, prevLocation });
			}
			return;
		}
		if (typeof arg === 'object' && arg !== null && 'path' in arg && arg.path !== undefined) {
			const { path, params, ...rest } = arg;
			const search = typeof rest.search === 'object' ? formatSearchObject(rest.search) : (rest.search ?? '');
			await navigate({ ...rest, pathname: interpolatePath(path, params ?? {}), search, prevLocation });
			return;
		}
		if (typeof arg === 'object' && arg !== null && !('path' in arg)) {
			const search = typeof arg.search === 'object' ? formatSearchObject(arg.search) : arg.search;
			await navigate({ ...arg, search, prevLocation });
		}
	};

	type ActionHookOptions = NonNullable<Options>;
	type ActionHookResult = { data: unknown; error: Error | null };
	type ActionHookFunction = (input: unknown) => Promise<ActionHookResult>;
	type ActionHookEntry = { fn: ActionHookFunction; options: ActionHookOptions };

	// Cache by callback identity, not by the options object literal: a component
	// can pass `{ onSuccess }` inline on every render and still keep the action
	// stable. The same action with different callbacks gets its own function.
	const missingActionCallback = {};
	const actionHookCache = new WeakMap<object, WeakMap<object, Map<string, ActionHookEntry>>>();
	const getActionHook = (action: string, options?: Options): ActionHookFunction => {
		const normalized = options ?? {};
		const onSuccessKey = normalized.onSuccess ?? missingActionCallback;
		const onErrorKey = normalized.onError ?? missingActionCallback;
		let byError = actionHookCache.get(onSuccessKey);
		if (!byError) {
			byError = new WeakMap();
			actionHookCache.set(onSuccessKey, byError);
		}
		let byAction = byError.get(onErrorKey);
		if (!byAction) {
			byAction = new Map();
			byError.set(onErrorKey, byAction);
		}
		const existing = byAction.get(action);
		if (existing) {
			existing.options = normalized;
			return existing.fn;
		}
		const entry: ActionHookEntry = {
			options: normalized,
			fn: async (input: unknown) => {
				try {
					const currentAction = getCurrentAction(action);
					const { location } = routerState.routeDataState.getState();
					const path = toCacheKey(`${location.pathname}${location.search ?? ''}`);
					// The runtime receives the payload through the stringly-typed hook seam;
					// the ActionHandler slot itself is never callable (`never` parameter).
					const data = await (currentAction as (arg: unknown) => unknown)(input);
					await invalidate(path);
					entry.options.onSuccess?.(data);
					return { data, error: null };
				} catch (error) {
					entry.options.onError?.(error);
					return { data: null, error: error as Error };
				}
			},
		};
		byAction.set(action, entry);
		return entry.fn;
	};

	return {
		runtime: {
			navigate,
			cancelInFlight: navigate.cancelInFlight,
			invalidate,
			prefetch,
			syncCacheSnapshot,
			resetRouterState,
		},
		hooks: {
			useBlockerState: () => useGlobalState<BlockerState>(routerState.blockerState, synchronizer),
			useScrollMap: () => useGlobalState<ScrollMap>(routerState.scrollMapState, synchronizer),
			useContextState: () => useGlobalState<Record<string, unknown>>(routerState.contextState, synchronizer),
			useBlockedTargetState: () => useGlobalState<Location | null>(routerState.blockedTargetState, synchronizer),
			useParams: <T>() => {
				const { routeItem, location } = routerState.routeDataState.getState();
				return getParams(location, routeItem) as T;
			},
			useBreadcrumbs: () => {
				const { routeItem, location } = routerState.routeDataState.getState();
				if (!routeItem) return [];
				return getBreadcrumbs(routeItem.pattern, getParams(location, routeItem), routerConfig.routes);
			},
			useNavigate: () => navigateFromHook,
			// Same input grammar as useNavigate (string or Location); no list/policy
			// conveniences — scheduling a warmup belongs to the calling component.
			usePrefetch: () => prefetchTarget,
			useAction: <Payload = Record<string, unknown>>(action: string, options?: Options) =>
				getActionHook(action, options) as (arg: Payload) => Promise<{
					data: unknown;
					error: Error | null;
				}>,
			useScrollRestoration: (restorationBehavior: ScrollRestorationBehavior) => () => {
				const {
					routeItem,
					location: { pathname },
				} = routerState.routeDataState.getState();
				const scrollMap = routerState.scrollMapState.getState();

				if (!routeItem || routeItem.scrollRestoration === false || !scrollMap[pathname]) return;

				const behavior = routeItem.scrollRestorationBehavior ?? restorationBehavior;
				let windowTop: number | undefined;
				let windowLeft: number | undefined;
				scrollMap[pathname].forEach(([key, scrollPosition]) => {
					if (key === WINDOW_TOP) {
						windowTop = scrollPosition;
						return;
					}
					if (key === WINDOW_LEFT) {
						windowLeft = scrollPosition;
						return;
					}
					const element = document.getElementById(key);
					if (!element) {
						if (import.meta.env.DEV)
							console.warn(`Could not find element with ID "${key}" for scroll restoration.`);
						return;
					}
					const axis = isVerticalScroll(element) ? 'top' : 'left';
					requestAnimationFrame(() => {
						element.scrollTo({ [axis]: scrollPosition, behavior });
					});
				});
				// One call for both window axes: a second smooth scrollTo cancels
				// the first one's animation, so per-axis calls would drop the top
				// restore whenever a left entry (even 0) follows it.
				if (windowTop !== undefined || windowLeft !== undefined) {
					const windowScroll: ScrollToOptions = { behavior };
					if (windowTop !== undefined) windowScroll.top = windowTop;
					if (windowLeft !== undefined) windowScroll.left = windowLeft;
					requestAnimationFrame(() => window.scrollTo(windowScroll));
				}
			},
			useRouteDataSelector: <T>(callback: (arg: RouteData) => T): T => {
				const state = routerState.routeDataState;
				return synchronizer(state.subscribe, () => callback(state.getState()));
			},
			// Synchronous snapshot for callbacks and chains (e.g. same-tick
			// setSearchParams): reads the store directly, subscribes to nothing.
			useRouteData: () => routerState.routeDataState.getState(),
			useCacheSnapshot: () => useGlobalState<CacheSnapshot>(routerState.cacheSnapshotState, synchronizer)[0],
		},
	};
};
