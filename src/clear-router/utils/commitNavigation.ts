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
			// Skipping the animation can reject ready before the DOM update runs.
			// Only the update (or its failure) determines whether a commit happened.
			transition.ready.catch(() => {});
			if (transition.updateCallbackDone) {
				transition.updateCallbackDone.catch(() => resolve());
				transition.finished.catch(() => {});
			} else {
				transition.finished.catch(() => resolve());
			}
		} catch {
			if (!called) run();
		}
	});
};
