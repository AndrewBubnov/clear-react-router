import { PropsWithChildren, useLayoutEffect, type ComponentType, type ReactElement, type ReactNode } from 'react';
import { router } from '../instance';
import { browserHistory } from '../utils/history';
import { useNavigation } from '../hooks/useNavigation';
import { useRestoreRouteScroll } from '../hooks/useRestoreRouteScroll';
import { useSetRouterConfig } from '../hooks/useSetRouterConfig';
import { useSetInitialContext } from '../hooks/useSetInitialContext';
import { useReload } from '../hooks/useReload';
import { renderElement } from '../utils/renderElement';
import { isMobile, resolveDefaultMaxCacheSize } from '../utils/utils';
import { STANDARD_PREFETCH_DELAY } from '../constants';
import { warnIfRawRoutes } from '../utils/warnIfRawRoutes';
import { warnIfMissingErrorElement } from '../utils/warnMissingErrorElement';
import { RouterProps } from '../types';

const EmptyBoundary = ({ children }: PropsWithChildren) => children;

export const Router = ({
	routes,
	defaultBeforeLoad,
	defaultAfterLoad,
	defaultLoaderFallback,
	defaultErrorElement,
	defaultRetry,
	defaultStaleTime,
	defaultExternalCache,
	context: initialContext,
	isAnimated = false,
	history,
	defaultMinLoaderDuration = 0,
	revalidateOnFocus = false,
	revalidateOnReconnect = false,
	onBackgroundError,
	maxCacheSize,
	defaultPrefetch,
	defaultHoverPrefetchDelay = STANDARD_PREFETCH_DELAY,
	defaultScrollRestorationBehavior = 'auto',
	errorBoundary: ErrorBoundary = EmptyBoundary,
	enableCacheSnapshot = false,
}: RouterProps): ReactElement | null => {
	// Explicit ReactElement | null return: an inferred ReactNode leaks into
	// dist d.ts and breaks consumers on @types/react 18 (TS2786, JSX component).
	warnIfRawRoutes(routes);

	const isMobileDevice = isMobile();
	const resolvedMaxCacheSize = resolveDefaultMaxCacheSize(maxCacheSize);
	const resolvedDefaultPrefetch = defaultPrefetch ?? (isMobileDevice ? 'viewport' : 'hover');

	const { useRouteDataSelector } = router.hooks;
	const routeItem = useRouteDataSelector(state => state.routeItem);
	const location = useRouteDataSelector(state => state.location);
	const status = useRouteDataSelector(state => state.status);
	const keepsPreviousData = useRouteDataSelector(state => state.keepsPreviousData ?? false);

	const isError = status === 'error';
	const isLoading = status === 'pending';
	// `pending` already excludes `error` — no second check needed.
	const loadingContent = isLoading && !keepsPreviousData;
	const error = useRouteDataSelector(state => state.loaderState?.loaderError ?? state.loaderState?.beforeLoadError);

	useSetRouterConfig({
		routes,
		isAnimated,
		defaultPrefetch: resolvedDefaultPrefetch,
		defaultHoverPrefetchDelay,
		defaultBeforeLoad,
		defaultAfterLoad,
		defaultRetry,
		defaultStaleTime,
		defaultExternalCache,
		defaultMinLoaderDuration,
		maxCacheSize: resolvedMaxCacheSize,
		revalidateOnFocus,
		revalidateOnReconnect,
		onBackgroundError,
		defaultScrollRestorationBehavior,
		enableCacheSnapshot,
	});
	useSetInitialContext(initialContext);
	useRestoreRouteScroll(location, status, keepsPreviousData, defaultScrollRestorationBehavior);
	useReload();
	// Install the session history before useNavigation subscribes/navigates
	// (layout effect: core commits read routerState.history from the first
	// passive effect on).
	const resolvedHistory = history ?? browserHistory;
	useLayoutEffect(() => {
		const previousHistory = router.runtime.getHistory();
		router.runtime.setHistory(resolvedHistory);
		return () => {
			// The router is a singleton: an installation left behind on unmount
			// would keep swallowing headless writes (navigate/setupTestRouter)
			// long after this <Router> is gone. Restore the previous history —
			// but only if ours is still active; a newer owner (remount, test
			// setup) that replaced it must not be clobbered by this teardown.
			if (router.runtime.getHistory() === resolvedHistory) {
				router.runtime.setHistory(previousHistory);
			}
		};
	}, [resolvedHistory]);
	useNavigation(resolvedHistory);

	if (!routeItem) return renderElement(loadingContent ? defaultLoaderFallback : undefined);

	if (isError && !routeItem.errorElement && !defaultErrorElement) warnIfMissingErrorElement(routeItem.pattern);

	const Boundary = ErrorBoundary as ComponentType<{ children: ReactNode }>;

	const content = loadingContent ? (
		renderElement(routeItem.loaderFallback || defaultLoaderFallback)
	) : isError ? (
		renderElement(routeItem.errorElement || defaultErrorElement, { error })
	) : (
		<Boundary key={location.pathname}>{renderElement(routeItem.element)}</Boundary>
	);

	return routeItem.layouts.reduceRight<ReactElement>((acc, Layout) => {
		const Wrapper = Layout as ComponentType<{ children: ReactNode }>;
		return <Wrapper>{acc}</Wrapper>;
	}, content as ReactElement);
};
