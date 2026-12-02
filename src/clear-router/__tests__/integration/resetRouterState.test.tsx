import { describe, it, expect, beforeEach, vi } from 'vitest';
import { render, screen, waitFor, fireEvent } from '@testing-library/react';
import { Router, Link, createRouter, useLoaderState, useRouterContext, useRouteStatus, resetRouterState } from '../..';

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
