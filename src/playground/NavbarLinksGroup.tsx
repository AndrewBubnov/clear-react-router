import {
	useRef,
	useState,
	type ForwardRefExoticComponent,
	type ReactNode,
	type Ref,
	type RefAttributes,
} from 'react';
import { Box, Collapse, Group, ThemeIcon, UnstyledButton } from '@mantine/core';

export type AnimatedIconHandle = {
	startAnimation: () => void;
	stopAnimation: () => void;
};

export type NavIcon = ForwardRefExoticComponent<
	{
		size?: number;
		color?: string;
		isAnimated?: boolean;
		duration?: number;
	} & RefAttributes<AnimatedIconHandle>
>;

export const ChevronIcon = ({ opened }: { opened: boolean }) => (
	<svg
		className={`pg-nav-chevron${opened ? ' is-open' : ''}`}
		viewBox="0 0 24 24"
		width="16"
		height="16"
		fill="none"
		stroke="currentColor"
		strokeWidth="1.5"
		strokeLinecap="round"
		strokeLinejoin="round"
		aria-hidden="true"
	>
		<path d="m9 18 6-6-6-6" />
	</svg>
);

/** Shared control body: ThemeIcon + label on the left, optional slot on the
 *  right (used for the chevron on collapsible groups). */
export const NavControlInner = ({
	icon: Icon,
	label,
	iconRef,
	children,
}: {
	icon: NavIcon;
	label: string;
	iconRef?: Ref<AnimatedIconHandle>;
	children?: ReactNode;
}) => (
	<Group justify="space-between" gap={0}>
		<Box style={{ display: 'flex', alignItems: 'center' }}>
			<ThemeIcon variant="light" size={30}>
				<Icon ref={iconRef} size={18} duration={1} />
			</ThemeIcon>
			<Box ml="md">{label}</Box>
		</Box>
		{children}
	</Group>
);

/** Mantine UI's NavbarLinksGroup pattern: an UnstyledButton control with a
 *  ThemeIcon, label and rotating chevron, plus a Collapse for nested links. */
export const LinksGroup = ({
	icon,
	label,
	initiallyOpened = false,
	children,
}: {
	icon: NavIcon;
	label: string;
	initiallyOpened?: boolean;
	children: ReactNode;
}) => {
	const [opened, setOpened] = useState(initiallyOpened);
	const iconRef = useRef<AnimatedIconHandle>(null);

	return (
		<>
			<UnstyledButton
				type="button"
				onClick={() => setOpened(value => !value)}
				onMouseEnter={() => iconRef.current?.startAnimation()}
				onMouseLeave={() => iconRef.current?.stopAnimation()}
				className="pg-nav-control"
				aria-expanded={opened}
			>
				<NavControlInner icon={icon} label={label} iconRef={iconRef}>
					<ChevronIcon opened={opened} />
				</NavControlInner>
			</UnstyledButton>
			<Collapse expanded={opened}>
				<div className="pg-nav-group-links">{children}</div>
			</Collapse>
		</>
	);
};
