import { Store } from '../create';
import { WINDOW_LEFT, WINDOW_TOP } from '../constants';
import { Breadcrumb, Location, RouteItem, RouteData, RouterState, ScrollMap, SearchObject } from '../types';

const decodeSegment = (value: string) => {
	try {
		return decodeURIComponent(value);
	} catch {
		// Malformed %-sequence — keep the raw segment rather than throwing.
		return value;
	}
};

export const getParams = (location: Location, routeItem?: RouteItem) => {
	if (!routeItem) return {};

	const pathnameSegments = location.pathname.split('/').filter(Boolean);
	const rawSegments = routeItem.pattern.split('/').filter(Boolean);

	return rawSegments.reduce(
		(acc, segment, index) => {
			if (segment.startsWith(':')) {
				// interpolatePath encodes on the way in; decode on the way out.
				acc[segment.slice(1)] = decodeSegment(pathnameSegments[index]);
			}
			return acc;
		},
		{} as Record<string, string>
	);
};

export const parseWindowLocation = (location: typeof window.location): Location => ({
	pathname: location.pathname,
	search: location.search,
	state: history.state ?? undefined,
});

export const isParamSegment = (segment: string) => segment.startsWith(':') || /^\[[^\]]+]$/.test(segment);

export const matchPathPattern = (pattern: string, pathname: string) => {
	const patternSegments = pattern.split('/').filter(Boolean);
	const pathSegments = pathname.split('/').filter(Boolean);
	return patternSegments.length === pathSegments.length
		? patternSegments.every((segment, index) => isParamSegment(segment) || segment === pathSegments[index])
		: false;
};

/** Splits a path-with-query string; the search part keeps its leading '?' (or is ''). */
export const splitPathAndSearch = (value: string): [string, string] => {
	const question = value.indexOf('?');
	return question === -1 ? [value, ''] : [value.slice(0, question), value.slice(question)];
};

/**
 * Canonical cache key: trailing slashes collapse and search params are sorted
 * and re-encoded, so URL variants of one fact share one entry. The URL itself
 * (history, address bar) is never rewritten — only the cache identity is.
 */
export const toCacheKey = (path: string) => {
	const [base, query = ''] = splitPathAndSearch(path);
	const params = new URLSearchParams(query);
	// Sort by name AND value: URLSearchParams.sort() is name-only and stable,
	// so reordered same-name params would stay distinct keys.
	const entries = [...params.entries()].sort(([aKey, aValue], [bKey, bValue]) =>
		aKey < bKey ? -1 : aKey > bKey ? 1 : aValue < bValue ? -1 : aValue > bValue ? 1 : 0
	);
	const canonical = new URLSearchParams(entries).toString();
	return `${base.replace(/\/{2,}/g, '/').replace(/\/+$/, '') || '/'}${canonical ? `?${canonical}` : ''}`;
};

export const comparePaths = (route: RouteItem, pathname: string) => {
	const pattern = route.pattern.split('/').filter(Boolean);
	const current = pathname.split('/').filter(Boolean);
	return pattern.length === current.length
		? pattern.every((segment, index) => segment.startsWith(':') || segment === current[index])
		: false;
};

export const isMobile = () => {
	if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return false;
	const hasCoarsePointer = window.matchMedia('(pointer: coarse)').matches;
	const isSmallScreen = window.matchMedia('(max-width: 768px)').matches;
	return hasCoarsePointer && isSmallScreen;
};

export const sleep = async (ms: number) => new Promise(resolve => setTimeout(resolve, ms));

export const getPartialLoaderArgs = (
	contextState: RouterState['contextState'],
	location: Location,
	routeItem?: RouteItem
) => {
	const params = getParams(location, routeItem);
	const context = contextState.getState();
	const setContext = contextState.setState;
	const urlSearchParams = new URLSearchParams(location.search);
	const searchParams: Record<string, string> = Object.fromEntries(urlSearchParams.entries());
	return { params, context, setContext, searchParams, urlSearchParams, location };
};

export const isVerticalScroll = (el: Element | null) => !!el && el.scrollHeight > el.clientHeight;

export const updateScrollMap = (routeDataState: Store<RouteData>, scrollMapState: Store<ScrollMap>) => {
	const {
		routeItem,
		location: { pathname },
	} = routeDataState.getState();
	scrollMapState.setState(prevState => {
		if (Array.isArray(routeItem?.scrollRestoration)) {
			return {
				...prevState,
				[pathname]: routeItem.scrollRestoration.map(key => {
					const el = document.getElementById(key);
					return [key, isVerticalScroll(el) ? el?.scrollTop || 0 : el?.scrollLeft || 0];
				}),
			};
		}
		const scrollingElement = document.scrollingElement;
		const top = scrollingElement?.scrollTop ?? 0;
		const left = scrollingElement?.scrollLeft ?? 0;
		const entries: [string, number][] = [];
		if (top) entries.push([WINDOW_TOP, top]);
		if (left) entries.push([WINDOW_LEFT, left]);
		if (!entries.length) return prevState;
		const prevEntries = prevState[pathname];
		if (prevEntries && JSON.stringify(prevEntries) === JSON.stringify(entries)) return prevState;
		return { ...prevState, [pathname]: entries };
	});
};

// The matched branch of the route graph for a URL: every declared route whose pattern is a
// prefix of the leaf's. Exact pattern equality self-handles the catch-all (pattern '*'
// yields the prefix '/*', matching nothing) and the root (no segments, no crumbs).
export const getBreadcrumbs = (pattern: string, params: Record<string, string>, routes: RouteItem[]): Breadcrumb[] => {
	const segments = pattern.split('/').filter(Boolean);
	const crumbs: Breadcrumb[] = [];
	for (let i = 1; i <= segments.length; i++) {
		const prefixPattern = `/${segments.slice(0, i).join('/')}`;
		if (!routes.some(el => el.pattern === prefixPattern)) continue;
		const last = segments[i - 1];
		crumbs.push({ path: interpolatePath(prefixPattern, params), label: isParamSegment(last) ? undefined : last });
	}
	return crumbs;
};

export const interpolatePath = (pattern: string, params: Record<string, string | number> = {}) =>
	pattern.replace(/:([^/]+)/g, (_, name: string) => {
		const value = params[name];
		if (value === undefined) throw new Error(`Missing param "${name}" for path "${pattern}"`);
		return encodeURIComponent(String(value));
	});

export const formatSearchObject = (searchObject: SearchObject) => {
	const params = new URLSearchParams();
	Object.entries(searchObject).forEach(([key, value]) => {
		if (value !== undefined && value !== null) params.set(key, String(value));
	});
	const result = params.toString();
	return result ? `?${result}` : '';
};
