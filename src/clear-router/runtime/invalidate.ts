import { handleBackgroundFailure } from './backgroundError';
import { findRoute } from '../utils/findRoute';
import { isParamSegment, matchPathPattern, splitPathAndSearch, toCacheKey } from '../utils/utils';
import { type InvalidateOptions, InvalidateResult, RevalidateCache, RouteItem, RouterState } from '../types';

// A miss is legal (unknown/pattern paths), so the dev hint fires once per path.
const missedInvalidationWarnings = new Set<string>();
export const resetMissedInvalidationWarnings = () => missedInvalidationWarnings.clear();

const separatePathname = (text: string) => text.split('?')[0].replace(/\/+$/, '') || '/';

const normalizePath = (text: string) => toCacheKey(text);

export const createInvalidate = (
	{ routeDataState, loaderMap, loadingPromises }: RouterState,
	revalidateCache: RevalidateCache,
	syncCacheSnapshot: () => void
) => {
	const invalidatePath = async (
		routeItem: RouteItem,
		pathname: string,
		options?: InvalidateOptions
	): Promise<InvalidateResult> => {
		if (!options?.staleOnly) {
			loaderMap.delete(pathname);
			syncCacheSnapshot();
			await loadingPromises.get(pathname);
		}
		// Location.search carries its leading '?' everywhere downstream.
		const [path, search] = splitPathAndSearch(pathname);
		const location = { pathname: path, search };

		const result = await revalidateCache({
			routeItem,
			location,
			reason: 'invalidate',
			force: !options?.staleOnly,
		});

		const activeState = routeDataState.getState();
		const { location: activeLocation, status: activeStatus } = activeState;
		const isActive =
			normalizePath(pathname) === normalizePath(`${activeLocation.pathname}${activeLocation.search}`);
		// A pending navigation owns the screen: its location already points at the
		// target, so `isActive` is true for an invalidate on that same URL. Publishing
		// here would flip pending -> active mid-flight and render the route before its
		// own loader commits. The refresh still landed in the cache above; the
		// navigation's commit settles the screen.
		const isPending = activeStatus === 'pending';
		if (result?.error && !isActive) {
			// The invalidate promised the entry is dirty; a failed forced refresh must
			// not leave an in-flight write-back (a completing prefetch) sitting fresh.
			loaderMap.delete(pathname);
			syncCacheSnapshot();
		}
		if (result && isActive && !isPending) {
			if (result.error) {
				// A background failure keeps displayed data and reports instead of swapping
				// the page; without displayed data the errorElement path stays.
				const keptData = handleBackgroundFailure(
					loaderMap,
					pathname,
					result.error as Error,
					routeItem,
					routeDataState.getState().loaderState.data,
					syncCacheSnapshot
				);
				routeDataState.setState(prevState => ({
					...prevState,
					loaderState: {
						data: keptData ?? null,
						loaderError: result.error as Error | null,
						beforeLoadError: null,
					},
					status: keptData != null ? 'active' : 'error',
				}));
			} else {
				routeDataState.setState(prevState => ({
					...prevState,
					loaderState: {
						data: result.data,
						loaderError: null,
						beforeLoadError: null,
					},
					status: 'active',
				}));
			}
		}

		return { path: pathname, matched: true, ...result } as InvalidateResult;
	};

	const invalidateItem = async (
		rawPathname: string,
		options?: InvalidateOptions,
		fromParentRecursion?: boolean
	): Promise<InvalidateResult[]> => {
		const pathname = toCacheKey(rawPathname);
		const routeItem = findRoute(separatePathname(pathname));

		if (!routeItem) {
			if (import.meta.env.DEV && !missedInvalidationWarnings.has(pathname)) {
				missedInvalidationWarnings.add(pathname);
				console.warn(
					`[clear-react-router] invalidate("${rawPathname}") matched no route. Paths are route templates like '/projects/:projectId', not concrete URLs.`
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
		for (const [key] of loaderMap) {
			const keyPathname = separatePathname(key);
			const matches = isPattern ? matchPathPattern(targetPathname, keyPathname) : keyPathname === targetPathname;
			if (matches) pathnameSet.add(key);
		}
		// Only explicitly requested concrete paths may fetch uncached entries;
		// children reached through withChildren stay cache-only.
		const implicitForce = options?.force === undefined && !options?.staleOnly;
		if (!isPattern && !fromParentRecursion && (options?.force === true || implicitForce)) pathnameSet.add(pathname);

		const currentResults = await Promise.all(
			[...pathnameSet].map(pathname => invalidatePath(routeItem, pathname, options))
		);

		const withChildren = options?.withChildren ?? true;
		if (!withChildren || !routeItem.children?.length) return currentResults;

		const [parentPath] = pathname.split('?');
		// Child paths are authored relative ('details'), but may carry a leading
		// slash — join and collapse so both forms resolve to '/users/details'.
		const childResults = await Promise.all(
			routeItem.children.map(child =>
				invalidateItem(`${parentPath}/${child.path}`.replace(/\/{2,}/g, '/'), options, true)
			)
		);

		return [...currentResults, ...childResults.flat()];
	};

	return async (pathList?: string | string[], options?: InvalidateOptions) => {
		const { pathname, search } = routeDataState.getState().location;
		const routePathname = toCacheKey(`${pathname}${search}`);
		const pathnameList = Array.isArray(pathList) ? pathList : pathList ? [pathList] : [routePathname];
		const result = await Promise.all(
			pathnameList.map(entry => {
				if (entry !== '*') return invalidateItem(entry, options);
				// '*' covers every cache entry; routes never visited are not fetched.
				return Promise.all(
					[...loaderMap.keys()].map(key => {
						const routeItem = findRoute(separatePathname(key));
						return routeItem
							? invalidatePath(routeItem, key, options)
							: ({ path: key, matched: false, data: null, error: null } as InvalidateResult);
					})
				);
			})
		);
		return result.flat();
	};
};
