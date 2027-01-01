import { routerConfig } from '../config/routerConfig';
import { findRoute } from '../utils/findRoute';
import { encodePathname, encodeSearch, getPartialLoaderArgs, isMobile } from '../utils/utils';
import { BeforeLoad, RevalidateCache, RouterState, Location } from '../types';

const MOBILE_PREFETCH_CONCURRENCY = 2;
const DESKTOP_PREFETCH_CONCURRENCY = 4;

type QueuedPrefetch = { start: () => Promise<void>; resolve: () => void };
// Queue + concurrency accounting is scoped per generation bucket: cancel()
// swaps in a fresh bucket, so attempts that never settle in an old bucket
// can never starve the next one (their wrappers drain only their own bucket).
type PrefetchBucket = { queue: QueuedPrefetch[]; active: number };

export const createPrefetch = (routerState: RouterState, revalidateCache: RevalidateCache) => {
	const { routeDataState, contextState } = routerState;
	// Bumped by cancel() (router reset): queued and running attempts captured
	// against an older generation must not warm the reset router's routes,
	// run its guards, or mutate its context.
	let generation = 0;
	let bucket: PrefetchBucket = { queue: [], active: 0 };
	const guardControllers = new Set<AbortController>();

	const run = async (target: Location, signal: AbortSignal | undefined, gen: number) => {
		const location = { ...target, pathname: encodePathname(target.pathname), search: encodeSearch(target.search ?? '') };
		const item = findRoute(location.pathname, true);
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
		// One abortable signal for guards and the loader flight: linked to the
		// caller's signal when there is one, and aborted by cancel() so a reset
		// also stops guards that ignore the navigation signal contract.
		const controller = new AbortController();
		guardControllers.add(controller);
		const onCallerAbort = () => controller.abort();
		signal?.addEventListener('abort', onCallerAbort, { once: true });
		try {
			const runBeforeLoad = async (loaderFn: BeforeLoad) => {
				const args = getPartialLoaderArgs(contextState, guardLocation, item);
				await loaderFn({
					redirect,
					...args,
					// A guard that outlives a cancel/reset must not mutate the new context.
					setContext: action => {
						if (gen === generation) args.setContext(action);
					},
					signal: controller.signal,
				});
			};
			try {
				const { defaultBeforeLoad } = routerConfig;
				if (defaultBeforeLoad) await runBeforeLoad(defaultBeforeLoad);
				// A cancel/abort that landed while defaultBeforeLoad was suspended
				// must not start the route guard under the successor generation's
				// context — the stale setContext guard cannot stop a user guard
				// from reading context or causing other side effects itself.
				if (gen !== generation || signal?.aborted) return;
				if (!redirected && item.beforeLoad) await runBeforeLoad(item.beforeLoad);
			} catch {
				return;
			}
			if (redirected || signal?.aborted || gen !== generation) return;
			await item.preloadElement?.();
			if (signal?.aborted || gen !== generation) return;
			await revalidateCache({ routeItem: item, location: guardLocation, reason: 'prefetch', signal: controller.signal });
		} finally {
			guardControllers.delete(controller);
			signal?.removeEventListener('abort', onCallerAbort);
		}
	};

	const drain = (target: PrefetchBucket) => {
		const maxConcurrent = isMobile() ? MOBILE_PREFETCH_CONCURRENCY : DESKTOP_PREFETCH_CONCURRENCY;
		while (target.active < maxConcurrent && target.queue.length) {
			target.active++;
			target.queue.shift()!.start();
		}
	};

	const prefetch = (location: Location, signal?: AbortSignal) =>
		new Promise<void>(resolve => {
			const gen = generation;
			const target = bucket;
			target.queue.push({
				resolve,
				start: async () => {
					try {
						if (!signal?.aborted && gen === generation) await run(location, signal, gen);
					} catch {
						// prefetch — best effort
					} finally {
						target.active--;
						resolve();
						drain(target);
					}
				},
			});
			drain(target);
		});

	return Object.assign(prefetch, {
		cancel: () => {
			generation++;
			for (const controller of guardControllers) controller.abort();
			guardControllers.clear();
			const stale = bucket;
			bucket = { queue: [], active: 0 };
			// Not-yet-started attempts resolve immediately; running ones finish
			// against the stale bucket and never block the fresh one.
			for (const entry of stale.queue.splice(0)) entry.resolve();
		},
	});
};
