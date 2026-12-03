import { PropsWithChildren, type ComponentType, type ReactNode } from 'react';
import { router } from '../instance';
import { useNavigation } from '../hooks/useNavigation';
import { useApplyCustomAnimation } from '../hooks/useApplyCustomAnimation';
import { useRestoreRouteScroll } from '../hooks/useRestoreRouteScroll';
import { useSetRouterConfig } from '../hooks/useSetRouterConfig';
import { useSetInitialContext } from '../hooks/useSetInitialContext';
import { useReload } from '../hooks/useReload';
import { renderElement } from '../utils/renderElement';
import { isMobile } from '../utils/utils';
import { STANDARD_PREFETCH_DELAY } from '../constants';
import { RouterProps } from '../types';

// Raw route objects (no `pattern`) never match — everything renders blank.
// The types reject them; the warning covers untyped (JS) usage.
let rawRoutesWarned = false;
/** Test escape hatch: clears the once-per-app dev warning registry. */
export const resetRawRoutesWarning = () => {
	rawRoutesWarned = false;
};

const EmptyBoundary = ({ children }: PropsWithChildren) => children;

const MOBILE_CACHE_SIZE = 60;
const DESKTOP_CACHE_SIZE = 150;

export const Router = ({
	routes,
	defaultBeforeLoad,
	defaultAfterLoad,
	animationDuration,
	defaultLoaderFallback,
	defaultErrorElement,
	defaultRetry,
	defaultStaleTime,
	defaultExternalCache,
	context: initialContext,
	isAnimated = false,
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
}: RouterProps) => {
	if (import.meta.env.DEV && routes.length > 0 && routes.some(route => route.pattern === undefined)) {
		if (!rawRoutesWarned) {
			rawRoutesWarned = true;
			console.warn(
				'[clear-router] <Router routes={...}>: raw route objects (no `pattern`) were passed — they will never match and render nothing. Normalize first: `const routes = createRouter([...]); <Router routes={routes} />`.'
			);
		}
	}

	const isMobileDevice = isMobile();
	const resolvedMaxCacheSize = maxCacheSize ?? (isMobileDevice ? MOBILE_CACHE_SIZE : DESKTOP_CACHE_SIZE);
	const resolvedDefaultPrefetch = defaultPrefetch ?? (isMobileDevice ? 'viewport' : 'hover');

	const { useRouteDataSelector } = router.hooks;
	const routeItem = useRouteDataSelector(state => state.routeItem);
	const location = useRouteDataSelector(state => state.location);
	const status = useRouteDataSelector(state => state.status);
	const keepsPreviousData = useRouteDataSelector(state => state.keepsPreviousData ?? false);

	const isError = status === 'error';
	const isLoading = status === 'pending';
	const loadingContent = isLoading && !isError && !keepsPreviousData;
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
	useApplyCustomAnimation(animationDuration);
	useSetInitialContext(initialContext);
	useRestoreRouteScroll(defaultScrollRestorationBehavior);
	useReload();
	useNavigation();

	if (!routeItem) return renderElement(loadingContent ? defaultLoaderFallback : undefined);

	const Boundary = ErrorBoundary as ComponentType<{ children: ReactNode }>;

	const content = loadingContent ? (
		renderElement(routeItem.loaderFallback || defaultLoaderFallback)
	) : isError ? (
		renderElement(routeItem.errorElement || defaultErrorElement, { error })
	) : (
		<Boundary key={location.pathname}>{renderElement(routeItem.element)}</Boundary>
	);

	return routeItem.layouts.reduceRight<ReactNode>(
		(acc, Layout) => {
			const Wrapper = Layout as ComponentType<{ children: ReactNode }>;
			return <Wrapper>{acc}</Wrapper>;
		},
		<div style={{ viewTransitionName: 'page' }}>{content}</div>
	);
};
