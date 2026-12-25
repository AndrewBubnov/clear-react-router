import { STANDARD_PREFETCH_DELAY } from '../constants';
import { ClientRouteItem, RouterProps } from '../types';

type CacheSnapshotTrackingListener = () => void;
// Weak refs keep test-created router instances collectable: a dead instance
// never needs flag-change notifications, while every live instance still does.
const cacheSnapshotTrackingListeners = new Set<WeakRef<CacheSnapshotTrackingListener>>();

/** @internal Notified after `enableCacheSnapshot` changes through `configure`. */
export const subscribeCacheSnapshotTracking = (listener: CacheSnapshotTrackingListener) => {
	const ref = new WeakRef(listener);
	cacheSnapshotTrackingListeners.add(ref);
	return () => {
		cacheSnapshotTrackingListeners.delete(ref);
	};
};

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
	/** Latest `<Router context>` prop, used as the baseline restored by resetRouterState(). */
	initialContext?: RouterProps['context'];
	/** Bumped by resetRouterState(); queued hook-side work captured against an older generation must not run. */
	resetGeneration = 0;

	configure(config: Partial<RouterConfig>) {
		const wasEnabled = this.enableCacheSnapshot;
		Object.assign(this, config);
		if (wasEnabled !== this.enableCacheSnapshot) {
			for (const ref of cacheSnapshotTrackingListeners) {
				const listener = ref.deref();
				if (listener) listener();
				else cacheSnapshotTrackingListeners.delete(ref);
			}
		}
	}
}

export const routerConfig = new RouterConfig();

/** Monotonic navigation generation, bumped by every navigate() and reset.
 * Background publishers and flight-scoped callbacks capture it when their
 * work starts; a newer value means a newer navigation owns (or owned) the
 * screen, even when the URL matches again. */
export const navigationSeqRef = { current: 0 };
