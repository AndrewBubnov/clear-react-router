import { create, useGlobalState } from '../create';
import { browserHistory } from '../utils/history';
import { createNavigate } from '../runtime/navigate';
import { createInvalidate } from '../runtime/invalidate';
import { createPublishRefresh } from '../runtime/publish';
import { createPrefetch } from '../runtime/prefetch';
import { createRevalidateCache } from '../runtime/revalidateCache';
import { createCacheSnapshot } from '../runtime/syncCacheSnapshot';
import { createResetRouterState } from '../runtime/resetRouterState';
import {
	encodePathname,
	formatSearchObject,
	getBreadcrumbs,
	getParams,
	getPartialLoaderArgs,
	interpolatePath,
	isDev,
	isVerticalScroll,
	splitPathAndSearch,
	toCacheKey,
	toError,
} from '../utils/utils';
import { EMPTY_LOADER_STATE, WINDOW_LEFT, WINDOW_TOP } from '../constants';
import { routerConfig, subscribeCacheSnapshotTracking } from '../config/routerConfig';
import {
	BlockerState,
	BlockedTarget,
	Breadcrumb,
	CacheSnapshot,
	Flight,
	LoaderStateItem,
	Location,
	NavigatePathInput,
	NavigationLocation,
	Options,
	RouteData,
	RouteItem,
	RouterState,
	RouterType,
	ScrollMap,
	ScrollRestorationBehavior,
	Synchronizer,
} from '../types';

export const createRouterInstance = (synchronizer: Synchronizer): RouterType => {
	const loaderMap = new Map<string, LoaderStateItem>();
	const flights = new Map<string, Flight>();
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
		blockedTargetState: create<BlockedTarget | null>(null),
		history: browserHistory,
		lastCommittedLocation: undefined,
		cacheSnapshotState,
		loaderMap,
		flights,
	};

	const syncCacheSnapshot = () => {
		if (routerConfig.enableCacheSnapshot) {
			cacheSnapshotState.setState(createCacheSnapshot(loaderMap, flights));
		} else {
			cacheSnapshotState.setState(prevState => (prevState.length ? [] : prevState));
		}
	};
	// Router props update routerConfig in a layout effect. React to the flag
	// transition so disabling clears the public snapshot and enabling rebuilds it
	// from the current cache without waiting for the next cache mutation.
	subscribeCacheSnapshotTracking(syncCacheSnapshot);
	const revalidateCache = createRevalidateCache(routerState, syncCacheSnapshot);
	// One publication gate for the whole instance: background refreshes may not
	// create their own copy of the ownership rule.
	const publish = createPublishRefresh(routerState.routeDataState);
	const navigate = createNavigate(routerState, revalidateCache, syncCacheSnapshot, publish);
	const invalidate = createInvalidate(routerState, revalidateCache, syncCacheSnapshot, publish, navigate);
	const prefetch = createPrefetch(routerState, revalidateCache);
	const resetRouterState = createResetRouterState(routerState, syncCacheSnapshot, () => {
		revalidateCache.cancelFlights();
		navigate.cancelInFlight();
		prefetch.cancel();
	});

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
		const args = getPartialLoaderArgs(routerState.contextState, location, routeItem, 'action');
		const action = routeItem.actions(args)[actionKey];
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
		const committedLocation = routerState.lastCommittedLocation;
		const prevLocation = committedLocation && { ...committedLocation };
		if (arg === -1) return routerState.history.go(arg);
		if (typeof arg === 'string') {
			// The search part keeps its leading '?' - Location.search carries
			// it everywhere (Link, window.location, cache keys).
			const [pathname, search] = splitPathAndSearch(arg);
			// Compare against the last COMMITTED location, not the published
			// route location: a repeat navigate to a still-pending target
			// must restart its loader flight (the object form always does),
			// while a repeat navigate to the committed URL stays a no-op.
			if (
				!committedLocation ||
				encodePathname(pathname) !== committedLocation.pathname ||
				search !== committedLocation.search
			) {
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

	// Memoized derived snapshots for useParams/useBreadcrumbs: useSyncExternalStore
	// requires a cached snapshot (Object.is), and both derive fresh objects from
	// (routeItem, location) on every read. Single-entry caches keyed by their
	// inputs — every consumer shares the one global location, so one entry
	// serves all mounted components at any moment.
	let paramsCache: { key: string; value: Record<string, string> } | undefined;
	const getParamsSnapshot = (): Record<string, string> => {
		const { routeItem, location } = routerState.routeDataState.getState();
		const key = `${routeItem?.pattern ?? ''}\0${location.pathname ?? ''}`;
		if (paramsCache?.key === key) return paramsCache.value;
		const value = getParams(location, routeItem);
		paramsCache = { key, value };
		return value;
	};
	const EMPTY_BREADCRUMBS: Breadcrumb[] = [];
	let breadcrumbsCache:
		| { routeItem: RouteItem; params: Record<string, string>; routes: RouteItem[]; value: Breadcrumb[] }
		| undefined;
	const getBreadcrumbsSnapshot = (): Breadcrumb[] => {
		const { routeItem } = routerState.routeDataState.getState();
		if (!routeItem) return EMPTY_BREADCRUMBS;
		const params = getParamsSnapshot();
		const routes = routerConfig.routes;
		if (
			breadcrumbsCache &&
			breadcrumbsCache.routeItem === routeItem &&
			breadcrumbsCache.params === params &&
			breadcrumbsCache.routes === routes
		)
			return breadcrumbsCache.value;
		const value = getBreadcrumbs(routeItem.pattern, params, routes);
		breadcrumbsCache = { routeItem, params, routes, value };
		return value;
	};

	return {
		runtime: {
			navigate,
			cancelInFlight: navigate.cancelInFlight,
			invalidate,
			prefetch,
			syncCacheSnapshot,
			resetRouterState,
			getLastCommittedLocation: () => routerState.lastCommittedLocation,
			getRouteDataSnapshot: () => routerState.routeDataState.getState(),
			subscribeRouteData: listener => routerState.routeDataState.subscribe(listener),
			setContextState: context => routerState.contextState.setState({ ...context }),
			getHistory: () => routerState.history,
			setHistory: nextHistory => {
				routerState.history = nextHistory;
			},
		},
		hooks: {
			useBlockerState: () => useGlobalState<BlockerState>(routerState.blockerState, synchronizer),
			useScrollMap: () => useGlobalState<ScrollMap>(routerState.scrollMapState, synchronizer),
			useContextState: () => useGlobalState<Record<string, unknown>>(routerState.contextState, synchronizer),
			useBlockedTargetState: () =>
				useGlobalState<BlockedTarget | null>(routerState.blockedTargetState, synchronizer),
			useParams: <T extends object = Record<string, string>>() =>
				synchronizer(routerState.routeDataState.subscribe, getParamsSnapshot) as T,
			useBreadcrumbs: () => synchronizer(routerState.routeDataState.subscribe, getBreadcrumbsSnapshot),
			useNavigate: () => navigateFromHook,
			// Same input grammar as useNavigate (string or Location); no list/policy
			// conveniences — scheduling a warmup belongs to the calling component.
			usePrefetch: () => prefetchTarget,
			useAction: <Payload = Record<string, unknown>>(action: string, options: Options = {}) => {
				return async (input: Payload) => {
					let data: unknown;
					try {
						const currentAction = getCurrentAction(action);
						const { location } = routerState.routeDataState.getState();
						const path = toCacheKey(`${location.pathname}${location.search ?? ''}`);
						// The runtime receives the payload through the stringly-typed hook seam;
						// the ActionHandler slot itself is never callable (`never` parameter).
						const resetGenerationAtStart = routerConfig.resetGeneration;
						data = await (currentAction as (arg: unknown) => unknown)(input);
						// A reset landed while the action ran: its automatic invalidation
						// must not refill the cleared state under the new generation.
						if (routerConfig.resetGeneration === resetGenerationAtStart) await invalidate(path);
					} catch (error) {
						// Same boundary rule as guards/loaders: normalize so a
						// falsy throw reads as failure to the attempt tracker
						// (its onError/onSuccess split is truthiness-based).
						const actionError = toError(error);
						options.onError?.(actionError);
						return { data: null, error: actionError };
					}
					options.onSuccess?.(data);
					return { data, error: null };
				};
			},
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
						if (isDev)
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
