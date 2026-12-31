import type { LoaderStateItem, RouteItem } from '../types';

/** Loader-map + snapshot-sync operations shared by navigate (leaving a route)
 * and revalidateCache (rewriting an entry): the GC arming/clearing sequence
 * and the prefetch→navigation demotion existed in two copies each and could
 * drift apart (the rewrite re-arm was the second copy). */

type LoaderMap = Map<string, LoaderStateItem>;

/** Drop an armed GC timer (if any) from the entry object itself. */
export const clearGc = (entry: LoaderStateItem): void => {
	if (entry.gcTimeout) window.clearTimeout(entry.gcTimeout);
};

/** Arm (or re-arm) the GC timer for the entry at `path`: clears any previous
 * timer, sets a fresh deadline from `gcTime`, and records
 * gcTimeout/gcExpiresAt/gcDuration on the entry. Callers sync the snapshot. */
export const armGc = (
	loaderMap: LoaderMap,
	path: string,
	entry: LoaderStateItem,
	gcTime: number,
	syncCacheSnapshot: () => void
): void => {
	clearGc(entry);
	const gcExpiresAt = Date.now() + gcTime;
	const gcTimeout = window.setTimeout(() => {
		// Skip when the entry was evicted or replaced while this timer was
		// armed: whatever is stored under the path now is not what this timer
		// was created for, and a fresh entry owns its own (or no) timer.
		if (loaderMap.get(path)?.gcTimeout !== gcTimeout) return;
		loaderMap.delete(path);
		syncCacheSnapshot();
	}, gcTime);
	loaderMap.set(path, { ...entry, gcTimeout, gcExpiresAt, gcDuration: gcTime });
};

/** Arm GC for the route being left (navigate's createGcTimeout): no-op
 * without a gcTime or without a cached entry to arm. */
export const armGcForRoute = (
	loaderMap: LoaderMap,
	path: string,
	routeItem: RouteItem | undefined,
	syncCacheSnapshot: () => void
): void => {
	if (!routeItem?.gcTime) return;
	const entry = loaderMap.get(path);
	if (!entry) return;
	armGc(loaderMap, path, entry, routeItem.gcTime, syncCacheSnapshot);
	syncCacheSnapshot();
};

/** Disarm GC entirely (navigate visiting the route): clears the timer and
 * the recorded deadline fields. */
export const clearGcForRoute = (
	loaderMap: LoaderMap,
	path: string,
	routeItem: RouteItem | undefined,
	syncCacheSnapshot: () => void
): void => {
	if (!routeItem?.gcTime) return;
	const entry = loaderMap.get(path);
	if (!entry?.gcTimeout) return;
	clearGc(entry);
	loaderMap.set(path, { ...entry, gcTimeout: undefined, gcExpiresAt: undefined, gcDuration: undefined });
	syncCacheSnapshot();
};

/** Demote a settled prefetch entry to its route's navigation policy once a
 * real navigation lands on it: reason flips to 'navigation' and staleTime
 * becomes the route's own (externalCache routes never claim freshness, so
 * they stay stale at 0). The caller passes the already-resolved
 * `externalCache` (route value ?? global default) so the inheritance rule
 * lives in one place. No-op when the entry is not a prefetch write. */
export const demotePrefetchToNavigation = (
	entry: LoaderStateItem | undefined,
	routeItem: RouteItem,
	externalCache: boolean | undefined
): boolean => {
	if (!entry || entry.reason !== 'prefetch') return false;
	entry.reason = 'navigation';
	entry.staleTime = externalCache ? 0 : routeItem.staleTime;
	return true;
};
