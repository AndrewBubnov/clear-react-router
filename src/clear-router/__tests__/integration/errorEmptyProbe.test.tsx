import { describe, it, expect, afterEach, vi } from 'vitest';
import { render, screen, cleanup, waitFor } from '@testing-library/react';
import { Router, createRouter } from '../../index';
import { resetMissingErrorElementWarnings } from '../../utils/warnMissingErrorElement';

describe('probe: loader failure without any errorElement', () => {
	afterEach(() => {
		cleanup();
		resetMissingErrorElementWarnings();
	});

	it('renders nothing when no errorElement exists anywhere', async () => {
		window.history.pushState({}, '', '/invoices/99999');
		const routes = createRouter([
			{
				path: '/invoices/:invoiceId',
				element: <div>Detail</div>,
				loader: async () => {
					throw new Error('boom');
				},
			},
		]);
		const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
		render(<Router routes={routes} />);

		await waitFor(() => expect(screen.queryByText('Detail')).not.toBeInTheDocument());
		// No library-imposed page wrapper: the empty error page renders nothing.
		expect(document.body.innerHTML).not.toContain('view-transition-name');
		expect(warn).toHaveBeenCalledTimes(1);
		expect(warn).toHaveBeenCalledWith(expect.stringContaining('no errorElement is declared'));
	});

	it('renders the route errorElement with ({ error }) props', async () => {
		window.history.pushState({}, '', '/invoices/99999');
		const routes = createRouter([
			{
				path: '/invoices/:invoiceId',
				element: <div>Detail</div>,
				loader: async () => {
					throw new Error('boom');
				},
				errorElement: ({ error }: { error?: Error }) => <div>Caught: {error?.message ?? 'none'}</div>,
			},
		]);
		render(<Router routes={routes} />);

		await waitFor(() => expect(screen.getByText('Caught: boom')).toBeInTheDocument());
	});

	it('renders defaultErrorElement when the route has none', async () => {
		window.history.pushState({}, '', '/invoices/99999');
		const routes = createRouter([
			{
				path: '/invoices/:invoiceId',
				element: <div>Detail</div>,
				loader: async () => {
					throw new Error('boom');
				},
			},
		]);
		render(
			<Router
				routes={routes}
				defaultErrorElement={({ error }: { error?: Error }) => <div>Default: {error?.message}</div>}
			/>
		);

		await waitFor(() => expect(screen.getByText('Default: boom')).toBeInTheDocument());
	});
});
