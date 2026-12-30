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

const BlockerA = ({ dirty }: { dirty: boolean }) => {
	const { state, process, reset } = useBlocker(() => dirty);
	return (
		<>
			<span data-testid="a-state">{state}</span>
			<button data-testid="a-process" onClick={process}>
				Process A
			</button>
			<button data-testid="a-reset" onClick={reset}>
				Reset A
			</button>
		</>
	);
};

const BlockerB = ({ dirty }: { dirty: boolean }) => {
	const { state, process, reset } = useBlocker(() => dirty);
	return (
		<>
			<span data-testid="b-state">{state}</span>
			<button data-testid="b-process" onClick={process}>
				Process B
			</button>
			<button data-testid="b-reset" onClick={reset}>
				Reset B
			</button>
		</>
	);
};

const ReplaceBlockerPage = () => {
	const { state, process } = useBlocker(() => true);
	return (
		<>
			<span data-testid="replace-state">{state}</span>
			<Link to="/other" replace data-testid="replace-link">
				Other
			</Link>
			<button data-testid="replace-process" onClick={process}>
				Process
			</button>
		</>
	);
};

const replaceRoutes = () =>
	createRouter([
		{ path: '/', element: <ReplaceBlockerPage /> },
		{ path: '/other', element: <div>Other page</div> },
	]);

let releaseSlowGuard: (() => void) | null = null;

const SlowGuardPage = () => {
	const { state, process, reset } = useBlocker(() => true);
	return (
		<div>
			<span data-testid="slow-state">{state}</span>
			<Link to="/a" data-testid="slow-to-a">
				To A
			</Link>
			<Link to="/b" data-testid="slow-to-b">
				To B
			</Link>
			<button data-testid="slow-process" onClick={process}>
				Process
			</button>
			<button data-testid="slow-reset" onClick={reset}>
				Reset
			</button>
		</div>
	);
};

const slowGuardRoutes = () =>
	createRouter([
		{ path: '/', element: <SlowGuardPage /> },
		{
			path: '/a',
			element: <div>A page</div>,
			beforeLoad: () => new Promise<void>(resolve => (releaseSlowGuard = resolve)),
		},
		{ path: '/b', element: <div>B page</div> },
	]);

const replaceRedirectRoutes = () =>
	createRouter([
		{ path: '/', element: <ReplaceBlockerPage /> },
		{
			path: '/other',
			element: <div>Other page</div>,
			beforeLoad: ({ redirect }) => redirect('/login'),
		},
		{ path: '/login', element: <div>Login page</div> },
	]);

const MultiBlockerPage = () => {
	const [showA, setShowA] = useState(true);
	const [showB, setShowB] = useState(true);
	const [aDirty, setADirty] = useState(true);
	const [bDirty, setBDirty] = useState(true);

	return (
		<div>
			{showA && <BlockerA dirty={aDirty} />}
			{showB && <BlockerB dirty={bDirty} />}
			<button data-testid="unmount-a" onClick={() => setShowA(false)}>
				Unmount A
			</button>
			<button data-testid="unmount-b" onClick={() => setShowB(false)}>
				Unmount B
			</button>
			<button data-testid="make-a-clean" onClick={() => setADirty(false)}>
				Clean A
			</button>
			<button data-testid="make-b-clean" onClick={() => setBDirty(false)}>
				Clean B
			</button>
			<Link to="/other" data-testid="multi-to-other">
				Other
			</Link>
		</div>
	);
};

const multiBlockerRoutes = () =>
	createRouter([
		{ path: '/', element: <MultiBlockerPage /> },
		{ path: '/other', element: <div>Other page</div> },
	]);

const DestinationBlockerPage = () => {
	const { state, process, reset } = useBlocker(({ nextLocation }) => nextLocation?.pathname === '/checkout');
	return (
		<div>
			<span data-testid="dest-state">{state}</span>
			<Link to="/checkout" data-testid="to-checkout">
				Checkout
			</Link>
			<Link to="/other" data-testid="dest-to-other">
				Other
			</Link>
			<button data-testid="dest-process" onClick={process}>
				Process
			</button>
			<button data-testid="dest-reset" onClick={reset}>
				Reset
			</button>
		</div>
	);
};

const destinationRoutes = () =>
	createRouter([
		{ path: '/', element: <DestinationBlockerPage /> },
		{ path: '/checkout', element: <div>Checkout page</div> },
		{ path: '/other', element: <div>Other page</div> },
	]);

const SafeBlockerPage = () => {
	const [dirty, setDirty] = useState(false);
	const { state, process, reset } = useBlocker(
		({ nextLocation }) => dirty && nextLocation?.pathname !== '/safe'
	);
	return (
		<div>
			<span data-testid="safe-state">{state}</span>
			<input data-testid="safe-input" value={dirty ? 'x' : ''} onChange={e => setDirty(e.target.value.length > 0)} />
			<Link to="/safe" data-testid="to-safe">
				Safe
			</Link>
			<Link to="/other" data-testid="safe-to-other">
				Other
			</Link>
			<button data-testid="safe-process" onClick={process}>
				Process
			</button>
			<button data-testid="safe-reset" onClick={reset}>
				Reset
			</button>
		</div>
	);
};

const safeRoutes = () =>
	createRouter([
		{ path: '/', element: <SafeBlockerPage /> },
		{ path: '/safe', element: <div>Safe page</div> },
		{ path: '/other', element: <div>Other page</div> },
	]);

const BrowserBackFormPage = () => {
	const { state, process, reset } = useBlocker(() => true);
	return (
		<div>
			<span data-testid="bb-state">{state}</span>
			<button data-testid="bb-process" onClick={process}>
				Process
			</button>
			<button data-testid="bb-reset" onClick={reset}>
				Reset
			</button>
		</div>
	);
};

const browserBackRoutes = () =>
	createRouter([
		{
			path: '/',
			element: (
				<div>
					HomePage
					<Link to="/form" data-testid="bb-to-form">
						To form
					</Link>
				</div>
			),
		},
		{ path: '/form', element: <BrowserBackFormPage /> },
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

	it(
		'keeps a later armed blocker charged when an earlier blocker unmounts',
		async () => {
			render(<Router routes={multiBlockerRoutes()} />);
			await waitFor(() => expect(screen.getByTestId('b-state')).toHaveTextContent('charged'));

			fireEvent.click(screen.getByTestId('unmount-a'));
			await waitFor(() => expect(screen.queryByTestId('a-state')).not.toBeInTheDocument());
			expect(screen.getByTestId('b-state')).toHaveTextContent('charged');

			fireEvent.click(screen.getByTestId('multi-to-other'));
			await waitFor(() => expect(screen.getByTestId('b-state')).toHaveTextContent('blocked'));
			expect(screen.queryByText('Other page')).not.toBeInTheDocument();
		},
		TEST_TIMEOUT
	);

	it(
		'ignores a lower blocker becoming clean while the last-mounted blocker stays armed',
		async () => {
			render(<Router routes={multiBlockerRoutes()} />);
			await waitFor(() => expect(screen.getByTestId('b-state')).toHaveTextContent('charged'));

			fireEvent.click(screen.getByTestId('make-a-clean'));
			expect(screen.getByTestId('b-state')).toHaveTextContent('charged');

			fireEvent.click(screen.getByTestId('multi-to-other'));
			await waitFor(() => expect(screen.getByTestId('b-state')).toHaveTextContent('blocked'));
			expect(screen.queryByText('Other page')).not.toBeInTheDocument();
		},
		TEST_TIMEOUT
	);

	it(
		'falls back to an earlier armed blocker when the last-mounted blocker unmounts',
		async () => {
			render(<Router routes={multiBlockerRoutes()} />);
			await waitFor(() => expect(screen.getByTestId('b-state')).toHaveTextContent('charged'));

			fireEvent.click(screen.getByTestId('unmount-b'));
			await waitFor(() => expect(screen.queryByTestId('b-state')).not.toBeInTheDocument());
			await waitFor(() => expect(screen.getByTestId('a-state')).toHaveTextContent('charged'));

			fireEvent.click(screen.getByTestId('multi-to-other'));
			await waitFor(() => expect(screen.getByTestId('a-state')).toHaveTextContent('blocked'));
			expect(screen.queryByText('Other page')).not.toBeInTheDocument();
		},
		TEST_TIMEOUT
	);

	it(
		'keeps a blocked target when a lower blocker unmounts',
		async () => {
			render(<Router routes={multiBlockerRoutes()} />);
			await waitFor(() => expect(screen.getByTestId('b-state')).toHaveTextContent('charged'));

			fireEvent.click(screen.getByTestId('multi-to-other'));
			await waitFor(() => expect(screen.getByTestId('b-state')).toHaveTextContent('blocked'));

			fireEvent.click(screen.getByTestId('unmount-a'));
			await waitFor(() => expect(screen.queryByTestId('a-state')).not.toBeInTheDocument());
			expect(screen.getByTestId('b-state')).toHaveTextContent('blocked');

			fireEvent.click(screen.getByTestId('b-process'));
			await waitFor(() => expect(screen.getByText('Other page')).toBeInTheDocument());
		},
		TEST_TIMEOUT
	);

	it(
		'ignores process and reset on a lower blocker',
		async () => {
			render(<Router routes={multiBlockerRoutes()} />);
			await waitFor(() => expect(screen.getByTestId('b-state')).toHaveTextContent('charged'));

			fireEvent.click(screen.getByTestId('multi-to-other'));
			await waitFor(() => expect(screen.getByTestId('b-state')).toHaveTextContent('blocked'));

			fireEvent.click(screen.getByTestId('a-process'));
			await waitFor(() => expect(screen.getByTestId('b-state')).toHaveTextContent('blocked'));
			expect(screen.queryByText('Other page')).not.toBeInTheDocument();

			fireEvent.click(screen.getByTestId('a-reset'));
			expect(screen.getByTestId('b-state')).toHaveTextContent('blocked');
			expect(screen.queryByText('Other page')).not.toBeInTheDocument();

			fireEvent.click(screen.getByTestId('b-process'));
			await waitFor(() => expect(screen.getByText('Other page')).toBeInTheDocument());
		},
		TEST_TIMEOUT
	);

	it(
		'keeps replace semantics after a blocked navigation is processed',
		async () => {
			render(<Router routes={replaceRoutes()} />);
			await waitFor(() => expect(screen.getByTestId('replace-state')).toHaveTextContent('charged'));
			const lengthBefore = window.history.length;

			fireEvent.click(screen.getByTestId('replace-link'));
			await waitFor(() => expect(screen.getByTestId('replace-state')).toHaveTextContent('blocked'));
			expect(window.history.length).toBe(lengthBefore);

			fireEvent.click(screen.getByTestId('replace-process'));
			await waitFor(() => expect(screen.getByText('Other page')).toBeInTheDocument());

			expect(window.location.pathname).toBe('/other');
			expect(window.history.length).toBe(lengthBefore);
		},
		TEST_TIMEOUT
	);

	it(
		'keeps replace semantics when the processed navigation redirects in beforeLoad',
		async () => {
			render(<Router routes={replaceRedirectRoutes()} />);
			await waitFor(() => expect(screen.getByTestId('replace-state')).toHaveTextContent('charged'));
			const lengthBefore = window.history.length;

			fireEvent.click(screen.getByTestId('replace-link'));
			await waitFor(() => expect(screen.getByTestId('replace-state')).toHaveTextContent('blocked'));

			fireEvent.click(screen.getByTestId('replace-process'));
			await waitFor(() => expect(screen.getByText('Login page')).toBeInTheDocument());

			expect(window.location.pathname).toBe('/login');
			expect(window.history.length).toBe(lengthBefore);
		},
		TEST_TIMEOUT
	);

	it(
		'blocks by destination only when the target matches',
		async () => {
			render(<Router routes={destinationRoutes()} />);
			await waitFor(() => expect(screen.getByTestId('dest-state')).toHaveTextContent('unblocked'));

			// A non-matching target is not intercepted.
			fireEvent.click(screen.getByTestId('dest-to-other'));
			await waitFor(() => expect(screen.getByText('Other page')).toBeInTheDocument());
		},
		TEST_TIMEOUT
	);

	it(
		'intercepts navigation to the blocked destination and process() completes it',
		async () => {
			render(<Router routes={destinationRoutes()} />);
			await waitFor(() => expect(screen.getByTestId('dest-state')).toHaveTextContent('unblocked'));

			fireEvent.click(screen.getByTestId('to-checkout'));
			await waitFor(() => expect(screen.getByTestId('dest-state')).toHaveTextContent('blocked'));
			expect(screen.queryByText('Checkout page')).not.toBeInTheDocument();
			expect(window.location.pathname).toBe('/');

			fireEvent.click(screen.getByTestId('dest-process'));
			await waitFor(() => expect(screen.getByText('Checkout page')).toBeInTheDocument());
			expect(window.location.pathname).toBe('/checkout');
		},
		TEST_TIMEOUT
	);

	it(
		'lets an allowed destination through a dirty blocker without a spurious block',
		async () => {
			render(<Router routes={safeRoutes()} />);
			await waitFor(() => expect(screen.getByTestId('safe-state')).toHaveTextContent('unblocked'));

			fireEvent.change(screen.getByTestId('safe-input'), { target: { value: 'x' } });
			await waitFor(() => expect(screen.getByTestId('safe-state')).toHaveTextContent('charged'));

			fireEvent.click(screen.getByTestId('to-safe'));
			await waitFor(() => expect(screen.getByText('Safe page')).toBeInTheDocument());
			expect(window.location.pathname).toBe('/safe');
		},
		TEST_TIMEOUT
	);

	it(
		'still blocks other destinations from a dirty blocker with an allowed escape',
		async () => {
			render(<Router routes={safeRoutes()} />);
			await waitFor(() => expect(screen.getByTestId('safe-state')).toHaveTextContent('unblocked'));

			fireEvent.change(screen.getByTestId('safe-input'), { target: { value: 'x' } });
			await waitFor(() => expect(screen.getByTestId('safe-state')).toHaveTextContent('charged'));

			fireEvent.click(screen.getByTestId('safe-to-other'));
			await waitFor(() => expect(screen.getByTestId('safe-state')).toHaveTextContent('blocked'));
			expect(screen.queryByText('Other page')).not.toBeInTheDocument();

			fireEvent.click(screen.getByTestId('safe-process'));
			await waitFor(() => expect(screen.getByText('Other page')).toBeInTheDocument());
		},
		TEST_TIMEOUT
	);

	it(
		'does not let a second navigation ride a pending confirmed-navigation bypass',
		async () => {
			releaseSlowGuard = null;
			render(<Router routes={slowGuardRoutes()} />);
			await waitFor(() => expect(screen.getByTestId('slow-state')).toHaveTextContent('charged'));

			fireEvent.click(screen.getByTestId('slow-to-a'));
			await waitFor(() => expect(screen.getByTestId('slow-state')).toHaveTextContent('blocked'));

			// Confirm: the /a navigation starts and suspends in its guard.
			fireEvent.click(screen.getByTestId('slow-process'));
			await waitFor(() => expect(releaseSlowGuard).not.toBeNull());

			// A different attempt while the confirmed flight is pending must be
			// blocked again — the bypass covers only the confirmed chain.
			fireEvent.click(screen.getByTestId('slow-to-b'));
			await waitFor(() => expect(screen.getByTestId('slow-state')).toHaveTextContent('blocked'));
			expect(screen.queryByText('B page')).not.toBeInTheDocument();

			// And confirming the second block completes it.
			fireEvent.click(screen.getByTestId('slow-process'));
			await screen.findByText('B page');
		},
		TEST_TIMEOUT
	);

	it(
		'replays a confirmed browser Back instead of pushing a new entry',
		async () => {
			render(<Router routes={browserBackRoutes()} />);
			await screen.findByText('HomePage');

			fireEvent.click(screen.getByTestId('bb-to-form'));
			await waitFor(() => expect(screen.getByTestId('bb-state')).toHaveTextContent('charged'));
			const lengthAtForm = window.history.length;

			window.history.back();
			await waitFor(() => expect(screen.getByTestId('bb-state')).toHaveTextContent('blocked'));
			await waitFor(() => expect(window.location.pathname).toBe('/form'));

			fireEvent.click(screen.getByTestId('bb-process'));
			await screen.findByText('HomePage');
			expect(window.location.pathname).toBe('/');
			expect(window.history.length).toBe(lengthAtForm);
		},
		TEST_TIMEOUT
	);
});
