import { STANDARD_PREFETCH_DELAY } from '../constants';
import { ClientRouteItem, Location, RouterProps } from '../types';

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

/** @internal Attempt-time blocker check registered by the topmost mounted
 * `useBlocker` owner (effects only, so aborted renders never register).
 * Render-time evaluation can only arm the blocker generically
 * (`nextLocation` is null then), so destination-aware predicates —
 * block only `/checkout`, allow `/safe` — are decided here, per attempt,
 * with the candidate target. `null` means no owner is mounted. */
export const blockerEvaluatorRef: { current: ((nextLocation: Location) => boolean) | null } = { current: null };

/** @internal A confirmed blocked chain (`process()`), or null when no
 * confirmation is in flight. `seqs` holds every navigation sequence the
 * chain has actually started (its first flight and each redirect it
 * launches); attempt checks pass only for attempts whose PARENT sequence
 * was registered by the chain, instead of re-evaluating the predicate and
 * blocking the confirmed target again. A bare boolean would also pass any
 * unrelated navigation attempted while the confirmed one is still pending
 * — the chain ties the bypass to that one chain, and a superseding
 * navigation never joins it (its parent seq was never registered). */
export type BlockerBypassChain = { seqs: Set<number> };
export const blockerBypassRef: { current: BlockerBypassChain | null } = { current: null };

/** @internal The attempt-time decision shared by `navigate()` and the
 * popstate handler: `null` when no owner is mounted (callers fall back to
 * the armed state), `false` under a confirmed-chain bypass, otherwise the
 * owner's verdict for this candidate. A throwing predicate fails closed
 * (blocks) — silently letting a dirty form navigate away would be worse. */
export const evaluateBlocker = (nextLocation: Location, navigationSeq?: number): boolean | null => {
	if (navigationSeq !== undefined && blockerBypassRef.current?.seqs.has(navigationSeq)) return false;
	const evaluate = blockerEvaluatorRef.current;
	if (!evaluate) return null;
	try {
		return evaluate(nextLocation);
	} catch {
		return true;
	}
};

/** Monotonic navigation generation, bumped by every navigate() and reset.
 * Background publishers and flight-scoped callbacks capture it when their
 * work starts; a newer value means a newer navigation owns (or owned) the
 * screen, even when the URL matches again. */
export const navigationSeqRef = { current: 0 };
