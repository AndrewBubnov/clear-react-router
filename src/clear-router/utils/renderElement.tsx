import { cloneElement, type ComponentType, type ReactElement } from 'react';
import type { RenderElement } from '../types';

export const renderElement = (Component?: RenderElement, props?: Record<string, unknown>): ReactElement | null => {
	if (!Component) return null;
	if (typeof Component !== 'function') {
		// Ready-made element (e.g. errorElement={<ErrorPage />}): inject the
		// caller's props via clone so the error contract holds for this form too.
		const element = Component as ReactElement<Record<string, unknown>>;
		return props ? cloneElement(element, props) : element;
	}
	const C = Component as ComponentType;
	return <C {...props} />;
};
