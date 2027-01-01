import type { MemoryHistory, MemoryHistoryEntry, RouterHistory } from '../types';
import { encodePathname, encodeSearch, parseWindowLocation, splitPathAndSearch } from './utils';

/** Default session history: a thin wrapper over `window.history`. */
export const browserHistory: RouterHistory = {
	location: () => parseWindowLocation(window.location),
	get index() {
		if (typeof window === 'undefined' || !window.navigation?.currentEntry) return undefined;
		return () => window.navigation.currentEntry!.index;
	},
	push: (url, state) => {
		window.history.pushState(state ?? null, '', url);
	},
	replace: (url, state) => {
		const { pathname, search, hash } = window.location;
		// The router only owns pathname + search. Keep a native anchor on a same-URL commit.
		window.history.replaceState(state ?? null, '', url === pathname + search ? url + hash : url);
	},
	go: delta => {
		window.history.go(delta);
	},
	back: () => {
		window.history.back();
	},
	forward: () => {
		window.history.forward();
	},
	listen: callback => {
		const handler = () => callback();
		window.addEventListener('popstate', handler);
		return () => window.removeEventListener('popstate', handler);
	},
};

/**
 * In-memory session history: an entry stack + index, no URL bar involved.
 * `go`/`push` truncations mirror browser semantics (push drops forward
 * entries; traversals clamp at the bounds and notify only when they move).
 * `entries`/`index`/`log` are test introspection, not part of the seam.
 */
export const createMemoryHistory = (initialUrl = '/'): MemoryHistory => {
	const parse = (url: string, state: unknown): MemoryHistoryEntry => {
		// Normalize to the browser spelling (like navigate does): the router
		// stores paths/search percent-encoded, so a raw initial entry would
		// never compare equal and the first render would push a duplicate.
		const [pathname, search] = splitPathAndSearch(url);
		return { pathname: encodePathname(pathname), search: encodeSearch(search), state: state ?? null };
	};
	const stack: MemoryHistoryEntry[] = [parse(initialUrl, null)];
	let index = 0;
	const listeners = new Set<() => void>();
	const logArr: string[] = [];
	const notify = () => {
		for (const callback of [...listeners]) callback();
	};
	const move = (delta: number, label = `go:${delta}`) => {
		const next = Math.min(stack.length - 1, Math.max(0, index + delta));
		if (next === index) return;
		index = next;
		logArr.push(label);
		notify();
	};
	return {
		entries: () => stack.map(entry => ({ ...entry })),
		index: () => index,
		log: () => [...logArr],
		location: () => ({ ...stack[index]! }),
		push: (url, state) => {
			stack.length = index + 1;
			stack.push(parse(url, state));
			index++;
			logArr.push(`push:${url}`);
		},
		replace: (url, state) => {
			stack[index] = parse(url, state);
			logArr.push(`replace:${url}`);
		},
		go: move,
		back: () => move(-1, 'back'),
		forward: () => move(1, 'forward'),
		listen: callback => {
			listeners.add(callback);
			return () => {
				listeners.delete(callback);
			};
		},
	};
};
