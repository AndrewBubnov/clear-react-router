import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

// The library bundle is built once per release and consumed from dist. Its dev
// warnings must survive that build and stay switchable by the consumer's
// NODE_ENV replacement, so inspect both the emitted text and the real behavior.
//
// The gate is evaluated ONCE at module load (see isDev in utils), which is what
// lets a consumer minifier fold it away in production. The behavior checks
// therefore run in child processes — one fresh import per environment — since a
// cache-busting query on the entry URL still reuses the shared kernel chunk
// module (and its already-evaluated gate) within one process.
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

// Runs in a child process with a fresh dist import. Scenarios: NODE_ENV=development,
// NODE_ENV=production, and no `process` global at all (native ESM / CDN browsers).
const childScript = `
const mod = await import(${JSON.stringify(pathToFileURL(distPath).href)});
const element = () => null;
const warnings = [];
const originalWarn = console.warn;
console.warn = (...args) => warnings.push(args.join(' '));
try {
	mod.createRouter([
		{ path: '/parent', element, loader: async () => 'data', children: [{ path: 'child', element }] },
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
} finally {
	console.warn = originalWarn;
}
process.stdout.write(JSON.stringify({ count: warnings.length }));
`;

const runScenario = (label, env) => {
	const result = spawnSync(process.execPath, ['--input-type=module', '-e', childScript], {
		encoding: 'utf8',
		env,
	});
	if (result.status !== 0) {
		problems.push(`dist scenario "${label}" crashed: ${(result.stderr || '').trim().split('\n').slice(-3).join(' ')}`);
		return null;
	}
	try {
		return JSON.parse(result.stdout.trim()).count;
	} catch {
		problems.push(`dist scenario "${label}" produced unparseable output: ${result.stdout.trim().slice(0, 120)}`);
		return null;
	}
};

const baseEnv = { ...process.env };
delete baseEnv.NODE_ENV;

const developmentCount = runScenario('development', { ...baseEnv, NODE_ENV: 'development' });
if (developmentCount !== null && developmentCount < 5)
	problems.push(`Expected at least 5 dev warnings from dist, got ${developmentCount}.`);

const productionCount = runScenario('production', { ...baseEnv, NODE_ENV: 'production' });
if (productionCount !== null && productionCount !== 0)
	problems.push(`Expected no production warnings from dist, got ${productionCount}.`);

// Missing-process scenario: the gate is a bare read by design (see isDev in
// utils), so importing without a `process` global must throw ReferenceError
// at load — that IS the documented surface. Deleting the global outright
// breaks Node's own CJS loader for the react peer before our code runs, so
// the child preloads react first, then deletes `process`, then imports the
// real dist entry: any wrapper (try/catch, typeof, globalThis) that swallows
// the read would import cleanly here and fail this check.
const missingProcessScript = `
const writeResult = process.stdout.write.bind(process.stdout);
await import('react');
await import('react/jsx-runtime');
const realProcess = globalThis.process;
delete globalThis.process;
let importErrorName = null;
try {
	await import(${JSON.stringify(pathToFileURL(distPath).href + '?no-process=1')});
} catch (error) {
	importErrorName = error ? error.name : null;
} finally {
	globalThis.process = realProcess;
}
writeResult(JSON.stringify({ importErrorName }));
`;
const missingProcessThrows = (() => {
	const result = spawnSync(process.execPath, ['--input-type=module', '-e', missingProcessScript], {
		encoding: 'utf8',
		env: baseEnv,
		cwd: repoRoot,
	});
	if (result.status !== 0) {
		problems.push(`dist missing-process scenario crashed: ${(result.stderr || '').trim().split('\n').slice(-3).join(' ')}`);
		return false;
	}
	try {
		const parsed = JSON.parse(result.stdout.trim());
		if (parsed.importErrorName !== 'ReferenceError') {
			problems.push(
				`Expected dist import without a process global to throw ReferenceError, got ${String(parsed.importErrorName)}.`
			);
			return false;
		}
		return true;
	} catch {
		problems.push(`dist (no process) produced unparseable output: ${result.stdout.trim().slice(0, 120)}`);
		return false;
	}
})();

if (problems.length) {
	for (const problem of problems) console.error(`[check-library-dist] ${problem}`);
	process.exitCode = 1;
} else {
	console.log(
		`[check-library-dist] OK — ${warnCallCount} console.warn call sites, ${nodeEnvGuardCount} NODE_ENV guards, ` +
			`${developmentCount} warnings in development, ${productionCount} in production, ` +
				`bare NODE_ENV gate (import without process throws ReferenceError: ${missingProcessThrows}).`
	);
}
