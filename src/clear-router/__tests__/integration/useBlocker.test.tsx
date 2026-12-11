import { describe, it, expect, beforeEach } from 'vitest';
import { useState } from 'react';
import { render, screen, waitFor, fireEvent } from '@testing-library/react';
import { Router, Link, createRouter, useBlocker, resetRouterState } from '../../index';

const TEST_TIMEOUT = 10000;

// Never arms itself; only observes the aggregate blocker state.
const StateProbe = () => {
	const { state } = useBlocker(() => false);
	return <span data-testid="blocker-state">{state}</span>;
};

const AlwaysBlocker = () => {
	useBlocker(() => true);
	return <div data-testid="always-blocker">armed</div>;
};

const UnmountPage = () => {
	const [show, setShow] = useState(false);
	return (
		<div>
			<StateProbe />
			<button data-testid="mount-blocker" onClick={() => setShow(true)}>
				mount
			</button>
			<button data-testid="unmount-blocker" onClick={() => setShow(false)}>
				unmount
			</button>
			{show && <AlwaysBlocker />}
			<Link to="/other" data-testid="to-other">
				Other
			</Link>
		</div>
	);
};

const unmountRoutes = () =>
	createRouter([
		{ path: '/', element: <UnmountPage /> },
		{ path: '/other', element: <div>Other page</div> },
	]);

describe('useBlocker', () => {
	beforeEach(() => {
		resetRouterState();
		window.history.pushState({}, '', '/');
	});

	it(
		'unmounting an armed blocker releases the block',
		async () => {
			render(<Router routes={unmountRoutes()} />);

			await waitFor(() => expect(screen.getByTestId('blocker-state')).toHaveTextContent('unblocked'));

			fireEvent.click(screen.getByTestId('mount-blocker'));
			await waitFor(() => expect(screen.getByTestId('always-blocker')).toBeInTheDocument());
			await waitFor(() => expect(screen.getByTestId('blocker-state')).toHaveTextContent('charged'));

			fireEvent.click(screen.getByTestId('unmount-blocker'));
			await waitFor(() => expect(screen.queryByTestId('always-blocker')).not.toBeInTheDocument());
			await waitFor(() => expect(screen.getByTestId('blocker-state')).toHaveTextContent('unblocked'), {
				timeout: 5000,
			});

			fireEvent.click(screen.getByTestId('to-other'));
			await waitFor(() => expect(screen.getByText('Other page')).toBeInTheDocument());
		},
		TEST_TIMEOUT
	);

	it(
		'unmounting the blocker while blocked releases the pending navigation block',
		async () => {
			render(<Router routes={unmountRoutes()} />);

			await waitFor(() => expect(screen.getByTestId('blocker-state')).toHaveTextContent('unblocked'));

			fireEvent.click(screen.getByTestId('mount-blocker'));
			await waitFor(() => expect(screen.getByTestId('blocker-state')).toHaveTextContent('charged'));

			fireEvent.click(screen.getByTestId('to-other'));
			await waitFor(() => expect(screen.getByTestId('blocker-state')).toHaveTextContent('blocked'));

			fireEvent.click(screen.getByTestId('unmount-blocker'));
			await waitFor(() => expect(screen.getByTestId('blocker-state')).toHaveTextContent('unblocked'), {
				timeout: 5000,
			});

			fireEvent.click(screen.getByTestId('to-other'));
			await waitFor(() => expect(screen.getByText('Other page')).toBeInTheDocument());
		},
		TEST_TIMEOUT
	);
});
