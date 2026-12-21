// A loader/beforeLoad failure with no errorElement on the route and no
// defaultErrorElement on <Router> renders an empty page div — silently, in dev
// and in production alike. The warning points at the missing declaration once
// per route. Lives outside Router.tsx so the file stays component-only
// (react-refresh).
const warnedPatterns = new Set<string>();
/** Test escape hatch: clears the once-per-route dev warning registry. */
export const resetMissingErrorElementWarnings = () => {
	warnedPatterns.clear();
};

export const warnIfMissingErrorElement = (pattern: string) => {
	const isDev = process.env.NODE_ENV !== 'production';
	if (!isDev) return;
	if (warnedPatterns.has(pattern)) return;
	warnedPatterns.add(pattern);
	console.warn(
		`[clear-router]: a loader or beforeLoad on route "${pattern}" failed, but no errorElement is declared on the route and no defaultErrorElement is set on <Router> — the page renders nothing. Add \`errorElement: ({ error }) => ...\` to the route or pass \`defaultErrorElement\` to <Router>.`
	);
};
