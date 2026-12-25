import { router } from '../instance';

/**
 * Route params of the current location.
 *
 * - `useParams()` — plain record, convenient but key typos are NOT caught.
 * - `useParams<{ ... }>()` — manual shape.
 */
export const useParams = <T = Record<string, string>>(): T => router.hooks.useParams() as T;
