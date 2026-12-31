import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useEffect } from 'react';
import { act, render, screen, waitFor } from '@testing-library/react';
import {
	createRouter,
	Link,
	resetRouterState,
	Router,
	useLoaderState,
	useLocation,
	useRestoreScroll,
} from '../../index';

const TEST_TIMEOUT = 10000;

let restoreByPath: Record<string, (() => void) | undefined> = {};

const Probe = () => {
	const { pathname } = useLocation();
	const restore = useRestoreScroll();
	useEffect(() => {
		restoreByPath[pathname] = restore;
	}, [pathname, restore]);
	return null;
};

const mockWindowScroll = (top: number, left = 0) => {
	Object.defineProperty(document, 'scrollingElement', {
		value: { scrollTop: top, scrollLeft: left },
		configurable: true,
	});
};

const restoreWindowScroll = () => {
	// eslint-disable-next-line @typescript-eslint/no-explicit-any
	delete (document as any).scrollingElement;
};

const routes = createRouter([
	{
		path: '/',
		element: (
			<div>
				<h3>Home</h3>
				<Probe />
				<Link to="/other">
					<span>To other</span>
				</Link>
				<Link to="/panel">
					<span>To panel</span>
				</Link>
				<Link to="/optout">
					<span>To optout</span>
				</Link>
			</div>
		),
	},
	{
		path: '/other',
		element: (
			<div>
				<h3>Other</h3>
				<Probe />
				<Link to="/">
					<span>To home</span>
				</Link>
			</div>
		),
	},
	{
		path: '/panel',
		element: (
			<div>
				<h3>Panel</h3>
				<Probe />
				<div id="panel" style={{ height: '100px', overflow: 'auto' }} />
				<Link to="/">
					<span>To home</span>
				</Link>
			</div>
		),
		scrollRestoration: ['panel'],
	},
	{
		path: '/optout',
		element: (
			<div>
				<h3>Optout</h3>
				<Probe />
				<Link to="/">
					<span>To home</span>
				</Link>
			</div>
		),
		scrollRestoration: false,
	},
	{ path: '*', element: <div>Not Found</div> },
]);

const renderAtHome = async () => {
	render(<Router routes={routes} />);
	await waitFor(
		() => {
			expect(screen.getByText('Home')).toBeInTheDocument();
		},
		{ timeout: 5000 }
	);
};

describe('useRestoreScroll hook', () => {
	beforeEach(() => {
		window.history.pushState({}, '', '/');
		restoreByPath = {};
		// Safety net: jsdom has no Element.scrollTo, and the automatic restore
		// calls it on freshly mounted (unmocked) elements.
		window.HTMLElement.prototype.scrollTo = vi.fn();
	});

	afterEach(() => {
		restoreWindowScroll();
	});

	it('restores scroll on optimistic return only once, before the refresh completes', async () => {
		resetRouterState();
		let release!: (value: string) => void;
		const refresh = new Promise<string>(resolve => (release = resolve));
		const loader = vi.fn().mockResolvedValueOnce('cached').mockReturnValue(refresh);
		function List() {
			const { data } = useLoaderState<string>();
			return <Link to="/away">{data}</Link>;
		}
		const items = createRouter([
			{ path: '/list', element: <List />, optimistic: true, staleTime: 0, loader },
			{ path: '/away', element: <Link to="/list">Return</Link> },
		]);
		window.history.pushState({}, '', '/list');
		render(<Router routes={items} />);
		const leave = await screen.findByText('cached');
		mockWindowScroll(400);
		await act(async () => leave.click());
		const frame = vi.spyOn(window, 'requestAnimationFrame').mockImplementation(cb => {
			cb(0);
			return 1;
		});
		try {
			mockWindowScroll(0);
			vi.mocked(window.scrollTo).mockClear();
			await act(async () => screen.getByText('Return').click());
			expect(screen.getByText('cached')).toBeInTheDocument();
			expect(window.scrollTo).toHaveBeenCalledWith(expect.objectContaining({ top: 400 }));

			mockWindowScroll(1500);
			await act(async () => release('fresh'));
			expect(screen.getByText('fresh')).toBeInTheDocument();
			expect(window.scrollTo).toHaveBeenCalledOnce();
		} finally {
			frame.mockRestore();
		}
	});

	it('preserves scrolling while a query change keeps previous data visible', async () => {
		let release!: () => void;
		const pending = new Promise<void>(resolve => (release = resolve));
		const items = createRouter([
			{
				path: '/list',
				element: <Link to="/list?sort=name">Sort</Link>,
				keepPreviousData: true,
				loader: ({ location }) => (location.search ? pending : 'rows'),
			},
		]);
		window.history.pushState({}, '', '/list');
		render(<Router routes={items} />);
		const sort = await screen.findByText('Sort');
		const frame = vi.spyOn(window, 'requestAnimationFrame').mockImplementation(cb => {
			cb(0);
			return 1;
		});
		try {
			mockWindowScroll(400);
			await act(async () => sort.click());
			expect(screen.getByText('Sort')).toBeInTheDocument();
			mockWindowScroll(1500);
			vi.mocked(window.scrollTo).mockClear();
			await act(async () => release());
			expect(window.location.search).toBe('?sort=name');
			expect(window.scrollTo).not.toHaveBeenCalled();
		} finally {
			frame.mockRestore();
		}
	});

	it(
		'does not restore scroll again on a Router re-render that is not a navigation',
		async () => {
			mockWindowScroll(150);
			const { rerender } = render(<Router routes={routes} />);
			await waitFor(
				() => {
					expect(screen.getByText('Home')).toBeInTheDocument();
				},
				{ timeout: 5000 }
			);

			screen.getByRole('link', { name: /to other/i }).click();
			await waitFor(
				() => {
					expect(screen.getByText('Other')).toBeInTheDocument();
				},
				{ timeout: 5000 }
			);

			screen.getByRole('link', { name: /to home/i }).click();
			await waitFor(
				() => {
					expect(screen.getByText('Home')).toBeInTheDocument();
				},
				{ timeout: 5000 }
			);
			// The automatic restore on arrival has run; a later re-render of Router
			// (e.g. from its parent) must not replay it over the user's own scroll.
			await waitFor(
				() => {
					expect(window.scrollTo).toHaveBeenCalledWith({ top: 150, left: 0, behavior: 'auto' });
				},
				{ timeout: 5000 }
			);

			vi.mocked(window.scrollTo).mockClear();
			rerender(<Router routes={routes} />);
			await new Promise(resolve => setTimeout(resolve, 100));

			expect(window.scrollTo).not.toHaveBeenCalled();
		},
		TEST_TIMEOUT
	);

	it(
		'restores saved window scroll on manual call',
		async () => {
			mockWindowScroll(150);
			await renderAtHome();

			expect(typeof restoreByPath['/']).toBe('function');

			screen.getByRole('link', { name: /to other/i }).click();
			await waitFor(
				() => {
					expect(screen.getByText('Other')).toBeInTheDocument();
				},
				{ timeout: 5000 }
			);

			screen.getByRole('link', { name: /to home/i }).click();
			await waitFor(
				() => {
					expect(screen.getByText('Home')).toBeInTheDocument();
				},
				{ timeout: 5000 }
			);

			vi.mocked(window.scrollTo).mockClear();
			restoreByPath['/']?.();
			await waitFor(
				() => {
					expect(window.scrollTo).toHaveBeenCalledWith({ top: 150, left: 0, behavior: 'auto' });
				},
				{ timeout: 5000 }
			);
		},
		TEST_TIMEOUT
	);

	it(
		'reads fresh map data on every call, not the first snapshot',
		async () => {
			mockWindowScroll(300);
			await renderAtHome();

			screen.getByRole('link', { name: /to other/i }).click();
			await waitFor(
				() => {
					expect(screen.getByText('Other')).toBeInTheDocument();
				},
				{ timeout: 5000 }
			);

			screen.getByRole('link', { name: /to home/i }).click();
			await waitFor(
				() => {
					expect(screen.getByText('Home')).toBeInTheDocument();
				},
				{ timeout: 5000 }
			);

			vi.mocked(window.scrollTo).mockClear();
			restoreByPath['/']?.();
			await waitFor(
				() => {
					expect(window.scrollTo).toHaveBeenCalledWith({ top: 300, left: 0, behavior: 'auto' });
				},
				{ timeout: 5000 }
			);
		},
		TEST_TIMEOUT
	);

	it(
		'restores element scroll on manual call',
		async () => {
			await renderAtHome();

			const setupPanel = () => {
				const panel = document.getElementById('panel') as HTMLElement;
				Object.defineProperty(panel, 'scrollHeight', { value: 200, configurable: true });
				Object.defineProperty(panel, 'clientHeight', { value: 100, configurable: true });
				panel.scrollTop = 90;
				panel.scrollTo = vi.fn();
				return panel;
			};

			screen.getByRole('link', { name: /to panel/i }).click();
			await waitFor(
				() => {
					expect(document.getElementById('panel')).not.toBeNull();
				},
				{ timeout: 5000 }
			);
			const savedPanel = setupPanel();

			screen.getByRole('link', { name: /to home/i }).click();
			await waitFor(
				() => {
					expect(screen.getByText('Home')).toBeInTheDocument();
				},
				{ timeout: 5000 }
			);
			expect(savedPanel.scrollTo).not.toHaveBeenCalled();

			screen.getByRole('link', { name: /to panel/i }).click();
			await waitFor(
				() => {
					expect(document.getElementById('panel')).not.toBeNull();
				},
				{ timeout: 5000 }
			);
			const restoredPanel = setupPanel();
			(restoredPanel.scrollTo as ReturnType<typeof vi.fn>).mockClear();

			restoreByPath['/panel']?.();
			await waitFor(
				() => {
					expect(restoredPanel.scrollTo).toHaveBeenCalledWith({ top: 90, behavior: 'auto' });
				},
				{ timeout: 5000 }
			);
		},
		TEST_TIMEOUT
	);

	it(
		'does nothing for routes opted out with scrollRestoration: false',
		async () => {
			mockWindowScroll(150);
			await renderAtHome();

			screen.getByRole('link', { name: /to optout/i }).click();
			await waitFor(
				() => {
					expect(screen.getByText('Optout')).toBeInTheDocument();
				},
				{ timeout: 5000 }
			);

			screen.getByRole('link', { name: /to home/i }).click();
			await waitFor(
				() => {
					expect(screen.getByText('Home')).toBeInTheDocument();
				},
				{ timeout: 5000 }
			);

			// An entry for /optout was saved on leave; returning must skip
			// both the automatic restore and a manual call on that route.
			vi.mocked(window.scrollTo).mockClear();
			screen.getByRole('link', { name: /to optout/i }).click();
			await waitFor(
				() => {
					expect(screen.getByText('Optout')).toBeInTheDocument();
				},
				{ timeout: 5000 }
			);
			await new Promise(resolve => setTimeout(resolve, 100));
			expect(window.scrollTo).not.toHaveBeenCalled();

			restoreByPath['/optout']?.();
			await new Promise(resolve => setTimeout(resolve, 100));
			expect(window.scrollTo).not.toHaveBeenCalled();
		},
		TEST_TIMEOUT
	);
});
