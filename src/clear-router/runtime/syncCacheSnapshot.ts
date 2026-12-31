import { routerConfig } from '../config/routerConfig';
import { CacheSnapshot, Flight, LoaderStateItem } from '../types';

export const createCacheSnapshot = (loaderMap: Map<string, LoaderStateItem>, flights: Map<string, Flight>) => {
	const entries: CacheSnapshot = [];
	for (const [path, item] of loaderMap) {
		entries.push({
			path,
			data: item.state?.data,
			timestamp: item.timestamp,
			staleTime: item.staleTime ?? routerConfig.defaultStaleTime ?? 0,
			reason: item.reason,
			gcExpiresAt: item.gcExpiresAt,
			gcDuration: item.gcDuration,
			isCached: true,
			isLoading: flights.has(path),
		});
	}
	for (const path of flights.keys()) {
		if (loaderMap.has(path)) continue;
		entries.push({
			path,
			data: undefined,
			timestamp: Date.now(),
			staleTime: routerConfig.defaultStaleTime ?? 0,
			gcExpiresAt: undefined,
			gcDuration: undefined,
			isCached: false,
			isLoading: true,
		});
	}
	return entries;
};
