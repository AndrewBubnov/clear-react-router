import { STANDARD_PREFETCH_DELAY } from '../constants';
import { ClientRouteItem, RouterProps } from '../types';

class RouterConfig {
	routes: RouterProps['routes'] = [];
	maxCacheSize: number = 0;
	defaultPrefetch: RouterProps['defaultPrefetch'] = 'hover';
	isAnimated: RouterProps['isAnimated'] = false;
	revalidateOnFocus = false;
	revalidateOnReconnect = false;
	onBackgroundError?: RouterProps['onBackgroundError'];
	defaultHoverPrefetchDelay = STANDARD_PREFETCH_DELAY;
	defaultBeforeLoad?: ClientRouteItem['beforeLoad'];
	defaultAfterLoad?: ClientRouteItem['afterLoad'];
	defaultRetry?: RouterProps['defaultRetry'];
	defaultStaleTime?: RouterProps['defaultStaleTime'];
	defaultExternalCache?: RouterProps['defaultExternalCache'];
	defaultMinLoaderDuration?: RouterProps['defaultMinLoaderDuration'];
	defaultScrollRestorationBehavior: RouterProps['defaultScrollRestorationBehavior'];
	enableCacheSnapshot: boolean = false;
	/** Bumped by resetRouterState(); queued hook-side work captured against an older generation must not run. */
	resetGeneration = 0;

	configure(config: Partial<RouterConfig>) {
		Object.assign(this, config);
	}
}

export const routerConfig = new RouterConfig();
