import { useState } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { browserHistory, createMemoryHistory, createRouter, Link, Router, useBlocker } from '../../index';
import { setupTestRouter, snapshot } from '../../testing';
import { router } from '../../instance';

const routes = () =>
	createRouter([
		{
			path: '/',
			element: (
				<div>
					<h1>Memory Home</h1>
					<Link to="/about">To about</Link> <Link to="/form">To form</Link>
				</div>
			),
		},
		{ path: '/about', element: <div>Memory About</div> },
	]);

function FormPage() {
	const [value, setValue] = useState('');
	const { state, process, reset } = useBlocker(() => value.length > 0);
	return (
		<div>
			<h1>Memory Form</h1>
			<input data-testid="memory-form-input" value={value} onChange={e => setValue(e.target.value)} />
			<Link to="/other">To other</Link>
			{state === 'blocked' && (
				<div role="alertdialog">
					<button onClick={process}>Confirm</button>
					<button onClick={reset}>Cancel</button>
				</div>
			)}
		</div>
	);
}

const blockerRoutes = () =>
	createRouter([
		{
			path: '/',
			element: (
				<div>
					<h1>Memory Home</h1>
					<Link to="/form">To form</Link>
				</div>
			),
		},
		{ path: '/form', element: <FormPage /> },
		{ path: '/other', element: <div>Memory Other</div> },
	]);

function RepeatedFormPage() {
	const [value, setValue] = useState('');
	const { state, process, reset } = useBlocker(() => value.length > 0);
	return (
		<div>
			<h1>Repeated Form</h1>
			<input data-testid="repeated-form-input" value={value} onChange={e => setValue(e.target.value)} />
			<Link to="/a">To a</Link>
			{state === 'blocked' && (
				<div role="alertdialog">
					<button onClick={process}>Confirm</button>
					<button onClick={reset}>Cancel</button>
				</div>
			)}
		</div>
	);
}

const repeatedRoutes = () =>
	createRouter([
		{
			path: '/a',
			element: (
				<div>
					<h1>Page A</h1>
					<Link to="/form">To form</Link>
				</div>
			),
		},
		{ path: '/form', element: <RepeatedFormPage /> },
	]);

describe('non-ASCII paths', () => {
	it('seeds a non-ASCII initial URL as a single encoded entry', async () => {
		// Regression (4.0.3): the router stores paths percent-encoded, but the
		// initial memory entry stayed raw — the first render navigated to the
		// encoded spelling and pushed a duplicate entry.
		const path = '/\u0441\u0447\u0435\u0442\u0430';
		const memory = createMemoryHistory(path);
		render(<Router routes={createRouter([{ path, element: <div>Invoices</div> }])} history={memory} />);
		await screen.findByText('Invoices');

		expect(memory.entries()).toHaveLength(1);
		expect(memory.location().pathname).toBe(encodeURI(path));
	});

	it('waitForLocation matches a raw non-ASCII target on a memory history', async () => {
		const path = '/\u0441\u0447\u0435\u0442\u0430';
		const memory = createMemoryHistory(path);
		const handle = setupTestRouter({
			routes: createRouter([{ path, element: <div>Invoices</div> }]),
			history: memory,
		});
		try {
			await handle.navigate(path);
			await handle.waitForLocation(path);
			expect(snapshot().location.pathname).toBe(encodeURI(path));
		} finally {
			handle.dispose();
		}
	});
});

describe('native browser fragments', () => {
	it('preserves the fragment on initial commit', async () => {
		window.history.pushState(null, '', '/docs?q=1#install');
		render(<Router routes={createRouter([{ path: '/docs', element: <div>Docs</div> }])} />);
		await screen.findByText('Docs');
		expect(window.location.hash).toBe('#install');
	});

	it('leaves anchor changes to the browser but processes same-path state traversal', async () => {
		const beforeLoad = vi.fn();
		window.history.pushState(null, '', '/guide');
		render(<Router routes={createRouter([{ path: '/guide', element: <div>Guide</div>, beforeLoad }])} />);
		await screen.findByText('Guide');
		beforeLoad.mockClear();
		const land = (state: unknown, url: string) =>
			act(async () => {
				window.history.pushState(state, '', url);
				window.dispatchEvent(new PopStateEvent('popstate', { state }));
			});

		await land(null, '/guide#example');
		expect(beforeLoad).not.toHaveBeenCalled();
		expect(window.location.hash).toBe('#example');
		await land({ page: 2 }, '/guide#another');
		expect(beforeLoad).toHaveBeenCalledOnce();
		expect(window.history.state).toEqual({ page: 2 });
		await land(null, '/guide#another');
		expect(beforeLoad).toHaveBeenCalledTimes(2);
	});
});

describe('memory history', () => {
	beforeEach(() => {
		window.history.pushState({}, '', '/');
	});

	it('drives a mounted Router without touching window.location', async () => {
		const memory = createMemoryHistory('/');
		expect(memory.index()).toBe(0);
		expect(memory.entries()).toEqual([{ pathname: '/', search: '', state: null }]);
		// Bounds are no-ops (no notification, no log).
		memory.back();
		expect(memory.index()).toBe(0);
		expect(memory.log()).toEqual([]);

		render(<Router routes={routes()} history={memory} />);
		await screen.findByText('Memory Home');

		fireEvent.click(screen.getByText('To about'));
		expect(await screen.findByText('Memory About')).toBeInTheDocument();
		expect(memory.location().pathname).toBe('/about');
		expect(memory.index()).toBe(1);
		expect(window.location.pathname).toBe('/');
		expect(memory.log()).toContain('push:/about');

		memory.back();
		expect(await screen.findByText('Memory Home')).toBeInTheDocument();
		expect(memory.location().pathname).toBe('/');

		memory.forward();
		expect(await screen.findByText('Memory About')).toBeInTheDocument();
		expect(memory.location().pathname).toBe('/about');
	});

	it('compensates a blocked memory-history forward back to the form entry', async () => {
		const memory = createMemoryHistory('/');
		render(<Router routes={blockerRoutes()} history={memory} />);
		await screen.findByText('Memory Home');

		fireEvent.click(screen.getByText('To form'));
		expect(await screen.findByText('Memory Form')).toBeInTheDocument();
		fireEvent.click(screen.getByText('To other'));
		expect(await screen.findByText('Memory Other')).toBeInTheDocument();

		memory.back();
		expect(await screen.findByText('Memory Form')).toBeInTheDocument();
		fireEvent.change(screen.getByTestId('memory-form-input'), { target: { value: 'unsaved' } });

		memory.forward();
		expect(await screen.findByRole('alertdialog')).toBeInTheDocument();
		// Compensated straight back to the form entry, URL and screen agree.
		expect(memory.location().pathname).toBe('/form');
		expect(screen.getByText('Memory Form')).toBeInTheDocument();

		fireEvent.click(screen.getByText('Cancel'));
		await waitFor(() => expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument());
		expect(screen.getByText('Memory Form')).toBeInTheDocument();
		expect(memory.location().pathname).toBe('/form');
	});

	it('compensates a blocked forward over a repeated URL back to the form entry', async () => {
		const memory = createMemoryHistory('/a');
		render(<Router routes={repeatedRoutes()} history={memory} />);
		await screen.findByText('Page A');

		// /a → /form → /a: both neighbours of the /form entry share its URL
		// relation ambiguously — direction cannot be guessed from the URL.
		fireEvent.click(screen.getByText('To form'));
		await screen.findByText('Repeated Form');
		fireEvent.click(screen.getByText('To a'));
		await screen.findByText('Page A');
		expect(memory.index()).toBe(2);
		expect(memory.entries().map(entry => entry.pathname)).toEqual(['/a', '/form', '/a']);

		memory.back();
		const input = await screen.findByTestId('repeated-form-input');
		fireEvent.change(input, { target: { value: 'unsaved' } });

		memory.forward();
		expect(await screen.findByRole('alertdialog')).toBeInTheDocument();
		await waitFor(() => expect(memory.location().pathname).toBe('/form'));
		expect(memory.index()).toBe(1);
		expect(screen.getByText('Repeated Form')).toBeInTheDocument();
		expect(screen.getByTestId('repeated-form-input')).toHaveValue('unsaved');
	});

	it('blocks a destination-matched traversal and compensates back to the origin', async () => {
		function DestinationHome() {
			const { state, process, reset } = useBlocker(({ nextLocation }) => nextLocation?.pathname === '/checkout');
			return (
				<div>
					<h1>Dest Home</h1>
					<span data-testid="dest-pop-state">{state}</span>
					<button data-testid="dest-pop-process" onClick={process}>
						Process
					</button>
					<button data-testid="dest-pop-reset" onClick={reset}>
						Reset
					</button>
				</div>
			);
		}
		const destRoutes = createRouter([
			{ path: '/', element: <DestinationHome /> },
			{
				path: '/checkout',
				element: (
					<div>
						<h1>Checkout Page</h1>
						<Link to="/">Home</Link>
					</div>
				),
			},
		]);
		const memory = createMemoryHistory('/checkout');
		render(<Router routes={destRoutes} history={memory} />);
		await screen.findByText('Checkout Page');

		fireEvent.click(screen.getByText('Home'));
		await screen.findByText('Dest Home');
		expect(memory.index()).toBe(1);

		// Back traverses onto /checkout — the destination predicate must
		// intercept at attempt time and compensate back to the origin entry.
		memory.back();
		expect(await screen.findByTestId('dest-pop-state')).toHaveTextContent('blocked');
		await waitFor(() => expect(memory.location().pathname).toBe('/'));
		expect(memory.index()).toBe(1);
		expect(screen.getByText('Dest Home')).toBeInTheDocument();

		fireEvent.click(screen.getByTestId('dest-pop-process'));
		expect(await screen.findByText('Checkout Page')).toBeInTheDocument();
		expect(memory.location().pathname).toBe('/checkout');
	});

	it('keeps history and screen in sync for a prevLocation-based traversal predicate', async () => {
		// The popstate handler used to decide with the raw history location
		// (no prevLocation), then navigate() decided again WITH prevLocation
		// attached — opposite verdicts left history and screen on different
		// pages. One decision point (navigate) must own the verdict.
		function EditPage() {
			const { state, process, reset } = useBlocker(
				({ nextLocation }) => nextLocation?.prevLocation?.pathname === '/edit'
			);
			return (
				<div>
					<h1>Edit Page</h1>
					<span data-testid="prevloc-state">{state}</span>
					<button data-testid="prevloc-process" onClick={process}>
						Process
					</button>
					<button data-testid="prevloc-reset" onClick={reset}>
						Reset
					</button>
				</div>
			);
		}
		const prevRoutes = createRouter([
			{
				path: '/origin',
				element: (
					<div>
						<h1>Origin Page</h1>
						<Link to="/edit">To edit</Link>
					</div>
				),
			},
			{ path: '/edit', element: <EditPage /> },
		]);
		const memory = createMemoryHistory('/origin');
		render(<Router routes={prevRoutes} history={memory} />);
		await screen.findByText('Origin Page');

		fireEvent.click(screen.getByText('To edit'));
		await screen.findByText('Edit Page');
		expect(memory.index()).toBe(1);

		// Back to /origin: prevLocation (/edit) matches the predicate, so the
		// attempt is blocked and compensated back onto /edit — screen and
		// history must agree on /edit (previously: history /origin, screen /edit).
		memory.back();
		expect(await screen.findByTestId('prevloc-state')).toHaveTextContent('blocked');
		await waitFor(() => expect(memory.location().pathname).toBe('/edit'));
		expect(memory.index()).toBe(1);
		expect(screen.getByText('Edit Page')).toBeInTheDocument();

		// Confirming replays the Back to the existing /origin entry.
		fireEvent.click(screen.getByTestId('prevloc-process'));
		await screen.findByText('Origin Page');
		expect(memory.location().pathname).toBe('/origin');
		expect(memory.index()).toBe(0);
		expect(memory.entries().map(entry => entry.pathname)).toEqual(['/origin', '/edit']);
	});

	it('treats a push to a cancelled Back target as a new entry without history.index', async () => {
		function OtherPage() {
			const [dirty, setDirty] = useState(true);
			const { state, reset } = useBlocker(() => dirty);
			return (
				<>
					{state === 'blocked' && <button onClick={reset}>Cancel Back</button>}
					<button onClick={() => setDirty(false)}>Save</button>
					<Link to="/form" state={{ id: 'new' }}>
						Return to form
					</Link>
				</>
			);
		}
		const memory = createMemoryHistory('/');
		const items = createRouter([
			{ path: '/', element: <Link to="/form">To form</Link> },
			{ path: '/form', element: <FormPage /> },
			{ path: '/other', element: <OtherPage /> },
		]);
		render(<Router routes={items} history={{ ...memory, index: undefined }} />);
		fireEvent.click(await screen.findByText('To form'));
		fireEvent.click(await screen.findByText('To other'));
		await screen.findByText('Save');
		await act(async () => memory.back());
		fireEvent.click(screen.getByText('Cancel Back'));
		expect(memory.index()).toBe(2);

		fireEvent.click(screen.getByText('Save'));
		fireEvent.click(screen.getByText('Return to form'));
		fireEvent.change(await screen.findByTestId('memory-form-input'), { target: { value: 'unsaved' } });
		expect(memory.index()).toBe(3);
		await act(async () => memory.back());
		expect(screen.getByRole('alertdialog')).toBeInTheDocument();
		// Both entries have the same URL. Compensation must restore the newer one.
		expect(memory.location().state).toEqual({ id: 'new' });
		expect(memory.index()).toBe(3);
	});

	it('compensates a separate Back while a confirmed link is waiting for its guard', async () => {
		let release!: () => void;
		const guard = new Promise<void>(resolve => (release = resolve));
		const beforeLoad = vi.fn(() => guard);
		const memory = createMemoryHistory('/');
		const items = createRouter([
			{ path: '/', element: <Link to="/form">To form</Link> },
			{ path: '/form', element: <FormPage /> },
			{ path: '/other', element: <div>Other</div>, beforeLoad },
		]);
		render(<Router routes={items} history={memory} />);
		fireEvent.click(await screen.findByText('To form'));
		fireEvent.change(await screen.findByTestId('memory-form-input'), { target: { value: 'unsaved' } });
		fireEvent.click(screen.getByText('To other'));
		fireEvent.click(await screen.findByText('Confirm'));
		await waitFor(() => expect(beforeLoad).toHaveBeenCalledOnce());

		await act(async () => memory.back());
		expect(screen.getByRole('alertdialog')).toBeInTheDocument();
		expect(memory.location().pathname).toBe('/form');
		fireEvent.click(screen.getByText('Confirm'));
		await screen.findByText('To form');
		await act(async () => release());
		expect(memory.index()).toBe(0);
		expect(memory.entries()).toHaveLength(2);
	});

	it('confirms Forward without rechecking the blocker or running the guard twice', async () => {
		const check = vi.fn(() => true);
		function BlockedForm() {
			const { state, process } = useBlocker(({ nextLocation }) => !!nextLocation && check());
			return state === 'blocked' ? <button onClick={process}>Confirm</button> : <div>Form</div>;
		}
		const beforeLoad = vi.fn();
		const memory = createMemoryHistory('/form');
		memory.push('/other');
		memory.back();
		const items = createRouter([
			{ path: '/form', element: <BlockedForm /> },
			{ path: '/other', element: <div>Other</div>, beforeLoad },
		]);
		render(<Router routes={items} history={memory} />);
		await screen.findByText('Form');
		await act(async () => memory.forward());
		const confirm = await screen.findByText('Confirm');
		check.mockClear();
		fireEvent.click(confirm);
		await screen.findByText('Other');
		expect(check).not.toHaveBeenCalled();
		expect(beforeLoad).toHaveBeenCalledOnce();
		expect(memory.index()).toBe(1);
	});

	it('replays a confirmed blocked Back instead of pushing a new entry', async () => {
		const backRoutes = createRouter([
			{
				path: '/a',
				element: (
					<div>
						<h1>Page A</h1>
						<Link to="/form">To form</Link>
					</div>
				),
			},
			{ path: '/form', element: <FormPage /> },
		]);
		const memory = createMemoryHistory('/a');
		render(<Router routes={backRoutes} history={memory} />);
		await screen.findByText('Page A');

		fireEvent.click(screen.getByText('To form'));
		const input = await screen.findByTestId('memory-form-input');
		fireEvent.change(input, { target: { value: 'unsaved' } });

		memory.back();
		expect(await screen.findByRole('alertdialog')).toBeInTheDocument();
		await waitFor(() => expect(memory.location().pathname).toBe('/form'));
		expect(memory.index()).toBe(1);

		// Confirming the leave replays the Back traversal to the existing
		// /a entry — it must not push a third entry on top of the stack.
		fireEvent.click(screen.getByText('Confirm'));
		await screen.findByText('Page A');
		expect(memory.entries().map(entry => entry.pathname)).toEqual(['/a', '/form']);
		expect(memory.index()).toBe(0);

		// Back at the bottom is a no-op: it must not reopen the form.
		memory.back();
		expect(memory.index()).toBe(0);
		expect(screen.getByText('Page A')).toBeInTheDocument();
	});

	it('replays a confirmed blocked multi-step traversal at its original distance', async () => {
		const multiRoutes = createRouter([
			{
				path: '/a',
				element: (
					<div>
						<h1>Page A</h1>
						<Link to="/b">To b</Link>
					</div>
				),
			},
			{
				path: '/b',
				element: (
					<div>
						<h1>Page B</h1>
						<Link to="/form">To form</Link>
					</div>
				),
			},
			{ path: '/form', element: <FormPage /> },
		]);
		const memory = createMemoryHistory('/a');
		render(<Router routes={multiRoutes} history={memory} />);
		await screen.findByText('Page A');

		fireEvent.click(screen.getByText('To b'));
		await screen.findByText('Page B');
		fireEvent.click(screen.getByText('To form'));
		const input = await screen.findByTestId('memory-form-input');
		fireEvent.change(input, { target: { value: 'unsaved' } });
		expect(memory.index()).toBe(2);

		memory.go(-2);
		expect(await screen.findByRole('alertdialog')).toBeInTheDocument();
		await waitFor(() => expect(memory.location().pathname).toBe('/form'));
		expect(memory.index()).toBe(2);

		fireEvent.click(screen.getByText('Confirm'));
		await screen.findByText('Page A');
		expect(memory.entries().map(entry => entry.pathname)).toEqual(['/a', '/b', '/form']);
		expect(memory.index()).toBe(0);
	});

	it('restores the previous history on unmount so headless setups write to window again', async () => {
		const memory = createMemoryHistory('/');
		const { unmount } = render(<Router routes={routes()} history={memory} />);
		await screen.findByText('Memory Home');

		unmount();
		router.runtime.resetRouterState();
		expect(router.runtime.getHistory()).toBe(browserHistory);

		const handle = setupTestRouter({
			routes: createRouter([
				{ path: '/a', element: <div>A</div> },
				{ path: '/form', element: <div>Form</div> },
			]),
			initialUrl: '/a',
		});
		try {
			await handle.navigate('/form');
			expect(window.location.pathname).toBe('/form');
			expect(memory.location().pathname).toBe('/');
			expect(memory.log()).not.toContain('push:/form');
		} finally {
			handle.dispose();
		}
		// dispose restores the pre-setup URL (setup pushed /a, navigation pushed /form).
		expect(window.location.pathname).toBe('/');
	});

	it('swaps histories when the prop changes and restores the browser one on unmount', async () => {
		const first = createMemoryHistory('/');
		const second = createMemoryHistory('/');
		const { rerender, unmount } = render(<Router routes={routes()} history={first} />);
		await screen.findByText('Memory Home');

		rerender(<Router routes={routes()} history={second} />);
		expect(router.runtime.getHistory()).toBe(second);

		unmount();
		expect(router.runtime.getHistory()).toBe(browserHistory);
	});

	it('does not clobber a history installed by a newer owner on unmount', async () => {
		const memory = createMemoryHistory('/');
		const replacement = createMemoryHistory('/');
		const { unmount } = render(<Router routes={routes()} history={memory} />);
		await screen.findByText('Memory Home');

		// A newer owner (e.g. a test setup) replaced the installation while mounted.
		router.runtime.setHistory(replacement);
		unmount();
		expect(router.runtime.getHistory()).toBe(replacement);

		// Leave the singleton clean for the next test.
		router.runtime.setHistory(browserHistory);
	});
});
