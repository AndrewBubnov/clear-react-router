import { type ComponentType, lazy, type ReactElement, Suspense } from 'react';

export const createLazyComponent = (importFn: () => Promise<{ default: unknown }>, fallback?: unknown) => {
	const load = () => importFn().then(module => ({ default: (module.default || module) as ComponentType<unknown> }));
	const LazyComp = lazy(load);
	// Forward props (e.g. `error` for a lazy errorElement): dropping them made
	// lazy error components render without the error they exist to display.
	const Component = (props: Record<string, unknown>) => (
		<Suspense
			fallback={typeof fallback === 'function' ? (fallback as () => ReactElement)() : (fallback as ReactElement) || null}
		>
			<LazyComp {...props} />
		</Suspense>
	);
	return { Component, preloadElement: load };
};
