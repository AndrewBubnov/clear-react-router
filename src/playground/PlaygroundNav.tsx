import { useRef, useState } from 'react';
import { Link } from '../clear-router/index';
import {
	CompassIcon,
	DatabaseIcon,
	HouseIcon,
	MoonIcon,
	RouteIcon,
	SettingsIcon,
	SlidersHorizontalIcon,
	SunIcon,
} from '@animateicons/react/lucide';
import { AppShell, Burger, ScrollArea } from '@mantine/core';
import { usePlaygroundSettings } from './usePlaygroundSettings';
import { NAV_LINK_AS } from './NavLinkAs';
import { ChevronIcon, LinksGroup, NavControlInner, type AnimatedIconHandle, type NavIcon } from './NavbarLinksGroup';

/** Nested link that keeps the playground's NavLink look (and honours the
 *  `navLinkAs` setting). */
const NavItem = ({ to, exact, label }: { to: string; exact?: boolean; label: string }) => {
	const { navLinkAs } = usePlaygroundSettings();
	return (
		<Link
			to={to}
			exact={exact}
			as={NAV_LINK_AS[navLinkAs]}
			className={navLinkAs === 'link' ? 'pg-nav-link' : ''}
			activeClassName={navLinkAs === 'link' ? 'active-link' : ''}
		>
			{label}
		</Link>
	);
};

/** Standalone top-level link (Home) with the same control look as a group. */
const NavControlLink = ({
	icon,
	label,
	to,
	exact,
}: {
	icon: NavIcon;
	label: string;
	to: string;
	exact?: boolean;
}) => {
	const { navLinkAs } = usePlaygroundSettings();
	const iconRef = useRef<AnimatedIconHandle>(null);
	return (
		<Link
			to={to}
			exact={exact}
			as={NAV_LINK_AS[navLinkAs]}
			className="pg-nav-control pg-nav-control-link"
			activeClassName={navLinkAs === 'link' ? 'active-link' : ''}
			onMouseEnter={() => iconRef.current?.startAnimation()}
			onMouseLeave={() => iconRef.current?.stopAnimation()}
		>
			<NavControlInner icon={icon} label={label} iconRef={iconRef} />
		</Link>
	);
};

const STORAGE_KEY = 'mantine-color-scheme-value';

const applyScheme = (next: 'light' | 'dark') => {
	window.localStorage.setItem(STORAGE_KEY, next);
	// The browser fires `storage` events only in other tabs, but MantineProvider's
	// manager listens for them — dispatch one so the provider (and its attribute)
	// stays in sync on this tab too.
	window.dispatchEvent(
		new StorageEvent('storage', { key: STORAGE_KEY, newValue: next, storageArea: window.localStorage })
	);
};

const ThemeToggle = () => {
	const [scheme, setScheme] = useState<'auto' | 'light' | 'dark'>(() => {
		const stored = window.localStorage.getItem(STORAGE_KEY);
		return stored === 'light' || stored === 'dark' || stored === 'auto' ? stored : 'auto';
	});
	const dark = scheme === 'dark' || (scheme === 'auto' && window.matchMedia('(prefers-color-scheme: dark)').matches);
	const label = `Switch to ${dark ? 'light' : 'dark'} theme`;
	return (
		<button
			type="button"
			className="pg-icon-button"
			onClick={() => {
				const next = dark ? 'light' : 'dark';
				setScheme(next);
				applyScheme(next);
			}}
			aria-label={label}
		>
			{dark ? <SunIcon size={19} /> : <MoonIcon size={19} />}
		</button>
	);
};

export const PlaygroundNav = ({
	navOpened,
	onToggleNav,
	onNavigate,
}: {
	navOpened: boolean;
	onToggleNav: () => void;
	onNavigate: () => void;
}) => {
	const { showCacheVisualizer, setShowCacheVisualizer } = usePlaygroundSettings();
	const settingsIconRef = useRef<AnimatedIconHandle>(null);
	return (
		<>
			<AppShell.Header className="pg-header">
				<div className="pg-brand-wrap">
					<a
						className="pg-brand-link"
						href="https://www.npmjs.com/package/clear-react-router"
						target="_blank"
						rel="noopener noreferrer"
						aria-label="Clear Router playground — npm package (opens in new tab)"
					>
						<span className="pg-brand-mark" aria-hidden="true">
							<RouteIcon size={20} />
						</span>
						<span className="pg-brand-copy">
							<span className="pg-brand">Clear React Router</span>
							<span className="pg-brand-tag">playground</span>
						</span>
					</a>
					<div className="pg-brand-controls">
						<button
							type="button"
							role="switch"
							aria-checked={showCacheVisualizer}
							aria-label="visualize cache"
							className="pg-cache-switch pg-switch"
							onClick={() => setShowCacheVisualizer(!showCacheVisualizer)}
						>
							<span className="pg-switch-track" aria-hidden="true">
								<span className="pg-switch-thumb" />
							</span>
							<span className="pg-switch-label">visualize cache</span>
						</button>
						<ThemeToggle />
						<Link to="/playground/settings" aria-label="Settings" className="pg-gear-link pg-icon-button">
							<SettingsIcon size={19} aria-hidden="true" />
						</Link>
						<Burger
							opened={navOpened}
							onClick={onToggleNav}
							aria-label={navOpened ? 'Close navigation menu' : 'Open navigation menu'}
							className="pg-icon-button pg-burger"
							size={18}
							lineSize={2}
						/>
					</div>
				</div>
			</AppShell.Header>
			<AppShell.Navbar
				className="pg-navbar"
				aria-label="Playground"
				onClick={(event: React.MouseEvent) => {
					if ((event.target as HTMLElement).closest('a')) onNavigate();
				}}
			>
				<ScrollArea className="pg-navbar-links" type="hover" scrollbarSize={6}>
					<div>
						<NavControlLink to="/playground" exact icon={HouseIcon} label="Home" />
						<LinksGroup icon={CompassIcon} label="Navigation" initiallyOpened>
							<NavItem to="/playground/nest" label="Nested" />
							<NavItem to="/playground/guard" label="Guards" />
							<NavItem to="/playground/blocker" label="Blocker" />
							<NavItem to="/playground/scroll" label="Scroll" />
						</LinksGroup>
						<LinksGroup icon={DatabaseIcon} label="Data loading" initiallyOpened>
							<NavItem to="/playground/cache" exact label="Cache" />
							<NavItem to="/playground/retry" label="Retry" />
							<NavItem to="/playground/retry-raw" label="No-retry" />
							<NavItem to="/playground/prefetch" label="Prefetch" />
							<NavItem to="/playground/optimistic" label="Optimistic" />
							<NavItem to="/playground/deferred" label="Deferred" />
							<NavItem to="/playground/live" label="Live" />
						</LinksGroup>
						<LinksGroup icon={SlidersHorizontalIcon} label="Data management" initiallyOpened>
							<NavItem to="/playground/actions" label="Actions" />
							<NavItem to="/playground/cache/external/CLR" label="External cache" />
							<NavItem to="/playground/search" label="Search" />
						</LinksGroup>
					</div>
				</ScrollArea>
				<div className="pg-navbar-footer">
					<Link
						to="/playground/settings"
						className="pg-user-button"
						onMouseEnter={() => settingsIconRef.current?.startAnimation()}
						onMouseLeave={() => settingsIconRef.current?.stopAnimation()}
					>
						<span className="pg-user-avatar" aria-hidden="true">
							<SettingsIcon ref={settingsIconRef} size={18} duration={1} />
						</span>
						<span className="pg-user-copy">
							<span className="pg-user-name">Settings</span>
						</span>
						<ChevronIcon opened={false} />
					</Link>
				</div>
			</AppShell.Navbar>
		</>
	);
};
