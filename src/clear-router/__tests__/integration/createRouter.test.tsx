import { afterEach, describe, it, expect, vi } from 'vitest';
import { createRouter } from '../../creators/createRouter';
import { lazy } from '../../utils/lazy';
import { Link } from '../../components/Link';
import { TestElement } from '../common';
import { ClientRouteItem } from '../../types';

const Test = () => {
	return (
		<div style={{ display: 'flex', flexDirection: 'column', gap: 20 }}>
			<h3>Test</h3>
			<Link to="/">
				<span>To home page</span>
			</Link>
		</div>
	);
};

describe('createRouter', () => {
	afterEach(() => {
		vi.restoreAllMocks();
	});

	it('flattens simple routes', () => {
		const routes: ClientRouteItem[] = [
			{ path: '/', element: TestElement },
			{ path: '/about', element: TestElement },
		];

		const result = createRouter(routes);
		expect(result).toHaveLength(2);
		expect(result[0].pattern).toBe('/');
		expect(result[1].pattern).toBe('/about');
	});

	it('flattens nested routes with correct patterns', () => {
		const routes: ClientRouteItem[] = [
			{
				path: '/user',
				element: TestElement,
				children: [
					{ path: '/:userId', element: TestElement },
					{ path: '/profile', element: TestElement },
				],
			},
		];

		const result = createRouter(routes);
		expect(result).toHaveLength(3);
		expect(result[0].pattern).toBe('/user');
		expect(result[1].pattern).toBe('/user/:userId');
		expect(result[2].pattern).toBe('/user/profile');
	});

	it('handles deeply nested routes', () => {
		const routes: ClientRouteItem[] = [
			{
				path: '/a',
				element: TestElement,
				children: [
					{
						path: '/b',
						element: TestElement,
						children: [{ path: '/c', element: TestElement }],
					},
				],
			},
		];

		const result = createRouter(routes);
		expect(result).toHaveLength(3);
		expect(result[0].pattern).toBe('/a');
		expect(result[1].pattern).toBe('/a/b');
		expect(result[2].pattern).toBe('/a/b/c');
	});

	it('handles lazy components', () => {
		const routes: ClientRouteItem[] = [{ path: '/lazy', element: lazy(() => Promise.resolve({ default: Test })) }];

		const result = createRouter(routes);
		expect(result).toHaveLength(1);
		expect(result[0].preloadElement).toBeDefined();
	});

	it('handles catch-all route (*)', () => {
		const routes: ClientRouteItem[] = [
			{ path: '/', element: TestElement },
			{ path: '*', element: TestElement },
		];

		const result = createRouter(routes);
		expect(result).toHaveLength(2);
		expect(result[1].pattern).toBe('/*');
	});

	it('warns when a parent route declares a loader together with children', () => {
		const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
		const routes: ClientRouteItem[] = [
			{
				path: '/projects',
				layout: TestElement,
				loader: () => Promise.resolve({ project: 'p' }),
				children: [{ path: ':projectId', element: TestElement, loader: () => Promise.resolve({ stats: [] }) }],
			},
		];

		createRouter(routes);

		expect(warn).toHaveBeenCalledWith(expect.stringContaining('only when the parent itself is the matched route'));
	});

	it('does not warn when a leaf route declares a loader', () => {
		const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
		const routes: ClientRouteItem[] = [{ path: '/projects', element: TestElement, loader: () => Promise.resolve(1) }];

		createRouter(routes);

		expect(warn).not.toHaveBeenCalled();
	});

	it('warns when a child path repeats the parent prefix', () => {
		const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
		const routes: ClientRouteItem[] = [
			{
				path: '/projects',
				element: TestElement,
				children: [{ path: '/projects/p-2', element: TestElement }],
			},
		];

		createRouter(routes);

		expect(warn).toHaveBeenCalledWith(expect.stringContaining('repeats the parent prefix'));
	});

	it('does not warn for a relative child path', () => {
		const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
		const routes: ClientRouteItem[] = [
			{
				path: '/projects',
				element: TestElement,
				children: [{ path: '/:projectId', element: TestElement }],
			},
		];

		createRouter(routes);

		expect(warn).not.toHaveBeenCalled();
	});

	it('does not warn for children of the root route', () => {
		const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
		const routes: ClientRouteItem[] = [
			{
				path: '/',
				element: TestElement,
				children: [{ path: '/settings', element: TestElement }],
			},
		];

		createRouter(routes);

		expect(warn).not.toHaveBeenCalled();
	});

	it('preserves route properties', () => {
		const routes: ClientRouteItem[] = [
			{
				path: '/test',
				element: TestElement,
				loader: async () => 'data',
				staleTime: 1000,
				gcTime: 2000,
			},
		];

		const result = createRouter(routes);
		expect(result[0].loader).toBeDefined();
		expect(result[0].staleTime).toBe(1000);
		expect(result[0].gcTime).toBe(2000);
	});

	it('normalizes duplicate slashes in pattern', () => {
		const routes: ClientRouteItem[] = [
			{
				path: '/user',
				element: TestElement,
				children: [{ path: '//:userId//', element: TestElement }],
			},
		];

		const result = createRouter(routes);
		expect(result[1].pattern).toBe('/user/:userId/');
	});

	it('handles empty children array', () => {
		const routes: ClientRouteItem[] = [{ path: '/parent', element: TestElement, children: [] }];

		const result = createRouter(routes);
		expect(result).toHaveLength(1);
		expect(result[0].pattern).toBe('/parent');
	});

	it('inherits layout from parent to all descendants', () => {
		const Layout = () => <div />;
		const routes: ClientRouteItem[] = [
			{
				path: '/parent',
				element: TestElement,
				layout: Layout,
				children: [
					{
						path: '/child',
						element: TestElement,
						children: [{ path: '/grand', element: TestElement }],
					},
				],
			},
		];

		const result = createRouter(routes);
		expect(result[0].layouts).toEqual([Layout]);
		expect(result[1].layouts).toEqual([Layout]);
		expect(result[2].layouts).toEqual([Layout]);
	});

	it('stacks a child layout on top of the inherited ones', () => {
		const ParentLayout = () => <div />;
		const ChildLayout = () => <div />;
		const routes: ClientRouteItem[] = [
			{
				path: '/parent',
				element: TestElement,
				layout: ParentLayout,
				children: [{ path: '/child', element: TestElement, layout: ChildLayout }],
			},
		];

		const result = createRouter(routes);
		expect(result[0].layouts).toEqual([ParentLayout]);
		expect(result[1].layouts).toEqual([ParentLayout, ChildLayout]);
	});

	it('does not leak layout to sibling top-level routes', () => {
		const Layout = () => <div />;
		const routes: ClientRouteItem[] = [
			{ path: '/a', element: TestElement, layout: Layout },
			{ path: '/b', element: TestElement },
		];

		const result = createRouter(routes);
		expect(result[0].layouts).toEqual([Layout]);
		expect(result[1].layouts).toEqual([]);
	});

	it('propagates externalCache to children unless a child opts out', () => {
		const routes: ClientRouteItem[] = [
			{
				path: '/external',
				element: TestElement,
				externalCache: true,
				children: [
					{ path: '/:id', element: TestElement },
					{ path: '/manual', element: TestElement, externalCache: false },
				],
			},
			{ path: '/other', element: TestElement },
		];

		const result = createRouter(routes);
		const [parent, inherited, optedOut, sibling] = result;
		expect(parent.externalCache).toBe(true);
		expect(inherited.externalCache).toBe(true);
		expect(optedOut.externalCache).toBe(false);
		expect(sibling.externalCache).toBeUndefined();
	});

	it('propagates externalCache through nested levels', () => {
		const routes: ClientRouteItem[] = [
			{
				path: '/a',
				element: TestElement,
				externalCache: true,
				children: [{ path: '/b', element: TestElement, children: [{ path: '/c', element: TestElement }] }],
			},
		];

		const result = createRouter(routes);
		expect(result[2].pattern).toBe('/a/b/c');
		expect(result[2].externalCache).toBe(true);
	});
});

describe('index routes', () => {
	afterEach(() => {
		vi.restoreAllMocks();
	});

	it('flattens a layout-only parent and its index child to same-shape patterns', () => {
		const routes = [
			{
				path: '/projects',
				layout: TestElement,
				children: [
					{ path: '', element: TestElement },
					{ path: '/:projectId', element: TestElement },
				],
			},
		];

		const result = createRouter(routes);
		expect(result.map(el => el.pattern)).toEqual(['/projects', '/projects/', '/projects/:projectId']);
		expect(result[0].element).toBeUndefined();
		expect(result[0].layouts).toEqual([TestElement]);
		expect(result[1].element).toBe(TestElement);
	});

	it('does not warn about the layout-only parent and its index child', () => {
		const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
		createRouter([
			{
				path: '/projects',
				layout: TestElement,
				children: [{ path: '', element: TestElement }],
			},
		]);
		expect(warn).not.toHaveBeenCalled();
	});

	it('warns when an index child sits under a parent that has its own element', () => {
		const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
		createRouter([
			{
				path: '/projects',
				element: TestElement,
				children: [{ path: '', element: TestElement }],
			},
		]);
		expect(warn).toHaveBeenCalledWith(expect.stringContaining('never matches'));
	});
});

describe('shadowed route warnings', () => {
	let warn: ReturnType<typeof vi.spyOn>;

	beforeEach(() => {
		warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
	});

	afterEach(() => {
		vi.restoreAllMocks();
	});

	it('warns when a static sibling is declared after a dynamic one', () => {
		createRouter([
			{
				path: '/users',
				element: TestElement,
				children: [
					{ path: '/:id', element: TestElement },
					{ path: 'new', element: TestElement },
				],
			},
		]);

		expect(warn).toHaveBeenCalledTimes(1);
		expect(warn.mock.calls[0]?.[0]).toContain('"/users/new"');
		expect(warn.mock.calls[0]?.[0]).toContain('"/users/:id"');
	});

	it('does not warn when the static sibling is declared first', () => {
		createRouter([
			{
				path: '/users',
				element: TestElement,
				children: [
					{ path: 'new', element: TestElement },
					{ path: '/:id', element: TestElement },
				],
			},
		]);

		expect(warn).not.toHaveBeenCalled();
	});

	it('warns when a catch-all route is not declared last', () => {
		createRouter([
			{ path: '*', element: TestElement },
			{ path: '/about', element: TestElement },
		]);

		expect(warn).toHaveBeenCalledTimes(1);
		expect(warn.mock.calls[0]?.[0]).toContain('Catch-all');
	});

	it('does not warn when a catch-all route is declared last', () => {
		createRouter([
			{ path: '/about', element: TestElement },
			{ path: '*', element: TestElement },
		]);

		expect(warn).not.toHaveBeenCalled();
	});

	it('does not warn for partially overlapping same-depth patterns', () => {
		createRouter([
			{ path: '/a/:x/b', element: TestElement },
			{ path: '/a/c/:y', element: TestElement },
		]);

		expect(warn).not.toHaveBeenCalled();
	});

	it('does not warn for a nested catch-all route', () => {
		createRouter([
			{
				path: '/playground',
				element: TestElement,
				children: [{ path: '*', element: TestElement }],
			},
			{ path: '/about', element: TestElement },
		]);

		expect(warn).not.toHaveBeenCalled();
	});

	it('warns when a nested catch-all shadows its subtree', () => {
		createRouter([
			{
				path: '/playground',
				element: TestElement,
				children: [
					{ path: '*', element: TestElement },
					{ path: '/:id', element: TestElement },
				],
			},
		]);

		expect(warn).toHaveBeenCalledTimes(1);
		expect(warn.mock.calls[0]?.[0]).toContain('"/playground/*"');
	});

	it('warns about same-shape duplicates', () => {
		createRouter([
			{ path: '/a/:id', element: TestElement },
			{ path: '/a/:userId', element: TestElement },
		]);

		expect(warn).toHaveBeenCalledTimes(1);
		expect(warn.mock.calls[0]?.[0]).toContain('same match shape');
	});
});
