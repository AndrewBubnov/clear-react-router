import { routerConfig } from '../config/routerConfig';

export const commitNavigation = (callback: () => void): Promise<void> => {
	if (!routerConfig.isAnimated) {
		callback();
		return Promise.resolve();
	}
	return new Promise(resolve => {
		let called = false;
		const run = () => {
			called = true;
			try {
				callback();
			} finally {
				resolve();
			}
		};
		try {
			const transition = document.startViewTransition(run);
			// A skipped transition never invokes the update callback, but its
			// ready/finished promises reject — settle instead of leaving the
			// awaiting navigation hanging forever. Resolving is idempotent:
			// a callback that did run has already settled the promise.
			transition.ready.catch(() => resolve());
			transition.finished.catch(() => resolve());
		} catch {
			if (!called) run();
		}
	});
};
