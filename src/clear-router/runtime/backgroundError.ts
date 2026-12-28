import { routerConfig } from '../config/routerConfig';
import { type RouteData, type RouteItem, type RouterState } from '../types';
import { isDev } from '../utils/utils';

type LoaderMap = RouterState['loaderMap'];

// A failed background revalidation must not wipe a page that already shows data:
// keep the displayed value, report the failure through onBackgroundError and a dev
// warning, and demote the cache entry so the next visit refetches. Whether data
// is displayed is a property of the screen state, not of the value — a successful
// loader may legitimately resolve null (or undefined), and that screen is still
// successfully displayed. Returns the data to keep plus that verdict; callers
// keep the hard errorElement path only when nothing is displayed.
export const handleBackgroundFailure = (
	loaderMap: LoaderMap,
	path: string,
	error: Error,
	routeItem: RouteItem | undefined,
	displayedState: Pick<RouteData, 'status' | 'loaderState'>,
	syncCacheSnapshot: () => void
): { data: unknown; hasData: boolean } => {
	const entry = loaderMap.get(path);
	const hasData = displayedState.status === 'active';
	const keptData = hasData ? displayedState.loaderState.data : undefined;
	if (entry) {
		entry.staleTime = 0;
		syncCacheSnapshot();
	}
	if (isDev()) {
		console.warn(
			`[clear-react-router] background revalidation failed for ${path}${hasData ? '; keeping displayed data' : ''}.`
		);
	}
	routerConfig.onBackgroundError?.(error, { path, route: routeItem as RouteItem });
	return { data: keptData, hasData };
};
