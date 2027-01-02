import { handleBackgroundFailure } from './backgroundError';
import { navigationSeqRef, type PublishRefresh } from './publish';
import { routerConfig } from '../config/routerConfig';
import { findAllRoutes, findRoute } from '../utils/findRoute';
import { isDev, isParamSegment, matchPathSegments, splitPathAndSearch, toCacheKey } from '../utils/utils';
import { type InvalidateOptions, InvalidateResult, Location, RevalidateCache, RouteItem, RouterState } from '../types';

// A miss is legal (unknown/pattern paths), so the dev hint fires once per path.
const missedInvalidationWarnings = new Set<string>();
export const resetMissedInvalidationWarnings = () => missedInvalidationWarnings.clear();

const separatePathname = (text: string) => text.split('?')[0].replace(/\/+$/, '') || '/';

export const createInvalidate = (
	routerState: RouterState,
	revalidateCache: RevalidateCache,
	syncCacheSnapshot: () => void,
	publish: PublishRefresh,
	navigate?: (
		location: Location & { replace?: boolean; traversalDelta?: number },
		confirmed?: boolean
	) => Promise<{ blocked: boolean }>
) => {
	const { routeDataState, loaderMap, flights } = routerState;

	return async (pathList?: string | string[], options?: InvalidateOptions) => {
		// Everything below belongs to this ONE top-level call: the captured
		// generation (a reset mid-call invalidates the whole continuation),
		// the options, and the claimed-key set (one concrete key is refreshed
		// once per call, across argument branches, '*' and child recursion).
		// Helpers close over them instead of threading six arguments through
		// every recursive call.
		const generationAtStart = routerConfig.resetGeneration;
		const claimedKeys = new Set<string>();
		const isStaleGeneration = () => generationAtStart !== routerConfig.resetGeneration;

		const invalidatePath = async (routeItem: RouteItem, pathname: string): Promise<InvalidateResult> => {
			// A reset (dispose/new test) since this call started makes its whole
			// continuation stale: loaders must never run under the new context.
			if (isStaleGeneration()) return { path: pathname, matched: true, data: null, error: null };
			const currentState = routeDataState.getState();
			// The active screen's saved location, captured with the state above:
			// its loader originally ran with it (state/prevLocation included), and
			// a cache key carries neither — for inactive entries there is simply
			// no saved location to reuse, so they refresh with a rebuilt one.
			const activeLocation = publish.isActiveScreen(pathname) ? currentState.location : undefined;
			const guardError = currentState.loaderState.beforeLoadError;
			if (currentState.status === 'error' && guardError && publish.isActiveScreen(pathname)) {
				// A beforeLoad error means the loader never ran for this screen. A
				// loader-only refresh would bypass the guard and publish protected data,
				// so retry through navigation: defaultBeforeLoad -> beforeLoad -> loader.
				if (!navigate) return { path: pathname, matched: true, data: null, error: guardError };
				if (!options?.staleOnly) {
					loaderMap.delete(pathname);
					syncCacheSnapshot();
				}
				// Retry with the saved location intact (state included): rebuilding
				// it from pathname/search would feed the loader undefined state and
				// erase the entry's history.state via the replace commit.
				await navigate({ ...currentState.location, replace: true });
				const finalState = routeDataState.getState();
				if (!publish.isActiveScreen(pathname)) return { path: pathname, matched: true, data: null, error: null };
				return {
					path: pathname,
					matched: true,
					data: finalState.loaderState.data,
					error: finalState.loaderState.beforeLoadError ?? finalState.loaderState.loaderError,
				};
			}
			const navigationSeqAtStart = navigationSeqRef.current;
			if (!options?.staleOnly) {
				// Keep the entry (its rewrite in revalidateCache re-arms the GC
				// timer from it): deleting it here would orphan the armed timer —
				// its ownership check skips the replacement — and leak the entry
				// until LRU eviction. Clear the armed timer instead, so it cannot
				// fire mid-flight and delete the entry under the rewrite; the
				// rewrite re-arms from the refresh. Failure paths below still
				// drop/demote the entry explicitly.
				const entry = loaderMap.get(pathname);
				if (entry?.gcTimeout) window.clearTimeout(entry.gcTimeout);
				await flights.get(pathname)?.promise;
				// Even an already-resolved await yields a microtask — a reset in
				// that gap must stop this call before it starts a fresh flight.
				if (isStaleGeneration()) return { path: pathname, matched: true, data: null, error: null };
				// The joined load may have replaced the entry. Keep its data and GC
				// metadata, but never serve it as fresh if navigation cancels this refresh.
				const cached = loaderMap.get(pathname);
				if (cached) {
					cached.staleTime = 0;
					syncCacheSnapshot();
				}
			}
			// Location.search carries its leading '?' everywhere downstream. The
			// active screen refreshes from its saved location (state preserved);
			// inactive cached entries have no saved location — the rebuilt one
			// carries no state, exactly as their key-only identity implies.
			const [path, search] = splitPathAndSearch(pathname);
			const location = activeLocation ?? { pathname: path, search };

			const result = await revalidateCache({
				routeItem,
				location,
				reason: 'invalidate',
				force: !options?.staleOnly,
			});
			if (isStaleGeneration()) return { path: pathname, matched: true, data: null, error: null };

			// A navigation may have landed a guard denial on this very screen while
			// the refresh was in flight (it never reached the loader, so nothing
			// superseded this flight). Never publish over it — and do not leave its
			// data in the cache for a later visit to serve without refetching.
			const guardErrorAfter = routeDataState.getState().loaderState.beforeLoadError;
			if (guardErrorAfter && publish.isActiveScreen(pathname)) {
				loaderMap.delete(pathname);
				syncCacheSnapshot();
				return { path: pathname, matched: true, data: null, error: guardErrorAfter };
			}

			// The gate is a runtime dependency (created once per router instance). The
			// refresh still landed in the cache above; the navigation's commit settles
			// the screen. isActiveScreen drives the write-back cleanup below even while
			// a pending navigation owns the target.
			const isActive = publish.isActiveScreen(pathname);
			if (result?.error && !isActive) {
				// The invalidate promised the entry is dirty; a failed forced refresh must
				// not leave an in-flight write-back (a completing prefetch) sitting fresh.
				loaderMap.delete(pathname);
				syncCacheSnapshot();
			}
			if (result?.error && isActive) {
				// Reporting and cache demotion are not gated: telemetry must not lose
				// backend failures that land while a navigation owns the screen. Only the
				// state write waits for the gate — the navigation keeps its loader state
				// until its own commit.
				const { data: keptData, hasData } = handleBackgroundFailure(
					loaderMap,
					pathname,
					result.error as Error,
					routeItem,
					routeDataState.getState(),
					syncCacheSnapshot
				);
				publish.publish(
					pathname,
					prevState => ({
						...prevState,
						loaderState: {
							data: keptData ?? null,
							loaderError: result.error as Error | null,
							beforeLoadError: null,
						},
						status: hasData ? 'active' : 'error',
					}),
					navigationSeqAtStart
				);
			} else if (result && !result.error) {
				publish.publish(
					pathname,
					prevState => ({
						...prevState,
						loaderState: {
							data: result.data,
							loaderError: null,
							beforeLoadError: null,
						},
						status: 'active',
					}),
					navigationSeqAtStart
				);
			}

			// A loaderless route (or a discarded flight) resolves no result at
			// all — spell the fields out instead of spreading possibly-undefined
			// `result`, so the returned shape always matches InvalidateResult.
			// (The error is an Error by construction: revalidateCache normalizes
			// every failure through toError at its catch.)
			return {
				path: pathname,
				matched: true,
				data: result ? result.data : null,
				error: (result?.error as Error | null) ?? null,
			};
		};

		// Refresh the given concrete keys (claiming each once for this call):
		// resolve the ACTUAL route per key (navigate's findRoute priorities,
		// catch-all included) so a pattern target matching a more specific
		// route's entry ('/products/:id' → '/products/new') runs that route's
		// loader, never the template's with borrowed params.
		const refreshKeys = (keys: string[]): Promise<InvalidateResult[]> =>
			Promise.all(
				keys.map(pathname => {
					const keyRoute = findRoute(separatePathname(pathname), true);
					if (!keyRoute) return { path: pathname, matched: false, data: null, error: null } as InvalidateResult;
					return invalidatePath(keyRoute, pathname);
				})
			);

		const claimKeys = (candidates: Iterable<string>): string[] => {
			const keys = [...candidates].filter(key => !claimedKeys.has(key));
			for (const key of keys) claimedKeys.add(key);
			return keys;
		};

		const invalidateItem = async (
			rawPathname: string,
			visited: Set<string>,
			fromParentRecursion: boolean
		): Promise<InvalidateResult[]> => {
			const pathname = toCacheKey(rawPathname);
			const visitKey = separatePathname(pathname);
			// Child paths are joined onto the parent pathname, so an index child
			// ('') or a '/' child resolves back to the parent that recursed into it.
			if (visited.has(visitKey)) return [];
			visited.add(visitKey);
			const routeItem = findRoute(visitKey, true);

			if (!routeItem) {
				if (isDev && !missedInvalidationWarnings.has(pathname)) {
					missedInvalidationWarnings.add(pathname);
					console.warn(
						`[clear-react-router] invalidate("${rawPathname}") matched no route. Check the path against your declared routes — templates like '/projects/:projectId' and concrete URLs both work.`
					);
				}
				return [{ path: rawPathname, matched: false, data: null, error: null }];
			}

			const targetPathname = separatePathname(pathname);
			// A trailing '*' matches a cached subtree; treat it like a param template so
			// it is resolved against cached keys instead of being fetched literally.
			const isPattern = targetPathname
				.split('/')
				.filter(Boolean)
				.some(segment => isParamSegment(segment) || segment === '*');

			const pathnameSet = new Set<string>();
			const targetSegments = targetPathname.split('/').filter(Boolean);
			// Select from BOTH maps: a page on its first load has a flight but no
			// cache entry yet — selecting from loaderMap alone lets '*'/'pattern'
			// skip it and its pre-mutation response land as fresh. Invalidate
			// joins the flight and demotes the landed entry, exactly like the
			// exact-path force-fetch does for the same page.
			for (const key of [...loaderMap.keys(), ...flights.keys()]) {
				const keyPathname = separatePathname(key);
				const matches = isPattern
					? matchPathSegments(targetSegments, keyPathname.split('/').filter(Boolean))
					: keyPathname === targetPathname;
				if (matches) pathnameSet.add(key);
			}
			// Only explicitly requested concrete paths may fetch uncached entries;
			// children reached through withChildren stay cache-only.
			const implicitForce = options?.force === undefined && !options?.staleOnly;
			if (!isPattern && !fromParentRecursion && (options?.force === true || implicitForce)) pathnameSet.add(pathname);

			// Multiple requested paths may describe the same cached key: an explicit
			// child and its parent's child recursion, duplicate entries, or breadcrumbs
			// down one chain. Claim each concrete key once for this whole top-level
			// call so a sibling branch can never delete and refetch a fresh flight.
			const currentResults = await refreshKeys(claimKeys(pathnameSet));

			const withChildren = options?.withChildren ?? true;
			// findRoute prefers the renderable match, so for a layout-only parent with an
			// index child it returns the child — which has no children of its own. The
			// subtree must come from every matching node (the element-less parent included).
			const children = withChildren ? findAllRoutes(visitKey).flatMap(route => route.children ?? []) : [];
			if (!children.length) return currentResults;

			const [parentPath] = pathname.split('?');
			// Child paths are authored relative ('details'), but may carry a leading
			// slash — join and collapse so both forms resolve to '/users/details'.
			const childResults = await Promise.all(
				children.map(child =>
					invalidateItem(`${parentPath}/${child.path}`.replace(/\/{2,}/g, '/'), visited, true)
				)
			);

			return [...currentResults, ...childResults.flat()];
		};

		const { pathname, search } = routeDataState.getState().location;
		const routePathname = toCacheKey(`${pathname}${search}`);
		const pathnameList = Array.isArray(pathList) ? pathList : pathList ? [pathList] : [routePathname];
		const result = await Promise.all(
			pathnameList.map(entry =>
				// '*' covers every cache entry AND every in-flight first load (a
				// page still loading has no entry yet); routes never visited are
				// not fetched. Same claim + per-key resolution as any other target.
				entry === '*'
					? refreshKeys(claimKeys(new Set([...loaderMap.keys(), ...flights.keys()])))
					: invalidateItem(entry, new Set(), false)
			)
		);
		return result.flat();
	};
};
