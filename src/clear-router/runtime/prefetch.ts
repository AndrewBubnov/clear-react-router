import { routerConfig } from '../config/routerConfig';
import { findRoute } from '../utils/findRoute';
import { getPartialLoaderArgs, isMobile } from '../utils/utils';
import { BeforeLoad, RevalidateCache, RouterState, Location } from '../types';

const MOBILE_PREFETCH_CONCURRENCY = 2;
const DESKTOP_PREFETCH_CONCURRENCY = 4;

export const createPrefetch = (routerState: RouterState, revalidateCache: RevalidateCache) => {
	const { routeDataState, contextState } = routerState;
	const queue: (() => Promise<void>)[] = [];
	let active = 0;
	// Bumped by cancel() (router reset): queued and running attempts captured
	// against an older generation must not warm the reset router's routes.
	let generation = 0;

	const run = async (location: Location, signal: AbortSignal | undefined, gen: number) => {
		const item = findRoute(location.pathname);
		if (!item) return;
		const currentLocation = routeDataState.getState().location;
		if (location.pathname === currentLocation.pathname && location.search === currentLocation.search) return;
		// Mirror navigate's prevLocation fallback so guards see the same location
		// shape whether the route is prefetched or actually visited.
		const prevLocation =
			location.prevLocation ?? (routerState.lastCommittedLocation && { ...routerState.lastCommittedLocation });
		const guardLocation: Location = {
			...location,
			...(prevLocation !== undefined && { prevLocation }),
		};
		// Guards decide whether protected data may be fetched. Prefetch never commits
		// a redirect: a redirect or thrown denial just drops this warmup quietly.
		let redirected = false;
		const redirect = async () => {
			redirected = true;
		};
		const guardSignal = signal ?? new AbortController().signal;
		const runBeforeLoad = async (loaderFn: BeforeLoad) => {
			await loaderFn({
				redirect,
				...getPartialLoaderArgs(contextState, guardLocation, item),
				signal: guardSignal,
			});
		};
		try {
			const { defaultBeforeLoad } = routerConfig;
			if (defaultBeforeLoad) await runBeforeLoad(defaultBeforeLoad);
			if (!redirected && item.beforeLoad) await runBeforeLoad(item.beforeLoad);
		} catch {
			return;
		}
		if (redirected || signal?.aborted || gen !== generation) return;
		await item.preloadElement?.();
		if (signal?.aborted || gen !== generation) return;
		await revalidateCache({ routeItem: item, location: guardLocation, reason: 'prefetch', signal });
	};

	const drain = () => {
		const maxConcurrent = isMobile() ? MOBILE_PREFETCH_CONCURRENCY : DESKTOP_PREFETCH_CONCURRENCY;
		while (active < maxConcurrent && queue.length) {
			active++;
			queue.shift()!();
		}
	};

	const prefetch = (location: Location, signal?: AbortSignal) =>
		new Promise<void>(resolve => {
			const gen = generation;
			queue.push(async () => {
				try {
					if (!signal?.aborted && gen === generation) await run(location, signal, gen);
				} catch {
					// prefetch — best effort
				} finally {
					active--;
					resolve();
					drain();
				}
			});
			drain();
		});

	return Object.assign(prefetch, {
		cancel: () => {
			generation++;
		},
	});
};
