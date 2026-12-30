import { handleBackgroundFailure } from './backgroundError';
import { navigationSeqRef, type PublishRefresh } from './publish';
import { createCommitState } from '../utils/commitState';
import { commitNavigation } from '../utils/commitNavigation';
import { createIsCacheItemFresh } from '../utils/isCacheItemFresh';
import { blockerBypassRef, evaluateBlocker, routerConfig } from '../config/routerConfig';
import { findRoute } from '../utils/findRoute';
import {
	getParams,
	getPartialLoaderArgs,
	isDev,
	sleep,
	splitPathAndSearch,
	toCacheKey,
	toError,
	updateScrollMap,
} from '../utils/utils';
import { BeforeLoad, BlockedTarget, LoaderState, Location, RevalidateCache, RouteItem, RouterState } from '../types';

export const createNavigate = (
	routerState: RouterState,
	revalidateCache: RevalidateCache,
	syncCacheSnapshot: () => void,
	publish: PublishRefresh
) => {
	let interval = 0;
	let abortController: AbortController | null = null;
	let pollingController: AbortController | null = null;
	const unmatchedRouteWarnings = new Set<string>();

	const stopPolling = () => {
		window.clearInterval(interval);
		interval = 0;
		pollingController?.abort();
		pollingController = null;
	};

	const { contextState, loaderMap, routeDataState, scrollMapState, blockerState, blockedTargetState } = routerState;
	const commitState = createCommitState(routerState);
	// The injected gate publishes background refreshes (polling below); navigation
	// commits keep their own seq-guarded writes (commitState, optimistic/pending).
	const isCacheItemFresh = createIsCacheItemFresh(loaderMap);

	const createSignal = () => {
		abortController?.abort();
		abortController = new AbortController();
		return abortController.signal;
	};

	const getPath = (nextLocation: Location) => toCacheKey(`${nextLocation.pathname}${nextLocation.search}`);

	const routeResolve = (location: Location) => {
		const nextItem = findRoute(location.pathname, true);
		if (isDev && !nextItem && !unmatchedRouteWarnings.has(location.pathname)) {
			unmatchedRouteWarnings.add(location.pathname);
			console.warn(
				`[clear-router] No route matched "${location.pathname}". ` +
					"Add a catch-all route ({ path: '*', element: <NotFound /> }) or check the route path."
			);
		}
		const params = getParams(location, nextItem);
		return { nextItem, params };
	};

	const beforeLoad = async (
		routeItem: RouteItem | undefined,
		nextLocation: Location,
		replaceOnRedirect: boolean,
		prevLocation: Location['prevLocation']
	) => {
		const { defaultBeforeLoad } = routerConfig;
		// One signal per navigation: the next navigate's createSignal supersedes it.
		const signal = createSignal();
		const navigationSeqAtStart = navigationSeqRef.current;
		// A superseded navigation's guard must not redirect, run the next
		// guard, or otherwise act — the seq check in navigate() only protects
		// the final commit, and redirect() launches its own navigation.
		const isStale = () => signal.aborted || navigationSeqAtStart !== navigationSeqRef.current;
		// Calling redirect() ends THIS navigation unconditionally: a nested
		// navigate normally supersedes it via the sequence bump, but a BLOCKED
		// nested navigate returns before bumping — without this flag the outer
		// guard would read as passed and its loader would run (a guard that
		// redirected to a blocked target must never let protected data load).
		let redirectCalled = false;
		const runBeforeLoad = async (loaderFn: BeforeLoad) => {
			const redirect = async (redirected: Location | string) => {
				if (isStale()) return;
				redirectCalled = true;
				// A redirect inherits the navigation mode: on a push navigation the
				// target is pushed (the user never saw the intermediate URL, so Back
				// skips it), while initial load, Back/Forward and replace navigations
				// rewrite the current entry.
				if (typeof redirected === 'string') {
					const [pathname, search] = splitPathAndSearch(redirected);
					return await navigate({ pathname, search, prevLocation, replace: replaceOnRedirect }, navigationSeqAtStart);
				}
				return await navigate({ ...redirected, prevLocation, replace: replaceOnRedirect }, navigationSeqAtStart);
			};
			try {
				await loaderFn({ redirect, ...getPartialLoaderArgs(contextState, nextLocation, routeItem), signal });
				return null;
			} catch (error) {
				// Normalize at the boundary: a falsy throw (Promise.reject(),
				// throw null/false/'') must read as denial below, not as a pass.
				return toError(error);
			}
		};
		let error = null;
		if (defaultBeforeLoad) error = await runBeforeLoad(defaultBeforeLoad);
		if (isStale()) return { error: null, redirectCalled };
		if (!redirectCalled && routeItem?.beforeLoad && !error)
			error = await runBeforeLoad(routeItem?.beforeLoad);
		return { error, redirectCalled };
	};

	const createGcTimeout = (routeItem: RouteItem | undefined, location: Location) => {
		if (!routeItem?.gcTime) return;
		const path = toCacheKey(`${location.pathname}${location.search}`);
		const currentLoaderEntry = loaderMap.get(path);
		if (!currentLoaderEntry) return;
		if (currentLoaderEntry.gcTimeout) window.clearTimeout(currentLoaderEntry?.gcTimeout);
		const gcExpiresAt = Date.now() + routeItem.gcTime;
		const gcTimeout = window.setTimeout(() => {
			// Skip when the entry was evicted or replaced while this timer was
			// armed: whatever is stored under the path now is not what this timer
			// was created for, and a fresh entry owns its own (or no) timer.
			if (loaderMap.get(path)?.gcTimeout !== gcTimeout) return;
			loaderMap.delete(path);
			syncCacheSnapshot();
		}, routeItem.gcTime);
		loaderMap.set(path, { ...currentLoaderEntry, gcTimeout, gcExpiresAt, gcDuration: routeItem.gcTime });
		syncCacheSnapshot();
	};

	const commitOptimisticState = (
		routeItem: RouteItem | undefined,
		location: Location,
		path: string,
		shouldCommit: () => boolean
	) => {
		const currentLoaderState = loaderMap.get(path)?.state;
		void commitNavigation(() => {
			if (!shouldCommit()) return;
			routeDataState.setState(prevState => ({
				...prevState,
				routeItem,
				location,
				status: 'optimistic',
				keepsPreviousData: false,
				...(currentLoaderState && { loaderState: currentLoaderState }),
			}));
		});
	};

	const commitPendingState = (routeItem: RouteItem | undefined, location: Location, shouldCommit: () => boolean) =>
		void commitNavigation(() => {
			if (!shouldCommit()) return;
			routeDataState.setState(prevState => ({
				...prevState,
				routeItem,
				location,
				status: 'pending',
				// keepPreviousData: same element (identity from the routes config) with data
				// already on screen — keep showing it while the new variant loads. The
				// data must provably belong to this route: either the previous screen
				// committed it (active), or it legitimately kept it through a pending
				// hop. A pending screen that never kept it still carries an earlier
				// route's payload under the same routeItem identity (chained pending
				// navigations), and must not hand that payload to this element.
				keepsPreviousData:
					!!routeItem?.keepPreviousData &&
					prevState.routeItem === routeItem &&
					prevState.loaderState.data !== undefined &&
					(prevState.status === 'active' ||
						(prevState.status === 'pending' && prevState.keepsPreviousData === true)),
			}));
		});

	const isOptimisticHit = (routeItem: RouteItem | undefined, path: string) =>
		!!routeItem?.optimistic && loaderMap.has(path);

	const needsLoading = (routeItem: RouteItem | undefined, path: string) =>
		!!routeItem?.loader && !isCacheItemFresh(path);

	const prepareNavigation = (
		routeItem: RouteItem | undefined,
		location: Location,
		hasError: boolean,
		shouldCommit: () => boolean
	) => {
		updateScrollMap(routeDataState, scrollMapState);
		if (hasError) return;
		const path = getPath(location);
		if (isOptimisticHit(routeItem, path)) return commitOptimisticState(routeItem, location, path, shouldCommit);
		if (needsLoading(routeItem, path)) return commitPendingState(routeItem, location, shouldCommit);
	};

	const polling = (routeItem: RouteItem | undefined, nextLocation: Location) => {
		if (!routeItem?.pollingInterval) return;
		pollingController?.abort();
		pollingController = new AbortController();
		const signal = pollingController.signal;
		interval = window.setInterval(async () => {
			const navigationSeqAtStart = navigationSeqRef.current;
			const result = await revalidateCache({
				routeItem,
				location: nextLocation,
				signal,
				force: true,
				reason: 'polling',
			});
			if (!result || signal.aborted) return;
			const path = getPath(nextLocation);
			// Reporting is not gated: a failed tick must always be logged and demoted
			// (mirrors invalidatePath), even though stopPolling() aborts ticks when a
			// navigation starts — defense in depth, and the two publishers read alike.
			if (result.error) {
				// A failed tick must not null the displayed data on a live page: keep it
				// and report; polling never swaps the page to errorElement.
				const { data: keptData } = handleBackgroundFailure(
					loaderMap,
					path,
					result.error as Error,
					routeItem,
					routeDataState.getState(),
					syncCacheSnapshot
				);
				publish.publish(
					path,
					prevState => ({
						...prevState,
						loaderState: {
							data: keptData ?? null,
							loaderError: result.error as Error | null,
							beforeLoadError: null,
						},
					}),
					navigationSeqAtStart
				);
				return;
			}
			// The gate checks the screen still shows this route and is not owned by a
			// navigation: a tick landing after a navigation started never publishes.
			// A successful tick revives an error screen (first load failed, polling
			// kept retrying): without the status flip the fresh data would sit
			// under errorElement. Mirrors the invalidate success publish.
			publish.publish(
				path,
				prevState => ({
					...prevState,
					status: 'active',
					loaderState: {
						data: result.data,
						loaderError: null,
						beforeLoadError: null,
					},
				}),
				navigationSeqAtStart
			);
		}, routeItem.pollingInterval);
	};

	const getLoaderDurationPromise = (
		routeItem: RouteItem | undefined,
		nextLocation: Location,
		signal: AbortSignal
	) => {
		const minLoaderDuration = routeItem?.minLoaderDuration ?? routerConfig.defaultMinLoaderDuration ?? 0;
		return minLoaderDuration && !isCacheItemFresh(getPath(nextLocation))
			? sleep(minLoaderDuration, signal)
			: Promise.resolve();
	};

	const loader = async (routeItem: RouteItem | undefined, nextLocation: Location, seq: number) => {
		if (!routeItem?.loader) return;
		const signal = createSignal();
		const [result] = await Promise.all([
			revalidateCache({ routeItem, location: nextLocation, signal, reason: 'navigation' }),
			getLoaderDurationPromise(routeItem, nextLocation, signal),
		]);
		if (seq !== navigationSeqRef.current) return;
		polling(routeItem, nextLocation);
		return result;
	};

	const afterLoad = async (routeItem: RouteItem | undefined, location: Location, params: Record<string, string>) => {
		const { defaultAfterLoad } = routerConfig;
		const searchParams: Record<string, string> = Object.fromEntries(new URLSearchParams(location.search).entries());
		const args = { context: contextState.getState(), params, searchParams };
		if (routeItem?.afterLoad) {
			try {
				await routeItem.afterLoad(args);
			} catch (error) {
				console.error('[clear-router] Route afterLoad failed:', error);
			}
		}
		if (defaultAfterLoad) {
			try {
				await defaultAfterLoad(args);
			} catch (error) {
				console.error('[clear-router] Default afterLoad failed:', error);
			}
		}
	};

	const checkBlocked = (nextLocation: BlockedTarget, attemptSeq?: number) => {
		const currentState = blockerState.getState();
		// A confirmed chain (process()) bypasses re-evaluation entirely —
		// checked before stickiness, since process() already flipped the
		// state to unblocked but the closure may still read blocked.
		if (attemptSeq !== undefined && blockerBypassRef.current?.seqs.has(attemptSeq)) return false;
		// A blocked attempt is sticky until process()/reset(): every further
		// attempt is refused and the first target is kept.
		if (currentState === 'blocked') return true;
		// Attempt-time verdict from the mounted owner's callback (destination-
		// aware predicates are invisible at render time, where nextLocation
		// is still null). No owner mounted: fall back to the armed state.
		const verdict = evaluateBlocker(nextLocation, attemptSeq);
		if (!(verdict ?? currentState === 'charged')) return false;
		blockerState.setState('blocked');
		blockedTargetState.setState(nextLocation);
		return true;
	};

	const clearCurrentGcTimeout = (routeItem: RouteItem | undefined, location: Location) => {
		const path = toCacheKey(`${location.pathname}${location.search}`);
		if (!routeItem?.gcTime) return;
		const currentLoaderEntry = loaderMap.get(path);
		if (!currentLoaderEntry?.gcTimeout) return;
		window.clearTimeout(currentLoaderEntry.gcTimeout);
		loaderMap.set(path, {
			...currentLoaderEntry,
			gcTimeout: undefined,
			gcExpiresAt: undefined,
			gcDuration: undefined,
		});
		syncCacheSnapshot();
	};

	const navigate = async (
		rawLocation: Location & { replace?: boolean; traversalDelta?: number },
		parentSeq?: number
	) => {
		// `replace`/`traversalDelta` are navigation options, not part of the
		// stored location — strip them before the location is built.
		const { replace: replaceEntry, prevLocation: rawPrevLocation, traversalDelta, ...locationFields } = rawLocation;
		const prevLocation: Location['prevLocation'] =
			rawPrevLocation ?? (routerState.lastCommittedLocation && { ...routerState.lastCommittedLocation });
		const nextLocation: Location = {
			...locationFields,
			search: rawLocation.search ?? '',
			...(prevLocation !== undefined && { prevLocation }),
		};
		// Keep the navigation mode with the blocked target: process() replays it
		// after confirmation and must not lose replace — nor the original
		// traversal delta, when the attempt came from Back/Forward. Chain
		// membership is decided by the PARENT sequence: a redirect passes its
		// own flight's seq explicitly, so a superseding unrelated navigation
		// (no parent, or a parent outside the set) can never claim the chain
		// merely by bumping the global sequence past it.
		// Only an explicit parent (a redirect from a chain flight) or a fresh
		// confirmed seed counts as chain membership. A top-level attempt has
		// no parent: it must never inherit the current ref value, which a
		// pending confirmed flight has already advanced into the set.
		const attemptSeq = parentSeq;
		const attemptInBypassedChain = attemptSeq !== undefined && (blockerBypassRef.current?.seqs.has(attemptSeq) ?? false);
		if (
			checkBlocked(
				{
					...nextLocation,
					replace: replaceEntry === true,
					...(traversalDelta !== undefined && { traversalDelta }),
				},
				attemptSeq
			)
		)
			return;
		stopPolling();
		navigationSeqRef.current++;
		const seq = navigationSeqRef.current;
		// Register this flight's sequence only when the attempt belonged to
		// the confirmed chain: redirects launched from here re-enter
		// checkBlocked carrying this seq and pass, while a superseding
		// unrelated navigation never matched above and stays out of the set.
		if (attemptInBypassedChain) blockerBypassRef.current?.seqs.add(seq);
		const { nextItem, params } = routeResolve(nextLocation);
		// The history entry for this navigation is not written yet. Only a navigation
		// that already points at the current URL (initial load, Back/Forward) or an
		// explicit replace may rewrite it; a push navigation must let the redirect
		// push instead of overwriting the page the user came from.
		const currentHistoryLocation = routerState.history.location();
		const alreadyAtNextLocation =
			currentHistoryLocation.pathname === nextLocation.pathname &&
			(currentHistoryLocation.search ?? '') === nextLocation.search;
		const { error: beforeLoadError, redirectCalled } = await beforeLoad(
			nextItem,
			nextLocation,
			replaceEntry === true || alreadyAtNextLocation,
			prevLocation
		);
		// A called redirect ends this navigation even when the nested one was
		// blocked (sequence never bumped): never run the loader past a guard
		// that chose to redirect away.
		if (seq !== navigationSeqRef.current || redirectCalled) return;
		const previousRouteData = routeDataState.getState();
		let finalCommitScheduled = false;
		const shouldCommitPending = () => seq === navigationSeqRef.current && !finalCommitScheduled;
		prepareNavigation(nextItem, nextLocation, !!beforeLoadError, shouldCommitPending);
		const result = beforeLoadError
			? { data: null, error: null, beforeLoadError }
			: await loader(nextItem, nextLocation, seq);
		if (seq !== navigationSeqRef.current || result === null) return;
		finalCommitScheduled = true;
		const loaderStateValue: LoaderState = {
			data: result?.data,
			loaderError: (result?.error as Error | null) ?? null,
			beforeLoadError,
		};
		let finalCommitRan = false;
		await commitNavigation(() => {
			if (seq !== navigationSeqRef.current) return;
			finalCommitRan = true;
			commitState({
				location: nextLocation,
				routeItem: nextItem,
				loaderStateValue,
				replace: replaceEntry === true,
			});
		});
		// A skipped view transition settles the await without ever running the
		// callback: nothing committed, so no GC arming or afterLoad either.
		if (seq !== navigationSeqRef.current || !finalCommitRan) return;
		// Arm the outgoing route's GC only after the commit actually happened: a
		// superseded/cancelled navigation never leaves its still-displayed route
		// collecting in the cache.
		createGcTimeout(previousRouteData.routeItem, previousRouteData.location);
		clearCurrentGcTimeout(nextItem, nextLocation);
		if (!loaderStateValue.loaderError && !loaderStateValue.beforeLoadError)
			void afterLoad(nextItem, nextLocation, params);
	};

	// Reset path: supersede any in-flight navigation (the seq guards drop its
	// commit), abort its signal, and stop polling so no tick refills the
	// cleared cache or republishes into the pristine route.
	const cancelInFlight = () => {
		navigationSeqRef.current++;
		abortController?.abort();
		stopPolling();
	};

	return Object.assign(navigate, { cancelInFlight });
};
