import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, it, expect, beforeEach, vi } from 'vitest';
import { useEffect, useState, type ReactNode } from 'react';
import { act, render, screen, waitFor, fireEvent, within } from '@testing-library/react';
import {
	Router,
	Link,
	createRouter,
	useLoaderState,
	useLocation,
	useRouteStatus,
	useRouterContext,
	useNavigate,
	lazy,
	useSubmitAction,
	useRouteActionState,
	useInvalidate,
	resetRouterState,
} from '../../index';
import { resetRawRoutesWarning, warnIfRawRoutes } from '../../utils/warnIfRawRoutes';
import type { RouteItem } from '../../types';
import { routes } from '../common';

const TEST_TIMEOUT = 10000;

describe('Router integration', () => {
	beforeEach(() => {
		window.history.pushState({}, '', '/');
	});

	describe('raw routes', () => {
		it('warns when routes were not normalized by createRouter', () => {
			resetRawRoutesWarning();
			const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});

			// Raw objects (path, nested children, no pattern) are rejected by the types;
			// the cast simulates an untyped (JS) consumer. Checked without mounting a
			// Router: its initial navigation would crash on the raw routes, and the
			// rejection would surface as an unrelated unhandled error.
			const raw = [{ path: '/', element: () => null }] as unknown as RouteItem[];

			warnIfRawRoutes(raw);
			expect(warn).toHaveBeenCalledTimes(1);
			expect(warn.mock.calls[0][0]).toContain('createRouter');

			// Once per app — a rerender with the same raw routes stays silent.
			warnIfRawRoutes(raw);
			expect(warn).toHaveBeenCalledTimes(1);

			warnIfRawRoutes(routes);
			expect(warn).toHaveBeenCalledTimes(1);
			warn.mockRestore();
		});

		it('pins the shipped gate shape: a bare NODE_ENV read with no process guard', () => {
			// The shipped gate is a bare `process.env.NODE_ENV` constant read,
			// chosen so consumer bundlers can fold the warning surface away in
			// production. Behavioral proof (fresh import without `process`
			// throws ReferenceError; a try/catch wrapper imports cleanly and is
			// rejected) lives in check-library-dist's missing-process scenario —
			// deleting the global inside this runner breaks Vitest itself.
			const source = readFileSync(join(process.cwd(), 'src/clear-router/utils/utils.ts'), 'utf8');
			const gateStart = source.indexOf('export const isDev');
			const gateEnd = source.indexOf(';', gateStart);
			const gate = source.slice(gateStart, gateEnd + 1);
			expect(gate).toBe("export const isDev = process.env.NODE_ENV !== 'production';");
		});
	});

	describe('layout with its own loader', () => {
		it("a layout's useLoaderState receives the matched leaf's data — the parent loader never runs", async () => {
			window.history.pushState({}, '', '/projects/p-1');
			// The type intentionally describes BOTH shapes: the runtime contract is
			// that the layout reads the leaf's cache entry (one per pathname+search),
			// so a generic typed as the parent's loader is a user-side type lie.
			const Shell = () => {
				const { data } = useLoaderState<{ name?: string; stats?: string[] }>();
				return (
					<div data-testid="layout">
						{data?.stats ? `leaf:${data.stats[0]}` : `parent:${data?.name ?? 'none'}`}
					</div>
				);
			};
			const routes = createRouter([
				{
					path: '/projects',
					layout: Shell,
					loader: () => Promise.resolve({ name: 'parent' }),
					children: [
						{
							path: ':projectId',
							element: <div>leaf body</div>,
							loader: () => Promise.resolve({ stats: ['s1'] }),
						},
					],
				},
			]);
			render(<Router routes={routes} />);

			await screen.findByText('leaf:s1');
		});
	});

	describe('layout-only routes and index children', () => {
		it('renders the index child when the parent route has no element', async () => {
			window.history.pushState({}, '', '/projects');
			const Shell = ({ children }: { children: ReactNode }) => (
				<div>
					<div>Shell</div>
					{children}
				</div>
			);
			const routes = createRouter([
				{
					path: '/projects',
					layout: Shell,
					children: [
						{ path: '', element: <div>Projects List</div> },
						{ path: '/:projectId', element: <div>Project Detail</div> },
					],
				},
			]);
			render(<Router routes={routes} />);

			await waitFor(() => {
				expect(screen.getByText('Projects List')).toBeInTheDocument();
				expect(screen.getByText('Shell')).toBeInTheDocument();
			});
		});

		it('passes the loader error to the errorElement component', async () => {
			window.history.pushState({}, '', '/failing');
			const routes = createRouter([
				{
					path: '/failing',
					element: <div>Failing</div>,
					loader: async () => {
						throw new Error('boom');
					},
					errorElement: ({ error }: { error?: Error }) => <div>Caught: {error?.message ?? 'no error'}</div>,
				},
			]);
			render(<Router routes={routes} />);

			await waitFor(() => expect(screen.getByText('Caught: boom')).toBeInTheDocument());
		});

		it('runs beforeLoad of an element-less redirect route', async () => {
			const routes = createRouter([
				{
					path: '/',
					beforeLoad: async ({ redirect }) => {
						await redirect('/dashboard');
					},
				},
				{ path: '/dashboard', element: <div>Dashboard</div> },
			]);
			render(<Router routes={routes} />);

			await waitFor(() => expect(screen.getByText('Dashboard')).toBeInTheDocument());
		});
	});

	it('provides a navigation signal to beforeLoad and aborts it when superseded', async () => {
		window.history.pushState({}, '', '/slow-before');
		const observedSignals: AbortSignal[] = [];
		const signalRoutes = createRouter([
			{
				path: '/slow-before',
				element: <div>Slow Before</div>,
				beforeLoad: ({ signal }) => {
					observedSignals.push(signal);
					return new Promise(() => {});
				},
			},
			{ path: '/other-before', element: <div>Other Before</div> },
			{ path: '/', element: <div>Home</div> },
		]);
		const NavProbe = () => {
			const navigate = useNavigate();
			return <button data-testid="go-other" onClick={() => navigate('/other-before')} />;
		};
		render(
			<div>
				<NavProbe />
				<Router routes={signalRoutes} />
			</div>
		);

		await waitFor(() => expect(observedSignals.length).toBe(1));
		expect(observedSignals[0].aborted).toBe(false);

		fireEvent.click(screen.getByTestId('go-other'));
		await waitFor(() => expect(screen.getByText('Other Before')).toBeInTheDocument());

		expect(observedSignals[0].aborted).toBe(true);
	});

	it('keeps loader context updates when the context prop is a new inline object', async () => {
		window.history.pushState({}, '', '/ctx');
		const contextRoutes = createRouter([
			{
				path: '/ctx',
				element: <div>Ctx Page</div>,
				loader: ({ setContext }) => {
					setContext(prev => ({ ...prev, fromLoader: 'yes' }));
					return Promise.resolve('x');
				},
			},
			{ path: '/', element: <div>Home</div> },
		]);
		const ContextProbe = () => {
			const { context, setContext } = useRouterContext();
			// The context store is process-global; leave it empty for the next test.
			useEffect(() => () => setContext({}), [setContext]);
			return <span data-testid="keys">{Object.keys(context).sort().join(',')}</span>;
		};
		const Wrapper = () => {
			const [, force] = useState(0);
			return (
				<div>
					<button data-testid="rerender" onClick={() => force(n => n + 1)} />
					<ContextProbe />
					<Router routes={contextRoutes} context={{ app: 'v1' }} />
				</div>
			);
		};
		render(<Wrapper />);

		await waitFor(() => expect(screen.getByTestId('keys')).toHaveTextContent('app,fromLoader'));

		fireEvent.click(screen.getByTestId('rerender'));
		await waitFor(() => expect(screen.getByText('Ctx Page')).toBeInTheDocument());

		expect(screen.getByTestId('keys')).toHaveTextContent('app,fromLoader');
	});

	it('makes initial context available to beforeLoad', async () => {
		window.history.pushState({}, '', '/guarded');
		let observedContext: Record<string, unknown> | undefined;
		const initialContext = { isAuthorized: true };
		const guardedRoutes = createRouter([{ path: '/guarded', element: <div>Guarded Page</div> }]);

		render(
			<Router
				routes={guardedRoutes}
				context={initialContext}
				defaultBeforeLoad={({ context }) => {
					observedContext = context;
				}}
			/>
		);

		await waitFor(() => expect(observedContext).toEqual(initialContext));
	});

	it(
		'renders home page after loader completes',
		async () => {
			render(<Router routes={routes} />);
			await waitFor(
				() => {
					expect(screen.getByText(/Home/i)).toBeInTheDocument();
				},
				{ timeout: 5000 }
			);
		},
		TEST_TIMEOUT
	);

	it(
		'renders fallback while loader is pending',
		async () => {
			window.history.pushState({}, '', '/about');
			render(<Router routes={routes} />);
			await waitFor(
				() => {
					expect(screen.getByText(/Loading About/i)).toBeInTheDocument();
				},
				{ timeout: 3000 }
			);
		},
		TEST_TIMEOUT
	);

	it(
		'navigates via Link component',
		async () => {
			render(<Router routes={routes} />);
			await waitFor(
				() => {
					expect(screen.getByText(/Home/i)).toBeInTheDocument();
				},
				{ timeout: 5000 }
			);

			const aboutLink = screen.getByText('To about page');
			aboutLink.click();

			await waitFor(
				() => {
					expect(screen.getByText(/About/i)).toBeInTheDocument();
				},
				{ timeout: 5000 }
			);
		},
		TEST_TIMEOUT
	);

	it(
		'renders NotFound for unknown routes',
		async () => {
			window.history.pushState({}, '', '/unknown');
			render(<Router routes={routes} />);
			await waitFor(
				() => {
					expect(screen.getByText(/Not Found/i)).toBeInTheDocument();
				},
				{ timeout: 3000 }
			);
		},
		TEST_TIMEOUT
	);

	it(
		'handles nested routes with params',
		async () => {
			window.history.pushState({}, '', '/user/123');
			render(<Router routes={routes} />);
			await waitFor(
				() => {
					expect(screen.getByText(/User 123/i)).toBeInTheDocument();
				},
				{ timeout: 3000 }
			);
		},
		TEST_TIMEOUT
	);

	it(
		'shows loader fallback during navigation',
		async () => {
			render(<Router routes={routes} />);
			await waitFor(
				() => {
					expect(screen.getByText(/Home/i)).toBeInTheDocument();
				},
				{ timeout: 5000 }
			);

			const aboutLink = screen.getByText('To about page');
			aboutLink.click();

			await waitFor(
				() => {
					expect(screen.getByText(/Loading About/i)).toBeInTheDocument();
				},
				{ timeout: 3000 }
			);
		},
		TEST_TIMEOUT
	);

	it(
		'replaces the history entry when beforeLoad redirects on initial load',
		async () => {
			window.history.pushState({}, '', '/');
			const lengthBefore = window.history.length;
			const redirectRoutes = createRouter([
				{
					path: '/',
					element: <div>Home</div>,
					beforeLoad: ({ redirect }) => redirect('/dashboard'),
				},
				{ path: '/dashboard', element: <div>Dashboard</div> },
			]);
			render(<Router routes={redirectRoutes} />);

			await screen.findByText('Dashboard');

			expect(window.history.length).toBe(lengthBefore);
			expect(window.location.pathname).toBe('/dashboard');
		},
		TEST_TIMEOUT
	);

	it(
		'pushes the redirect target when beforeLoad redirects during a navigation',
		async () => {
			const lengthBefore = window.history.length;
			function Probe() {
				const navigate = useNavigate();
				return <button onClick={() => navigate('/guarded')}>Go guarded</button>;
			}
			const redirectRoutes = createRouter([
				{ path: '/', element: <Probe /> },
				{
					path: '/guarded',
					element: <div>Guarded</div>,
					beforeLoad: ({ redirect }) => redirect('/login'),
				},
				{ path: '/login', element: <div>Login</div> },
			]);
			render(<Router routes={redirectRoutes} />);
			await screen.findByText('Go guarded');

			fireEvent.click(screen.getByText('Go guarded'));

			await screen.findByText('Login');
			expect(window.history.length).toBe(lengthBefore + 1);
			expect(window.location.pathname).toBe('/login');
		},
		TEST_TIMEOUT
	);

	it(
		'keeps replace semantics when beforeLoad redirects during a replace navigation',
		async () => {
			const lengthBefore = window.history.length;
			function Probe() {
				const navigate = useNavigate();
				return <button onClick={() => navigate({ pathname: '/guarded', replace: true })}>Go guarded</button>;
			}
			const redirectRoutes = createRouter([
				{ path: '/', element: <Probe /> },
				{
					path: '/guarded',
					element: <div>Guarded</div>,
					beforeLoad: ({ redirect }) => redirect('/login'),
				},
				{ path: '/login', element: <div>Login</div> },
			]);
			render(<Router routes={redirectRoutes} />);
			await screen.findByText('Go guarded');

			fireEvent.click(screen.getByText('Go guarded'));

			await screen.findByText('Login');
			expect(window.history.length).toBe(lengthBefore);
			expect(window.location.pathname).toBe('/login');
		},
		TEST_TIMEOUT
	);

	it(
		'wires onBackgroundError to background revalidation failures',
		async () => {
			const onBackgroundError = vi.fn();
			const error = new Error('refetch failed');
			const loader = vi.fn().mockResolvedValueOnce('ok').mockRejectedValue(error);
			function Probe() {
				const invalidate = useInvalidate();
				return <button data-testid="refresh" onClick={() => invalidate('/data')} />;
			}
			window.history.pushState({}, '', '/data');
			const backgroundRoutes = createRouter([
				{ path: '/', element: <div>Home</div> },
				{ path: '/data', element: <Probe />, loader },
			]);
			render(<Router routes={backgroundRoutes} onBackgroundError={onBackgroundError} />);

			await screen.findByTestId('refresh');
			fireEvent.click(screen.getByTestId('refresh'));

			await waitFor(() =>
				expect(onBackgroundError).toHaveBeenCalledWith(error, expect.objectContaining({ path: '/data' }))
			);
		},
		TEST_TIMEOUT
	);

	it(
		'runs the route action when a form inside the tree submits',
		async () => {
			const save = vi.fn(async () => 'ok');
			function SettingsForm() {
				const { onSubmit, isSubmitting } = useSubmitAction('save');
				return (
					<form onSubmit={onSubmit} data-testid="settings-form">
						<input name="title" defaultValue="hello" />
						<button type="submit">{isSubmitting ? 'Saving…' : 'Save'}</button>
					</form>
				);
			}
			window.history.pushState({}, '', '/settings');
			const actionRoutes = createRouter([
				{ path: '/', element: <div>Home</div> },
				{ path: '/settings', element: <SettingsForm />, actions: () => ({ save }) },
			]);
			render(<Router routes={actionRoutes} />);

			await screen.findByRole('button', { name: 'Save' });
			fireEvent.click(screen.getByRole('button', { name: 'Save' }));

			await waitFor(() => expect(save).toHaveBeenCalledWith({ title: 'hello' }));
		},
		TEST_TIMEOUT
	);

	it(
		'applies revalidateOnFocus toggles after mount',
		async () => {
			const loader = vi.fn(async () => 'focused data');
			const routes = createRouter([
				{ path: '/', element: <div>Focus Home</div>, loader },
			]);
			const visibilityDescriptor = Object.getOwnPropertyDescriptor(document, 'visibilityState');
			Object.defineProperty(document, 'visibilityState', { value: 'visible', configurable: true });
			resetRouterState();
			window.history.pushState({}, '', '/');
			const view = render(<Router routes={routes} revalidateOnFocus={false} />);
			try {
				await screen.findByText('Focus Home');
				expect(loader).toHaveBeenCalledTimes(1);

				fireEvent(document, new Event('visibilitychange'));
				await new Promise(r => setTimeout(r, 200));
				expect(loader).toHaveBeenCalledTimes(1);

				view.rerender(<Router routes={routes} revalidateOnFocus={true} />);
				fireEvent(document, new Event('visibilitychange'));
				await waitFor(() => expect(loader).toHaveBeenCalledTimes(2), { timeout: 5000 });

				view.rerender(<Router routes={routes} revalidateOnFocus={false} />);
				fireEvent(document, new Event('visibilitychange'));
				await new Promise(r => setTimeout(r, 200));
				expect(loader).toHaveBeenCalledTimes(2);
			} finally {
				if (visibilityDescriptor) Object.defineProperty(document, 'visibilityState', visibilityDescriptor);
				else delete (document as { visibilityState?: string }).visibilityState;
			}
		},
		TEST_TIMEOUT
	);

	it(
		'applies revalidateOnReconnect toggles after mount',
		async () => {
			const loader = vi.fn(async () => 'reconnected data');
			const routes = createRouter([
				{ path: '/', element: <div>Reconnect Home</div>, loader },
			]);
			resetRouterState();
			window.history.pushState({}, '', '/');
			const view = render(<Router routes={routes} revalidateOnReconnect={true} />);
			await screen.findByText('Reconnect Home');
			expect(loader).toHaveBeenCalledTimes(1);

			fireEvent(window, new Event('online'));
			await waitFor(() => expect(loader).toHaveBeenCalledTimes(2), { timeout: 5000 });

			view.rerender(<Router routes={routes} revalidateOnReconnect={false} />);
			fireEvent(window, new Event('online'));
			await new Promise(r => setTimeout(r, 200));
			expect(loader).toHaveBeenCalledTimes(2);
		},
		TEST_TIMEOUT
	);

	it(
		'does not invalidate after a reset landed mid-action',
		async () => {
			let resolveSave!: (value: string) => void;
			const loader = vi.fn(async () => 'loaded data');
			const save = vi.fn(
				() =>
					new Promise<string>(resolve => {
						resolveSave = resolve;
					})
			);
			function Probe() {
				const { submit } = useSubmitAction('save');
				return (
					<button data-testid="save-run" onClick={() => void submit({})}>
						Save
					</button>
				);
			}
			resetRouterState();
			window.history.pushState({}, '', '/settings');
			const actionRoutes = createRouter([
				{ path: '/', element: <div>Home</div> },
				{ path: '/settings', element: <Probe />, loader, actions: () => ({ save }) },
			]);
			render(<Router routes={actionRoutes} />);
			await screen.findByTestId('save-run');
			await waitFor(() => expect(loader).toHaveBeenCalledTimes(1));

			fireEvent.click(screen.getByTestId('save-run'));
			await waitFor(() => expect(save).toHaveBeenCalledTimes(1));

			resetRouterState();
			await act(async () => {
				resolveSave('ok');
			});
			await new Promise(r => setTimeout(r, 50));
			// The action's automatic invalidation must not refill the cleared
			// state under the successor's generation.
			expect(loader).toHaveBeenCalledTimes(1);
		},
		TEST_TIMEOUT
	);

	it(
		'keeps only the latest submit result, pending state and callbacks',
		async () => {
			const resolvers = new Map<number, (value: { v: number }) => void>();
			const save = vi.fn(
				(input: { v: number }) =>
					new Promise<{ v: number }>(resolve => {
						resolvers.set(input.v, resolve);
					})
			);
			const onSuccess = vi.fn();
			function Probe() {
				const { submit, isSubmitting, data, error } = useSubmitAction<{ v: number }>('save', { onSuccess });
				return (
					<div>
						<button data-testid="submit-1" onClick={() => void submit({ v: 1 })}>
							Run 1
						</button>
						<button data-testid="submit-2" onClick={() => void submit({ v: 2 })}>
							Run 2
						</button>
						<span data-testid="pending">{String(isSubmitting)}</span>
						<span data-testid="data">{JSON.stringify(data ?? null)}</span>
						<span data-testid="error">{error?.message ?? 'none'}</span>
					</div>
				);
			}
			resetRouterState();
			window.history.pushState({}, '', '/settings');
			const actionRoutes = createRouter([
				{ path: '/', element: <div>Home</div> },
				{ path: '/settings', element: <Probe />, actions: () => ({ save }) },
			]);
			render(<Router routes={actionRoutes} />);

			fireEvent.click(await screen.findByTestId('submit-1'));
			fireEvent.click(screen.getByTestId('submit-2'));
			expect(screen.getByTestId('pending')).toHaveTextContent('true');
			expect(resolvers.has(1)).toBe(true);
			expect(resolvers.has(2)).toBe(true);

			await act(async () => {
				resolvers.get(2)!({ v: 2 });
			});
			await waitFor(() => expect(screen.getByTestId('data')).toHaveTextContent('{"v":2}'));
			expect(onSuccess).toHaveBeenCalledTimes(1);
			expect(onSuccess).toHaveBeenCalledWith({ v: 2 });
			// The older run is still in flight: submitting stays true.
			expect(screen.getByTestId('pending')).toHaveTextContent('true');

			await act(async () => {
				resolvers.get(1)!({ v: 1 });
			});
			await waitFor(() => expect(screen.getByTestId('pending')).toHaveTextContent('false'));
			expect(screen.getByTestId('data')).toHaveTextContent('{"v":2}');
			expect(onSuccess).toHaveBeenCalledTimes(1);
		},
		TEST_TIMEOUT
	);

	it(
		'does not reset the form for a stale successful submit',
		async () => {
			const resolvers: Array<(value: string) => void> = [];
			const save = vi.fn(
				() =>
					new Promise<string>(resolve => {
						resolvers.push(resolve);
					})
			);
			function SettingsForm() {
				const { onSubmit, isSubmitting } = useSubmitAction('save');
				return (
					<form onSubmit={onSubmit} data-testid="race-form">
						<input name="title" data-testid="race-input" defaultValue="" />
						<button type="submit">{isSubmitting ? 'Saving…' : 'Save'}</button>
					</form>
				);
			}
			resetRouterState();
			window.history.pushState({}, '', '/settings');
			const actionRoutes = createRouter([
				{ path: '/', element: <div>Home</div> },
				{ path: '/settings', element: <SettingsForm />, actions: () => ({ save }) },
			]);
			render(<Router routes={actionRoutes} />);
			const form = await screen.findByTestId('race-form');
			const input = screen.getByTestId('race-input') as HTMLInputElement;

			fireEvent.change(input, { target: { value: 'first' } });
			fireEvent.submit(form);
			await waitFor(() => expect(save).toHaveBeenCalledTimes(1));
			fireEvent.change(input, { target: { value: 'second' } });
			fireEvent.submit(form);
			await waitFor(() => expect(save).toHaveBeenCalledTimes(2));

			// The newer submit settles first and resets the form; the user starts
			// typing again before the stale one lands.
			await act(async () => {
				resolvers[1]('ok');
			});
			await waitFor(() => expect(input.value).toBe(''));
			fireEvent.change(input, { target: { value: 'third' } });

			await act(async () => {
				resolvers[0]('ok');
			});
			expect(input.value).toBe('third');
		},
		TEST_TIMEOUT
	);

	it(
		'exposes action run state through useRouteActionState',
		async () => {
			let resolveSave!: (value: string) => void;
			const save = vi.fn(
				() =>
					new Promise<string>(resolve => {
						resolveSave = resolve;
					})
			);
			function SaveButton() {
				const { run, isPending, data } = useRouteActionState('save');
				return (
					<button data-testid="save" onClick={() => run({})}>
						{isPending ? 'Pending…' : ((data as string) ?? 'Save')}
					</button>
				);
			}
			window.history.pushState({}, '', '/settings');
			const actionRoutes = createRouter([
				{ path: '/', element: <div>Home</div> },
				{ path: '/settings', element: <SaveButton />, actions: () => ({ save }) },
			]);
			render(<Router routes={actionRoutes} />);

			const button = await screen.findByTestId('save');
			fireEvent.click(button);
			await waitFor(() => expect(screen.getByTestId('save')).toHaveTextContent('Pending…'));

			resolveSave('saved!');
			await waitFor(() => expect(screen.getByTestId('save')).toHaveTextContent('saved!'));
		},
		TEST_TIMEOUT
	);

	it(
		'does not invoke a function returned as action data',
		async () => {
			// React treats a function passed to a state setter as an updater.
			// Action results are `unknown` — a function is a legal payload and
			// must reach the caller untouched, never executed by setData.
			let executed = false;
			const save = vi.fn(async () => () => {
				executed = true;
				return 'executed';
			});
			let observedData: unknown;
			function SaveButton() {
				const { run, data } = useRouteActionState('save');
				observedData = data;
				return (
					<button data-testid="run-fn" onClick={() => void run({})}>
						Run
					</button>
				);
			}
			resetRouterState();
			window.history.pushState({}, '', '/settings');
			const actionRoutes = createRouter([
				{ path: '/', element: <div>Home</div> },
				{ path: '/settings', element: <SaveButton />, actions: () => ({ save }) },
			]);
			render(<Router routes={actionRoutes} />);

			fireEvent.click(await screen.findByTestId('run-fn'));
			await waitFor(() => expect(typeof observedData).toBe('function'));
			expect(executed).toBe(false);
			expect((observedData as () => string)()).toBe('executed');
			expect(executed).toBe(true);
		},
		TEST_TIMEOUT
	);

	it(
		'keeps the last run result when an earlier action run settles later',
		async () => {
			const resolvers = new Map<number, (value: { v: number }) => void>();
			const save = vi.fn(
				(input: { v: number }) =>
					new Promise<{ v: number }>(resolve => {
						resolvers.set(input.v, resolve);
					})
			);
			function SaveButton() {
				const { run, isPending, data, error } = useRouteActionState<{ v: number }>('save');
				return (
					<div>
						<button data-testid="run-1" onClick={() => void run({ v: 1 })}>
							Run 1
						</button>
						<button data-testid="run-2" onClick={() => void run({ v: 2 })}>
							Run 2
						</button>
						<span data-testid="pending">{String(isPending)}</span>
						<span data-testid="data">{JSON.stringify(data ?? null)}</span>
						<span data-testid="error">{error?.message ?? 'none'}</span>
					</div>
				);
			}
			resetRouterState();
			window.history.pushState({}, '', '/settings');
			const actionRoutes = createRouter([
				{ path: '/', element: <div>Home</div> },
				{ path: '/settings', element: <SaveButton />, actions: () => ({ save }) },
			]);
			render(<Router routes={actionRoutes} />);

			fireEvent.click(await screen.findByTestId('run-1'));
			fireEvent.click(screen.getByTestId('run-2'));
			expect(screen.getByTestId('pending')).toHaveTextContent('true');
			expect(resolvers.has(1)).toBe(true);
			expect(resolvers.has(2)).toBe(true);

			await act(async () => {
				resolvers.get(2)!({ v: 2 });
			});
			await waitFor(() => expect(screen.getByTestId('data')).toHaveTextContent('{"v":2}'));
			expect(screen.getByTestId('pending')).toHaveTextContent('true');

			await act(async () => {
				resolvers.get(1)!({ v: 1 });
			});
			await waitFor(() => expect(screen.getByTestId('pending')).toHaveTextContent('false'));
			expect(screen.getByTestId('data')).toHaveTextContent('{"v":2}');
			expect(screen.getByTestId('error')).toHaveTextContent('none');
		},
		TEST_TIMEOUT
	);

	it(
		'keeps the last run error when an earlier action run resolves later',
		async () => {
			const runs = new Map<number, { resolve: (value: { v: number }) => void; reject: (error: Error) => void }>();
			const save = vi.fn(
				(input: { v: number }) =>
					new Promise<{ v: number }>((resolve, reject) => {
						runs.set(input.v, { resolve, reject });
					})
			);
			function SaveButton() {
				const { run, isPending, data, error } = useRouteActionState<{ v: number }>('save');
				return (
					<div>
						<button data-testid="run-1" onClick={() => void run({ v: 1 })}>
							Run 1
						</button>
						<button data-testid="run-2" onClick={() => void run({ v: 2 })}>
							Run 2
						</button>
						<span data-testid="pending">{String(isPending)}</span>
						<span data-testid="data">{JSON.stringify(data ?? null)}</span>
						<span data-testid="error">{error?.message ?? 'none'}</span>
					</div>
				);
			}
			resetRouterState();
			window.history.pushState({}, '', '/settings');
			const actionRoutes = createRouter([
				{ path: '/', element: <div>Home</div> },
				{ path: '/settings', element: <SaveButton />, actions: () => ({ save }) },
			]);
			render(<Router routes={actionRoutes} />);

			fireEvent.click(await screen.findByTestId('run-1'));
			fireEvent.click(screen.getByTestId('run-2'));
			expect(screen.getByTestId('pending')).toHaveTextContent('true');
			expect(save).toHaveBeenCalledTimes(2);

			await act(async () => {
				runs.get(2)!.reject(new Error('latest failed'));
			});
			await waitFor(() => expect(screen.getByTestId('error')).toHaveTextContent('latest failed'));
			expect(screen.getByTestId('data')).toHaveTextContent('null');
			expect(screen.getByTestId('pending')).toHaveTextContent('true');

			await act(async () => {
				runs.get(1)!.resolve({ v: 1 });
			});
			await waitFor(() => expect(screen.getByTestId('pending')).toHaveTextContent('false'));
			expect(screen.getByTestId('error')).toHaveTextContent('latest failed');
			expect(screen.getByTestId('data')).toHaveTextContent('null');
		},
		TEST_TIMEOUT
	);

	it(
		'does not fire onSuccess for a stale action run',
		async () => {
			const onSuccess = vi.fn();
			const onError = vi.fn();
			const resolvers = new Map<number, (value: { v: number }) => void>();
			const save = vi.fn(
				(input: { v: number }) =>
					new Promise<{ v: number }>(resolve => {
						resolvers.set(input.v, resolve);
					})
			);
			function SaveButton() {
				const { run, data } = useRouteActionState<{ v: number }>('save', { onSuccess, onError });
				return (
					<div>
						<button data-testid="run-1" onClick={() => void run({ v: 1 })}>
							Run 1
						</button>
						<button data-testid="run-2" onClick={() => void run({ v: 2 })}>
							Run 2
						</button>
						<span data-testid="data">{JSON.stringify(data ?? null)}</span>
					</div>
				);
			}
			resetRouterState();
			window.history.pushState({}, '', '/settings');
			const actionRoutes = createRouter([
				{ path: '/', element: <div>Home</div> },
				{ path: '/settings', element: <SaveButton />, actions: () => ({ save }) },
			]);
			render(<Router routes={actionRoutes} />);

			fireEvent.click(await screen.findByTestId('run-1'));
			fireEvent.click(screen.getByTestId('run-2'));
			await act(async () => {
				resolvers.get(2)!({ v: 2 });
			});
			await waitFor(() => expect(screen.getByTestId('data')).toHaveTextContent('{"v":2}'));
			expect(onSuccess).toHaveBeenCalledTimes(1);
			expect(onSuccess).toHaveBeenCalledWith({ v: 2 });

			await act(async () => {
				resolvers.get(1)!({ v: 1 });
			});
			expect(onSuccess).toHaveBeenCalledTimes(1);
			expect(onSuccess).toHaveBeenCalledWith({ v: 2 });
			expect(onError).not.toHaveBeenCalled();
		},
		TEST_TIMEOUT
	);

	it(
		'does not fire onSuccess for a stale run after the latest run fails',
		async () => {
			const onSuccess = vi.fn();
			const onError = vi.fn();
			const runs = new Map<number, { resolve: (value: { v: number }) => void; reject: (error: Error) => void }>();
			const save = vi.fn(
				(input: { v: number }) =>
					new Promise<{ v: number }>((resolve, reject) => {
						runs.set(input.v, { resolve, reject });
					})
			);
			function SaveButton() {
				const { run, error } = useRouteActionState<{ v: number }>('save', { onSuccess, onError });
				return (
					<div>
						<button data-testid="run-1" onClick={() => void run({ v: 1 })}>
							Run 1
						</button>
						<button data-testid="run-2" onClick={() => void run({ v: 2 })}>
							Run 2
						</button>
						<span data-testid="error">{error?.message ?? 'none'}</span>
					</div>
				);
			}
			resetRouterState();
			window.history.pushState({}, '', '/settings');
			const actionRoutes = createRouter([
				{ path: '/', element: <div>Home</div> },
				{ path: '/settings', element: <SaveButton />, actions: () => ({ save }) },
			]);
			render(<Router routes={actionRoutes} />);

			fireEvent.click(await screen.findByTestId('run-1'));
			fireEvent.click(screen.getByTestId('run-2'));
			await act(async () => {
				runs.get(2)!.reject(new Error('latest failed'));
			});
			await waitFor(() => expect(screen.getByTestId('error')).toHaveTextContent('latest failed'));
			expect(onError).toHaveBeenCalledTimes(1);
			expect(onError.mock.calls[0][0]).toBeInstanceOf(Error);

			await act(async () => {
				runs.get(1)!.resolve({ v: 1 });
			});
			expect(onSuccess).not.toHaveBeenCalled();
			expect(onError).toHaveBeenCalledTimes(1);
		},
		TEST_TIMEOUT
	);

	it(
		'treats a falsy action throw as an error, not a success',
		async () => {
			const onSuccess = vi.fn();
			const onError = vi.fn();
			const save = vi.fn(() => {
				// Deliberate falsy throw: must normalize to an Error, not read as success.
				throw false;
			});
			function SaveButton() {
				const { run, error } = useRouteActionState<{ v: number }>('save', { onSuccess, onError });
				return (
					<div>
						<button data-testid="run-falsy" onClick={() => void run({ v: 1 })}>
							Run
						</button>
						<span data-testid="error">{error?.message ?? 'none'}</span>
					</div>
				);
			}
			resetRouterState();
			window.history.pushState({}, '', '/settings');
			const actionRoutes = createRouter([
				{ path: '/', element: <div>Home</div> },
				{ path: '/settings', element: <SaveButton />, actions: () => ({ save }) },
			]);
			render(<Router routes={actionRoutes} />);

			fireEvent.click(await screen.findByTestId('run-falsy'));
			await waitFor(() => expect(screen.getByTestId('error')).toHaveTextContent('false'));
			expect(onError).toHaveBeenCalledTimes(1);
			expect(onError.mock.calls[0][0]).toBeInstanceOf(Error);
			expect(onSuccess).not.toHaveBeenCalled();
		},
		TEST_TIMEOUT
	);

	it(
		'publishes the result even when onSuccess throws',
		async () => {
			const save = vi.fn(async () => ({ v: 1 }));
			const onSuccess = vi.fn(() => {
				throw new Error('callback boom');
			});
			let runRejection: unknown = null;
			function SaveButton() {
				const { run, data, error } = useRouteActionState<{ v: number }>('save', { onSuccess });
				return (
					<div>
						<button
							data-testid="run-throwing"
							onClick={() => {
								void run({ v: 1 }).catch(err => {
									runRejection = err;
								});
							}}
						>
							Run
						</button>
						<span data-testid="throwing-data">{JSON.stringify(data ?? null)}</span>
						<span data-testid="throwing-error">{error?.message ?? 'none'}</span>
					</div>
				);
			}
			resetRouterState();
			window.history.pushState({}, '', '/settings');
			const actionRoutes = createRouter([
				{ path: '/', element: <div>Home</div> },
				{ path: '/settings', element: <SaveButton />, actions: () => ({ save }) },
			]);
			render(<Router routes={actionRoutes} />);

			fireEvent.click(await screen.findByTestId('run-throwing'));

			await waitFor(() => expect(screen.getByTestId('throwing-data')).toHaveTextContent('{"v":1}'));
			expect(screen.getByTestId('throwing-error')).toHaveTextContent('none');
			await waitFor(() => expect(runRejection).toBeInstanceOf(Error));
			expect((runRejection as Error).message).toBe('callback boom');
		},
		TEST_TIMEOUT
	);

	it(
		'renders the target route errorElement when beforeLoad fails',
		async () => {
			const errorRoutes = createRouter([
				{
					path: '/',
					element: (
						<div>
							<h3>Error Home</h3>
							<Link to="/guarded">
								<span>To guarded page</span>
							</Link>
						</div>
					),
				},
				{
					path: '/guarded',
					element: <div>Guarded Page</div>,
					errorElement: <div>Guarded error occurred</div>,
					beforeLoad: async () => {
						throw new Error('not allowed');
					},
				},
				{ path: '*', element: <div>Not Found</div> },
			]);
			render(<Router routes={errorRoutes} />);
			await waitFor(
				() => {
					expect(screen.getByText(/Error Home/i)).toBeInTheDocument();
				},
				{ timeout: 5000 }
			);

			screen.getByText('To guarded page').click();

			await waitFor(
				() => {
					expect(screen.getByText(/Guarded error occurred/i)).toBeInTheDocument();
				},
				{ timeout: 5000 }
			);
			expect(screen.queryByText(/Error Home/i)).not.toBeInTheDocument();
		},
		TEST_TIMEOUT
	);

	it(
		'passes error to a lazy errorElement component',
		async () => {
			function LazyError({ error }: { error?: Error }) {
				return <div>lazy error: {error?.message ?? 'missing'}</div>;
			}
			window.history.pushState({}, '', '/boom');
			const routes = createRouter([
				{
					path: '/boom',
					element: <div>Boom Page</div>,
					loader: async () => {
						throw new Error('load failed');
					},
					errorElement: lazy(() => Promise.resolve({ default: LazyError })),
				},
			]);
			render(<Router routes={routes} />);
			expect(await screen.findByText('lazy error: load failed')).toBeInTheDocument();
			expect(screen.queryByText('Boom Page')).not.toBeInTheDocument();
		},
		TEST_TIMEOUT
	);

	it(
		'passes error to an element errorElement',
		async () => {
			function ElementError({ error }: { error?: Error }) {
				return <div>element error: {error?.message ?? 'missing'}</div>;
			}
			window.history.pushState({}, '', '/boom');
			const routes = createRouter([
				{
					path: '/boom',
					element: <div>Boom Page</div>,
					loader: async () => {
						throw new Error('load failed');
					},
					errorElement: <ElementError />,
				},
			]);
			render(<Router routes={routes} />);
			expect(await screen.findByText('element error: load failed')).toBeInTheDocument();
			expect(screen.queryByText('Boom Page')).not.toBeInTheDocument();
		},
		TEST_TIMEOUT
	);

	it(
		'invalidate on a beforeLoad error retries the guard instead of rendering protected data',
		async () => {
			let authorized = false;
			const beforeLoad = vi.fn(async () => {
				if (!authorized) throw new Error('forbidden');
			});
			const loader = vi.fn(async () => 'vault 7');
			function Vault() {
				const { data } = useLoaderState<string>();
				return <div>{data}</div>;
			}
			function VaultError() {
				const invalidate = useInvalidate();
				return (
					<div>
						<div>Vault error</div>
						<button data-testid="retry-vault" onClick={() => invalidate()}>
							Retry
						</button>
					</div>
				);
			}
			window.history.pushState({}, '', '/vault');
			const guardedRoutes = createRouter([
				{
					path: '/vault',
					element: <Vault />,
					errorElement: <VaultError />,
					loader,
					beforeLoad,
				},
			]);
			render(<Router routes={guardedRoutes} />);
			await screen.findByText('Vault error');
			expect(beforeLoad).toHaveBeenCalledTimes(1);
			expect(loader).not.toHaveBeenCalled();

			const historyLength = window.history.length;
			fireEvent.click(screen.getByTestId('retry-vault'));

			await waitFor(() => expect(beforeLoad).toHaveBeenCalledTimes(2));
			expect(screen.getByText('Vault error')).toBeInTheDocument();
			expect(screen.queryByText('vault 7')).not.toBeInTheDocument();
			expect(loader).not.toHaveBeenCalled();
			expect(window.history.length).toBe(historyLength);

			authorized = true;
			fireEvent.click(screen.getByTestId('retry-vault'));

			await screen.findByText('vault 7');
			expect(beforeLoad).toHaveBeenCalledTimes(3);
			expect(loader).toHaveBeenCalledTimes(1);
			expect(screen.queryByText('Vault error')).not.toBeInTheDocument();
		},
		TEST_TIMEOUT
	);

	it(
		'writes history.state when navigating to the same URL with a new state',
		async () => {
			let observedState: unknown;
			function Tasks() {
				const navigate = useNavigate();
				const location = useLocation();
				observedState = location.state;
				return (
					<button
						data-testid="set-task-state"
						onClick={() => navigate({ pathname: '/tasks', state: { v: 2 } })}
					>
						Set state
					</button>
				);
			}
			window.history.pushState(null, '', '/tasks');
			const taskRoutes = createRouter([{ path: '/tasks', element: <Tasks /> }]);
			render(<Router routes={taskRoutes} />);
			const button = await screen.findByTestId('set-task-state');
			const historyLength = window.history.length;
			expect(window.history.state).toBeNull();

			fireEvent.click(button);

			await waitFor(() => expect(window.history.state).toEqual({ v: 2 }));
			expect(observedState).toEqual({ v: 2 });
			expect(window.history.length).toBe(historyLength);
			expect(window.location.pathname).toBe('/tasks');
		},
		TEST_TIMEOUT
	);

	it(
		'recovers after a loader throws synchronously',
		async () => {
			let fail = true;
			const loader = vi.fn(() => {
				if (fail) throw new Error('missing client');
				return Promise.resolve('loaded');
			});
			function ErrorView() {
				const invalidate = useInvalidate();
				return (
					<button
						data-testid="retry-sync-loader"
						onClick={() => {
							fail = false;
							void invalidate();
						}}
					>
						Retry
					</button>
				);
			}
			function DataView() {
				const { data } = useLoaderState<string>();
				return <span data-testid="sync-loader-data">{data}</span>;
			}
			resetRouterState();
			window.history.pushState({}, '', '/sync-loader');
			const syncLoaderRoutes = createRouter([
				{
					path: '/sync-loader',
					element: <DataView />,
					errorElement: <ErrorView />,
					loader,
				},
			]);
			render(<Router routes={syncLoaderRoutes} />);

			const retry = await screen.findByTestId('retry-sync-loader');
			expect(loader).toHaveBeenCalledTimes(1);
			fireEvent.click(retry);

			await waitFor(() => expect(screen.getByTestId('sync-loader-data')).toHaveTextContent('loaded'));
			expect(loader).toHaveBeenCalledTimes(2);
		},
		TEST_TIMEOUT
	);
});

describe('Link component', () => {
	beforeEach(() => {
		window.history.pushState({}, '', '/');
	});

	it(
		'renders anchor with href',
		async () => {
			render(<Router routes={routes} />);
			await waitFor(
				() => {
					expect(screen.getByText(/Home/i)).toBeInTheDocument();
				},
				{ timeout: 5000 }
			);
			const link = screen.getByRole('link', { name: /to about page/i });
			expect(link).toHaveAttribute('href', '/about');
		},
		TEST_TIMEOUT
	);

	it(
		'navigates on click',
		async () => {
			render(<Router routes={routes} />);
			await waitFor(
				() => {
					expect(screen.getByText(/Home/i)).toBeInTheDocument();
				},
				{ timeout: 5000 }
			);

			const aboutLink = screen.getByText('To about page');
			aboutLink.click();

			await waitFor(
				() => {
					expect(screen.getByText(/About/i)).toBeInTheDocument();
				},
				{ timeout: 5000 }
			);
		},
		TEST_TIMEOUT
	);
});

describe('fresh cache revisit', () => {
	const sleep = (ms: number) => new Promise(resolve => setTimeout(resolve, ms));

	beforeEach(() => {
		window.history.pushState({}, '', '/');
	});

	it(
		'renders cached data instantly without flashing stale loader state',
		async () => {
			const FreshLive = () => {
				const { data } = useLoaderState<string>();
				return (
					<div>
						Live: {data.toUpperCase()}
						<Link to="/boom">
							<span>To boom</span>
						</Link>
					</div>
				);
			};
			const localRoutes = createRouter([
				{
					path: '/',
					element: (
						<div>
							<h3>Fresh Home</h3>
							<Link to="/live">
								<span>To live</span>
							</Link>
							<Link to="/boom">
								<span>To boom</span>
							</Link>
						</div>
					),
				},
				{
					path: '/live',
					element: <FreshLive />,
					loader: async () => {
						await sleep(150);
						return 'live data';
					},
					staleTime: Infinity,
				},
				{
					path: '/boom',
					element: <div>Boom</div>,
					errorElement: (
						<div>
							Boom error
							<Link to="/live">
								<span>Back to live</span>
							</Link>
						</div>
					),
					loader: async () => {
						throw new Error('boom');
					},
				},
				{ path: '*', element: <div>Not Found</div> },
			]);
			render(<Router routes={localRoutes} />);
			await waitFor(
				() => {
					expect(screen.getByText(/Fresh Home/i)).toBeInTheDocument();
				},
				{ timeout: 5000 }
			);

			screen.getByText('To live').click();
			await waitFor(
				() => {
					expect(screen.getByText(/Live: LIVE DATA/i)).toBeInTheDocument();
				},
				{ timeout: 5000 }
			);

			screen.getByText('To boom').click();
			await waitFor(
				() => {
					expect(screen.getByText(/Boom error/i)).toBeInTheDocument();
				},
				{ timeout: 5000 }
			);

			// Second visit hits the fresh cache: the route renders immediately,
			// so the loader state must already match — no flash of the error
			// page's stale { data: null } (which would crash on toUpperCase).
			screen.getByText('Back to live').click();
			await waitFor(
				() => {
					expect(screen.getByText(/Live: LIVE DATA/i)).toBeInTheDocument();
				},
				{ timeout: 5000 }
			);
		},
		TEST_TIMEOUT
	);

	it(
		'renders prefetched data on first visit without flashing empty loader state',
		async () => {
			const PrefetchLive = () => {
				const { data } = useLoaderState<string>();
				return <div>Prefetched: {data.toUpperCase()}</div>;
			};
			const prefetchRoutes = createRouter([
				{
					path: '/',
					element: (
						<div>
							<h3>Prefetch Home</h3>
							<Link to="/plive">
								<span>To live</span>
							</Link>
						</div>
					),
				},
				{
					path: '/plive',
					element: <PrefetchLive />,
					loader: async () => {
						await sleep(50);
						return 'prefetched data';
					},
				},
				{ path: '*', element: <div>Not Found</div> },
			]);
			render(<Router routes={prefetchRoutes} />);
			await waitFor(
				() => {
					expect(screen.getByText(/Prefetch Home/i)).toBeInTheDocument();
				},
				{ timeout: 5000 }
			);

			// Hover fills the cache before the click (150ms hover delay), so the
			// click lands on the fresh-cache path and renders instantly.
			fireEvent.mouseEnter(screen.getByText('To live'));
			await waitFor(
				() => {
					expect(screen.getByText(/Prefetch Home/i)).toBeInTheDocument();
				},
				{ timeout: 5000 }
			);
			await new Promise(resolve => setTimeout(resolve, 500));

			screen.getByText('To live').click();
			await waitFor(
				() => {
					expect(screen.getByText(/Prefetched: PREFETCHED DATA/i)).toBeInTheDocument();
				},
				{ timeout: 5000 }
			);
		},
		TEST_TIMEOUT
	);
});

describe('polling renders', () => {
	beforeEach(() => {
		window.history.pushState({}, '', '/');
	});

	it(
		'does not re-render route subscribers on polling ticks',
		async () => {
			// Pins reference stability of the united store: a polling tick replaces only the
			// loader slice, so route/location/status subscribers must not re-render while the
			// loader subscriber does. (Passes on the old two-store design too — this is a
			// behavior pin, not a red-phase regression test.)
			let statusRenders = 0;
			let locationRenders = 0;
			let loaderRenders = 0;
			const StatusProbe = () => {
				statusRenders += 1;
				useRouteStatus();
				return null;
			};
			const LocationProbe = () => {
				locationRenders += 1;
				useLocation();
				return null;
			};
			const LoaderProbe = () => {
				loaderRenders += 1;
				const { data } = useLoaderState<string>();
				return <div>Live: {data}</div>;
			};
			const loader = vi.fn().mockResolvedValueOnce('v1').mockResolvedValue('v2');
			const pollingRoutes = createRouter([
				{ path: '/', element: <div>Home</div> },
				{
					path: '/live',
					element: (
						<div>
							<StatusProbe />
							<LocationProbe />
							<LoaderProbe />
						</div>
					),
					loader,
					pollingInterval: 100,
				},
				{ path: '*', element: <div>Not Found</div> },
			]);
			window.history.pushState({}, '', '/live');
			render(<Router routes={pollingRoutes} />);
			await waitFor(
				() => {
					expect(screen.getByText(/Live: v1/i)).toBeInTheDocument();
				},
				{ timeout: 5000 }
			);

			statusRenders = 0;
			locationRenders = 0;
			loaderRenders = 0;
			await waitFor(
				() => {
					expect(screen.getByText(/Live: v2/i)).toBeInTheDocument();
				},
				{ timeout: 5000 }
			);
			await new Promise(resolve => setTimeout(resolve, 350));

			expect(loader.mock.calls.length).toBeGreaterThan(2);
			expect(loaderRenders).toBeGreaterThan(0);
			expect(statusRenders).toBe(0);
			expect(locationRenders).toBe(0);
		},
		TEST_TIMEOUT
	);

	it('stops polling when the router unmounts', async () => {
		const loader = vi.fn().mockResolvedValue('live data');
		const routes = createRouter([
			{
				path: '/',
				element: <div>Live</div>,
				loader,
				pollingInterval: 20,
			},
		]);
		const { unmount } = render(<Router routes={routes} />);

		await waitFor(() => expect(loader.mock.calls.length).toBeGreaterThanOrEqual(2));
		unmount();
		const callsAtUnmount = loader.mock.calls.length;

		await new Promise(resolve => setTimeout(resolve, 100));

		expect(loader.mock.calls.length).toBe(callsAtUnmount);
	});
});

describe('layout rendering', () => {
	beforeEach(() => {
		window.history.pushState({}, '', '/');
	});

	it(
		'wraps the matched element in the route layout',
		async () => {
			const Layout = ({ children }: { children: ReactNode }) => (
				<div data-testid="layout">
					<nav>Chrome</nav>
					{children}
				</div>
			);
			const localRoutes = createRouter([{ path: '/', element: <div>Layout Home</div>, layout: Layout }]);
			render(<Router routes={localRoutes} />);
			await waitFor(
				() => {
					expect(screen.getByText(/Layout Home/i)).toBeInTheDocument();
				},
				{ timeout: 5000 }
			);

			const layout = screen.getByTestId('layout');
			expect(within(layout).getByText(/Chrome/i)).toBeInTheDocument();
			expect(within(layout).getByText(/Layout Home/i)).toBeInTheDocument();
		},
		TEST_TIMEOUT
	);

	it(
		'stacks nested layouts and keeps the outer shell mounted when entering a section',
		async () => {
			let shellMounts = 0;
			const AppShell = ({ children }: { children: ReactNode }) => {
				useEffect(() => {
					shellMounts += 1;
				}, []);
				return <div data-testid="shell">{children}</div>;
			};
			const SectionLayout = ({ children }: { children: ReactNode }) => (
				<div data-testid="section">{children}</div>
			);
			const localRoutes = createRouter([
				{
					path: '/',
					element: (
						<div>
							Home
							<Link to="/settings">
								<span>To settings</span>
							</Link>
						</div>
					),
					layout: AppShell,
					children: [
						{
							path: '/settings',
							element: <div>Settings</div>,
							layout: SectionLayout,
							children: [{ path: '/profile', element: <div>Profile</div> }],
						},
					],
				},
			]);
			window.history.pushState({}, '', '/');
			render(<Router routes={localRoutes} />);
			await waitFor(
				() => {
					expect(screen.getByText(/Home/i)).toBeInTheDocument();
				},
				{ timeout: 5000 }
			);
			const mountsAtStart = shellMounts;
			expect(mountsAtStart).toBeGreaterThan(0);

			screen.getByText('To settings').click();
			await waitFor(
				() => {
					expect(screen.getByText(/Settings/i)).toBeInTheDocument();
				},
				{ timeout: 5000 }
			);

			const shell = screen.getByTestId('shell');
			expect(within(shell).getByTestId('section')).toBeInTheDocument();
			expect(within(shell).getByText(/Settings/i)).toBeInTheDocument();
			expect(shellMounts).toBe(mountsAtStart);
		},
		TEST_TIMEOUT
	);

	it(
		'inherits layout to children and keeps it mounted across child navigation',
		async () => {
			let layoutMounts = 0;
			const Layout = ({ children }: { children: ReactNode }) => {
				useEffect(() => {
					layoutMounts += 1;
				}, []);
				return <div data-testid="layout">{children}</div>;
			};
			const localRoutes = createRouter([
				{
					path: '/parent',
					element: <div>Parent</div>,
					layout: Layout,
					children: [
						{
							path: '/a',
							element: (
								<div>
									Child A
									<Link to="/parent/b">
										<span>To B</span>
									</Link>
								</div>
							),
						},
						{ path: '/b', element: <div>Child B</div> },
					],
				},
				{ path: '*', element: <div>Not Found</div> },
			]);
			window.history.pushState({}, '', '/parent/a');
			render(<Router routes={localRoutes} />);
			await waitFor(
				() => {
					expect(screen.getByText(/Child A/i)).toBeInTheDocument();
				},
				{ timeout: 5000 }
			);
			const mountsAfterInitialRender = layoutMounts;
			expect(screen.getByTestId('layout')).toBeInTheDocument();
			expect(layoutMounts).toBeGreaterThan(0);

			screen.getByText('To B').click();
			await waitFor(
				() => {
					expect(screen.getByText(/Child B/i)).toBeInTheDocument();
				},
				{ timeout: 5000 }
			);

			expect(layoutMounts).toBe(mountsAfterInitialRender);
		},
		TEST_TIMEOUT
	);

	it(
		'keeps the layout mounted across a loader navigation',
		async () => {
			const sleep = (ms: number) => new Promise(resolve => setTimeout(resolve, ms));
			let layoutMounts = 0;
			const Layout = ({ children }: { children: ReactNode }) => {
				useEffect(() => {
					layoutMounts += 1;
				}, []);
				return <div data-testid="layout">{children}</div>;
			};
			const localRoutes = createRouter([
				{
					path: '/parent',
					element: (
						<div>
							Parent
							<Link to="/parent/b">
								<span>To B</span>
							</Link>
						</div>
					),
					layout: Layout,
					children: [
						{
							path: '/b',
							element: <div>Child B</div>,
							loader: async () => {
								await sleep(200);
								return 'b';
							},
						},
					],
				},
				{ path: '*', element: <div>Not Found</div> },
			]);
			window.history.pushState({}, '', '/parent');
			render(<Router routes={localRoutes} />);
			await waitFor(
				() => {
					expect(screen.getByText(/Parent/i)).toBeInTheDocument();
				},
				{ timeout: 5000 }
			);
			const mountsBeforeNavigation = layoutMounts;
			expect(mountsBeforeNavigation).toBeGreaterThan(0);

			screen.getByText('To B').click();
			await waitFor(
				() => {
					expect(screen.getByText(/Child B/i)).toBeInTheDocument();
				},
				{ timeout: 5000 }
			);

			expect(layoutMounts).toBe(mountsBeforeNavigation);
		},
		TEST_TIMEOUT
	);
});

describe('keepPreviousData', () => {
	const buildFilterRoutes = (keepPreviousData: boolean) => {
		const resolvers: ((value: string) => void)[] = [];
		const rejections: ((error: Error) => void)[] = [];
		const loader = vi.fn((args: { searchParams: Record<string, string> }) => {
			const variant = args.searchParams.x ?? '1';
			if (variant === '3')
				return new Promise<string>((_, reject) => {
					rejections.push(reject);
				});
			if (variant === '1') return Promise.resolve(`data-1`);
			return new Promise<string>(resolve => {
				resolvers.push(resolve);
			});
		});
		const FilterView = () => {
			const { data } = useLoaderState<string>();
			const status = useRouteStatus();
			return (
				<div>
					<span data-testid="filter-status">{status}</span>
					<span data-testid="filter-data">{data}</span>
					<Link to="/filter?x=2">
						<span>To variant 2</span>
					</Link>
					<Link to="/filter?x=3">
						<span>To variant 3</span>
					</Link>
					<Link to="/other">
						<span>To other</span>
					</Link>
				</div>
			);
		};
		const routes = createRouter([
			{
				path: '/filter',
				element: <FilterView />,
				loader,
				keepPreviousData,
				loaderFallback: <div>Loading filter…</div>,
				errorElement: <div>Filter error</div>,
			},
			// A different element: pending here must never show the filter's data.
			{
				path: '/other',
				element: <div>Other page</div>,
				loader: () => new Promise<string>(() => {}),
				loaderFallback: <div>Loading other…</div>,
			},
		]);
		return { routes, loader, resolvers, rejections };
	};

	it(
		'keeps the previous loader data on screen while a new search variant loads',
		async () => {
			const { routes, resolvers } = buildFilterRoutes(true);
			window.history.pushState({}, '', '/filter?x=1');
			render(<Router routes={routes} />);
			await waitFor(
				() => {
					expect(screen.getByTestId('filter-data')).toHaveTextContent('data-1');
				},
				{ timeout: 5000 }
			);

			screen.getByText('To variant 2').click();
			// Pending is committed for the new variant while the old data stays mounted.
			await waitFor(
				() => {
					expect(screen.getByTestId('filter-status')).toHaveTextContent('pending');
				},
				{ timeout: 5000 }
			);
			expect(screen.getByTestId('filter-data')).toHaveTextContent('data-1');
			expect(screen.queryByText('Loading filter…')).not.toBeInTheDocument();

			await act(async () => {
				resolvers[0]('data-2');
			});
			await waitFor(
				() => {
					expect(screen.getByTestId('filter-data')).toHaveTextContent('data-2');
				},
				{ timeout: 5000 }
			);
			expect(screen.getByTestId('filter-status')).toHaveTextContent('active');
		},
		TEST_TIMEOUT
	);

	it(
		'shows the fallback during pending without the flag',
		async () => {
			const { routes, resolvers } = buildFilterRoutes(false);
			window.history.pushState({}, '', '/filter?x=1');
			render(<Router routes={routes} />);
			await waitFor(
				() => {
					expect(screen.getByTestId('filter-data')).toHaveTextContent('data-1');
				},
				{ timeout: 5000 }
			);

			screen.getByText('To variant 2').click();
			await waitFor(
				() => {
					expect(screen.getByText('Loading filter…')).toBeInTheDocument();
				},
				{ timeout: 5000 }
			);
			expect(screen.queryByTestId('filter-data')).not.toBeInTheDocument();

			await act(async () => {
				resolvers[0]('data-2');
			});
			await waitFor(
				() => {
					expect(screen.getByTestId('filter-data')).toHaveTextContent('data-2');
				},
				{ timeout: 5000 }
			);
		},
		TEST_TIMEOUT
	);

	it(
		'shows the fallback when pending targets a different element',
		async () => {
			const { routes } = buildFilterRoutes(true);
			window.history.pushState({}, '', '/filter?x=1');
			render(<Router routes={routes} />);
			await waitFor(
				() => {
					expect(screen.getByTestId('filter-data')).toHaveTextContent('data-1');
				},
				{ timeout: 5000 }
			);

			screen.getByText('To other').click();
			await waitFor(
				() => {
					expect(screen.getByText('Loading other…')).toBeInTheDocument();
				},
				{ timeout: 5000 }
			);
			expect(screen.queryByTestId('filter-data')).not.toBeInTheDocument();
		},
		TEST_TIMEOUT
	);

	it(
		'replaces kept data with the error element when the pending loader fails',
		async () => {
			const { routes, rejections } = buildFilterRoutes(true);
			window.history.pushState({}, '', '/filter?x=1');
			render(<Router routes={routes} />);
			await waitFor(
				() => {
					expect(screen.getByTestId('filter-data')).toHaveTextContent('data-1');
				},
				{ timeout: 5000 }
			);

			screen.getByText('To variant 3').click();
			await waitFor(
				() => {
					expect(screen.getByTestId('filter-status')).toHaveTextContent('pending');
				},
				{ timeout: 5000 }
			);
			expect(screen.getByTestId('filter-data')).toHaveTextContent('data-1');

			await act(async () => {
				rejections[0](new Error('boom'));
			});
			await waitFor(
				() => {
					expect(screen.getByText('Filter error')).toBeInTheDocument();
				},
				{ timeout: 5000 }
			);
			expect(screen.queryByTestId('filter-data')).not.toBeInTheDocument();
		},
		TEST_TIMEOUT
	);
});
