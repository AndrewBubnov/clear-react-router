import type { ComponentType } from 'react';
import { LAZY_MARKER, LazyComponent } from '../types';

export const lazy = <P extends Record<string, unknown>>(
	importFn: () => Promise<{ default: ComponentType<P> }>
): LazyComponent => ({
	[LAZY_MARKER]: true,
	importFn,
});
