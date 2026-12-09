import { describe, it, expect, beforeEach } from 'vitest';
import { render, screen, act } from '@testing-library/react';
import { Router, createRouter, useSearchParams, resetRouterState } from '../../index';

const TEST_TIMEOUT = 10_000;

const setSearch = (
	setSearchParams: ReturnType<typeof useSearchParams>['setSearchParams'],
	mutator: (p: URLSearchParams) => void
) =>
	setSearchParams(prev => {
		mutator(prev);
		return prev;
	});

const renderAt = (path: string) => {
	const Comp = () => {
		const { setSearchParams, searchParams } = useSearchParams();
		return (
			<>
				<button data-testid="status" onClick={() => setSearch(setSearchParams, p => p.set('status', 'paid'))}>
					s
				</button>
				<button data-testid="search" onClick={() => setSearch(setSearchParams, p => p.set('search', 'zzz'))}>
					q
				</button>
				<button data-testid="search-clear" onClick={() => setSearch(setSearchParams, p => p.delete('search'))}>
					c
				</button>
				<span data-testid="current">{searchParams.toString()}</span>
			</>
		);
	};
	const routes = createRouter([{ path: '/invoices', element: <Comp /> }]);
	window.history.pushState({}, '', path);
	render(<Router routes={routes} />);
};

describe('same-tick setSearchParams (BUG-CRR-R8 regression)', () => {
	beforeEach(() => {
		resetRouterState();
	});

	it(
		'same-tick calls: last user intent wins',
		async () => {
			renderAt('/invoices?status=overdue');
			await screen.findByTestId('status', undefined, { timeout: 5000 });

			await act(async () => {
				screen.getByTestId('status').click();
				screen.getByTestId('search').click();
				screen.getByTestId('search-clear').click();
			});

			// The user's last intent in this tick: status=paid, no search.
			expect(window.location.search).toBe('?status=paid');
		},
		TEST_TIMEOUT
	);
});
