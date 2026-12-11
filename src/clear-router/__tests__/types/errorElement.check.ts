import { createElement } from 'react';
import { Router, createRouter } from '../../index';

// The error contract is expressible in types: the runtime injects exactly
// `{ error: Error }` (loader or beforeLoad failure) into errorElement /
// defaultErrorElement, so the declared types say so. A bare component with the
// required prop is accepted, an element is accepted, and a destructured
// callback gets `error` contextually typed — no manual annotation needed.
const RouteError = ({ error }: { error: Error }) => `${error.message}`;

const typedRoutes = createRouter([
	{ path: '/component', element: null, errorElement: RouteError },
	{ path: '/contextual', element: null, errorElement: ({ error }) => `${error.message}` },
	{ path: '/element', element: null, errorElement: createElement('div') },
]);
export const typedProbe = typedRoutes;

const routerProps: Parameters<typeof Router>[0] = {
	routes: typedRoutes,
	defaultErrorElement: ({ error }) => `${error.message}`,
};
export const propsProbe = routerProps;

// Narrowing decision: extra required props are outside the injection contract
// — declare them optional or supply them through the callback form.
const wideRoutes = createRouter([
	{
		path: '/wide',
		element: null,
		// @ts-expect-error — `extra` is not part of the error injection contract
		errorElement: ({ error, extra }: { error: Error; extra: string }) => `${error.message}${extra}`,
	},
]);
export const wideProbe = wideRoutes;
