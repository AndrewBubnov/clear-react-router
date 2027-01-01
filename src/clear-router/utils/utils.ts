import { Store } from '../create';
import { DESKTOP_MAX_CACHE_SIZE, MOBILE_MAX_CACHE_SIZE, WINDOW_LEFT, WINDOW_TOP } from '../constants';
import { navigationSeqRef, routerConfig } from '../config/routerConfig';
import {
	Breadcrumb,
	Location,
	RouteData,
	RouteItem,
	RouterState,
	ScrollMap,
	SearchObject,
	SetStateFn,
} from '../types';

const decodeSegment = (value: string) => {
	try {
		return decodeURIComponent(value);
	} catch {
		// Malformed %-sequence — keep the raw segment rather than throwing.
		return value;
	}
};

// Match the browser spelling without re-encoding existing escapes such as %2F.
export const encodePathname = (path: string) => path.replace(/[ \u0080-\uD7FF\uE000-\u{10FFFF}]+/gu, encodeURIComponent);

// Same normalization for the query part: browsers percent-encode non-ASCII
// in `location.search`, so a raw '?q=привет' would never equal the committed
// (encoded) spelling — repeat navigations would push duplicate entries and
// miss the cache. Existing escapes are left untouched, like the pathname.
export const encodeSearch = (search: string) =>
	search.replace(/[ \u0080-\uD7FF\uE000-\u{10FFFF}]+/gu, encodeURIComponent);

export const pathSegmentsOf = (path: string) => encodePathname(path).split('/').filter(Boolean);

export const isParamSegment = (segment: string) => segment.startsWith(':') || /^\[[^\]]+]$/.test(segment);

const paramName = (segment: string) => (segment.startsWith(':') ? segment.slice(1) : segment.slice(1, -1));

export const getParams = (location: Location, routeItem?: RouteItem) => {
	if (!routeItem) return {};

	const pathnameSegments = location.pathname.split('/').filter(Boolean);
	const rawSegments = routeItem.pattern.split('/').filter(Boolean);

	return rawSegments.reduce(
		(acc, segment, index) => {
			if (isParamSegment(segment)) {
				// interpolatePath encodes on the way in; decode on the way out.
				acc[paramName(segment)] = decodeSegment(pathnameSegments[index]);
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

/**
 * Matches a route pattern against a concrete pathname. `:name` and `[name]`
 * consume exactly one segment; a trailing `*` consumes the rest (including
 * none) and is the only wildcard — an embedded `*` is a literal segment.
 * Static and param segments otherwise require an equal segment count.
 */
export const matchPathSegments = (patternSegments: string[], pathSegments: string[]) => {
	for (let index = 0; index < patternSegments.length; index += 1) {
		const segment = patternSegments[index];
		if (segment === '*' && index === patternSegments.length - 1) return true;
		if (index >= pathSegments.length) return false;
		if (!isParamSegment(segment) && segment !== pathSegments[index]) return false;
	}
	return patternSegments.length === pathSegments.length;
};

export const matchPathPattern = (pattern: string, pathname: string) =>
	matchPathSegments(pathSegmentsOf(pattern), pathSegmentsOf(pathname));

/** Splits a path-with-query string; the search part keeps its leading '?' (or is ''). */
export const splitPathAndSearch = (value: string): [string, string] => {
	const question = value.indexOf('?');
	return question === -1 ? [value, ''] : [value.slice(0, question), value.slice(question)];
};

/**
 * Canonical cache key: trailing slashes collapse and search params are sorted
 * by name (stable — repeated names keep their given order) and re-encoded, so
 * URL variants of one fact share one entry. Repeated-param order is part of
 * the identity: loaders observe it via `urlSearchParams.getAll(...)` (and as
 * the last-wins `searchParams` record), so `?sort=a&sort=b` and
 * `?sort=b&sort=a` are different requests. The URL itself (history, address
 * bar) is never rewritten — only the cache identity is.
 */
export const toCacheKey = (path: string) => {
	const [base, query = ''] = splitPathAndSearch(path);
	const params = new URLSearchParams(query);
	// Name-only stable sort: JS sort is stable, so equal names keep their
	// original relative order (URLSearchParams.sort() semantics).
	const entries = [...params.entries()].sort(([aKey], [bKey]) => (aKey < bKey ? -1 : aKey > bKey ? 1 : 0));
	const canonical = new URLSearchParams(entries).toString();
	return `${encodePathname(base).replace(/\/{2,}/g, '/').replace(/\/+$/, '') || '/'}${canonical ? `?${canonical}` : ''}`;
};

export const comparePaths = (route: RouteItem, pathname: string) => matchPathPattern(route.pattern, pathname);

export const isMobile = () => {
	if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return false;
	const hasCoarsePointer = window.matchMedia('(pointer: coarse)')?.matches;
	const isSmallScreen = window.matchMedia('(max-width: 768px)')?.matches;
	return hasCoarsePointer && isSmallScreen;
};

/** Shared cache-size default: an explicit value wins, otherwise the
 * device-based default a mounted <Router> applies — headless test setups
 * resolve through the same helper so caching behavior matches the app. */
export const resolveDefaultMaxCacheSize = (explicit?: number) =>
	explicit ?? (isMobile() ? MOBILE_MAX_CACHE_SIZE : DESKTOP_MAX_CACHE_SIZE);

/**
 * Dev-warning gate, reading the consumer bundler's `process.env.NODE_ENV`
 * replacement. Evaluated once at module load as a plain constant (not a
 * per-call function) so the consumer's NODE_ENV substitution folds the
 * production build to `false` and the minifier drops the whole warning
 * surface. Native-ESM/CDN browsers without a `process` global are NOT
 * supported for the warning surface (a bare read throws there) — bundled
 * consumers always have the substitution; that is the accepted tradeoff
 * for shipping zero dead dev code in production bundles.
 */
export const isDev = process.env.NODE_ENV !== 'production';

/**
 * Normalize an arbitrary thrown value at a user-code boundary (guard,
 * loader, action) into a real Error. JavaScript allows throwing anything —
 * `Promise.reject()`, `throw null/false/''` — and downstream code decides
 * "did it fail?" by truthiness, so a falsy throw would otherwise read as
 * success (a denied guard letting the navigation through). Errors pass
 * through by identity; everything else is wrapped by its String() form.
 * Never throws itself: a hostile toString falls back to a generic message.
 */
export const toError = (error: unknown): Error => {
	if (error instanceof Error) return error;
	if (typeof error === 'string') return new Error(error);
	try {
		return new Error(String(error));
	} catch {
		return new Error('Unknown error');
	}
};

// Resolves early on abort; callers re-check their signal or sequence before continuing.
export const sleep = (ms: number, signal?: AbortSignal) =>
	new Promise<void>(resolve => {
		if (signal?.aborted) {
			resolve();
			return;
		}
		const timeout = setTimeout(() => {
			signal?.removeEventListener('abort', onAbort);
			resolve();
		}, ms);
		const onAbort = () => {
			clearTimeout(timeout);
			resolve();
		};
		signal?.addEventListener('abort', onAbort, { once: true });
	});

export const getPartialLoaderArgs = (
	contextState: RouterState['contextState'],
	location: Location,
	routeItem?: RouteItem,
	scope: 'navigation' | 'action' = 'navigation'
) => {
	const params = getParams(location, routeItem);
	const context = contextState.getState();
	const resetGeneration = routerConfig.resetGeneration;
	const navigationSeq = navigationSeqRef.current;
	// Actions can outlive their page. A reset invalidates every scope.
	const setContext: SetStateFn<Record<string, unknown>> = action => {
		if (routerConfig.resetGeneration !== resetGeneration) return;
		if (scope === 'navigation' && navigationSeqRef.current !== navigationSeq) return;
		contextState.setState(action);
	};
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
	// Opted-out routes (and the pristine idle location) never accumulate entries.
	if (!pathname || routeItem?.scrollRestoration === false) return;
	scrollMapState.setState(prevState => {
		const entries: [string, number][] = Array.isArray(routeItem?.scrollRestoration)
			? routeItem.scrollRestoration.map(key => {
					const el = document.getElementById(key);
					return [key, isVerticalScroll(el) ? el?.scrollTop || 0 : el?.scrollLeft || 0];
				})
			: [
					// Both axes always recorded, zeros included: skipping a 0 entry would
					// keep the previous visit's offset and resurrect it on the next restore.
					[WINDOW_TOP, document.scrollingElement?.scrollTop ?? 0],
					[WINDOW_LEFT, document.scrollingElement?.scrollLeft ?? 0],
				];
		const prevEntries = prevState[pathname];
		if (
			!Array.isArray(routeItem?.scrollRestoration) &&
			prevEntries &&
			JSON.stringify(prevEntries) === JSON.stringify(entries)
		)
			return prevState;
		const next = { ...prevState };
		// Re-insert at the end (most recently touched) and bound the map like
		// the loader cache: unbounded path-keyed growth makes every copy dearer.
		delete next[pathname];
		next[pathname] = entries;
		const cap = routerConfig.maxCacheSize > 0 ? routerConfig.maxCacheSize : resolveDefaultMaxCacheSize();
		const keys = Object.keys(next);
		for (let i = 0; keys.length > cap && i < keys.length - cap; i++) delete next[keys[i]];
		return next;
	});
};

// The matched branch of the route graph for a URL: every declared route whose pattern is a
// prefix of the leaf's. Exact pattern equality self-handles the top-level catch-all (pattern '*'
// yields the prefix '/*', matching nothing) and the root (no segments, no crumbs).
// A subtree catch-all segment ('/files/*') is skipped: a wildcard is not a place, a crumb
// linking to it says nothing and its label would be '*'.
export const getBreadcrumbs = (pattern: string, params: Record<string, string>, routes: RouteItem[]): Breadcrumb[] => {
	const segments = pattern.split('/').filter(Boolean);
	const crumbs: Breadcrumb[] = [];
	for (let i = 1; i <= segments.length; i++) {
		const prefixPattern = `/${segments.slice(0, i).join('/')}`;
		if (!routes.some(el => el.pattern === prefixPattern)) continue;
		const last = segments[i - 1];
		if (last === '*') continue;
		crumbs.push({ path: interpolatePath(prefixPattern, params), label: isParamSegment(last) ? undefined : last });
	}
	return crumbs;
};

export const interpolatePath = (pattern: string, params: Record<string, string | number> = {}) =>
	pattern.replace(/:([^/]+)|\[([^\]]+)\]/g, (_, colonName: string, bracketName: string) => {
		const name = colonName ?? bracketName;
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
