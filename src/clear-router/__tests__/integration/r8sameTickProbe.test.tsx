import { describe, it, expect, beforeEach, vi } from 'vitest';
import { render, screen, act, fireEvent } from '@testing-library/react';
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

	const sleep = (ms: number) => new Promise(resolve => setTimeout(resolve, ms));

	const BurstComp = () => {
		const { setSearchParams } = useSearchParams();
		const set =
			(v: string) =>
			() =>
				setSearchParams(prev => {
					prev.set('status', v);
					return prev;
				});
		return (
			<div>
				<button data-testid="b1" onClick={set('draft')}>1</button>
				<button data-testid="b2" onClick={set('paid')}>2</button>
				<button data-testid="b3" onClick={set('overdue')}>3</button>
			</div>
		);
	};

	const burstRoutes = () =>
		createRouter([
			{
				path: '/invoices',
				element: <BurstComp />,
				loader: vi.fn(async () => {
					await sleep(30);
					return 'ok';
				}),
			},
		]);

	// A same-tick burst parks behind the first navigation's loader flight; the
	// queued chain runs must not survive teardown into the next mount.
	it(
		'queued same-tick calls do not leak into the next mount after unmount+reset',
		async () => {
			const routes = burstRoutes();
			window.history.pushState({}, '', '/invoices');
			const first = render(<Router routes={routes} />);
			await screen.findByTestId('b1');
			await act(async () => {
				await sleep(60);
			});

			fireEvent.click(screen.getByTestId('b1'));
			fireEvent.click(screen.getByTestId('b2'));
			fireEvent.click(screen.getByTestId('b3'));
			await act(async () => {
				await sleep(10);
			});

			first.unmount();
			resetRouterState();
			window.history.pushState({}, '', '/invoices');
			render(<Router routes={routes} />);
			await act(async () => {
				await sleep(200);
			});

			expect(window.location.search).toBe('');
		},
		TEST_TIMEOUT
	);

	it(
		'queued same-tick calls are dropped after reset while still mounted',
		async () => {
			const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
			try {
				window.history.pushState({}, '', '/invoices');
				render(<Router routes={burstRoutes()} />);
				await screen.findByTestId('b1');
				await act(async () => {
					await sleep(60);
				});

				fireEvent.click(screen.getByTestId('b1'));
				fireEvent.click(screen.getByTestId('b2'));
				fireEvent.click(screen.getByTestId('b3'));
				await act(async () => {
					await sleep(10);
				});

				resetRouterState();
				await act(async () => {
					await sleep(200);
				});

				expect(window.location.search).toBe('');
				const chainErrors = errorSpy.mock.calls.filter(
					([msg]) => typeof msg === 'string' && msg.includes('[clear-router] setSearchParams failed')
				);
				expect(chainErrors).toHaveLength(0);
			} finally {
				errorSpy.mockRestore();
			}
		},
		TEST_TIMEOUT
	);
});
