import { describe, it, expect, beforeEach, vi } from 'vitest';
import { render, screen, waitFor, fireEvent } from '@testing-library/react';
import { Router, Link, createRouter, useLoaderState, useRouterContext, useRouteStatus, useInvalidate, resetRouterState } from '../../index';

const UsersView = () => {
	const { data } = useLoaderState<string>();
	return <div>{data}</div>;
};

describe('resetRouterState', () => {
	beforeEach(() => {
		// Documented usage: pristine router before history setup — the singleton
		// otherwise leaks the previous test's cache and active route.
		resetRouterState();
		window.history.pushState({}, '', '/');
	});

	it('clears the loader cache so the next visit refetches', async () => {
		const loader = vi.fn().mockResolvedValue('users data');
		const routes = createRouter([
			{ path: '/', element: <div>Home</div> },
			{ path: '/users', element: <UsersView />, loader, staleTime: Infinity },
		]);
		render(
			<div>
				<Link to="/users" data-testid="to-users">
					Users
				</Link>
				<Link to="/" data-testid="to-home">
					Home
				</Link>
				<Router routes={routes} />
			</div>
		);

		await waitFor(() => expect(screen.getByText('Home')).toBeInTheDocument());
		fireEvent.click(screen.getByTestId('to-users'));
		await waitFor(() => expect(screen.getByText('users data')).toBeInTheDocument());
		expect(loader).toHaveBeenCalledTimes(1);

		// Fresh cache serves the revisit without a loader call.
		fireEvent.click(screen.getByTestId('to-home'));
		await waitFor(() => expect(screen.getByText('Home')).toBeInTheDocument());
		fireEvent.click(screen.getByTestId('to-users'));
		await waitFor(() => expect(screen.getByText('users data')).toBeInTheDocument());
		expect(loader).toHaveBeenCalledTimes(1);

		resetRouterState();

		// The cache is gone: staleTime: Infinity no longer protects the entry.
		fireEvent.click(screen.getByTestId('to-home'));
		await waitFor(() => expect(screen.getByText('Home')).toBeInTheDocument());
		fireEvent.click(screen.getByTestId('to-users'));
		await waitFor(() => expect(screen.getByText('users data')).toBeInTheDocument());
		expect(loader).toHaveBeenCalledTimes(2);
	});

	it('resets the router context', async () => {
		const ContextView = () => {
			const { context, setContext } = useRouterContext();
			return (
				<div>
					<span data-testid="context">{JSON.stringify(context)}</span>
					<button data-testid="set" onClick={() => setContext({ user: 'anna' })}>
						set
					</button>
				</div>
			);
		};
		render(
			<div>
				<Link to="/" data-testid="relink">
					Home
				</Link>
				<Router routes={createRouter([{ path: '/', element: <ContextView /> }])} />
			</div>
		);
		await waitFor(() => expect(screen.getByTestId('set')).toBeInTheDocument());

		fireEvent.click(screen.getByTestId('set'));
		await waitFor(() => expect(screen.getByTestId('context')).toHaveTextContent('{"user":"anna"}'));

		// The reset tears the active route down; navigate back to observe the
		// emptied context through the rendered view.
		resetRouterState();
		fireEvent.click(screen.getByTestId('relink'));

		await waitFor(() => expect(screen.getByTestId('context')).toHaveTextContent('{}'));
	});

	it('restores the Router context prop after reset and drops runtime mutations', async () => {
		const queryClient = { name: 'query-client' };
		const seenContexts: Array<Record<string, unknown>> = [];
		const loader = vi.fn(async ({ context }: { context: Record<string, unknown> }) => {
			seenContexts.push({ ...context });
			if (!context.queryClient) throw new Error('router context has no queryClient');
			return 'context ok';
		});
		const ContextView = () => {
			const { data } = useLoaderState<string>();
			const { context, setContext } = useRouterContext();
			return (
				<div>
					<span data-testid="data">{data}</span>
					<span data-testid="context-keys">{Object.keys(context).sort().join(',')}</span>
					<button
						data-testid="set-transient"
						onClick={() => setContext(prev => ({ ...prev, transient: 'x' }))}
					>
						Set transient
					</button>
				</div>
			);
		};
		const routes = createRouter([
			{
				path: '/ctx',
				element: <ContextView />,
				errorElement: <div data-testid="context-error">Context error</div>,
				loader,
			},
		]);
		window.history.pushState({}, '', '/ctx');
		render(
			<div>
				<Link to="/ctx" data-testid="relink">
					Ctx
				</Link>
				<Router routes={routes} context={{ queryClient }} />
			</div>
		);
		await waitFor(() => expect(screen.getByTestId('data')).toHaveTextContent('context ok'));
		expect(screen.getByTestId('context-keys')).toHaveTextContent('queryClient');
		expect(loader).toHaveBeenCalledTimes(1);
		expect(seenContexts[0]).toEqual({ queryClient });

		fireEvent.click(screen.getByTestId('set-transient'));
		await waitFor(() => expect(screen.getByTestId('context-keys')).toHaveTextContent('queryClient,transient'));

		resetRouterState();
		fireEvent.click(screen.getByTestId('relink'));
		await waitFor(() => expect(loader).toHaveBeenCalledTimes(2));
		await waitFor(() => expect(screen.getByTestId('data')).toHaveTextContent('context ok'));

		expect(seenContexts[1]).toEqual({ queryClient });
	});

	it('uses the latest context prop as the reset baseline', async () => {
		const ValueView = () => {
			const { data } = useLoaderState<string>();
			return <span data-testid="version">{data}</span>;
		};
		const routes = createRouter([
			{
				path: '/ctx',
				element: <ValueView />,
				loader: async ({ context }: { context: Record<string, unknown> }) => JSON.stringify(context.version),
			},
		]);
		function Harness({ version }: { version: number }) {
			return (
				<div>
					<Link to="/ctx" data-testid="relink">
						Ctx
					</Link>
					<Router routes={routes} context={{ version }} />
				</div>
			);
		}
		window.history.pushState({}, '', '/ctx');
		const view = render(<Harness version={1} />);
		await waitFor(() => expect(screen.getByTestId('version')).toHaveTextContent('1'));

		view.rerender(<Harness version={2} />);
		resetRouterState();
		fireEvent.click(screen.getByTestId('relink'));

		await waitFor(() => expect(screen.getByTestId('version')).toHaveTextContent('2'));
	});

	it('stops polling instead of refilling the cleared cache', async () => {
		const loader = vi.fn().mockResolvedValue('live data');
		const LiveView = () => {
			const { data } = useLoaderState<string>();
			return <div>{data}</div>;
		};
		const routes = createRouter([{ path: '/', element: <LiveView />, loader, pollingInterval: 20 }]);
		render(<Router routes={routes} />);

		await waitFor(() => expect(screen.getByText('live data')).toBeInTheDocument());

		resetRouterState();
		const callsAtReset = loader.mock.calls.length;

		// An interval that survived the reset would keep calling the loader and
		// repopulate the cleared cache; allow one tick already in flight.
		await new Promise(resolve => setTimeout(resolve, 150));
		expect(loader.mock.calls.length).toBeLessThanOrEqual(callsAtReset + 1);
	});

	it('does not let a navigation started before the reset commit after it', async () => {
		const StatusProbe = () => <div data-testid="status">{useRouteStatus()}</div>;
		let resolveLoader!: (value: string) => void;
		const loader = vi.fn(
			() =>
				new Promise<string>(resolve => {
					resolveLoader = resolve;
				})
		);
		const routes = createRouter([{ path: '/users', element: <UsersView />, loader }]);
		window.history.pushState({}, '', '/users');
		render(
			<div>
				<Router routes={routes} />
				<StatusProbe />
			</div>
		);

		await waitFor(() => expect(loader).toHaveBeenCalledTimes(1));

		resetRouterState();
		await waitFor(() => expect(screen.getByTestId('status')).toHaveTextContent('idle'));

		resolveLoader('late data');
		await new Promise(resolve => setTimeout(resolve, 50));

		expect(screen.getByTestId('status')).toHaveTextContent('idle');
		expect(screen.queryByText('late data')).not.toBeInTheDocument();
	});

	it('aborts the signal of an in-flight invalidate loader on reset', async () => {
		// Flights map is cleared by cancelFlights() itself: reset must not
		// clear it first, or the controllers are gone before they can abort
		// and the abandoned loader keeps running (its late result is discarded
		// by the generation guard, but the work itself must stop).
		let invalidateSignal: AbortSignal | undefined;
		let releaseLoader!: (value: string) => void;
		let call = 0;
		const loader = vi.fn(
			({ signal }: { signal: AbortSignal }) => {
				call += 1;
				if (call === 1) return Promise.resolve('first data');
				invalidateSignal = signal;
				return new Promise<string>(resolve => (releaseLoader = resolve));
			}
		);
		const RefreshButton = () => {
			const invalidate = useInvalidate();
			return (
				<button data-testid="refresh" onClick={() => void invalidate()}>
					Refresh
				</button>
			);
		};
		const routes = createRouter([
			{ path: '/', element: <div>Home</div> },
			{
				path: '/users',
				element: (
					<div>
						<UsersView />
						<RefreshButton />
					</div>
				),
				loader,
			},
		]);
		render(
			<div>
				<Link to="/users" data-testid="to-users">
					Users
				</Link>
				<Router routes={routes} />
			</div>
		);

		fireEvent.click(await screen.findByTestId('to-users'));
		await waitFor(() => expect(screen.getByText('first data')).toBeInTheDocument());

		fireEvent.click(screen.getByTestId('refresh'));
		await waitFor(() => expect(invalidateSignal).toBeDefined());
		expect(invalidateSignal!.aborted).toBe(false);

		resetRouterState();

		expect(invalidateSignal!.aborted).toBe(true);
		releaseLoader('late data');
	});

	it('returns the route status to idle', async () => {
		const StatusProbe = () => <div data-testid="status">{useRouteStatus()}</div>;
		const loader = vi.fn().mockResolvedValue('users data');
		const routes = createRouter([
			{ path: '/', element: <div>Home</div> },
			{ path: '/users', element: <UsersView />, loader },
		]);
		render(
			<div>
				<Link to="/users" data-testid="to-users">
					Users
				</Link>
				<Router routes={routes} />
				<StatusProbe />
			</div>
		);

		fireEvent.click(screen.getByTestId('to-users'));
		await waitFor(() => expect(screen.getByText('users data')).toBeInTheDocument());
		expect(screen.getByTestId('status')).toHaveTextContent('active');

		resetRouterState();

		await waitFor(() => expect(screen.getByTestId('status')).toHaveTextContent('idle'));
	});
});
