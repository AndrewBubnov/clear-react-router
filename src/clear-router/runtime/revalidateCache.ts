import { createIsCacheItemFresh } from '../utils/isCacheItemFresh';
import { getPartialLoaderArgs, sleep, toCacheKey, toError } from '../utils/utils';
import { armGc, clearGc } from '../utils/gc';
import { routerConfig } from '../config/routerConfig';
import { Flight, LoadingPromise, Retry, RevalidateCacheArgs, RouteItem, RouterState } from '../types';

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

/** What to do when a run arrives for a path that already has a flight:
 * `ride` await the existing promise and return its outcome; `takeover`
 * abort/evict the existing flight and start a fresh one; `ride-navigation`
 * is the special case below (`navigation` over a live `prefetch`). */
type ExistingFlightAction = 'ride' | 'takeover' | 'ride-navigation-over-prefetch';

const decideExistingFlight = (
	existing: Flight,
	reason: RevalidateCacheArgs['reason'],
	hasSignal: boolean
): ExistingFlightAction => {
	const ownerWasAborted = existing.signal.aborted;
	// A navigation may ride another navigation's flight (the supersede chain
	// aborts both together), but never a prefetch flight: its external signal
	// can be aborted by a third party at any moment without superseding the
	// navigation, which would commit empty data.
	const canRide = reason === 'prefetch' || existing.reason !== 'prefetch';
	// A prefetch is never a superseder: it rides or, when nothing live is
	// running, starts its own flight. A caller with a signal may take over a
	// controller-owned flight; a caller without one never does.
	const canTakeOver = reason !== 'prefetch' && hasSignal && !!existing.controller;
	// Exception to the take-over rule: a NAVIGATION to the same target rides a
	// live prefetch flight — the click usually lands on data already being
	// fetched. (Invalidate/polling are not navigations: they take over via
	// !canRide below and never demote another page's entry.) A null ride
	// (the prefetch was aborted by its owner after all) falls through to a
	// fresh flight with the navigation's own signal.
	if (reason === 'navigation' && existing.reason === 'prefetch' && !ownerWasAborted) {
		return 'ride-navigation-over-prefetch';
	}
	// Order matters: an aborted owner is taken over by EVERY reason,
	// prefetch included — riding a cancelled flight would lose the result.
	if (canTakeOver || ownerWasAborted || !canRide) return 'takeover';
	return 'ride';
};

/** Demote a settled prefetch entry to its route's navigation policy once a
 * real navigation lands on it: reason flips to 'navigation' and staleTime
 * becomes the route's own (externalCache routes never claim freshness, so
 * they stay stale at 0). `externalCache` is the already-resolved value
 * (route value ?? global default). No-op when not a prefetch write. */
const demotePrefetchToNavigation = (
	entry: import('../types').LoaderStateItem | undefined,
	routeItem: RouteItem,
	externalCache: boolean | undefined
): boolean => {
	if (!entry || entry.reason !== 'prefetch') return false;
	entry.reason = 'navigation';
	entry.staleTime = externalCache ? 0 : routeItem.staleTime;
	return true;
};

export const createRevalidateCache = (routerState: RouterState, syncCacheSnapshot: () => void) => {
	const { loaderMap, flights, contextState, routeDataState } = routerState;
	let generation = 0;

	// Reset path: abort flights this closure owns and invalidate every flight
	// record captured before the reset, so a late completion cannot write into
	// the cleared cache. External signals stay un-aborted (not ours to cancel);
	// clearing the map already discards their results via isOwner().
	const cancelFlights = () => {
		generation++;
		for (const flight of flights.values()) {
			flight.controller?.abort();
		}
		flights.clear();
	};

	const evict = () => {
		if (loaderMap.size <= routerConfig.maxCacheSize) return;
		const { pathname, search = '' } = routeDataState.getState().location;
		const currentPath = toCacheKey(`${pathname}${search}`);
		for (const [key, entry] of loaderMap) {
			if (key === currentPath) continue;
			clearGc(entry);
			loaderMap.delete(key);
			if (loaderMap.size <= routerConfig.maxCacheSize) break;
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

		const existing = flights.get(path);
		if (existing) {
			const action = decideExistingFlight(existing, reason, !!signal);
			if (action === 'ride-navigation-over-prefetch') {
				moveItemToLastPosition(path);
				const ridden = await existing.promise;
				if (ridden) {
					// Same demotion as visiting a settled prefetch entry — but only for
					// a rider that actually lands: a superseded rider (signal aborted
					// mid-ride, or a reset) never showed the page, so the entry keeps
					// its full prefetch grace.
					if (!signal?.aborted && gen === generation) {
						if (demotePrefetchToNavigation(loaderMap.get(path), routeItem, externalCache)) syncCacheSnapshot();
					}
					return ridden;
				}
				// The prefetch settled empty (aborted/reset): only a still-current
				// rider may fall through to its own flight — a superseded or reset
				// rider must not start loading again under the new generation.
				if (signal?.aborted || gen !== generation) return null;
			} else if (action === 'takeover') {
				existing.controller?.abort();
				flights.delete(path);
				syncCacheSnapshot();
			} else {
				moveItemToLastPosition(path);
				return existing.promise;
			}
		}

		if (!force && isCacheItemFresh(path)) {
			const item = loaderMap.get(path);
			if (reason === 'navigation') demotePrefetchToNavigation(item, routeItem, externalCache);
			moveItemToLastPosition(path);
			if (!item?.state) return undefined;
			return item.state.loaderError
				? { data: null, error: item.state.loaderError }
				: { data: item.state.data, error: null };
		}

		// Deferred promise wired into the flight record up front: the record
		// is registered BEFORE the loader runs (synchronous invocation is
		// load-bearing — prefetch-supersede tests depend on it) and already
		// carries its real promise, so no post-loader map lookup is needed
		// (a loader that synchronously resets clears the map mid-flight).
		let settleFlight!: (value: Awaited<LoadingPromise>) => void;
		const flightPromise = new Promise<Awaited<LoadingPromise>>(resolve => {
			settleFlight = resolve;
		});
		const controller = signal ? undefined : new AbortController();
		const effectiveSignal = signal ?? controller!.signal;
		const flight: Flight = { promise: flightPromise, reason, signal: effectiveSignal, controller };
		flights.set(path, flight);
		const isOwner = () => flights.get(path) === flight;
		// Was the cached entry GC-armed when this flight started? invalidate()
		// parks the timer for the flight's duration; if the flight is
		// interrupted before rewriting the entry, the finally re-arms it so
		// the entry still expires on schedule instead of leaking to LRU.
		const entryWasArmed = loaderMap.get(path)?.gcTimeout !== undefined;
		let entryRewritten = false;
		const promise: LoadingPromise = (async (): LoadingPromise => {
			if (!routeItem?.loader) return;
			void settleFlight;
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
					// caller register the flight promise before catch/finally cleanup runs.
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
				entryRewritten = true;
				// The rewrite dropped any armed GC fields, and the old timer's
				// ownership check would skip the new entry forever. Re-arm it
				// from the refresh when the route still collects.
				if (previousEntry?.gcTimeout) {
					clearGc(previousEntry);
					if (routeItem.gcTime) {
						armGc(loaderMap, path, loaderMap.get(path)!, routeItem.gcTime, syncCacheSnapshot);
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
						flights.delete(path);
					}
					if (retry.delay) {
						await sleep(retry.delay, effectiveSignal);
						if (effectiveSignal.aborted) return null;
					}
					// A bare `return promise` runs this flight's finally before the
					// retry registers its own record — the retry would then be
					// discarded as 'not owner' by the identity check. Await keeps
					// the finally after the chain settles.
					return await revalidateCache({ routeItem, location, signal, force, reason }, retried + 1, gen);
				} else {
					return { data: null, error: loaderError };
				}
			} finally {
				if (isOwner()) {
					flights.delete(path);
					// Interrupted before rewriting: the entry that was GC-armed at
					// flight start (timer parked by invalidate) must not be left
					// immortal — re-arm from now so it still expires on schedule.
					if (entryWasArmed && !entryRewritten && routeItem.gcTime) {
						const survivor = loaderMap.get(path);
						if (survivor) armGc(loaderMap, path, survivor, routeItem.gcTime, syncCacheSnapshot);
					}
					syncCacheSnapshot();
				}
			}
		})();
		// The flight record (registered before the loader ran) already holds
		// this promise via the deferred above — riders awaiting
		// `flight.promise` settle when the body settles it in its finally.
		promise.then(settleFlight, settleFlight);
		syncCacheSnapshot();
		return promise;
	};
	return Object.assign(revalidateCache, { cancelFlights });
};
