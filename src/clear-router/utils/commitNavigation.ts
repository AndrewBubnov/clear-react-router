import { routerConfig } from '../config/routerConfig';

export const commitNavigation = (callback: () => void): Promise<void> => {
	if (!routerConfig.isAnimated) {
		callback();
		return Promise.resolve();
	}
	return new Promise((resolve, reject) => {
		let called = false;
		const run = () => {
			called = true;
			try {
				callback();
				resolve();
			} catch (error) {
				reject(error);
			}
		};
		try {
			const transition = document.startViewTransition(run);
			// A skipped transition never invokes the update callback, but its
			// ready/finished promises reject — settle instead of leaving the
			// awaiting navigation hanging forever. Resolving is idempotent:
			// a callback that did run has already settled the promise.
			// updateCallbackDone must be caught too: a rejected update promise that
			// nobody awaits is an unhandled rejection in the console.
			transition.updateCallbackDone?.catch(() => {});
			transition.ready.catch(() => resolve());
			transition.finished.catch(() => resolve());
		} catch {
			if (!called) run();
		}
	});
};
