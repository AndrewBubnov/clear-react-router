import type { RouteItem } from '../types';

// Raw route objects (no `pattern`) never match — a blank first render, and the
// first navigation crashes on `pattern.split`. The types reject them; the
// warning covers untyped (JS) usage. Lives outside Router.tsx so the file
// stays component-only (react-refresh), and tests can check the guard without
// mounting a Router whose initial navigation would crash on the raw routes.
let rawRoutesWarned = false;
/** Test escape hatch: clears the once-per-app dev warning registry. */
export const resetRawRoutesWarning = () => {
	rawRoutesWarned = false;
};

export const warnIfRawRoutes = (routeList: RouteItem[]) => {
	const isDev = process.env.NODE_ENV !== 'production';
	if (!isDev) return;
	if (routeList.length === 0 || !routeList.some(route => route.pattern === undefined)) return;
	if (rawRoutesWarned) return;
	rawRoutesWarned = true;
	console.warn(
		'[clear-router] <Router routes={...}>: raw route objects (no `pattern`) were passed — they never match, and the first navigation throws. Normalize first: `const routes = createRouter([...]); <Router routes={routes} />`.'
	);
};
