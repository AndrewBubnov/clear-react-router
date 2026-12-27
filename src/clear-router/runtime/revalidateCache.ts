import { createIsCacheItemFresh } from '../utils/isCacheItemFresh';
import { getPartialLoaderArgs, sleep, toCacheKey, toError } from '../utils/utils';
import { routerConfig } from '../config/routerConfig';
import { LoadingPromise, Retry, RevalidateCacheArgs, RouteItem, RouterState } from '../types';

const PRELOAD_STALE_TIME = 30_000;

const isObjectRetry = (arg: Retry) => typeof arg === 'object';
const createRetry = (arg: Retry) => {
	if (arg === undefined) return null;
	return {
		count: isObjectRetry(arg) ? arg.count : arg,
		delay: isObjectRetry(arg) ? (arg.delay ?? 0) : 0,
		shouldRetry: isObjectRetry(arg) ? arg.shouldRetry : undefined,
	};
};
const getRetry = (routeItem: RouteItem | undefined) => {
	const routeRetry = createRetry(routeItem?.retry);
	const globalRetry = createRetry(routerConfig.defaultRetry);
	if (!routeRetry && !globalRetry) return null;
	return {
		count: routeRetry ? routeRetry.count : globalRetry?.count || 0,
		delay: routeRetry ? routeRetry.delay : globalRetry?.delay || 0,
		shouldRetry: routeRetry?.shouldRetry ?? globalRetry?.shouldRetry,
	};
};

export const createRevalidateCache = (routerState: RouterState, syncCacheSnapshot: () => void) => {
	const { loaderMap, loadingPromises, contextState, routeDataState } = routerState;
	const flightOwners = new Map<string, AbortController | AbortSignal>();
	const flightReasons = new Map<string, RevalidateCacheArgs['reason']>();
	let generation = 0;

	// Reset path: abort flights this closure owns and invalidate every token
	// captured before the reset, so a late completion cannot write into the
	// cleared cache. External signals stay un-aborted (not ours to cancel);
	// clearing the owner map already discards their results via isOwner().
	const cancelFlights = () => {
		generation++;
		for (const owner of flightOwners.values()) {
			if (owner instanceof AbortController) owner.abort();
		}
		flightOwners.clear();
		flightReasons.clear();
	};

	const evict = () => {
		if (loaderMap.size <= routerConfig.maxCacheSize) return;
		const { pathname, search = '' } = routeDataState.getState().location;
		const currentPath = toCacheKey(`${pathname}${search}`);
		let oldestKey: string | undefined;
		for (const key of loaderMap.keys()) {
			if (key !== currentPath) {
				oldestKey = key;
				break;
			}
		}
		if (oldestKey) {
			// A pending GC timer of the evicted entry must not fire later and
			// delete whatever (possibly fresh) entry is then stored under the
			// same path.
			const item = loaderMap.get(oldestKey);
			if (item?.gcTimeout) window.clearTimeout(item.gcTimeout);
			loaderMap.delete(oldestKey);
			syncCacheSnapshot();
		}
	};
	const moveItemToLastPosition = (path: string) => {
		const item = loaderMap.get(path);
		if (item) {
			loaderMap.delete(path);
			loaderMap.set(path, item);
			syncCacheSnapshot();
		}
		return item;
	};

	const revalidateCache = async (
		{ routeItem, location, signal, force, reason }: RevalidateCacheArgs,
		retried = 0,
		flightGeneration?: number
	): LoadingPromise => {
		if (!routeItem?.loader) return;
		// An already-aborted caller would start a flight whose result is
		// discarded — and would supersede a live flight for nothing. Null =
		// 'nothing happened', same sentinel as every other discarded flight.
		if (signal?.aborted) return null;
		// A retry chain resumed after a reset belongs to the pre-reset
		// generation: discard it instead of starting a fresh flight.
		if (flightGeneration !== undefined && flightGeneration !== generation) return null;
		const gen = flightGeneration ?? generation;

		// The Router-level default is applied here, in the core, and still
		// respects an explicit `externalCache: false` on the route.
		const externalCache = routeItem.externalCache ?? routerConfig.defaultExternalCache;

		const isCacheItemFresh = createIsCacheItemFresh(loaderMap);

		const { pathname, search = '' } = location;
		const path = toCacheKey(`${pathname}${search}`);

		if (loadingPromises.has(path)) {
			const owner = flightOwners.get(path);
			const ownerWasAborted = owner instanceof AbortController ? owner.signal.aborted : owner?.aborted;
			// A navigation may ride another navigation's flight (the supersede
			// chain aborts both together), but never a prefetch flight: its external
			// signal can be aborted by a third party at any moment without
			// superseding the navigation, which would commit empty data.
			const canRide = reason === 'prefetch' || flightReasons.get(path) !== 'prefetch';
			// A prefetch is never a superseder: it rides or, when nothing live is
			// running, starts its own flight.
			const canTakeOver = reason !== 'prefetch' && !!signal && owner instanceof AbortController;
			// Exception to the take-over rule: a navigation to the same target rides a
			// live prefetch flight — the click usually lands on data already being
			// fetched. A null ride (the prefetch was aborted by its owner after all)
			// falls through to a fresh flight with the navigation's own signal.
			if (reason === 'navigation' && flightReasons.get(path) === 'prefetch' && !ownerWasAborted) {
				moveItemToLastPosition(path);
				const ridden = await loadingPromises.get(path);
				if (ridden) {
					// Same demotion as visiting a settled prefetch entry — but only for
					// a rider that actually lands: a superseded rider (signal aborted
					// mid-ride, or a reset) never showed the page, so the entry keeps
					// its full prefetch grace.
					if (!signal?.aborted && gen === generation) {
						const item = loaderMap.get(path);
						if (item?.reason === 'prefetch') {
							item.reason = 'navigation';
							item.staleTime = externalCache ? 0 : routeItem.staleTime;
							syncCacheSnapshot();
						}
					}
					return ridden;
				}
				// The prefetch settled empty (aborted/reset): only a still-current
				// rider may fall through to its own flight — a superseded or reset
				// rider must not start loading again under the new generation.
				if (signal?.aborted || gen !== generation) return null;
			} else if (canTakeOver || ownerWasAborted || !canRide) {
				if (owner instanceof AbortController) owner.abort();
				loadingPromises.delete(path);
				flightOwners.delete(path);
				flightReasons.delete(path);
				syncCacheSnapshot();
			} else {
				moveItemToLastPosition(path);
				return loadingPromises.get(path);
			}
		}

		if (!force && isCacheItemFresh(path)) {
			const item = loaderMap.get(path);
			if (reason === 'navigation' && item?.reason === 'prefetch') {
				item.reason = 'navigation';
				// Flagged routes never claim freshness — the entry stays stale (0)
				// after demotion; ordinary routes take the route's own policy.
				item.staleTime = externalCache ? 0 : routeItem.staleTime;
			}
			moveItemToLastPosition(path);
			if (!item?.state) return undefined;
			return item.state.loaderError
				? { data: null, error: item.state.loaderError }
				: { data: item.state.data, error: null };
		}

		const promise: LoadingPromise = (async (): LoadingPromise => {
			if (!routeItem?.loader) return;
			const prefetchController = signal ? null : new AbortController();
			const effectiveSignal = signal ?? prefetchController!.signal;
			const ownerToken: AbortController | AbortSignal = prefetchController ?? signal!;
			flightOwners.set(path, ownerToken);
			flightReasons.set(path, reason);
			const isOwner = () => flightOwners.get(path) === ownerToken;
			try {
				let loaderResult: Promise<unknown> | unknown;
				try {
					loaderResult = routeItem.loader({
						...getPartialLoaderArgs(contextState, location, routeItem),
						signal: effectiveSignal,
						attempt: retried + 1,
					});
				} catch (error) {
					// A non-async loader may throw before returning a promise. Convert that
					// into a rejection so this async flight suspends once, letting the
					// caller register loadingPromises before catch/finally cleanup runs.
					loaderResult = Promise.reject(error);
				}
				const result = await loaderResult;
				// Superseded or aborted flights have no authoritative result: return
				// null so callers treat it as 'nothing happened' (their guards skip it).
				if (!isOwner() || effectiveSignal.aborted || gen !== generation) return null;
				const resolvedStaleTime = routeItem.staleTime ?? routerConfig.defaultStaleTime ?? 0;
				// Delete first: set() on an existing key keeps its old position,
				// which would leave the just-refreshed entry first in line for eviction.
				const previousEntry = loaderMap.get(path);
				loaderMap.delete(path);
				loaderMap.set(path, {
					state: { data: result, beforeLoadError: null, loaderError: null },
					timestamp: Date.now(),
					staleTime: externalCache
						? 0
						: reason === 'prefetch'
							? Math.max(resolvedStaleTime, PRELOAD_STALE_TIME)
							: routeItem.staleTime,
					reason,
				});
				// The rewrite dropped any armed GC fields, and the old timer's
				// ownership check would skip the new entry forever. Re-arm it
				// from the refresh when the route still collects.
				if (previousEntry?.gcTimeout) {
					window.clearTimeout(previousEntry.gcTimeout);
					if (routeItem.gcTime) {
						const gcExpiresAt = Date.now() + routeItem.gcTime;
						const gcTimeout = window.setTimeout(() => {
							if (loaderMap.get(path)?.gcTimeout !== gcTimeout) return;
							loaderMap.delete(path);
							syncCacheSnapshot();
						}, routeItem.gcTime);
						loaderMap.set(path, {
							...loaderMap.get(path)!,
							gcTimeout,
							gcExpiresAt,
							gcDuration: routeItem.gcTime,
						});
					}
				}
				evict();
				syncCacheSnapshot();
				return { data: result, error: null };
			} catch (error) {
				if (effectiveSignal.aborted || !isOwner() || gen !== generation) return null;
				// Normalize at the boundary: callers (and shouldRetry) decide
				// failure by truthiness/instanceof, so a falsy throw must
				// become a real Error here — the one place loader failures
				// are minted for navigation, invalidate and polling alike.
				const loaderError = toError(error);
				const retry = getRetry(routeItem);
				let shouldRetry = true;
				if (retry?.shouldRetry) {
					try {
						shouldRetry = retry.shouldRetry(loaderError, retried + 1);
					} catch {
						shouldRetry = false;
					}
				}
				if (retry && retry.count > retried && shouldRetry) {
					if (isOwner()) {
						loadingPromises.delete(path);
						flightOwners.delete(path);
						flightReasons.delete(path);
					}
					if (retry.delay) {
						await sleep(retry.delay, effectiveSignal);
						if (effectiveSignal.aborted) return null;
					}
					// A bare `return promise` runs the finally synchronously and wipes this retry
					// flight's owner entries (both share the owner token) — the retry's result
					// would then be discarded as 'not owner'. Await keeps the finally after the chain.
					return await revalidateCache({ routeItem, location, signal, force, reason }, retried + 1, gen);
				} else {
					return { data: null, error: loaderError };
				}
			} finally {
				if (isOwner()) {
					loadingPromises.delete(path);
					flightOwners.delete(path);
					flightReasons.delete(path);
					syncCacheSnapshot();
				}
			}
		})();

		loadingPromises.set(path, promise);
		syncCacheSnapshot();
		return promise;
	};
	return Object.assign(revalidateCache, { cancelFlights });
};
