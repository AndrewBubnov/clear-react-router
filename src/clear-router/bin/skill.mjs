#!/usr/bin/env node
// Agent-skill helper: prints the bundled SKILL.md, installs it into a
// skills directory agent harnesses scan, or emits the postinstall hint.
import { copyFileSync, mkdirSync, readFileSync, readdirSync, existsSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const packageRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const skillRoot = join(packageRoot, 'skills');
const skillName = 'clear-react-router';
const skillDir = join(skillRoot, skillName);

const hint = () => {
	const cwdPackage = join(process.cwd(), 'package.json');
	const isSelfInstall =
		existsSync(cwdPackage) &&
		(() => {
			try {
				return ['clear-react-router', 'router'].includes(JSON.parse(readFileSync(cwdPackage, 'utf8')).name);
			} catch {
				return false;
			}
		})();
	if (process.env.CI || process.env.CLEAR_ROUTER_NO_HINTS || isSelfInstall) return;
	console.log(
		`[clear-react-router] AI skill bundled: skills/${skillName}/SKILL.md — ` +
			`run "npx ${skillName} skill" to print it or "npx ${skillName} skill install" to install it for your agent`
	);
};

// The version lives in package.json, which ships with the published package
// (it is absent on the development branch). Agents see which release the
// printed/installed skill describes; appended after the body so the frontmatter
// stays first for parsers.
const packageVersion = (() => {
	try {
		return JSON.parse(readFileSync(join(packageRoot, 'package.json'), 'utf8')).version;
	} catch {
		return '';
	}
})();

const skillBody = () => {
	const body = readFileSync(join(skillDir, 'SKILL.md'), 'utf8');
	return packageVersion ? `${body}\n<!-- clear-react-router@${packageVersion} -->\n` : body;
};

const print = () => {
	process.stdout.write(skillBody());
};

const targets = () => {
	const i = process.argv.indexOf('--to');
	const to = i === -1 || i === process.argv.length - 1 ? undefined : process.argv[i + 1];
	const base = to ? resolve(to) : join(process.cwd(), '.claude', 'skills');
	return join(base, skillName);
};

const install = () => {
	const target = targets();
	mkdirSync(target, { recursive: true });
	// Installed copies carry the same version stamp as print output, so a
	// later reader can tell whether the installed skill is stale.
	writeFileSync(join(target, 'SKILL.md'), skillBody());
	const refs = join(target, 'references');
	mkdirSync(refs, { recursive: true });
	for (const file of readdirSync(join(skillDir, 'references'))) {
		copyFileSync(join(skillDir, 'references', file), join(refs, file));
	}
	console.log(`Installed the ${skillName}${packageVersion ? `@${packageVersion}` : ''} skill to ${target}`);
};

// `skill` / `skill install` are the documented npx forms (README, agent skill);
// bare print/install/hint stay for direct runs.
const [, , command = 'print', sub] = process.argv;
const action = command === 'skill' ? (sub ?? 'print') : command;
if (action === 'print') print();
else if (action === 'install') install();
else if (action === 'hint') hint();
else {
	console.error(`Unknown command "${command}". Usage: ${skillName} [skill [install] | print | install | hint]`);
	process.exit(1);
}
