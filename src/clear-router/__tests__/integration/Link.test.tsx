import { ReactNode } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { routerConfig } from '../../config/routerConfig';
import {
	ElementProps,
	Link,
	type LinkProps,
	type Location,
	resetRouterState,
	Router,
	useInvalidate,
	useLoaderState,
	useLocation,
	useNavigate,
	useParams,
	useRouterContext,
	useRouteStatus,
	useSearchParams,
} from '../../index';
import { createRouter } from '../../creators/createRouter';
import { resetLinkParamsWarnings } from '../../utils/warnLinkParams';

const TEST_TIMEOUT = 10000;

const sleep = (ms: number) => new Promise(resolve => setTimeout(resolve, ms));

const Page = ({ children }: { children?: ReactNode }) => <div>{children}</div>;

const LocationDisplay = () => {
	const location = useLocation();
	return <span data-testid="location">{location.pathname}</span>;
};

const ParamsDisplay = () => {
	const params = useParams<{ id?: string; slug?: string }>();
	return <span data-testid="params">{JSON.stringify(params)}</span>;
};

const Home = () => (
	<div>
		<h3>Home</h3>
		<LocationDisplay />
		<Link to="/">
			<span>Home Self</span>
		</Link>
		<Link to="/about">
			<span>About Link</span>
		</Link>
		<Link to="/about" activeClassName="my-active">
			<span>About Custom Active</span>
		</Link>
		<Link to="/about" exact>
			<span>About Exact</span>
		</Link>
		<Link to="/about" exact activeClassName="exact-active">
			<span>About Exact Custom</span>
		</Link>
		<Link to="/docs">
			<span>Docs</span>
		</Link>
		<Link to="/user/42" pendingClassName="my-pending">
			<span>User</span>
		</Link>
		<Link to="/settings" className={({ isActive }) => (isActive ? 'dynamic-active' : 'dynamic-inactive')}>
			<span>Dynamic Class</span>
		</Link>
		<Link to="/settings" style={({ isActive }) => (isActive ? { color: 'red' } : { color: 'blue' })}>
			<span>Dynamic Style</span>
		</Link>
		<Link to="/settings" style={{ fontWeight: 'bold' }}>
			<span>Static Style</span>
		</Link>
		<Link to="/search?foo=bar">
			<span>With Search</span>
		</Link>
		<Link to="/search" search={{ q: 'hello', page: 2 }}>
			<span>With Search Object</span>
		</Link>
		<Link
			to="/guarded"
			beforeNavigate={async () => {
				/* guard */
			}}
		>
			<span>Guarded</span>
		</Link>
		<Link
			to="/custom"
			as={(props, state) => (
				<button data-testid="custom-as" data-active={state.isActive} data-pending={state.isPending}>
					{props.children}
				</button>
			)}
		>
			<span>Custom Element</span>
		</Link>
		<Link to="/about" prefetch="none">
			<span>No Prefetch</span>
		</Link>
	</div>
);

const About = () => (
	<div>
		<h3>About Page</h3>
		<LocationDisplay />
		<Link to="/">
			<span>Home</span>
		</Link>
	</div>
);

const TestPage = () => (
	<div>
		<h3>Test</h3>
		<Link to="/">
			<span>To home page</span>
		</Link>
	</div>
);

const NotFound = () => (
	<div>
		<h1>404</h1>
		<h3>Not Found</h3>
	</div>
);

const createTestRoutes = () =>
	createRouter([
		{
			path: '/',
			element: <Home />,
			loader: async () => 'home data',
		},
		{
			path: '/about',
			element: <About />,
			loader: async () => {
				await sleep(500);
				return 'about data';
			},
			staleTime: 1000,
			loaderFallback: <div>Loading About...</div>,
		},
		{
			path: '/docs',
			element: (
				<Page>
					<LocationDisplay />
				</Page>
			),
		},
		{
			path: '/docs/:slug',
			element: (
				<Page>
					<LocationDisplay />
				</Page>
			),
		},
		{
			path: '/user/:id',
			element: (
				<Page>
					<ParamsDisplay />
					<LocationDisplay />
				</Page>
			),
		},
		{
			path: '/settings',
			element: (
				<Page>
					<LocationDisplay />
				</Page>
			),
		},
		{
			path: '/search',
			element: (
				<Page>
					<LocationDisplay />
				</Page>
			),
		},
		{ path: '/test', element: <TestPage /> },
		{ path: '/guarded', element: <Page>Guarded Page</Page> },
		{
			path: '/custom',
			element: (
				<Page>
					<LocationDisplay />
				</Page>
			),
		},
		{ path: '*', element: <NotFound /> },
	]);

const HookExtractor = ({ hookFn }: { hookFn: () => unknown }) => {
	const value = hookFn();
	return (
		<span data-testid="hook-value">
			{JSON.stringify(value, (_key, val) => (typeof val === 'function' ? '[Function]' : val))}
		</span>
	);
};

const renderWithRouter = async (hookFn: () => unknown, path = '/', routes?: ReturnType<typeof createRouter>) => {
	const testRoutes =
		routes ??
		createRouter([
			{
				path: '/',
				element: <HookExtractor hookFn={hookFn} />,
				loader: async () => {
					await sleep(100);
					return 'home data';
				},
			},
			{
				path: '/about',
				element: <HookExtractor hookFn={hookFn} />,
				loader: async () => {
					await sleep(100);
					return 'about data';
				},
				loaderFallback: <div>Loading About...</div>,
			},
			{
				path: '/user/:id',
				element: <HookExtractor hookFn={hookFn} />,
			},
			{ path: '/settings', element: <HookExtractor hookFn={hookFn} /> },
			{ path: '*', element: <div>Not Found</div> },
		]);

	window.history.pushState({}, '', path);
	await act(async () => {
		render(<Router routes={testRoutes} />);
		await sleep(150);
	});
};

const waitForReady = () =>
	waitFor(
		() => {
			expect(screen.getByText('Home')).toBeInTheDocument();
		},
		{ timeout: 5000 }
	);

describe('Link component', () => {
	beforeEach(() => {
		window.history.pushState({}, '', '/');
	});

	describe('rendering', () => {
		it(
			'renders anchor with correct href',
			async () => {
				render(<Router routes={createTestRoutes()} />);
				await waitForReady();
				const link = screen.getByRole('link', { name: /about link$/i });
				expect(link).toHaveAttribute('href', '/about');
			},
			TEST_TIMEOUT
		);

		it(
			'renders children',
			async () => {
				render(<Router routes={createTestRoutes()} />);
				await waitForReady();
				expect(screen.getByText(/about link$/i)).toBeInTheDocument();
			},
			TEST_TIMEOUT
		);
	});

	describe('search params', () => {
		it(
			'appends search string to href',
			async () => {
				render(<Router routes={createTestRoutes()} />);
				await waitForReady();
				const link = screen.getByRole('link', { name: /with search$/i });
				expect(link).toHaveAttribute('href', '/search?foo=bar');
			},
			TEST_TIMEOUT
		);

		it(
			'search object prop appends to href',
			async () => {
				render(<Router routes={createTestRoutes()} />);
				await waitForReady();
				const link = screen.getByRole('link', { name: /with search object/i });
				expect(link).toHaveAttribute('href', '/search?q=hello&page=2');
			},
			TEST_TIMEOUT
		);
	});

	describe('active state', () => {
		it(
			'applies active-link class for exact root path',
			async () => {
				render(<Router routes={createTestRoutes()} />);
				await waitForReady();
				const homeLink = screen.getByRole('link', { name: /home self/i });
				expect(homeLink).toHaveClass('active-link');
			},
			TEST_TIMEOUT
		);

		it(
			'applies custom activeClassName',
			async () => {
				render(<Router routes={createTestRoutes()} />);
				await waitForReady();
				const homeLink = screen.getByRole('link', { name: /home self/i });
				expect(homeLink).toHaveClass('active-link');
				expect(homeLink).not.toHaveClass('my-active');
			},
			TEST_TIMEOUT
		);

		it(
			'exact match: does not apply active class for prefix paths',
			async () => {
				render(<Router routes={createTestRoutes()} />);
				await waitForReady();
				const link = screen.getByRole('link', { name: /about exact$/i });
				expect(link).not.toHaveClass('active-link');
			},
			TEST_TIMEOUT
		);

		it(
			'does not apply active class for non-matching paths',
			async () => {
				render(<Router routes={createTestRoutes()} />);
				await waitForReady();
				const aboutLink = screen.getByRole('link', { name: /^about link$/i });
				expect(aboutLink).not.toHaveClass('active-link');
			},
			TEST_TIMEOUT
		);
	});

	describe('className and style', () => {
		it(
			'supports className as function',
			async () => {
				render(<Router routes={createTestRoutes()} />);
				await waitForReady();
				const link = screen.getByRole('link', { name: /dynamic class/i });
				expect(link).toHaveClass('dynamic-inactive');
			},
			TEST_TIMEOUT
		);

		it(
			'supports style as function',
			async () => {
				render(<Router routes={createTestRoutes()} />);
				await waitForReady();
				const link = screen.getByRole('link', { name: /dynamic style/i });
				expect(link).toHaveStyle({ color: 'rgb(0, 0, 255)' });
			},
			TEST_TIMEOUT
		);

		it(
			'supports static style',
			async () => {
				render(<Router routes={createTestRoutes()} />);
				await waitForReady();
				const link = screen.getByRole('link', { name: /static style/i });
				expect(link).toHaveStyle({ fontWeight: 'bold' });
			},
			TEST_TIMEOUT
		);
	});

	describe('custom element', () => {
		it(
			'supports as prop',
			async () => {
				render(<Router routes={createTestRoutes()} />);
				await waitForReady();
				const btn = screen.getByTestId('custom-as');
				expect(btn.tagName).toBe('BUTTON');
				expect(btn).toHaveTextContent('Custom Element');
			},
			TEST_TIMEOUT
		);
	});

	describe('accessibility', () => {
		const renderA11yRoutes = async () => {
			const routes = createRouter([
				{
					path: '/',
					element: (
						<div>
							<h3>A11y Home</h3>
							<Link to="/" data-testid="a11y-home">
								A11y Home Link
							</Link>
							<Link to="/about" aria-label="About section" data-testid="a11y-about">
								A11y About
							</Link>
						</div>
					),
				},
				{ path: '/about', element: <div>About Page</div> },
				{ path: '*', element: <div>Not Found</div> },
			]);
			render(<Router routes={routes} />);
			await waitFor(
				() => {
					expect(screen.getByTestId('a11y-home')).toBeInTheDocument();
				},
				{ timeout: 5000 }
			);
		};

		it(
			'sets aria-current="page" on the active link only',
			async () => {
				await renderA11yRoutes();
				expect(screen.getByTestId('a11y-home')).toHaveAttribute('aria-current', 'page');
				expect(screen.getByTestId('a11y-about')).not.toHaveAttribute('aria-current');
			},
			TEST_TIMEOUT
		);

		it(
			'forwards data-* and aria-* props to the anchor',
			async () => {
				await renderA11yRoutes();
				const aboutLink = screen.getByTestId('a11y-about');
				expect(aboutLink.tagName).toBe('A');
				expect(aboutLink).toHaveAttribute('aria-label', 'About section');
			},
			TEST_TIMEOUT
		);

		it(
			'sets aria-busy while the link target is loading',
			async () => {
				const routes = createRouter([
					{ path: '/', element: <div>Busy Home</div> },
					{
						path: '/slow',
						element: <div>Slow Page</div>,
						loader: async () => {
							await sleep(500);
							return 'slow data';
						},
					},
					{ path: '*', element: <div>Not Found</div> },
				]);
				render(
					<div>
						<Link to="/slow" data-testid="a11y-slow">
							Slow
						</Link>
						<Router routes={routes} />
					</div>
				);
				await waitFor(
					() => {
						expect(screen.getByText('Busy Home')).toBeInTheDocument();
					},
					{ timeout: 5000 }
				);
				const link = screen.getByTestId('a11y-slow');
				expect(link).not.toHaveAttribute('aria-busy');
				link.click();
				await waitFor(
					() => {
						expect(link).toHaveAttribute('aria-busy', 'true');
					},
					{ timeout: 5000 }
				);
				await waitFor(
					() => {
						expect(screen.getByText('Slow Page')).toBeInTheDocument();
					},
					{ timeout: 5000 }
				);
				expect(link).not.toHaveAttribute('aria-busy');
			},
			TEST_TIMEOUT
		);
	});

	describe('pending state', () => {
		it(
			'marks only the link whose search matches the pending location',
			async () => {
				let resolveLoader!: (value: string) => void;
				const routes = createRouter([
					{ path: '/', element: <div>Pending Home</div> },
					{
						path: '/search',
						element: <div>Search Page</div>,
						loader: () =>
							new Promise<string>(resolve => {
								resolveLoader = resolve;
							}),
					},
					{ path: '*', element: <div>Not Found</div> },
				]);
				render(
					<div>
						<Link to="/search" data-testid="no-search">
							No search
						</Link>
						<Link to="/search" search={{ q: 'x' }} data-testid="with-search">
							With search
						</Link>
						<Router routes={routes} />
					</div>
				);
				await waitFor(
					() => {
						expect(screen.getByText('Pending Home')).toBeInTheDocument();
					},
					{ timeout: 5000 }
				);

				const noSearch = screen.getByTestId('no-search');
				const withSearch = screen.getByTestId('with-search');
				withSearch.click();
				await waitFor(
					() => {
						expect(withSearch).toHaveClass('pending-link');
					},
					{ timeout: 5000 }
				);
				expect(noSearch).not.toHaveClass('pending-link');

				await waitFor(
					() => {
						expect(resolveLoader).toBeDefined();
					},
					{ timeout: 5000 }
				);
				resolveLoader('data');
				await waitFor(
					() => {
						expect(screen.getByText('Search Page')).toBeInTheDocument();
					},
					{ timeout: 5000 }
				);
			},
			TEST_TIMEOUT
		);
	});

	describe('click behavior', () => {
		it(
			'navigates on click',
			async () => {
				render(<Router routes={createTestRoutes()} />);
				await waitForReady();
				screen.getByRole('link', { name: /about link$/i }).click();
				await waitFor(
					() => {
						expect(screen.getByText('About Page')).toBeInTheDocument();
						expect(screen.getByText('/about')).toBeInTheDocument();
					},
					{ timeout: 5000 }
				);
			},
			TEST_TIMEOUT
		);

		it(
			'replaces the history entry with the replace prop',
			async () => {
				render(
					<div>
						<Link to="/about" replace data-testid="replace-link">
							About replace
						</Link>
						<Router routes={createTestRoutes()} />
					</div>
				);
				await waitForReady();
				const lengthBefore = window.history.length;

				screen.getByTestId('replace-link').click();
				await waitFor(
					() => {
						expect(screen.getByText('About Page')).toBeInTheDocument();
					},
					{ timeout: 5000 }
				);

				// replaceState rewrites the current entry: no new history length.
				expect(window.history.length).toBe(lengthBefore);
			},
			TEST_TIMEOUT
		);

		it(
			'does not navigate on middle click',
			async () => {
				render(<Router routes={createTestRoutes()} />);
				await waitForReady();
				const link = screen.getByRole('link', { name: /about link$/i });
				const event = new MouseEvent('click', { button: 1, bubbles: true });
				const preventDefault = vi.spyOn(event, 'preventDefault');
				link.dispatchEvent(event);
				expect(preventDefault).not.toHaveBeenCalled();
			},
			TEST_TIMEOUT
		);

		it(
			'does not navigate with ctrl key',
			async () => {
				render(<Router routes={createTestRoutes()} />);
				await waitForReady();
				const link = screen.getByRole('link', { name: /about link$/i });
				const event = new MouseEvent('click', { ctrlKey: true, bubbles: true });
				const preventDefault = vi.spyOn(event, 'preventDefault');
				link.dispatchEvent(event);
				expect(preventDefault).not.toHaveBeenCalled();
			},
			TEST_TIMEOUT
		);

		it(
			'does not navigate with meta key',
			async () => {
				render(<Router routes={createTestRoutes()} />);
				await waitForReady();
				const link = screen.getByRole('link', { name: /about link$/i });
				const event = new MouseEvent('click', { metaKey: true, bubbles: true });
				const preventDefault = vi.spyOn(event, 'preventDefault');
				link.dispatchEvent(event);
				expect(preventDefault).not.toHaveBeenCalled();
			},
			TEST_TIMEOUT
		);

		it.each(['https://example.com/x', '//example.com/x'])('leaves external links to the browser: %s', async to => {
			const beforeNavigate = vi.fn();
			render(
				<Link to={to} beforeNavigate={beforeNavigate}>
					External
				</Link>
			);
			const link = screen.getByText('External');
			const event = new MouseEvent('click', { bubbles: true, cancelable: true });
			// Suppress jsdom navigation after React has handled the click.
			document.addEventListener('click', e => e.preventDefault(), { once: true });
			fireEvent(link, event);
			expect(beforeNavigate).not.toHaveBeenCalled();
		});

		it(
			'does not intercept clicks on target="_blank" links',
			async () => {
				const routes = createRouter([
					{
						path: '/',
						element: (
							<div>
								<Link to="/about" target="_blank">
									<span>Report Link</span>
								</Link>
							</div>
						),
					},
					{ path: '/about', element: <div>About Page</div> },
				]);
				render(<Router routes={routes} />);
				await screen.findByText('Report Link');
				const link = screen.getByRole('link', { name: /report link$/i });
				expect(link.getAttribute('target')).toBe('_blank');
				const event = new MouseEvent('click', { bubbles: true });
				const preventDefault = vi.spyOn(event, 'preventDefault');
				link.dispatchEvent(event);
				expect(preventDefault).not.toHaveBeenCalled();
				expect(screen.queryByText('About Page')).not.toBeInTheDocument();
			},
			TEST_TIMEOUT
		);

		it(
			'does not intercept clicks on download links',
			async () => {
				const routes = createRouter([
					{
						path: '/',
						element: (
							<div>
								<Link to="/about" download>
									<span>Download Link</span>
								</Link>
							</div>
						),
					},
					{ path: '/about', element: <div>About Page</div> },
				]);
				render(<Router routes={routes} />);
				await screen.findByText('Download Link');
				const link = screen.getByRole('link', { name: /download link$/i });
				expect(link.hasAttribute('download')).toBe(true);
				const event = new MouseEvent('click', { bubbles: true });
				const preventDefault = vi.spyOn(event, 'preventDefault');
				link.dispatchEvent(event);
				expect(preventDefault).not.toHaveBeenCalled();
				expect(screen.queryByText('About Page')).not.toBeInTheDocument();
			},
			TEST_TIMEOUT
		);

		it(
			'does not navigate when defaultPrevented',
			async () => {
				render(<Router routes={createTestRoutes()} />);
				await waitForReady();
				const link = screen.getByRole('link', { name: /about link$/i });
				link.addEventListener(
					'click',
					e => {
						e.preventDefault();
						e.stopPropagation();
					},
					{ capture: true, once: true }
				);
				link.click();
				await new Promise(r => setTimeout(r, 2000));
				expect(screen.queryByText('About Page')).not.toBeInTheDocument();
			},
			TEST_TIMEOUT
		);

		it(
			'calls beforeNavigate before navigation',
			async () => {
				const beforeNavigate = vi.fn();
				const routesWithGuard = createRouter([
					{
						path: '/',
						element: (
							<div>
								<Link to="/guarded" beforeNavigate={beforeNavigate}>
									<span>Guarded Link</span>
								</Link>
							</div>
						),
					},
					{ path: '/guarded', element: <div>Guarded Page</div> },
				]);

				render(<Router routes={routesWithGuard} />);
				await waitFor(
					() => {
						expect(screen.getByText('Guarded Link')).toBeInTheDocument();
					},
					{ timeout: 5000 }
				);

				screen.getByRole('link', { name: /guarded link/i }).click();
				await waitFor(
					() => {
						expect(beforeNavigate).toHaveBeenCalled();
					},
					{ timeout: 3000 }
				);
			},
			TEST_TIMEOUT
		);
	});

	describe('prefetch', () => {
		it(
			'hover uses the prefetch strategy current at hover time',
			async () => {
				// Regression: Link pinned routerConfig.defaultPrefetch at render time while Router
				// writes it in a layout effect, so a changed default (device default on mount,
				// settings toggle later) stayed stale in hover closures until the next re-render.
				const loader = vi.fn(async () => 'about data');
				const hoverRoutes = createRouter([
					{
						path: '/',
						element: (
							<div>
								<h3>Hover Home</h3>
								<Link to="/about" hoverPrefetchDelay={10}>
									<span>About Hover</span>
								</Link>
							</div>
						),
					},
					{ path: '/about', element: <div>About Page</div>, loader },
					{ path: '*', element: <div>Not Found</div> },
				]);
				render(<Router routes={hoverRoutes} />);
				await waitFor(
					() => {
						expect(screen.getByText('Hover Home')).toBeInTheDocument();
					},
					{ timeout: 5000 }
				);

				try {
					// Flip the default without re-rendering: hover must honor it anyway.
					routerConfig.configure({ defaultPrefetch: 'none' });
					fireEvent.mouseEnter(screen.getByText('About Hover'));
					await sleep(100);
					expect(loader).not.toHaveBeenCalled();

					routerConfig.configure({ defaultPrefetch: 'hover' });
					fireEvent.mouseEnter(screen.getByText('About Hover'));
					await waitFor(
						() => {
							expect(loader).toHaveBeenCalledTimes(1);
						},
						{ timeout: 5000 }
					);
				} finally {
					routerConfig.configure({ defaultPrefetch: 'hover' });
				}
			},
			TEST_TIMEOUT
		);

		it(
			'a user-provided onMouseEnter does not disable hover prefetch',
			async () => {
				const loader = vi.fn(async () => 'shadow data');
				const onMouseEnter = vi.fn();
				// Unique target path: the runtime is a per-file singleton whose loaderMap
				// outlives tests, and a previous test's prefetch entry ('/about' etc.)
				// carries a 30s prefetch grace — it would mask this loader entirely.
				const hoverRoutes = createRouter([
					{
						path: '/',
						element: (
							<div>
								<h3>Hover Home</h3>
								<Link to="/shadow-hover-target" hoverPrefetchDelay={10} onMouseEnter={onMouseEnter}>
									<span>Shadow Hover</span>
								</Link>
							</div>
						),
					},
					{ path: '/shadow-hover-target', element: <div>Shadow Page</div>, loader },
					{ path: '*', element: <div>Not Found</div> },
				]);
				render(<Router routes={hoverRoutes} />);
				await waitFor(
					() => {
						expect(screen.getByText('Hover Home')).toBeInTheDocument();
					},
					{ timeout: 5000 }
				);

				try {
					routerConfig.configure({ defaultPrefetch: 'hover' });
					fireEvent.mouseEnter(screen.getByText('Shadow Hover'));
					await waitFor(
						() => {
							expect(loader).toHaveBeenCalledTimes(1);
						},
						{ timeout: 5000 }
					);
					expect(onMouseEnter).toHaveBeenCalled();
				} finally {
					routerConfig.configure({ defaultPrefetch: 'hover' });
				}
			},
			TEST_TIMEOUT
		);

		it(
			'hoverPrefetchDelay={0} prefetches immediately on hover',
			async () => {
				// Unique target path: a previous test's prefetch entry would still
				// be inside its 30s grace and mask this loader.
				const loader = vi.fn(async () => 'zero delay data');
				const zeroRoutes = createRouter([
					{
						path: '/',
						element: (
							<div>
								<h3>Zero Home</h3>
								<Link to="/hover-zero-target" hoverPrefetchDelay={0}>
									<span>Zero Hover</span>
								</Link>
							</div>
						),
					},
					{ path: '/hover-zero-target', element: <div>Zero Page</div>, loader },
					{ path: '*', element: <div>Not Found</div> },
				]);
				render(<Router routes={zeroRoutes} />);
				await screen.findByText('Zero Home');

				try {
					routerConfig.configure({ defaultPrefetch: 'hover', defaultHoverPrefetchDelay: 150 });
					const link = screen.getByText('Zero Hover');

					// Leaving before the (zero) timer fires still cancels the warmup.
					fireEvent.mouseEnter(link);
					fireEvent.mouseLeave(link);
					await sleep(100);
					expect(loader).not.toHaveBeenCalled();

					// Staying hovered prefetches at once — 0 means instant, not off.
					fireEvent.mouseEnter(link);
					await waitFor(
						() => {
							expect(loader).toHaveBeenCalledTimes(1);
						},
						{ timeout: 3000 }
					);
				} finally {
					routerConfig.configure({ defaultPrefetch: 'hover', defaultHoverPrefetchDelay: 150 });
				}
			},
			TEST_TIMEOUT
		);

		it(
			'render prefetch warms the cache with the link state',
			async () => {
				// Unique target path: a previous test's prefetch entry for the same
				// path would still be inside its 30s grace and mask this loader.
				const seenByGuard: unknown[] = [];
				const seenByLoader: unknown[] = [];
				const beforeLoad = vi.fn(async ({ location }: { location: Location }) => {
					seenByGuard.push(location.state);
				});
				const loader = vi.fn(async ({ location }: { location: Location }) => {
					seenByLoader.push(location.state);
					return typeof location.state === 'string' ? location.state : 'no-state';
				});
				const StateTarget = () => {
					const { data } = useLoaderState<string>();
					return <div>State target: {data ?? 'none'}</div>;
				};
				const stateRoutes = createRouter([
					{
						path: '/',
						element: (
							<div>
								<h3>State Home</h3>
								<Link to="/state-render-target" state="draft" prefetch="render">
									<span>Edit Render</span>
								</Link>
							</div>
						),
					},
					{ path: '/state-render-target', element: <StateTarget />, loader, beforeLoad },
					{ path: '*', element: <div>Not Found</div> },
				]);
				render(<Router routes={stateRoutes} />);
				await screen.findByText('State Home');

				await waitFor(() => expect(loader).toHaveBeenCalledTimes(1));
				expect(seenByGuard).toEqual(['draft']);
				expect(seenByLoader).toEqual(['draft']);

				// Navigation inside the prefetch grace reuses the warmed entry —
				// the data must be the draft variant the prefetch actually ran.
				fireEvent.click(screen.getByText('Edit Render'));
				await screen.findByText('State target: draft');
				expect(loader).toHaveBeenCalledTimes(1);
			},
			TEST_TIMEOUT
		);

		it(
			'viewport prefetch warms the cache with the link state',
			async () => {
				const seenByLoader: unknown[] = [];
				const loader = vi.fn(async ({ location }: { location: Location }) => {
					seenByLoader.push(location.state);
					return typeof location.state === 'string' ? location.state : 'no-state';
				});
				const StateTarget = () => {
					const { data } = useLoaderState<string>();
					return <div>State target: {data ?? 'none'}</div>;
				};
				const stateRoutes = createRouter([
					{
						path: '/',
						element: (
							<div>
								<h3>State Home</h3>
								<Link to="/state-viewport-target" state="draft" prefetch="viewport">
									<span>Edit Viewport</span>
								</Link>
							</div>
						),
					},
					{ path: '/state-viewport-target', element: <StateTarget />, loader },
					{ path: '*', element: <div>Not Found</div> },
				]);

				// jsdom has no IntersectionObserver; report the link visible on observe.
				class VisibleObserver {
					constructor(private callback: IntersectionObserverCallback) {}
					observe() {
						this.callback(
							[{ isIntersecting: true } as IntersectionObserverEntry],
							this as unknown as IntersectionObserver
						);
					}
					unobserve() {}
					disconnect() {}
					takeRecords() {
						return [];
					}
				}
				vi.stubGlobal('IntersectionObserver', VisibleObserver);
				try {
					render(<Router routes={stateRoutes} />);
					await screen.findByText('State Home');

					await waitFor(
						() => {
							expect(loader).toHaveBeenCalledTimes(1);
						},
						{ timeout: 5000 }
					);
					expect(seenByLoader).toEqual(['draft']);

					fireEvent.click(screen.getByText('Edit Viewport'));
					await screen.findByText('State target: draft');
					expect(loader).toHaveBeenCalledTimes(1);
				} finally {
					vi.unstubAllGlobals();
				}
			},
			TEST_TIMEOUT
		);
	});

	describe('path params', () => {
		it(
			'builds href and navigates from path template and params',
			async () => {
				const userRoutes = createRouter([
					{
						path: '/',
						element: (
							<div>
								<h3>Path Home</h3>
								<Link path="/user/:id" params={{ id: '42' }}>
									<span>To user</span>
								</Link>
							</div>
						),
					},
					{ path: '/user/:id', element: <ParamsDisplay /> },
					{ path: '*', element: <div>Not Found</div> },
				]);
				render(<Router routes={userRoutes} />);
				await waitFor(
					() => {
						expect(screen.getByText('Path Home')).toBeInTheDocument();
					},
					{ timeout: 5000 }
				);

				const link = screen.getByRole('link', { name: /to user/i });
				expect(link).toHaveAttribute('href', '/user/42');
				link.click();
				await waitFor(
					() => {
						expect(screen.getByTestId('params')).toHaveTextContent('{"id":"42"}');
					},
					{ timeout: 5000 }
				);
			},
			TEST_TIMEOUT
		);

		it('ignores to entirely — including its query — when path is given', () => {
			// The types forbid passing both (see components.check.ts); the cast
			// simulates an untyped (JS) consumer. `path` wins wholesale: the
			// query embedded in `to` must not leak into the href, while an
			// explicit `search` prop still applies.
			const bothProps = { 'path': '/form', 'to': '/a?foo=1', 'data-testid': 'both-link' } as unknown as LinkProps;
			const view = render(<Link {...bothProps}>Both</Link>);
			expect(screen.getByTestId('both-link')).toHaveAttribute('href', '/form');

			const bothPropsWithSearch = {
				'path': '/form',
				'to': '/a?foo=1',
				'search': '?bar=2',
				'data-testid': 'both-link',
			} as unknown as LinkProps;
			view.rerender(<Link {...bothPropsWithSearch}>Both</Link>);
			expect(screen.getByTestId('both-link')).toHaveAttribute('href', '/form?bar=2');
		});
	});
});

describe('params without path', () => {
	it('warns in dev when params is passed with to only, once per to', async () => {
		resetLinkParamsWarnings();
		const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});

		// The types already forbid params with `to` (params?: never); the cast
		// simulates an untyped (JS) consumer — the runtime guard is for them.
		const badProps = (userId: string) =>
			({
				'to': '/users/:userId',
				'params': { userId },
				'children': 'Bad',
				'data-testid': 'bad-link',
			}) as unknown as LinkProps;

		const view = render(<Link {...badProps('7')} />);

		expect(warn).toHaveBeenCalledTimes(1);
		expect(warn.mock.calls[0][0]).toContain('path');

		// The same to does not repeat the warning on rerenders.
		view.rerender(<Link {...badProps('8')} />);
		expect(warn).toHaveBeenCalledTimes(1);
		warn.mockRestore();
	});
});

describe('hooks', () => {
	beforeEach(() => {
		window.history.pushState({}, '', '/');
	});

	describe('useParams', () => {
		it(
			'returns empty object on root path',
			async () => {
				await renderWithRouter(() => {
					const params = useParams();
					return params;
				});

				await waitFor(
					() => {
						expect(screen.getByTestId('hook-value')).toHaveTextContent('{}');
					},
					{ timeout: 5000 }
				);
			},
			TEST_TIMEOUT
		);

		it(
			'returns route params',
			async () => {
				await renderWithRouter(() => {
					const params = useParams<{ id: string }>();
					return params;
				}, '/user/42');

				await waitFor(
					() => {
						expect(screen.getByTestId('hook-value')).toHaveTextContent('{"id":"42"}');
					},
					{ timeout: 5000 }
				);
			},
			TEST_TIMEOUT
		);
	});

	describe('useLocation', () => {
		it(
			'returns current pathname',
			async () => {
				await renderWithRouter(() => {
					const location = useLocation();
					return location.pathname;
				});

				await waitFor(
					() => {
						expect(screen.getByTestId('hook-value')).toHaveTextContent('/');
					},
					{ timeout: 5000 }
				);
			},
			TEST_TIMEOUT
		);

		it(
			'returns search in location',
			async () => {
				await renderWithRouter(() => {
					const location = useLocation();
					return location.search;
				}, '/about?q=test');

				await waitFor(
					() => {
						expect(screen.getByTestId('hook-value')).toHaveTextContent('?q=test');
					},
					{ timeout: 5000 }
				);
			},
			TEST_TIMEOUT
		);
	});

	describe('useNavigate', () => {
		it(
			'returns a function',
			async () => {
				await renderWithRouter(() => {
					const navigate = useNavigate();
					return typeof navigate;
				});

				await waitFor(
					() => {
						expect(screen.getByTestId('hook-value')).toHaveTextContent('"function"');
					},
					{ timeout: 5000 }
				);
			},
			TEST_TIMEOUT
		);
	});

	describe('useLoaderState', () => {
		it(
			'returns loader data after loading',
			async () => {
				await renderWithRouter(() => {
					const { data } = useLoaderState<string>();
					return data;
				});

				await waitFor(
					() => {
						expect(screen.getByTestId('hook-value')).toHaveTextContent('"home data"');
					},
					{ timeout: 5000 }
				);
			},
			TEST_TIMEOUT
		);
	});

	describe('useSearchParams', () => {
		it.each(['sync', 'async'])('keeps queued search updates after same-path guard redirects (%s)', async mode => {
			resetRouterState();
			function List() {
				const { setSearchParams } = useSearchParams();
				const filter = () => {
					setSearchParams(() => new URLSearchParams('a=1'));
					setSearchParams('b', '2');
				};
				return <button onClick={filter}>Filter</button>;
			}
			const routes = createRouter([
				{
					path: '/list',
					element: <List />,
					beforeLoad: async ({ location, redirect }) => {
						const params = new URLSearchParams(location.search);
						if (params.has('v')) return;
						if (mode === 'async') await Promise.resolve();
						params.set('v', 'list');
						return redirect(`${location.pathname}?${params}`);
					},
				},
			]);
			window.history.pushState({}, '', '/list?v=list');
			render(<Router routes={routes} />);
			const filter = await screen.findByText('Filter');
			await act(async () => filter.click());
			expect(window.location.search).toBe('?a=1&v=list&b=2');
		});

		it('drops sibling search updates when a guard redirects the first one', async () => {
			function Toolbar() {
				const { setSearchParams } = useSearchParams();
				const filter = () => {
					setSearchParams('restricted', '1');
					setSearchParams('page', '2');
				};
				return <button onClick={filter}>Filter</button>;
			}
			const routes = createRouter([
				{
					path: '/list',
					element: <div>List</div>,
					beforeLoad: ({ location, redirect }) => {
						if (location.search) return redirect('/login');
					},
				},
				{ path: '/login', element: <div>Login</div> },
			]);
			window.history.pushState({}, '', '/list');
			render(
				<>
					<Toolbar />
					<Router routes={routes} />
				</>
			);
			await screen.findByText('List');
			await act(async () => screen.getByText('Filter').click());
			expect(window.location.pathname).toBe('/login');
			expect(window.location.search).toBe('');
		});

		it.each(['/other', '/list'])('unblocks search on %s after a superseded loader ignores abort', async path => {
			let release!: () => void;
			const slow = new Promise<void>(resolve => (release = resolve));
			const routes = createRouter([
				{
					path: '/list',
					element: <div>List</div>,
					loader: ({ location }) => (location.search === '?slow=1' ? slow : 'ready'),
				},
				{ path: '/other', element: <div>Other</div> },
			]);
			// A shared toolbar stays mounted across navigations.
			function Toolbar() {
				const { setSearchParams } = useSearchParams();
				const navigate = useNavigate();
				return (
					<>
						<button
							onClick={() => {
								setSearchParams('slow', '1');
								setSearchParams('obsolete', '1');
							}}
						>
							Slow filter
						</button>
						<button onClick={() => navigate(path + '?new=1')}>Leave</button>
						<button onClick={() => setSearchParams('page', '2')}>Next page</button>
					</>
				);
			}
			window.history.pushState({}, '', '/list');
			render(
				<>
					<Toolbar />
					<Router routes={routes} />
				</>
			);
			await screen.findByText('List');
			try {
				await act(async () => screen.getByText('Slow filter').click());
				expect(screen.queryByText('List')).toBeNull();
				await act(async () => screen.getByText('Leave').click());
				expect(window.location.search).toBe('?new=1');
				await act(async () => screen.getByText('Next page').click());
				expect(window.location.search).toBe('?new=1&page=2');
			} finally {
				await act(async () => release());
			}
			expect(window.location.search).toBe('?new=1&page=2');
		});

		it(
			'returns parsed search params',
			async () => {
				await renderWithRouter(() => {
					const { searchParams } = useSearchParams();
					return Object.fromEntries(searchParams.entries());
				}, '/about?foo=bar&baz=qux');

				await waitFor(
					() => {
						expect(screen.getByTestId('hook-value')).toHaveTextContent('{"foo":"bar","baz":"qux"}');
					},
					{ timeout: 5000 }
				);
			},
			TEST_TIMEOUT
		);

		it(
			'getSearchParams returns single value',
			async () => {
				await renderWithRouter(() => {
					const { getSearchParams } = useSearchParams();
					return getSearchParams('foo');
				}, '/about?foo=bar');

				await waitFor(
					() => {
						expect(screen.getByTestId('hook-value')).toHaveTextContent('"bar"');
					},
					{ timeout: 5000 }
				);
			},
			TEST_TIMEOUT
		);

		it(
			'getSearchParams returns empty string for missing param',
			async () => {
				await renderWithRouter(() => {
					const { getSearchParams } = useSearchParams();
					return getSearchParams('missing');
				}, '/about?foo=bar');

				await waitFor(
					() => {
						expect(screen.getByTestId('hook-value')).toHaveTextContent('""');
					},
					{ timeout: 5000 }
				);
			},
			TEST_TIMEOUT
		);

		it(
			'setSearchParams with string updates URL',
			async () => {
				const SetParamsComponent = () => {
					const { setSearchParams } = useSearchParams();
					return (
						<button data-testid="set-params" onClick={() => setSearchParams('color', 'red')}>
							Set
						</button>
					);
				};

				const routes = createRouter([{ path: '/test', element: <SetParamsComponent /> }]);
				window.history.pushState({}, '', '/test');
				render(<Router routes={routes} />);

				await waitFor(
					() => {
						expect(screen.getByTestId('set-params')).toBeInTheDocument();
					},
					{ timeout: 5000 }
				);

				await act(async () => {
					screen.getByTestId('set-params').click();
				});

				expect(window.location.search).toBe('?color=red');
			},
			TEST_TIMEOUT
		);

		it(
			'setSearchParams with function updates URL',
			async () => {
				const SetParamsComponent = () => {
					const { setSearchParams } = useSearchParams();
					return (
						<button
							data-testid="set-params-fn"
							onClick={() =>
								setSearchParams(prev => {
									prev.set('page', '3');
									return prev;
								})
							}
						>
							Set
						</button>
					);
				};

				const routes = createRouter([{ path: '/test', element: <SetParamsComponent /> }]);
				window.history.pushState({}, '', '/test?existing=1');
				render(<Router routes={routes} />);

				await waitFor(
					() => {
						expect(screen.getByTestId('set-params-fn')).toBeInTheDocument();
					},
					{ timeout: 5000 }
				);

				await act(async () => {
					screen.getByTestId('set-params-fn').click();
				});

				expect(window.location.search).toContain('page=3');
				expect(window.location.search).toContain('existing=1');
			},
			TEST_TIMEOUT
		);

		it(
			'setSearchParams with function returning a new URLSearchParams updates URL',
			async () => {
				const SetParamsComponent = () => {
					const { setSearchParams } = useSearchParams();
					return (
						<button
							data-testid="set-params-new"
							onClick={() =>
								setSearchParams(prev => {
									const next = new URLSearchParams(prev);
									next.set('page', '3');
									return next;
								})
							}
						>
							Set
						</button>
					);
				};

				const routes = createRouter([{ path: '/test', element: <SetParamsComponent /> }]);
				window.history.pushState({}, '', '/test?existing=1');
				render(<Router routes={routes} />);

				await waitFor(
					() => {
						expect(screen.getByTestId('set-params-new')).toBeInTheDocument();
					},
					{ timeout: 5000 }
				);

				await act(async () => {
					screen.getByTestId('set-params-new').click();
				});

				expect(window.location.search).toContain('page=3');
				expect(window.location.search).toContain('existing=1');
			},
			TEST_TIMEOUT
		);

		it(
			'setSearchParams composes same-tick calls from different hook instances',
			async () => {
				const FirstFilter = () => {
					const { setSearchParams } = useSearchParams();
					return <button data-testid="set-first" onClick={() => setSearchParams('brand', 'nike')} />;
				};
				const SecondFilter = () => {
					const { setSearchParams } = useSearchParams();
					return (
						<button
							data-testid="set-second"
							onClick={() =>
								setSearchParams(prev => {
									prev.set('page', '2');
									return prev;
								})
							}
						/>
					);
				};
				const Filters = () => (
					<div>
						<FirstFilter />
						<SecondFilter />
					</div>
				);

				const routes = createRouter([{ path: '/test', element: <Filters /> }]);
				window.history.pushState({}, '', '/test');
				render(<Router routes={routes} />);

				await waitFor(
					() => {
						expect(screen.getByTestId('set-first')).toBeInTheDocument();
					},
					{ timeout: 5000 }
				);

				await act(async () => {
					screen.getByTestId('set-first').click();
					screen.getByTestId('set-second').click();
				});

				await waitFor(
					() => {
						expect(window.location.search).toContain('brand=nike');
						expect(window.location.search).toContain('page=2');
					},
					{ timeout: 5000 }
				);
			},
			TEST_TIMEOUT
		);

		it(
			'setSearchParams treats differently encoded but equal params as a no-op',
			async () => {
				const SetParamsComponent = () => {
					const { setSearchParams } = useSearchParams();
					return <button data-testid="set-encoded" onClick={() => setSearchParams('q', 'a b')} />;
				};

				const routes = createRouter([{ path: '/test', element: <SetParamsComponent /> }]);
				window.history.pushState({}, '', '/test?q=a%20b');
				render(<Router routes={routes} />);

				await waitFor(
					() => {
						expect(screen.getByTestId('set-encoded')).toBeInTheDocument();
					},
					{ timeout: 5000 }
				);
				const lengthBefore = window.history.length;

				await act(async () => {
					screen.getByTestId('set-encoded').click();
				});

				expect(window.location.search).toBe('?q=a%20b');
				expect(window.history.length).toBe(lengthBefore);
			},
			TEST_TIMEOUT
		);

		it(
			'setSearchParams supports replace',
			async () => {
				const SetParamsComponent = () => {
					const { setSearchParams } = useSearchParams();
					return (
						<button
							data-testid="set-replace"
							onClick={() => setSearchParams('page', '2', { replace: true })}
						/>
					);
				};

				const routes = createRouter([{ path: '/test', element: <SetParamsComponent /> }]);
				window.history.pushState({}, '', '/test?page=1');
				render(<Router routes={routes} />);

				await waitFor(
					() => {
						expect(screen.getByTestId('set-replace')).toBeInTheDocument();
					},
					{ timeout: 5000 }
				);
				const lengthBefore = window.history.length;

				await act(async () => {
					screen.getByTestId('set-replace').click();
				});

				expect(window.location.search).toBe('?page=2');
				expect(window.history.length).toBe(lengthBefore);
			},
			TEST_TIMEOUT
		);

		it(
			'setSearchParams keeps working after an updater throws',
			async () => {
				const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
				try {
					const SetParamsComponent = () => {
						const { setSearchParams } = useSearchParams();
						return (
							<div>
								<button
									data-testid="set-params-bad"
									onClick={() =>
										setSearchParams(() => {
											throw new Error('boom');
										})
									}
								>
									Bad
								</button>
								<button data-testid="set-params-good" onClick={() => setSearchParams('color', 'red')}>
									Good
								</button>
							</div>
						);
					};

					const routes = createRouter([{ path: '/test', element: <SetParamsComponent /> }]);
					window.history.pushState({}, '', '/test');
					render(<Router routes={routes} />);

					await waitFor(
						() => {
							expect(screen.getByTestId('set-params-good')).toBeInTheDocument();
						},
						{ timeout: 5000 }
					);

					await act(async () => {
						screen.getByTestId('set-params-bad').click();
					});
					await act(async () => {
						screen.getByTestId('set-params-good').click();
					});

					await waitFor(() => {
						expect(window.location.search).toContain('color=red');
					});
					expect(errorSpy).toHaveBeenCalledTimes(1);
					expect(errorSpy.mock.calls[0][0]).toContain('setSearchParams failed');
				} finally {
					errorSpy.mockRestore();
				}
			},
			TEST_TIMEOUT
		);

		it(
			'setSearchParams reruns the route loader for the new search',
			async () => {
				const loader = vi.fn((args: { searchParams: Record<string, string> }) =>
					Promise.resolve(`data:${args.searchParams.brand ?? 'none'}`)
				);
				const SearchPage = () => {
					const { getSearchParams, setSearchParams } = useSearchParams();
					const { data } = useLoaderState<string>();
					return (
						<div>
							<span data-testid="loader-data">{data}</span>
							<span data-testid="brand">{getSearchParams('brand')}</span>
							<button data-testid="set-brand" onClick={() => setSearchParams('brand', 'nike')}>
								Set brand
							</button>
						</div>
					);
				};

				const routes = createRouter([{ path: '/test', element: <SearchPage />, loader }]);
				window.history.pushState({}, '', '/test');
				render(<Router routes={routes} />);

				await waitFor(
					() => {
						expect(screen.getByTestId('loader-data')).toHaveTextContent('data:none');
					},
					{ timeout: 5000 }
				);
				expect(loader).toHaveBeenCalledTimes(1);

				await act(async () => {
					screen.getByTestId('set-brand').click();
				});

				// The new search is a full navigation: pushed entry, loader re-run,
				// fresh data committed for the new path+search cache key.
				expect(window.location.search).toBe('?brand=nike');
				expect(screen.getByTestId('brand')).toHaveTextContent('nike');
				await waitFor(
					() => {
						expect(screen.getByTestId('loader-data')).toHaveTextContent('data:nike');
					},
					{ timeout: 5000 }
				);
				expect(loader).toHaveBeenCalledTimes(2);
				expect(loader.mock.calls[1]?.[0]).toMatchObject({ searchParams: { brand: 'nike' } });
			},
			TEST_TIMEOUT
		);

		it(
			'invalidate after setSearchParams reruns the loader with the new search',
			async () => {
				const brands: string[] = [];
				const loader = vi.fn(async ({ searchParams }: { searchParams: Record<string, string> }) => {
					const brand = searchParams.brand ?? '';
					brands.push(brand);
					return brand ? `brand:${brand}` : 'no brand';
				});
				const SearchPage = () => {
					const { setSearchParams } = useSearchParams();
					const invalidate = useInvalidate();
					const { data } = useLoaderState<string>();
					return (
						<div>
							<span data-testid="loader-data">{data}</span>
							<button
								data-testid="apply-brand"
								onClick={async () => {
									setSearchParams('brand', 'nike');
									await invalidate();
								}}
							>
								Apply brand
							</button>
						</div>
					);
				};

				const routes = createRouter([{ path: '/test', element: <SearchPage />, loader }]);
				window.history.pushState({}, '', '/test');
				render(<Router routes={routes} />);

				await waitFor(
					() => {
						expect(screen.getByTestId('loader-data')).toHaveTextContent('no brand');
					},
					{ timeout: 5000 }
				);

				await act(async () => {
					screen.getByTestId('apply-brand').click();
				});

				expect(window.location.search).toBe('?brand=nike');
				expect(screen.getByTestId('loader-data')).toHaveTextContent('brand:nike');
				expect(new Set(brands)).toEqual(new Set(['', 'nike']));
			},
			TEST_TIMEOUT
		);
	});

	describe('useRouterContext', () => {
		it(
			'returns context and setContext',
			async () => {
				await renderWithRouter(() => {
					const { context, setContext } = useRouterContext();
					return { hasContext: typeof context === 'object', hasSetContext: typeof setContext === 'function' };
				});

				await waitFor(
					() => {
						expect(screen.getByTestId('hook-value')).toHaveTextContent(
							'{"hasContext":true,"hasSetContext":true}'
						);
					},
					{ timeout: 5000 }
				);
			},
			TEST_TIMEOUT
		);

		it(
			'setContext updates context',
			async () => {
				const ContextUpdater = () => {
					const { context, setContext } = useRouterContext();
					return (
						<div>
							<span data-testid="context-value">{String(context.custom)}</span>
							<button
								data-testid="update-context"
								onClick={() => setContext(prev => ({ ...prev, custom: 'updated' }))}
							>
								Update
							</button>
						</div>
					);
				};

				const routes = createRouter([{ path: '/', element: <ContextUpdater /> }]);
				window.history.pushState({}, '', '/');
				render(<Router routes={routes} />);

				await waitFor(
					() => {
						expect(screen.getByTestId('context-value')).toHaveTextContent('undefined');
					},
					{ timeout: 5000 }
				);

				await act(async () => {
					screen.getByTestId('update-context').click();
				});

				expect(screen.getByTestId('context-value')).toHaveTextContent('updated');
			},
			TEST_TIMEOUT
		);
	});

	describe('useRouteStatus', () => {
		it(
			'returns false after loading completes',
			async () => {
				await renderWithRouter(() => {
					const isLoading = useRouteStatus(status => status === 'pending');
					return isLoading;
				});

				await waitFor(
					() => {
						expect(screen.getByTestId('hook-value')).toHaveTextContent('false');
					},
					{ timeout: 5000 }
				);
			},
			TEST_TIMEOUT
		);

		it(
			'returns true while optimistic revalidation runs',
			async () => {
				let resolveLoader!: (value: string) => void;
				const routes = createRouter([
					{ path: '/', element: <div>Loading Home</div> },
					{
						path: '/opt',
						element: <div>Opt Page</div>,
						loader: () => new Promise<string>(resolve => (resolveLoader = resolve)),
						staleTime: 0,
						optimistic: true,
					},
					{ path: '*', element: <div>Not Found</div> },
				]);
				const Probe = () => {
					const isLoading = useRouteStatus(status => status === 'pending' || status === 'optimistic');
					const navigate = useNavigate();
					return (
						<div>
							<button data-testid="go-opt" onClick={() => navigate('/opt')}>
								{isLoading ? 'yes' : 'no'}
							</button>
							<button data-testid="go-home" onClick={() => navigate('/')}>
								home
							</button>
						</div>
					);
				};
				window.history.pushState({}, '', '/');
				render(
					<div>
						<Probe />
						<Router routes={routes} />
					</div>
				);
				await waitFor(
					() => {
						expect(screen.getByText('Loading Home')).toBeInTheDocument();
					},
					{ timeout: 5000 }
				);
				expect(screen.getByTestId('go-opt')).toHaveTextContent('no');

				// First visit fills the cache.
				screen.getByTestId('go-opt').click();
				await waitFor(
					() => {
						expect(resolveLoader).toBeDefined();
					},
					{ timeout: 5000 }
				);
				resolveLoader('v1');
				await waitFor(
					() => {
						expect(screen.getByText('Opt Page')).toBeInTheDocument();
					},
					{ timeout: 5000 }
				);
				expect(screen.getByTestId('go-opt')).toHaveTextContent('no');

				// Away and back on stale cache: instant optimistic render, and the
				// background revalidation reports loading until resolved.
				screen.getByTestId('go-home').click();
				await waitFor(
					() => {
						expect(screen.getByText('Loading Home')).toBeInTheDocument();
					},
					{ timeout: 5000 }
				);
				screen.getByTestId('go-opt').click();
				await waitFor(
					() => {
						expect(screen.getByTestId('go-opt')).toHaveTextContent('yes');
					},
					{ timeout: 5000 }
				);

				resolveLoader('v2');
				await waitFor(
					() => {
						expect(screen.getByTestId('go-opt')).toHaveTextContent('no');
					},
					{ timeout: 5000 }
				);
			},
			TEST_TIMEOUT
		);
	});

	describe('useInvalidate', () => {
		it(
			'returns a function',
			async () => {
				await renderWithRouter(() => {
					const invalidate = useInvalidate();
					return typeof invalidate;
				});

				await waitFor(
					() => {
						expect(screen.getByTestId('hook-value')).toHaveTextContent('"function"');
					},
					{ timeout: 5000 }
				);
			},
			TEST_TIMEOUT
		);
	});

	describe('render optimization', () => {
		const renderCounts: Record<string, number> = {};

		const CountingAnchor = (props: ElementProps<HTMLAnchorElement>) => {
			// Test-only measurement: counts how many times each Link renders.
			// eslint-disable-next-line react-hooks/immutability
			renderCounts[props.href] = (renderCounts[props.href] ?? 0) + 1;
			return <a {...props} />;
		};

		const resetCounts = () => {
			Object.keys(renderCounts).forEach(key => {
				renderCounts[key] = 0;
			});
		};

		it(
			're-renders only links whose active state flips',
			async () => {
				const routes = createRouter([
					{ path: '/rc-a', element: <div>Page A</div> },
					{
						path: '/rc-b',
						element: <div>Page B</div>,
						loader: async () => {
							await sleep(300);
							return 'b data';
						},
					},
					{ path: '/rc-c', element: <div>Page C</div> },
					{ path: '*', element: <div>Not Found</div> },
				]);
				window.history.pushState({}, '', '/rc-a');
				render(
					<div>
						<Link to="/rc-a" as={CountingAnchor}>
							A
						</Link>
						<Link to="/rc-b" as={CountingAnchor}>
							B
						</Link>
						<Link to="/rc-c" as={CountingAnchor}>
							C
						</Link>
						<Router routes={routes} />
					</div>
				);
				await waitFor(
					() => {
						expect(screen.getByText('Page A')).toBeInTheDocument();
					},
					{ timeout: 5000 }
				);
				resetCounts();

				screen.getByText('B').click();
				await waitFor(
					() => {
						expect(screen.getByText('Page B')).toBeInTheDocument();
					},
					{ timeout: 5000 }
				);

				// The two flipped links re-rendered (possibly several times
				// across pending/active states — hence greater-than, not exact).
				expect(renderCounts['/rc-a']).toBeGreaterThan(0);
				expect(renderCounts['/rc-b']).toBeGreaterThan(0);
				// The untouched link never woke up.
				expect(renderCounts['/rc-c']).toBe(0);
			},
			TEST_TIMEOUT
		);
	});

	describe('query strings in `to` and string navigation', () => {
		it(
			'navigates when `to` contains a query string',
			async () => {
				const routes = createRouter([
					{
						path: '/',
						element: (
							<div>
								<Link to="/items?filter=x">Items</Link>
							</div>
						),
					},
					{ path: '/items', element: <div>Items page</div>, loader: () => Promise.resolve('items') },
					{ path: '*', element: <div>Not Found</div> },
				]);
				window.history.pushState({}, '', '/');
				render(<Router routes={routes} />);
				await waitFor(
					() => {
						expect(screen.getByText('Items')).toBeInTheDocument();
					},
					{ timeout: 5000 }
				);

				screen.getByText('Items').click();
				await waitFor(
					() => {
						expect(screen.getByText('Items page')).toBeInTheDocument();
					},
					{ timeout: 5000 }
				);

				expect(screen.queryByText('Not Found')).toBeNull();
				expect(window.location.search).toBe('?filter=x');
			},
			TEST_TIMEOUT
		);

		it(
			'navigates by string with a query and keeps the whole query tail',
			async () => {
				const routes = createRouter([
					{ path: '/', element: <div>Home</div> },
					{ path: '/items', element: <div>Items page</div>, loader: () => Promise.resolve('items') },
					{ path: '/query', element: <div>Query page</div>, loader: () => Promise.resolve('query') },
					{ path: '*', element: <div>Not Found</div> },
				]);
				const Probe = () => {
					const navigate = useNavigate();
					return <button data-testid="go-query" onClick={() => navigate('/query?a?b')} />;
				};
				window.history.pushState({}, '', '/');
				render(
					<div>
						<Probe />
						<Router routes={routes} />
					</div>
				);
				await waitFor(
					() => {
						expect(screen.getByText('Home')).toBeInTheDocument();
					},
					{ timeout: 5000 }
				);

				screen.getByTestId('go-query').click();
				await waitFor(
					() => {
						expect(screen.getByText('Query page')).toBeInTheDocument();
					},
					{ timeout: 5000 }
				);

				expect(screen.queryByText('Not Found')).toBeNull();
				expect(window.location.search).toBe('?a?b');
			},
			TEST_TIMEOUT
		);
	});
});
