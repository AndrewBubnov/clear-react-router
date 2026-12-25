import { useMemo, useState, type ReactNode } from 'react';
import type { RouterProps } from '../clear-router/index';
import { SettingsContext } from './settings-context';
import type { NavLinkAs } from './NavLinkAs';
import { DEFAULT_MAX_CACHE_SIZE } from './constants';

export type PrefetchSetting = 'auto' | NonNullable<RouterProps['defaultPrefetch']>;

export type PlaygroundSettings = {
	isAnimated: boolean;
	showStatusBadge: boolean;
	showCacheVisualizer: boolean;
	maxCacheSize: number;
	defaultPrefetch: PrefetchSetting;
	minLoaderDuration: number | undefined;
	navLinkAs: NavLinkAs;
};

export const PlaygroundSettingsProvider = ({ children }: { children: ReactNode }) => {
	const [isAnimated, setIsAnimated] = useState(false);
	const [showStatusBadge, setShowStatusBadge] = useState(true);
	const [showCacheVisualizer, setShowCacheVisualizer] = useState(true);
	const [maxCacheSize, setMaxCacheSize] = useState(DEFAULT_MAX_CACHE_SIZE);
	const [defaultPrefetch, setDefaultPrefetch] = useState<PrefetchSetting>('auto');
	const [minLoaderDuration, setMinLoaderDuration] = useState<number | undefined>(0);
	const [navLinkAs, setNavLinkAs] = useState<NavLinkAs>('link');
	const value = useMemo(
		() => ({
			isAnimated,
			maxCacheSize,
			setIsAnimated,
			setMaxCacheSize,
			showStatusBadge,
			setShowStatusBadge,
			showCacheVisualizer,
			setShowCacheVisualizer,
			defaultPrefetch,
			setDefaultPrefetch,
			minLoaderDuration,
			setMinLoaderDuration,
			navLinkAs,
			setNavLinkAs,
		}),
		[
			isAnimated,
			maxCacheSize,
			showStatusBadge,
			showCacheVisualizer,
			defaultPrefetch,
			minLoaderDuration,
			navLinkAs,
		]
	);
	return <SettingsContext.Provider value={value}>{children}</SettingsContext.Provider>;
};
