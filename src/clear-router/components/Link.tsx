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
import { formatSearchObject, interpolatePath, splitPathAndSearch } from '../utils/utils';
import { LinkDestination, RouterProps, Location, SearchObject } from '../types';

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

export type LinkProps<T extends HTMLElement = HTMLAnchorElement, TPath extends string = string> = Omit<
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
} & LinkDestination<TPath> &
	Record<`data-${string}` | `aria-${string}`, unknown>;

const defaultAs = (props: ElementProps<HTMLAnchorElement>) => <a {...props} />;

// The params prop silently does nothing with `to` (there is no pattern to fill);
// warn once per `to` so a broken dynamic href cannot hide behind a rerender.
const paramsWithoutPathWarnings = new Set<string>();
/** Test escape hatch: clears the once-per-`to` dev warning registry. */
export const resetLinkParamsWarnings = () => paramsWithoutPathWarnings.clear();

const comparator = (to: string, pathname: string, exact: boolean) =>
	to === '/' ? pathname === '/' : exact ? pathname === to : pathname === to || pathname?.startsWith(`${to}/`);

export const Link = <T extends HTMLElement = HTMLAnchorElement, const TPath extends string = string>({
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
}: LinkProps<T, TPath>) => {
	// A query may ride in `to` ('/items?filter=x'); the `search` prop, when
	// given, takes precedence over the query embedded in `to`.
	const [toPathname, toSearch] = splitPathAndSearch(to ?? '');

	if (import.meta.env.DEV && path === undefined && params !== undefined) {
		const key = to ?? '';
		if (!paramsWithoutPathWarnings.has(key)) {
			paramsWithoutPathWarnings.add(key);
			console.warn(
				`[clear-router] <Link to="${key}" params={{...}}>: the params prop only applies with the path prop and is ignored here — the href keeps the raw pattern. Use <Link path="/tasks/:taskId" params={{...}}> instead.`
			);
		}
	}
	const pathname = path !== undefined ? interpolatePath(path, params ?? {}) : toPathname;
	const searchString =
		search === undefined ? toSearch : typeof search === 'object' ? formatSearchObject(search) : search;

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

	const getPrefetchStrategy = useCallback(() => linkPrefetch || routerConfig.defaultPrefetch, [linkPrefetch]);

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
			const prefetchDelay = getPrefetchDelay();
			if (getPrefetchStrategy() !== 'hover' || !prefetchDelay) return;
			if (timeout.current) clearTimeout(timeout.current);
			timeout.current = window.setTimeout(() => router.runtime.prefetch(location), prefetchDelay);
		},
		[onMouseEnterProp, getPrefetchStrategy, getPrefetchDelay, location]
	);

	const onMouseLeave = useCallback(
		(event: MouseEvent) => {
			onMouseLeaveProp?.(event as MouseEvent<HTMLAnchorElement>);
			if (getPrefetchStrategy() !== 'hover' || !getPrefetchDelay()) return;
			if (timeout.current) {
				clearTimeout(timeout.current);
				timeout.current = 0;
			}
		},
		[onMouseLeaveProp, getPrefetchStrategy, getPrefetchDelay]
	);

	useEffect(() => {
		if (getPrefetchStrategy() !== 'render') return;
		const controller = new AbortController();
		router.runtime.prefetch({ pathname, search: searchString }, controller.signal);
		return () => controller.abort();
	}, [getPrefetchStrategy, pathname, searchString]);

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
				await router.runtime.prefetch({ pathname, search: searchString }, attempt.signal);
				if (!attempt.signal.aborted) observer.disconnect();
			}, VIEWPORT_DWELL_MS);
		});

		observer.observe(element);
		return () => {
			window.clearTimeout(dwellTimer);
			controller?.abort();
			observer.disconnect();
		};
	}, [getPrefetchStrategy, pathname, searchString]);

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
			event.defaultPrevented ||
			event.button !== 0 ||
			event.metaKey ||
			event.ctrlKey ||
			event.shiftKey ||
			event.altKey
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
