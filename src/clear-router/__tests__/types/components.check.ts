import type { ReactElement } from 'react';
import { Link, Router } from '../../index';

// A component whose d.ts leaks an inferred ReactNode return compiles against
// @types/react 19 (which widened JSX to accept ReactNode) but breaks
// consumers on @types/react 18 with TS2786 — 'cannot be used as a JSX
// component'. The return type must be declared explicitly so the published
// d.ts carries ReactElement | null regardless of which @types/react built it.
type RouterIsJsxSafe = ReturnType<typeof Router> extends ReactElement | null ? true : false;
export const routerIsJsxSafe: RouterIsJsxSafe = true;

type LinkIsJsxSafe = ReturnType<typeof Link> extends ReactElement ? true : false;
export const linkIsJsxSafe: LinkIsJsxSafe = true;
