import { router } from '../instance';

/**
 * Route params of the current location.
 *
 * - `useParams()` — plain record, convenient but key typos are NOT caught.
 * - `useParams<{ ... }>()` — manual shape. The shape must be an object type:
 *   the pre-4.0 path-literal form (`useParams<'/product/:id'>()`) no longer
 *   compiles, so stale code fails at migration instead of at runtime.
 */
export const useParams = <T extends object = Record<string, string>>(): T => router.hooks.useParams() as T;
