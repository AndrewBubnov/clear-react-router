import {
	type CSSProperties,
	useRef,
	useCallback,
	useEffect,
	ReactNode,
	MouseEvent,
	ReactElement,
	Ref,
	useMemo,
	AnchorHTMLAttributes,
} from 'react';
import { router } from '../instance';
import { useNavigate } from '../hooks/useNavigate';
import { routerConfig } from '../config/routerConfig';
import { encodePathname, formatSearchObject, interpolatePath, splitPathAndSearch } from '../utils/utils';
import { warnIfLinkParamsWithoutPath } from '../utils/warnLinkParams';
import { PathParams, RouterProps, Location, SearchObject } from '../types';

const VIEWPORT_DWELL_MS = 250;

type ElementState = { isActive: boolean; isPending: boolean };

export type ElementProps<T extends HTMLElement = HTMLElement> = {
	'ref': Ref<T>;
	'href': string;
	'className'?: string;
	'style'?: CSSProperties;
	onClick(event: MouseEvent): void;
	onMouseEnter(event: MouseEvent): void;
	onMouseLeave(event: MouseEvent): void;
	'children'?: ReactNode;
	'aria-current'?: 'page';
	'aria-busy'?: boolean;
} & Record<`data-${string}` | `aria-${string}`, unknown>;

type LinkCommonProps<T extends HTMLElement> = Omit<
	AnchorHTMLAttributes<HTMLAnchorElement>,
	'href' | 'onClick' | 'style' | 'className'
> & {
	search?: string | SearchObject;
	state?: unknown;
	/** Rewrite the current history entry instead of pushing a new one. */
	replace?: boolean;
	children?: ReactNode;
	as?: (props: ElementProps<T>, state: ElementState) => ReactElement;
	prefetch?: RouterProps['defaultPrefetch'];
	hoverPrefetchDelay?: number;
	className?: string | ((arg: ElementState) => string);
	activeClassName?: string;
	pendingClassName?: string;
	beforeNavigate?(): Promise<void>;
	style?: CSSProperties | ((arg: ElementState) => CSSProperties);
	exact?: boolean;
} & Record<`data-${string}` | `aria-${string}`, unknown>;

/**
 * Destination is either-or: a raw URL in `to`, or a route pattern in `path`
 * (with `params` to interpolate into it, runtime form, untyped). The
 * counterpart fields are `never` in each branch, so passing both — or
 * `params` with `to` — is a compile error, not a silent half-merge where
 * `path` takes the pathname but `to` still contributes its query.
 */
type LinkDestinationProps =
	| { to?: string; path?: never; params?: never }
	| { path?: string; to?: never; params?: PathParams };

export type LinkProps<T extends HTMLElement = HTMLAnchorElement> = LinkCommonProps<T> & LinkDestinationProps;

const defaultAs = (props: ElementProps<HTMLAnchorElement>) => <a {...props} />;

const comparator = (to: string, pathname: string, exact: boolean) =>
	to === '/' ? pathname === '/' : exact ? pathname === to : pathname === to || pathname?.startsWith(`${to}/`);

export const Link = <T extends HTMLElement = HTMLAnchorElement>({
	children,
	to,
	path,
	params,
	search,
	state,
	replace,
	as = defaultAs as unknown as (props: ElementProps<T>) => ReactElement,
	prefetch: linkPrefetch,
	hoverPrefetchDelay,
	className,
	style,
	beforeNavigate,
	exact = false,
	activeClassName = 'active-link',
	pendingClassName = 'pending-link',
	onMouseEnter: onMouseEnterProp,
	onMouseLeave: onMouseLeaveProp,
	...rest
}: LinkProps<T>): ReactElement => {
	// A query may ride in `to` ('/items?filter=x'); the `search` prop, when
	// given, takes precedence over the query embedded in `to`. With `path`
	// given, `to` is ignored wholesale (the types forbid the combination;
	// untyped consumers get the same rule): its embedded query does not leak
	// into the href either — only an explicit `search` prop applies.
	const [toPathname, toSearch] = splitPathAndSearch(to ?? '');

	warnIfLinkParamsWithoutPath(to ?? '', path !== undefined, params !== undefined);
	const pathname = encodePathname(path !== undefined ? interpolatePath(path, params ?? {}) : toPathname);
	const embeddedSearch = path === undefined ? toSearch : '';
	const searchString =
		search === undefined ? embeddedSearch : typeof search === 'object' ? formatSearchObject(search) : search;

	const { useRouteDataSelector } = router.hooks;

	const isPending = useRouteDataSelector(
		({ location: { pathname: currentPathname, search: currentSearch = '' }, status }) =>
			currentPathname === pathname && currentSearch === searchString && status === 'pending'
	);

	const navigate = useNavigate();

	const isActive = useRouteDataSelector(({ location: { pathname: currentPathname } }) =>
		comparator(pathname, currentPathname, exact)
	);

	const timeout = useRef<number>(0);
	const elementRef = useRef<HTMLElement | null>(null);

	const external = /^(?:https?:)?\/\//i.test(pathname);
	const getPrefetchStrategy = useCallback(
		() => (external ? undefined : linkPrefetch || routerConfig.defaultPrefetch),
		[external, linkPrefetch]
	);

	const getPrefetchDelay = useCallback(
		() => hoverPrefetchDelay ?? routerConfig.defaultHoverPrefetchDelay,
		[hoverPrefetchDelay]
	);

	const location: Omit<Location, 'search'> & { search: string } = useMemo(
		() => ({ pathname, search: searchString, state }),
		[searchString, state, pathname]
	);

	// User handlers run first, then the internal hover prefetch: a consumer
	// hooking hover (e.g. animated icons) must not shadow prefetch.
	const onMouseEnter = useCallback(
		(event: MouseEvent) => {
			onMouseEnterProp?.(event as MouseEvent<HTMLAnchorElement>);
			if (getPrefetchStrategy() !== 'hover') return;
			if (timeout.current) clearTimeout(timeout.current);
			// A delay of 0 is instant hover, not "disabled" — the delay is
			// always a defined number, so no falsy check belongs here.
			timeout.current = window.setTimeout(() => router.runtime.prefetch(location), getPrefetchDelay());
		},
		[onMouseEnterProp, getPrefetchStrategy, getPrefetchDelay, location]
	);

	const onMouseLeave = useCallback(
		(event: MouseEvent) => {
			onMouseLeaveProp?.(event as MouseEvent<HTMLAnchorElement>);
			if (getPrefetchStrategy() !== 'hover') return;
			if (timeout.current) {
				clearTimeout(timeout.current);
				timeout.current = 0;
			}
		},
		[onMouseLeaveProp, getPrefetchStrategy]
	);

	useEffect(() => {
		if (getPrefetchStrategy() !== 'render') return;
		const controller = new AbortController();
		router.runtime.prefetch(location, controller.signal);
		return () => controller.abort();
	}, [getPrefetchStrategy, location]);

	useEffect(() => {
		if (getPrefetchStrategy() !== 'viewport') return;
		const element = elementRef.current;
		if (!element) return;

		let dwellTimer = 0;
		let controller: AbortController | null = null;

		const observer = new IntersectionObserver(entries => {
			const isVisible = entries[entries.length - 1].isIntersecting;
			window.clearTimeout(dwellTimer);
			if (!isVisible) {
				controller?.abort();
				return;
			}
			dwellTimer = window.setTimeout(async () => {
				const attempt = new AbortController();
				controller = attempt;
				await router.runtime.prefetch(location, attempt.signal);
				if (!attempt.signal.aborted) observer.disconnect();
			}, VIEWPORT_DWELL_MS);
		});

		observer.observe(element);
		return () => {
			window.clearTimeout(dwellTimer);
			controller?.abort();
			observer.disconnect();
		};
	}, [getPrefetchStrategy, location]);

	useEffect(
		() => () => {
			if (timeout.current) clearTimeout(timeout.current);
		},
		[]
	);

	const normalizedClassName = typeof className === 'function' ? className({ isActive, isPending }) : className;
	const normalizedStyle = typeof style === 'function' ? style({ isActive, isPending }) : style;

	const resultClassName = [isActive && activeClassName, isPending && pendingClassName, normalizedClassName]
		.filter(Boolean)
		.join(' ');

	const clickHandler = async (event: MouseEvent) => {
		if (
			external ||
			event.defaultPrevented ||
			event.button !== 0 ||
			event.metaKey ||
			event.ctrlKey ||
			event.shiftKey ||
			event.altKey ||
			// Non-SPA navigations belong to the browser: another browsing
			// context (target other than _self) or a download.
			(typeof rest.target === 'string' && rest.target !== '' && rest.target.toLowerCase() !== '_self') ||
			(rest.download !== undefined && rest.download !== false)
		) {
			return;
		}
		event.preventDefault();
		await beforeNavigate?.();
		await navigate({ ...location, replace });
	};

	const href = `${pathname}${searchString}`;

	return as(
		// eslint-disable-next-line react-hooks/refs
		{
			'ref': elementRef as Ref<T>,
			'style': normalizedStyle,
			'className': resultClassName,
			'onClick': clickHandler,
			href,
			onMouseEnter,
			onMouseLeave,
			children,
			...rest,
			'aria-current': isActive ? 'page' : undefined,
			'aria-busy': isPending || undefined,
		},
		{ isActive, isPending }
	);
};
