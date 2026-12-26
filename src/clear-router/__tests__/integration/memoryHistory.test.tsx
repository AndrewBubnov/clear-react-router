import { useState } from 'react';
import { describe, it, expect, beforeEach } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { Router, Link, createRouter, createMemoryHistory, useBlocker } from '../../index';

const routes = () =>
	createRouter([
		{
			path: '/',
			element: (
				<div>
					<h1>Memory Home</h1>
					<Link to="/about">To about</Link>{' '}
					<Link to="/form">To form</Link>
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
});
