import type { Store, useGlobalState } from './create';

export const LAZY_MARKER = Symbol('clear-router-lazy');

export type SetStateFn<T> = (action: T | ((prevState: T) => T)) => void;

export type LazyComponent = {
	readonly [LAZY_MARKER]: true;
	importFn: () => Promise<{ default: unknown }>;
};

export type RenderElement = unknown;

// Framework-free structural stand-ins so the error-injection contract stays
// expressible without importing react (machine-enforced in core): the runtime
// passes exactly `{ error: Error }` into errorElement / defaultErrorElement.
// Real React shapes satisfy both — function components covariantly, elements
// structurally.
type ErrorElementLike = { type: unknown; props: unknown; key?: string | number | null };
type ErrorComponent = (props: { error: Error }) => unknown;

type LoaderArgs = {
	context: Record<string, unknown>;
	params: Record<string, string>;
	setContext: SetStateFn<Record<string, unknown>>;
	/** Single-value convenience view; repeated keys collapse to the last value. */
	searchParams: Record<string, string>;
	/** Standard accessor for repeated keys: `urlSearchParams.getAll('tag')`. */
	urlSearchParams: URLSearchParams;
	location: Location;
};

export type BeforeLoad = (
	arg: LoaderArgs & { signal: AbortSignal; redirect: (arg: Location | string) => Promise<void> }
) => Promise<unknown> | undefined | void;

export type ScrollRestorationBehavior = 'auto' | 'smooth' | 'instant';

export type ClientRouteItem = {
	path: string;
	/** Optional: a route with only `layout`, `beforeLoad` or `children` acts as a pure layout/redirect node. Its index child (`path: ''`) renders for the section URL. */
	element?: RenderElement | LazyComponent;
	/** May return a value or a promise; a synchronous throw is treated like a rejection. */
	loader?(
		arg: LoaderArgs & {
			signal: AbortSignal;
			attempt: number;
		}
	): unknown | Promise<unknown>;
	loaderFallback?: RenderElement;
	/** Rendered on beforeLoad/loader failure. The component receives `{ error }` in props. */
	errorElement?: ErrorComponent | LazyComponent | ErrorElementLike;
	fallback?: RenderElement;
	layout?: RenderElement;
	children?: ClientRouteItem[];
	staleTime?: number;
	/**
	 * The route's data freshness is owned by the loader's source (e.g. an external
	 * cache like TanStack Query): the router cache stores values but never claims
	 * freshness — every navigation re-runs the loader. Inherited by children;
	 * a child can opt out with `false`.
	 */
	externalCache?: boolean;
	gcTime?: number;
	optimistic?: boolean;
	/** While pending, keep the previous loader data on screen instead of the fallback.
	 * Applies only when the pending navigation targets the same element and previous data exists. */
	keepPreviousData?: boolean;
	pollingInterval?: number;
	retry?: Retry;
	minLoaderDuration?: number;
	scrollRestoration?: boolean | string[];
	scrollRestorationBehavior?: ScrollRestorationBehavior;
	beforeLoad?: BeforeLoad;
	afterLoad?: (arg: {
		context: Record<string, unknown>;
		params: Record<string, string>;
		searchParams: Record<string, string>;
	}) => Promise<void> | void;
	actions?: (arg: LoaderArgs) => Record<string, ActionHandler>;
};

// Route actions are looked up by string at runtime, so this slot is never invoked
// through its own type: every call goes through one documented cast inside the library
// (createRouterInstance). `never` accepts handlers of any payload type (contravariance:
// a handler for a narrower type still fits, legacy Record handlers keep compiling) while
// forbidding direct calls; `any` would silently pass mistakes through the seam.
export type ActionHandler = (arg: never) => Promise<unknown> | Promise<void> | void | unknown;

export type RouteItem = ClientRouteItem & {
	element?: RenderElement;
	pattern: string;
	layouts: RenderElement[];
	cacheTimestamp?: number;
	preloadElement?(): Promise<{ default: unknown }>;
};

export type Location = {
	pathname: string;
	search?: string;
	state?: unknown;
	prevLocation?: Omit<Location, 'state' | 'prevLocation'>;
};

export type CommittedLocation = { pathname: string; search: string };

/** Session-history seam: the router reads/writes the location only through
 * this object (browser default; memory implementation for tests/embedded). */
export type RouterHistory = {
	location(): Location;
	push(url: string, state?: unknown): void;
	replace(url: string, state?: unknown): void;
	go(delta: number): void;
	back?(): void;
	forward?(): void;
	listen(callback: () => void): () => void;
	/** Actual entry index when available (memory or the Navigation API). Lets blocked-traversal compensation
	 * compute its delta exactly when URLs repeat. */
	index?(): number;
};

export type MemoryHistoryEntry = { pathname: string; search: string; state: unknown };

/** In-memory `RouterHistory` with introspection for tests/devtools. */
export type MemoryHistory = RouterHistory & {
	back(): void;
	forward(): void;
	entries(): readonly MemoryHistoryEntry[];
	index(): number;
	log(): readonly string[];
};

export type BlockerState = 'blocked' | 'unblocked' | 'charged';

export type BlockerCallbackArgs = {
	location: Location;
	nextLocation: Location | null;
	context: Record<string, unknown>;
};

export type BlockerCallback = (args: BlockerCallbackArgs) => boolean;

export type BlockedTarget = Location & {
	replace?: boolean;
	/** Original Back/Forward delta when the blocked attempt came from a
	 * traversal (not a router-initiated navigation): `process()` replays it
	 * against the existing entries instead of pushing the target anew. */
	traversalDelta?: number;
};

export type CacheReason = 'navigation' | 'prefetch' | 'invalidate' | 'polling';

export type RevalidateCacheArgs = {
	location: Location;
	routeItem?: RouteItem;
	signal?: AbortSignal;
	force?: boolean;
	reason?: CacheReason;
};

export type LoaderState<T = unknown> = {
	data: T;
	loaderError: Error | null;
	beforeLoadError: Error | null;
};

export type Status = 'idle' | 'pending' | 'active' | 'optimistic' | 'error';

/** One entry of useBreadcrumbs(): a declared route on the matched branch. `label` is present only for static segments — param segments get their label from the caller (usually loader data). */
export type Breadcrumb = {
	path: string;
	label?: string;
};

export type RouteData = {
	location: Location;
	routeItem: RouteItem | undefined;
	status: Status;
	loaderState: LoaderState;
	/** Pending keeps the previous loader data on screen (routeItem.keepPreviousData). */
	keepsPreviousData?: boolean;
};

type ObjectRetry = {
	count: number;
	delay?: number;
	/** Decides per failure whether another attempt runs; `attempt` is the 1-based attempt that just failed. A throwing predicate counts as do-not-retry. */
	shouldRetry?: (error: Error, attempt: number) => boolean;
};

export type Retry = number | ObjectRetry | undefined;

export type RouterProps = {
	routes: RouteItem[];
	isAnimated?: boolean;
	/** Session-history implementation; defaults to the browser history. */
	history?: RouterHistory;
	defaultRetry?: Retry;
	defaultStaleTime?: number;
	/** `externalCache` fallback for routes that don't declare it. */
	defaultExternalCache?: boolean;
	defaultLoaderFallback?: RenderElement;
	defaultErrorElement?: ErrorComponent | ErrorElementLike;
	defaultPrefetch?: 'hover' | 'render' | 'viewport' | 'none';
	defaultHoverPrefetchDelay?: number;
	defaultMinLoaderDuration?: number;
	maxCacheSize?: number;
	errorBoundary?: unknown;
	defaultBeforeLoad?: ClientRouteItem['beforeLoad'];
	defaultAfterLoad?: ClientRouteItem['afterLoad'];
	defaultScrollRestorationBehavior?: ScrollRestorationBehavior;
	revalidateOnFocus?: boolean;
	revalidateOnReconnect?: boolean;
	context?: Record<string, unknown>;
	/**
	 * Fires when a background revalidation of a page-serving route fails (invalidate,
	 * focus/reconnect, polling). Displayed data is kept; use this for toasts, analytics
	 * or error reporting. The initial load keeps its errorElement path.
	 */
	onBackgroundError?: (error: Error, context: { path: string; route: RouteItem }) => void;
	/** Enables cache snapshot tracking for devtools. `useCacheSnapshot` returns an empty list without it. */
	enableCacheSnapshot?: boolean;
};

export type LoaderStateItem = {
	state: LoaderState;
	timestamp: number;
	staleTime: number | undefined;
	reason?: CacheReason;
	gcTimeout?: number;
	gcExpiresAt?: number;
	gcDuration?: number;
};

export type CacheSnapshotEntry = {
	path: string;
	data: unknown;
	timestamp: number;
	staleTime: number | undefined;
	reason?: CacheReason;
	gcExpiresAt: number | undefined;
	gcDuration: number | undefined;
	isCached: boolean;
	isLoading: boolean;
};

export type CacheSnapshot = CacheSnapshotEntry[];

export type LoadingPromise = Promise<
	{ data: unknown; error: null } | { data: null; error: unknown } | null | undefined
>;

/** One in-flight loader run, keyed by cache path in `RouterState.flights`.
 * Ownership is identity of this record (`flights.get(path) === flight`);
 * `controller` exists only when the flight owns its abort signal (prefetch
 * flights without a caller signal), which is also what makes it take-overable
 * by a superseding navigation. */
export type Flight = {
	promise: LoadingPromise;
	reason: CacheReason | undefined;
	signal: AbortSignal;
	controller?: AbortController;
};

export type ScrollMap = Record<string, [string, number][]>;

export type RouterState = {
	routeDataState: Store<RouteData>;
	scrollMapState: Store<ScrollMap>;
	contextState: Store<Record<string, unknown>>;
	blockerState: Store<BlockerState>;
	blockedTargetState: Store<BlockedTarget | null>;
	history: RouterHistory;
	lastCommittedLocation: CommittedLocation | undefined;
	cacheSnapshotState: Store<CacheSnapshot>;
	loaderMap: Map<string, LoaderStateItem>;
	flights: Map<string, Flight>;
};

export type RouterType = {
	runtime: {
		navigate(
			arg: Location & { replace?: boolean; traversalDelta?: number },
			confirmed?: boolean,
			searchQueue?: { seq: number }
		): Promise<{ blocked: boolean }>;
		/** Revalidates cached route data. Paths are route templates or concrete URLs; '*' covers every cache entry (cache-only). */
		invalidate(pathList?: string | string[], options?: InvalidateOptions): Promise<InvalidateResult[]>;
		prefetch(location: Location, signal?: AbortSignal): Promise<void>;
		syncCacheSnapshot(): void;
		/** Aborts the pending navigation and polling without clearing router state. */
		cancelInFlight(): void;
		/** Clears every store: loader cache, context, blocker, scroll positions; route goes back to idle at the pristine location. */
		resetRouterState(): void;
		/** Internal: last committed screen location, unaffected by pending/optimistic navigation targets. */
		getLastCommittedLocation(): CommittedLocation | undefined;
		/** Internal: current route-data snapshot (testing utilities observe the singleton without React). */
		getRouteDataSnapshot(): RouteData;
		/** Internal: subscribe to route-data publishes (testing utilities). */
		subscribeRouteData(listener: (state: RouteData, prevState: RouteData) => void): () => void;
		/** Internal: replace the router context object (testing utilities seed it after reset). */
		setContextState(context: Record<string, unknown>): void;
		/** Internal: the active session-history implementation. */
		getHistory(): RouterHistory;
		/** Internal: install the session-history implementation (`<Router history>` prop / testing setups). */
		setHistory(history: RouterHistory): void;
	};
	hooks: {
		useBlockerState(): ReturnType<typeof useGlobalState<BlockerState>>;
		useScrollMap(): ReturnType<typeof useGlobalState<ScrollMap>>;
		useContextState(): ReturnType<typeof useGlobalState<Record<string, unknown>>>;
		useBlockedTargetState(): ReturnType<typeof useGlobalState<BlockedTarget | null>>;
		useParams<T extends object = Record<string, string>>(): T;
		useNavigate(): (arg: NavigationLocation | NavigatePathInput | string | -1) => Promise<void>;
		/** Warms a route without navigation: runs its lazy preload and loader (reason 'prefetch', 30s grace). Same input grammar as useNavigate minus back. Invalid targets resolve quietly — prefetch is best-effort, not navigation. */
		usePrefetch(): (arg: string | Location, signal?: AbortSignal) => Promise<void>;
		/** The matched branch of the route graph for the current URL: declared ancestor routes plus the leaf, concrete paths, leaf last. Static segments carry a label; param segments leave it to the caller (e.g. from loader data). Pure derivation from the current route — no state. */
		useBreadcrumbs(): Breadcrumb[];
		useAction<Payload = Record<string, unknown>>(
			action: string,
			options?: Options
		): (arg: Payload) => Promise<{ data: unknown; error: Error | null }>;
		useScrollRestoration(restorationBehavior: ScrollRestorationBehavior): () => void;
		useRouteDataSelector<T>(callback: (arg: RouteData) => T): T;
		/** Synchronous snapshot of the route data (location, routeItem, status, loaderState). Unlike the other hooks this never subscribes — safe inside callbacks and chains, not a render reactive read. */
		useRouteData(): RouteData;
		useCacheSnapshot(): CacheSnapshot;
	};
};

export type InvalidateOptions = {
	/** Child routes are included by default; pass false to invalidate only the route itself. Children are cache-only: never-visited entries are not fetched. */
	withChildren?: boolean;
	/** Applies to explicitly requested concrete paths only; uncached children and '*' are never fetched. */
	force?: boolean;
	/** Revalidate only already-stale entries; fresh entries are left untouched — this does not mark them stale. */
	staleOnly?: boolean;
};
export type RevalidateCache = (args: RevalidateCacheArgs) => LoadingPromise;
export type Options = Partial<{ onSuccess: (args: unknown) => void; onError: (args: unknown) => void }> | undefined;

export type InvalidateResult = { path: string; data: unknown; error: Error | null; matched?: boolean };

export type SearchObject = Record<string, string | number | boolean | null | undefined>;
export type NavigationLocation = Omit<Location, 'search'> & {
	search?: string | SearchObject;
	/** Rewrite the current history entry instead of pushing a new one. */
	replace?: boolean;
};

export type PathParams = Record<string, string | number>;

export type NavigatePathInput = {
	path: string;
	params?: PathParams;
	search?: string | SearchObject;
	state?: unknown;
	/** Rewrite the current history entry instead of pushing a new one. */
	replace?: boolean;
};
export type Synchronizer = <T>(
	subscribe: (updater: () => void) => () => void,
	getSnapshot: () => T,
	getServerSnapshot?: () => T
) => T;
