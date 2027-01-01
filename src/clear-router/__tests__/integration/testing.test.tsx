import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen } from '@testing-library/react';
import { Router, createRouter, createMemoryHistory, browserHistory, useLoaderState } from '../../index';
import {
	setupTestRouter,
	createWindowHistory,
	snapshot,
	subscribe,
	waitForLocation,
} from '../../testing';
import { routerConfig } from '../../config/routerConfig';
import { router } from '../../instance';

describe('testing subpath', () => {
	beforeEach(() => {
		window.history.pushState({}, '', '/');
	});

	it('matches static Unicode paths on reload and reuses the browser entry', async () => {
		const path = '/\u0441\u0447\u0435\u0442\u0430';
		const encoded = encodeURI(path);
		const routes = createRouter([{ path, element: <div>Invoices</div> }]);
		const handle = setupTestRouter({ routes, initialUrl: encoded });
		try {
			await handle.navigate(browserHistory.location());
			expect(snapshot().routeItem?.pattern).toBe(path);
			const length = window.history.length;
			await handle.navigate({ pathname: path, state: { page: 2 } });
			expect(window.history.length).toBe(length);
			expect(window.history.state).toEqual({ page: 2 });
		} finally {
			handle.dispose();
		}
	});

	it('shares loader data and history between raw and escaped parameter values', async () => {
		const loader = vi.fn(async () => 'user');
		const routes = createRouter([{ path: '/u/:name', element: <div>User</div>, loader, staleTime: 60000 }]);
		const handle = setupTestRouter({ routes });
		try {
			const path = '/u/Jos\u00e9 Silva';
			await handle.navigate(path);
			const length = window.history.length;
			await handle.navigate({ pathname: path });
			await handle.navigate({ pathname: encodeURI(path) });
			expect(loader).toHaveBeenCalledOnce();
			expect(window.history.length).toBe(length);
		} finally {
			handle.dispose();
		}
	});

	it('does not duplicate history or reload for a repeated non-ASCII search', async () => {
		// Regression: pathname was normalized to the browser spelling but
		// search was compared raw — '?q=привет' never equaled the browser's
		// percent-encoded form, so every repeat navigate pushed a new entry
		// and re-ran the loader.
		const loader = vi.fn(async () => 'results');
		const routes = createRouter([{ path: '/s', element: <div>Search</div>, loader, staleTime: 60000 }]);
		const handle = setupTestRouter({ routes, initialUrl: '/s' });
		try {
			await handle.navigate({ pathname: '/s', search: '?q=\u043f\u0440\u0438\u0432\u0435\u0442' });
			const length = window.history.length;
			await handle.navigate({ pathname: '/s', search: '?q=\u043f\u0440\u0438\u0432\u0435\u0442' });
			await handle.navigate({ pathname: '/s', search: '?q=%D0%BF%D1%80%D0%B8%D0%B2%D0%B5%D1%82' });

			expect(loader).toHaveBeenCalledOnce();
			expect(window.history.length).toBe(length);
		} finally {
			handle.dispose();
		}
	});

	it('drives navigation headless and resolves waiters without probe components', async () => {
		let resolveLoader!: (value: string) => void;
		const loader = vi.fn(
			({ context }: { context: Record<string, unknown> }) =>
				new Promise<string>(resolve => {
					resolveLoader = () => resolve(String(context.service));
				})
		);
		const routes = createRouter([
			{ path: '/', element: <div>home</div> },
			{ path: '/slow', element: <div>slow</div>, loader },
		]);
		const handle = setupTestRouter({
			routes,
			initialUrl: '/',
			context: { service: 'svc' },
		});
		try {
			await handle.navigate('/');
			expect(handle.getSnapshot().status).toBe('active');
			expect(snapshot().location.pathname).toBe('/');

			const nav = handle.navigate('/slow');
			await handle.waitForStatus('pending');
			resolveLoader('ignored');
			await nav;

			expect(loader).toHaveBeenCalledTimes(1);
			expect(handle.getSnapshot().loaderState.data).toBe('svc');
			expect(window.location.pathname).toBe('/slow');
			await expect(handle.waitForLocation('/slow')).resolves.toMatchObject({
				location: { pathname: '/slow' },
			});
		} finally {
			handle.dispose();
		}
	});

	it('dispose rejects pending waits and restores config and URL', async () => {
		window.history.pushState({ from: 'before' }, '', '/before?q=1#keep');
		const routesBefore = routerConfig.routes;
		const routes = createRouter([{ path: '/', element: <div>home</div> }]);
		const handle = setupTestRouter({ routes, initialUrl: '/inside' });
		await handle.navigate({ pathname: '/' });
		expect(window.location.pathname).toBe('/');

		const expectation = expect(handle.waitForStatus('error', { timeout: 5000 })).rejects.toThrow(
			'disposed'
		);
		handle.dispose();
		await expectation;

		expect(routerConfig.routes).toBe(routesBefore);
		expect(window.location.pathname).toBe('/before');
		expect(window.location.search).toBe('?q=1');
		expect(window.location.hash).toBe('#keep');
		expect(window.history.state).toEqual({ from: 'before' });
		// Safe to call more than once.
		expect(() => handle.dispose()).not.toThrow();
	});

	it('global subscribe and waiters observe the singleton without React', async () => {
		const seen: string[] = [];
		const unsubscribe = subscribe(current => seen.push(current.status));
		const routes = createRouter([{ path: '/target', element: <div>target</div> }]);
		const handle = setupTestRouter({ routes, initialUrl: '/' });
		try {
			const waiting = waitForLocation('/target');
			await handle.navigate({ pathname: '/target' });
			await waiting;
			expect(seen).toContain('active');
		} finally {
			unsubscribe();
			handle.dispose();
		}
	});

	it('drives a mounted Router through the same singleton', async () => {
		let resolveLoader!: (value: string) => void;
		function SlowView() {
			const { data } = useLoaderState<string>();
			return <div>{data ?? 'loading'}</div>;
		}
		const routes = createRouter([
			{
				path: '/slow',
				element: <SlowView />,
				loader: () =>
					new Promise<string>(resolve => {
						resolveLoader = resolve;
					}),
			},
		]);
		const handle = setupTestRouter({ routes, initialUrl: '/slow' });
		const view = render(<Router routes={routes} />);
		try {
			await vi.waitFor(() => expect(typeof resolveLoader).toBe('function'));
			resolveLoader('slow data');
			expect(await screen.findByText('slow data')).toBeInTheDocument();
		} finally {
			view.unmount();
			handle.dispose();
		}
	});

	it('discards a prefetch whose guard is still running when the test router is disposed', async () => {
		let resolveGuard!: () => void;
		let guardSignal: AbortSignal | undefined;
		const loader = vi.fn(async () => 'secret');
		const routes = createRouter([
			{
				path: '/guarded',
				element: <div>guarded</div>,
				loader,
				beforeLoad: async ({ setContext, signal }) => {
					guardSignal = signal;
					await new Promise<void>(resolve => {
						resolveGuard = resolve;
					});
					setContext({ test: 'old' });
				},
			},
		]);
		const handle = setupTestRouter({ routes, initialUrl: '/' });
		const warming = handle.prefetch({ pathname: '/guarded' });
		await vi.waitFor(() => expect(typeof resolveGuard).toBe('function'));
		handle.dispose();
		expect(guardSignal?.aborted).toBe(true);

		// The next test installs its own context; the stale guard settling
		// afterwards must not overwrite it (or load its protected data).
		const nextHandle = setupTestRouter({
			routes: createRouter([
				{
					path: '/ctx',
					element: <div>ctx</div>,
					loader: async ({ context }) => String(context.test),
				},
			]),
			initialUrl: '/',
			context: { test: 'new' },
		});
		try {
			resolveGuard();
			await warming;
			expect(loader).not.toHaveBeenCalled();
			await nextHandle.navigate({ pathname: '/ctx' });
			expect(nextHandle.getSnapshot().loaderState.data).toBe('new');
		} finally {
			nextHandle.dispose();
		}
	});

	it('does not run a disposed test invalidation loader in the next test', async () => {
		const oldLoader = vi.fn(async ({ context }: { context: Record<string, unknown> }) => {
			return `old:${String(context.user)}`;
		});
		const first = setupTestRouter({
			routes: createRouter([{ path: '/old', element: <div>old</div>, loader: oldLoader }]),
			initialUrl: '/',
		});
		// The invalidation suspends on its first await (no in-flight load to
		// join); disposing and setting up the next test both land in that gap.
		const pending = first.invalidate('/old');
		first.dispose();
		const second = setupTestRouter({
			routes: createRouter([
				{ path: '/new', element: <div>new</div>, loader: async () => 'new data' },
			]),
			initialUrl: '/',
			context: { user: 'new' },
		});
		try {
			await pending;
			expect(oldLoader).not.toHaveBeenCalled();
			await second.navigate('/new');
			expect(second.getSnapshot().loaderState.data).toBe('new data');
		} finally {
			second.dispose();
		}
	});

	it('never rewinds resetGeneration on dispose, so stale setContext stays ignored', async () => {
		const ctxLoader = vi.fn(async ({ context }: { context: Record<string, unknown> }) => {
			return String(context.user ?? 'none');
		});
		const ctxRoutes = createRouter([{ path: '/ctx', element: <div>ctx</div>, loader: ctxLoader }]);
		routerConfig.configure({ routes: ctxRoutes, initialContext: { user: 'baseline' } });
		let capturedSetContext: ((action: Record<string, unknown>) => void) | undefined;
		let resolveLoader!: (value: string) => void;
		const oldLoader = vi.fn(async ({ setContext }) => {
			capturedSetContext = setContext;
			await new Promise<string>(resolve => {
				resolveLoader = resolve;
			});
			return 'old data';
		});
		const first = setupTestRouter({
			routes: createRouter([{ path: '/old', element: <div>old</div>, loader: oldLoader }]),
			initialUrl: '/',
		});
		try {
			const navigating = first.navigate('/old');
			await vi.waitFor(() => expect(capturedSetContext).toBeDefined());
			const generationAtCapture = routerConfig.resetGeneration;

			first.dispose();
			// Monotonic: the dispose reset must move past the captured generation,
			// never back to it — otherwise the stale flight below looks current.
			expect(routerConfig.resetGeneration).toBeGreaterThan(generationAtCapture);

			capturedSetContext!({ user: 'old' });
			resolveLoader('old data');
			await navigating;

			// Config was restored to the baseline routes/context; a fresh loader
			// read must see the baseline, not the stale flight's write.
			await router.runtime.navigate({ pathname: '/ctx' });
			expect(snapshot().loaderState.data).toBe('baseline');
		} finally {
			routerConfig.configure({ routes: [], initialContext: undefined });
			router.runtime.resetRouterState();
		}
	});

	it('keeps prefetched cache by default like a mounted Router', async () => {
		const loader = vi.fn(async () => 'products data');
		const routes = createRouter([
			{ path: '/products', element: <div>products</div>, loader, staleTime: 60000 },
		]);
		const handle = setupTestRouter({ routes, initialUrl: '/' });
		try {
			// Same device-based default a mounted <Router> would apply
			// (desktop in jsdom), not a headless-only value.
			expect(routerConfig.maxCacheSize).toBe(150);
			await handle.prefetch('/products');
			expect(loader).toHaveBeenCalledTimes(1);
			await handle.navigate('/products');
			expect(loader).toHaveBeenCalledTimes(1);
			expect(handle.getSnapshot().loaderState.data).toBe('products data');
		} finally {
			handle.dispose();
		}
	});

	it('prefetch accepts a string path like usePrefetch', async () => {
		const loader = vi.fn(async () => 'warm data');
		const routes = createRouter([
			{ path: '/warm', element: <div>warm</div>, loader, staleTime: Infinity },
		]);
		const handle = setupTestRouter({ routes, initialUrl: '/' });
		try {
			await handle.prefetch('/warm');
			expect(loader).toHaveBeenCalledTimes(1);
			await handle.navigate('/warm');
			expect(loader).toHaveBeenCalledTimes(1);
			expect(handle.getSnapshot().loaderState.data).toBe('warm data');
		} finally {
			handle.dispose();
		}
	});

	it('window history wraps window.history with an operation log', () => {
		window.history.pushState({}, '', '/start');
		const history = createWindowHistory();
		history.push('/next', { v: 1 });
		expect(history.current()).toEqual({ pathname: '/next', search: '', state: { v: 1 } });
		expect(history.length()).toBeGreaterThan(1);
		history.replace('/next?x=1');
		expect(history.current()).toEqual({ pathname: '/next', search: '?x=1', state: null });
		history.setCurrent('/elsewhere');
		expect(window.location.pathname).toBe('/elsewhere');
		expect(history.log()).toEqual(['push:/next', 'replace:/next?x=1']);
	});

	it('setupTestRouter installs a provided memory history and restores it on dispose', async () => {
		const memory = createMemoryHistory('/start');
		const routes = createRouter([{ path: '/about', element: <div>About</div> }]);
		const handle = setupTestRouter({ routes, history: memory, initialUrl: '/seeded' });
		try {
			expect(router.runtime.getHistory()).toBe(memory);
			expect(memory.location().pathname).toBe('/seeded');
			await handle.navigate('/about');
			expect(memory.location().pathname).toBe('/about');
			expect(window.location.pathname).toBe('/');
		} finally {
			handle.dispose();
		}
		expect(router.runtime.getHistory()).toBe(browserHistory);
	});
});
