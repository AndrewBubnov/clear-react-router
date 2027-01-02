import { readFileSync, readdirSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..', '..');
const docsDir = join(repoRoot, 'src', 'clear-router', 'skills', 'clear-react-router');
const packageDir = resolve(docsDir, '..', '..');
const docFiles = [
	join(repoRoot, 'README.md'),
	join(docsDir, 'SKILL.md'),
	...readdirSync(join(docsDir, 'references')).map(f => join(docsDir, 'references', f)),
];

const cellCount = (row: string): number => {
	let s = row.trim();
	if (s.startsWith('|')) s = s.slice(1);
	if (s.endsWith('|')) s = s.slice(0, -1);
	// `\|` is a literal pipe inside a cell, not a column separator.
	return s.replace(/\\\|/g, '\u0000').split('|').length;
};

const isSeparator = (row: string): boolean => {
	const cells = row.trim().replace(/^\|/, '').replace(/\|$/, '').split('|');
	return cells.length > 0 && cells.every(c => /^[\s:-]+$/.test(c) && c.includes('-'));
};

/** Markdown tables: consecutive non-empty lines whose first non-space char is `|`. */
const tables = (text: string): string[][] => {
	const out: string[][] = [];
	let current: string[] = [];
	for (const line of text.split('\n')) {
		if (line.trimStart().startsWith('|')) {
			current.push(line);
		} else if (current.length) {
			out.push(current);
			current = [];
		}
	}
	if (current.length) out.push(current);
	return out;
};

describe('documentation hygiene', () => {
	it('every doc file keeps its H1 title', () => {
		for (const file of docFiles) {
			const text = readFileSync(file, 'utf8');
			// A doc whose H1 vanished (mangled by a bad edit) silently loses its
			// title for every renderer and skill parser — shipped like that once.
			expect(
				text.split('\n').some(line => /^# \S/.test(line)),
				`${file}: no H1 title`
			).toBe(true);
		}
	});

	it('package copies are byte-identical to their sources', () => {
		const pairs: [string, string][] = [
			[join(repoRoot, 'README.md'), join(packageDir, 'README.md')],
			[join(repoRoot, 'CHANGELOG.md'), join(packageDir, 'CHANGELOG.md')],
			[join(repoRoot, 'public', 'llms.txt'), join(packageDir, 'llms.txt')],
		];
		for (const [source, copy] of pairs) {
			expect(readFileSync(copy, 'utf8'), `${copy} drifted from ${source}`).toBe(readFileSync(source, 'utf8'));
		}
	});

	it('root and library package versions stay in sync', () => {
		const rootVersion = JSON.parse(readFileSync(join(repoRoot, 'package.json'), 'utf8')).version;
		const libraryVersion = JSON.parse(readFileSync(join(packageDir, 'package.json'), 'utf8')).version;
		expect(libraryVersion).toBe(rootVersion);
	});

	it('every markdown table is well-formed', () => {
		for (const file of docFiles) {
			const text = readFileSync(file, 'utf8');
			for (const table of tables(text)) {
				const at = `${file}:${text.split('\n').indexOf(table[0]) + 1}`;
				expect(table.length, `${at}: table needs a header and a separator row`).toBeGreaterThanOrEqual(2);
				const header = cellCount(table[0]);
				const separator = table[1];
				expect(isSeparator(separator), `${at}: second row is not a table separator`).toBe(true);
				expect(cellCount(separator), `${at}: separator column count differs from header`).toBe(header);
				for (const row of table.slice(1)) {
					expect(cellCount(row), `${at}: row cell count differs from header`).toBe(header);
				}
			}
		}
	});
});
