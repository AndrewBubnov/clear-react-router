// The `params` prop silently does nothing with `to` (there is no pattern to
// fill); warn once per `to` so a broken dynamic href cannot hide behind a
// rerender. Lives outside Link.tsx so the file stays component-only
// (react-refresh), and tests can check the guard without rendering it.
const linkParamsWarnings = new Set<string>();
/** Test escape hatch: clears the once-per-`to` dev warning registry. */
export const resetLinkParamsWarnings = () => linkParamsWarnings.clear();

export const warnIfLinkParamsWithoutPath = (to: string, hasPath: boolean, hasParams: boolean) => {
	const isDev = process.env.NODE_ENV !== 'production';
	if (!isDev || hasPath || !hasParams) return;
	if (linkParamsWarnings.has(to)) return;
	linkParamsWarnings.add(to);
	console.warn(
		`[clear-router] <Link to="${to}" params={{...}}>: the params prop only applies with the path prop and is ignored here — the href keeps the raw pattern. Use <Link path="/tasks/:taskId" params={{...}}> instead.`
	);
};
