import { type ReactNode, useCallback, useMemo, useState } from 'react';
import { createMemoryHistory, type MemoryHistory, type RouterProps } from '../clear-router/index';
import { SettingsContext } from './settings-context';
import type { NavLinkAs } from './NavLinkAs';
import { DEFAULT_MAX_CACHE_SIZE } from './constants';

export type PrefetchSetting = 'auto' | NonNullable<RouterProps['defaultPrefetch']>;

export type PlaygroundSettings = {
	isAnimated: boolean;
	useMemoryHistory: boolean;
	memoryHistory: MemoryHistory;
	showCacheVisualizer: boolean;
	animationDuration: number | undefined;
	maxCacheSize: number;
	defaultPrefetch: PrefetchSetting;
	minLoaderDuration: number | undefined;
	navLinkAs: NavLinkAs;
};

const currentUrl = () => `${window.location.pathname}${window.location.search}`;

export const PlaygroundSettingsProvider = ({ children }: { children: ReactNode }) => {
	const [isAnimated, setIsAnimated] = useState(false);
	const [useMemoryHistory, setUseMemoryHistoryMode] = useState(false);
	const [memoryHistory, setMemoryHistory] = useState(() => createMemoryHistory(currentUrl()));
	const setUseMemoryHistory = useCallback((enabled: boolean) => {
		// The stack starts at the page the user enables it on, not at the page
		// where the playground was first loaded.
		if (enabled) setMemoryHistory(createMemoryHistory(currentUrl()));
		setUseMemoryHistoryMode(enabled);
	}, []);
	const [showCacheVisualizer, setShowCacheVisualizer] = useState(true);
	const [animationDuration, setAnimationDuration] = useState<number | undefined>(undefined);
	const [maxCacheSize, setMaxCacheSize] = useState(DEFAULT_MAX_CACHE_SIZE);
	const [defaultPrefetch, setDefaultPrefetch] = useState<PrefetchSetting>('auto');
	const [minLoaderDuration, setMinLoaderDuration] = useState<number | undefined>(0);
	const [navLinkAs, setNavLinkAs] = useState<NavLinkAs>('link');
	const value = useMemo(
		() => ({
			isAnimated,
			useMemoryHistory,
			memoryHistory,
			animationDuration,
			maxCacheSize,
			setIsAnimated,
			setUseMemoryHistory,
			setAnimationDuration,
			setMaxCacheSize,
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
			useMemoryHistory,
			memoryHistory,
			animationDuration,
			maxCacheSize,
			showCacheVisualizer,
			defaultPrefetch,
			minLoaderDuration,
			navLinkAs,
			setUseMemoryHistory,
		]
	);
	return <SettingsContext.Provider value={value}>{children}</SettingsContext.Provider>;
};
