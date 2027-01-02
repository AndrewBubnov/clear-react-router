import { execFileSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const integrationDir = dirname(fileURLToPath(import.meta.url));
const packageRoot = resolve(integrationDir, '..', '..');
const cli = join(packageRoot, 'bin', 'skill.mjs');

const run = (args: string[], env: Record<string, string> = {}, cwd = packageRoot) =>
	execFileSync(process.execPath, [cli, ...args], { env: { ...process.env, ...env }, cwd, encoding: 'utf8' });

describe('bin/skill.mjs (npx clear-react-router skill)', () => {
	it('print writes the skill document', () => {
		const out = run(['skill']);
		expect(out).toContain('name: clear-react-router');
		expect(out).toContain('# clear-react-router');
		// The version stamp comes from package.json (publish-only) — never a bare
		// 'undefined' placeholder.
		expect(out).not.toContain('@undefined');
		expect(out).not.toContain('${packageVersion}');
	});

	it('install copies SKILL.md and references into the target directory', () => {
		const target = mkdtempSync(join(tmpdir(), 'crr-skill-'));
		try {
			run(['skill', 'install', '--to', target]);
			const skillDir = join(target, 'clear-react-router');
			const installed = readFileSync(join(skillDir, 'SKILL.md'), 'utf8');
			expect(installed).toContain('name: clear-react-router');
			// Installed copies carry the version stamp too (staleness check).
			expect(installed).not.toContain('@undefined');
			expect(installed).not.toContain('${packageVersion}');
			expect(existsSync(join(skillDir, 'references', 'routes-and-loaders.md'))).toBe(true);
			expect(existsSync(join(skillDir, 'references', 'search-params-state.md'))).toBe(true);
			expect(existsSync(join(skillDir, 'references', 'navigation-blocking-invalidation.md'))).toBe(true);
		} finally {
			rmSync(target, { recursive: true, force: true });
		}
	});

	it('install without --to writes into cwd/.claude/skills', () => {
		const cwd = mkdtempSync(join(tmpdir(), 'crr-install-'));
		try {
			run(['skill', 'install'], {}, cwd);
			const skillDir = join(cwd, '.claude', 'skills', 'clear-react-router');
			expect(existsSync(join(skillDir, 'SKILL.md'))).toBe(true);
			expect(existsSync(join(skillDir, 'references', 'routes-and-loaders.md'))).toBe(true);
		} finally {
			rmSync(cwd, { recursive: true, force: true });
		}
	});

	it('hint stays silent under CI and in self-install, prints otherwise', () => {
		expect(run(['hint'], { CI: '1' })).toBe('');
		expect(run(['hint'], { CLEAR_ROUTER_NO_HINTS: '1' })).toBe('');
		// The repository root package is named "router" — the self-install guard.
		expect(run(['hint'], { CI: '' }, resolve(packageRoot, '..', '..'))).toBe('');
		const foreign = mkdtempSync(join(tmpdir(), 'crr-foreign-'));
		try {
			writeFileSync(join(foreign, 'package.json'), JSON.stringify({ name: 'some-app' }));
			expect(run(['hint'], { CI: '' }, foreign)).toContain('skills/clear-react-router/SKILL.md');
		} finally {
			rmSync(foreign, { recursive: true, force: true });
		}
	});
});

// Publish wiring: the manifest exists only on the publish branch, where these
// assertions activate — npx needs the bin entry and files must ship the script.
const manifestPath = join(packageRoot, 'package.json');
describe.runIf(existsSync(manifestPath))('publish manifest wiring', () => {
	it('binds the CLI to the package command name', () => {
		const manifest = JSON.parse(readFileSync(manifestPath, 'utf8'));
		expect(manifest.bin?.['clear-react-router']).toBe('bin/skill.mjs');
		expect(existsSync(join(packageRoot, 'bin', 'skill.mjs'))).toBe(true);
	});
	it('ships bin and skills in the tarball', () => {
		const manifest = JSON.parse(readFileSync(manifestPath, 'utf8'));
		expect(manifest.files).toContain('bin');
		expect(manifest.files).toContain('skills');
	});
});
