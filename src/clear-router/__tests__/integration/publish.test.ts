import { describe, it, expect } from 'vitest';
import { createPublishRefresh, navigationSeqRef } from '../../runtime/publish';
import { create } from '../../create';
import type { RouteData } from '../../types';

const baseData = (overrides: Partial<RouteData> = {}): RouteData => ({
	location: { pathname: '/users', search: '' },
	routeItem: undefined,
	status: 'active',
	loaderState: { data: 'old', loaderError: null, beforeLoadError: null },
	...overrides,
});

const setup = (initial: RouteData) => {
	const routeDataState = create(initial);
	const publish = createPublishRefresh(routeDataState);
	return { routeDataState, publish };
};

describe('publishRefresh gate', () => {
	it('publishes into an active screen on the same path', () => {
		const { routeDataState, publish } = setup(baseData());
		const applied = publish.publish('/users', prev => ({
			...prev,
			loaderState: { data: 'fresh', loaderError: null, beforeLoadError: null },
		}));
		expect(applied).toBe(true);
		expect(routeDataState.getState().loaderState.data).toBe('fresh');
	});

	it('rejects a foreign path without touching the state', () => {
		const { routeDataState, publish } = setup(baseData());
		let updaterRan = false;
		const applied = publish.publish('/posts', prev => {
			updaterRan = true;
			return { ...prev, loaderState: { data: 'fresh', loaderError: null, beforeLoadError: null } };
		});
		expect(applied).toBe(false);
		expect(updaterRan).toBe(false);
		expect(routeDataState.getState().loaderState.data).toBe('old');
	});

	it('rejects while a pending navigation owns the screen', () => {
		const { publish } = setup(baseData({ status: 'pending' }));
		let updaterRan = false;
		const applied = publish.publish('/users', prev => {
			updaterRan = true;
			return prev;
		});
		expect(applied).toBe(false);
		expect(updaterRan).toBe(false);
	});

	it('rejects while an optimistic navigation owns the screen', () => {
		const { publish } = setup(baseData({ status: 'optimistic' }));
		let updaterRan = false;
		const applied = publish.publish('/users', prev => {
			updaterRan = true;
			return prev;
		});
		expect(applied).toBe(false);
		expect(updaterRan).toBe(false);
	});

	it('publishes into an error screen: a successful refresh revives it to active', () => {
		const { routeDataState, publish } = setup(
			baseData({
				status: 'error',
				loaderState: { data: null, loaderError: new Error('first load failed'), beforeLoadError: null },
			})
		);
		const applied = publish.publish('/users', prev => ({
			...prev,
			loaderState: { data: 'fresh', loaderError: null, beforeLoadError: null },
			status: 'active',
		}));
		expect(applied).toBe(true);
		expect(routeDataState.getState().status).toBe('active');
		expect(routeDataState.getState().loaderState.data).toBe('fresh');
	});

	it('publishes when the refreshed path carries the search of the active screen', () => {
		const { publish } = setup(baseData({ location: { pathname: '/users', search: '?tab=info' } }));
		expect(publish.publish('/users?tab=info', prev => prev)).toBe(true);
	});

	it('rejects over a guard-denied screen even on the same path', () => {
		const { routeDataState, publish } = setup(
			baseData({
				status: 'error',
				loaderState: { data: null, loaderError: null, beforeLoadError: new Error('denied') },
			})
		);
		let updaterRan = false;
		const applied = publish.publish('/users', prev => {
			updaterRan = true;
			return { ...prev, status: 'active', loaderState: { data: 'late', loaderError: null, beforeLoadError: null } };
		});
		expect(applied).toBe(false);
		expect(updaterRan).toBe(false);
		expect(routeDataState.getState().status).toBe('error');
		expect(routeDataState.getState().loaderState.beforeLoadError?.message).toBe('denied');
	});

	it('rejects a publication captured before the latest navigation', () => {
		const { publish } = setup(baseData());
		const staleSeq = navigationSeqRef.current;
		navigationSeqRef.current++;
		try {
			expect(publish.publish('/users', prev => prev, staleSeq)).toBe(false);
			expect(publish.publish('/users', prev => prev, navigationSeqRef.current)).toBe(true);
			expect(publish.publish('/users', prev => prev)).toBe(true);
		} finally {
			navigationSeqRef.current = staleSeq;
		}
	});
});
