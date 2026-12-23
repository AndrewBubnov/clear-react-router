import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

// The library bundle is built once per release and consumed from dist. Its dev
// warnings must survive that build and stay switchable by the consumer's
// NODE_ENV replacement, so inspect both the emitted text and the real behavior.
const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const distPath = join(repoRoot, 'src', 'clear-router', 'dist', 'index.js');

if (!existsSync(distPath)) {
	console.error('[check-library-dist] src/clear-router/dist/index.js is missing — run the library build first.');
	process.exit(1);
}

const problems = [];
// Both entries share one kernel chunk (a single module instance), so the
// warning/guard inventory covers every emitted file, not just index.js.
const testingPath = join(repoRoot, 'src', 'clear-router', 'dist', 'testing.js');
if (!existsSync(testingPath))
	problems.push('src/clear-router/dist/testing.js is missing — the testing subpath was not built.');
const chunksDir = join(repoRoot, 'src', 'clear-router', 'dist', 'chunks');
const distFiles = [
	distPath,
	...(existsSync(testingPath) ? [testingPath] : []),
	...(existsSync(chunksDir) ? readdirSync(chunksDir).filter(name => name.endsWith('.js')).map(name => join(chunksDir, name)) : []),
];
const source = distFiles.map(file => readFileSync(file, 'utf8')).join('\n');
const warnCallCount = (source.match(/\bconsole\.warn\s*\(/g) ?? []).length;
const nodeEnvGuardCount = (source.match(/\bprocess\.env\.NODE_ENV\b/g) ?? []).length;

if (warnCallCount === 0) problems.push('the library bundle contains no console.warn calls — dev warnings were stripped.');
if (nodeEnvGuardCount === 0) problems.push('the library bundle contains no process.env.NODE_ENV guard.');
if (source.includes('import.meta.env.DEV'))
	problems.push('the library bundle still gates warnings through import.meta.env.DEV.');

// Warning paths that cannot be driven without a mounted browser app still have
// to ship in the single-file bundle.
const requiredWarnings = [
	'declares a loader and children',
	'repeats the parent prefix',
	'is shadowed by',
	'same match shape',
	'Catch-all route',
	'never matches: the parent route',
	'no errorElement is declared',
	'raw route objects',
	'matched no route',
	'background revalidation failed',
	'Could not find element with ID',
	'params prop only applies',
];
for (const fragment of requiredWarnings) {
	if (!source.includes(fragment)) problems.push(`A dev warning is missing from the library bundle: "${fragment}".`);
}

const triggerWarnings = async mod => {
	const element = () => null;
	mod.createRouter([
		{
			path: '/parent',
			element,
			loader: async () => 'data',
			children: [{ path: 'child', element }],
		},
	]);
	mod.createRouter([{ path: '/users', element, children: [{ path: '/users/details', element }] }]);
	mod.createRouter([
		{ path: '/items/:id', element },
		{ path: '/items/new', element },
	]);
	mod.createRouter([
		{ path: '/*', element },
		{ path: '/later', element },
	]);
	mod.createRouter([{ path: '/section', element, children: [{ path: '', element }] }]);
	mod.createRouter([
		{ path: '/dup', element },
		{ path: '/dup', element },
	]);
	await mod.useInvalidate()('/missing');
};

const captureWarnings = async mod => {
	const warnings = [];
	const originalWarn = console.warn;
	console.warn = (...args) => warnings.push(args.join(' '));
	try {
		await triggerWarnings(mod);
	} finally {
		console.warn = originalWarn;
	}
	return warnings;
};

const originalNodeEnv = process.env.NODE_ENV;
try {
	const distUrl = pathToFileURL(distPath).href;
	process.env.NODE_ENV = 'development';
	const developmentModule = await import(`${distUrl}?node-env=development`);
	const developmentWarnings = await captureWarnings(developmentModule);
	if (developmentWarnings.length < 5)
		problems.push(`Expected at least 5 dev warnings from dist, got ${developmentWarnings.length}.`);

	process.env.NODE_ENV = 'production';
	const productionWarnings = await captureWarnings(await import(`${distUrl}?node-env=production`));
	if (productionWarnings.length !== 0)
		problems.push(`Expected no production warnings from dist, got ${productionWarnings.length}.`);

	// Native ESM / CDN browsers have no `process` global at all: the same
	// calls must not throw (ReferenceError) and stay silent.
	const realProcess = globalThis.process;
	delete globalThis.process;
	let missingProcessWarnings;
	try {
		missingProcessWarnings = await captureWarnings(developmentModule);
	} catch (error) {
		problems.push(`dist throws without a process global: ${error}`);
	} finally {
		globalThis.process = realProcess;
	}
	if (missingProcessWarnings && missingProcessWarnings.length !== 0)
		problems.push(`Expected no warnings without a process global, got ${missingProcessWarnings.length}.`);

	if (problems.length) {
		for (const problem of problems) console.error(`[check-library-dist] ${problem}`);
		process.exitCode = 1;
	} else {
		console.log(
			`[check-library-dist] OK — ${warnCallCount} console.warn call sites, ${nodeEnvGuardCount} NODE_ENV guards, ` +
				`${developmentWarnings.length} warnings in development, ${productionWarnings.length} in production, ` +
					`${missingProcessWarnings.length} without a process global.`
		);
	}
} finally {
	if (originalNodeEnv === undefined) delete process.env.NODE_ENV;
	else process.env.NODE_ENV = originalNodeEnv;
}
