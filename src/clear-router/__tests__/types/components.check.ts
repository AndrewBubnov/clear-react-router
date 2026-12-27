import type { ReactElement } from 'react';
import { Link, Router, type LinkProps } from '../../index';

// A component whose d.ts leaks an inferred ReactNode return compiles against
// @types/react 19 (which widened JSX to accept ReactNode) but breaks
// consumers on @types/react 18 with TS2786 — 'cannot be used as a JSX
// component'. The return type must be declared explicitly so the published
// d.ts carries ReactElement | null regardless of which @types/react built it.
type RouterIsJsxSafe = ReturnType<typeof Router> extends ReactElement | null ? true : false;
export const routerIsJsxSafe: RouterIsJsxSafe = true;

type LinkIsJsxSafe = ReturnType<typeof Link> extends ReactElement ? true : false;
export const linkIsJsxSafe: LinkIsJsxSafe = true;

// Destination props are mutually exclusive: `to` XOR `path` (+ its `params`).
// Passing both used to compile after the typed-path removal, with `path`
// silently taking the pathname while `to` still contributed its query.
export const linkToOnly: LinkProps = { to: '/a?foo=1' };
export const linkPathOnly: LinkProps = { path: '/form/:id', params: { id: '7' } };
export const linkNeither: LinkProps = {};

// @ts-expect-error to and path are mutually exclusive
export const linkBoth: LinkProps = { path: '/form', to: '/a?foo=1' };

// @ts-expect-error params applies only together with path
export const linkParamsWithTo: LinkProps = { to: '/a', params: { id: '7' } };
