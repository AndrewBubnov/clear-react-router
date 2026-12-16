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
			transition.ready.catch(() => {});
			transition.finished.catch(() => {});
		} catch {
			if (!called) run();
		}
	});
};
