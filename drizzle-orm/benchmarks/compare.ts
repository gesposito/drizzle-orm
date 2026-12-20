/**
 * Compares two result files written by `pnpm bench --save <file>`.
 *
 * ```sh
 * pnpm bench:compare before.json after.json
 * ```
 */
import { readFileSync } from 'node:fs';

type Results = Record<string, { avg: number; p50: number; p99: number }>;

const [beforePath, afterPath] = process.argv.slice(2);
if (!beforePath || !afterPath) {
	console.error('Usage: pnpm bench:compare <before.json> <after.json>');
	process.exit(1);
}

const before: Results = JSON.parse(readFileSync(beforePath, 'utf8'));
const after: Results = JSON.parse(readFileSync(afterPath, 'utf8'));

function formatTime(ns: number): string {
	if (ns < 1e3) return `${ns.toFixed(1)} ns`;
	if (ns < 1e6) return `${(ns / 1e3).toFixed(2)} µs`;
	return `${(ns / 1e6).toFixed(2)} ms`;
}

const rows = Object.keys(before)
	.filter((name) => name in after)
	.map((name) => {
		const from = before[name]!.p50;
		const to = after[name]!.p50;
		return [name, formatTime(from), formatTime(to), `${(from / to).toFixed(2)}x`] as const;
	});

const header = ['benchmark', 'before', 'after', 'speedup'] as const;
const widths = header.map((title, column) => Math.max(title.length, ...rows.map((row) => row[column]!.length)));

for (const row of [header, widths.map((width) => '-'.repeat(width)), ...rows]) {
	const [name, ...numbers] = row.map((cell, column) =>
		column === 0 ? cell.padEnd(widths[column]!) : cell.padStart(widths[column]!)
	);
	console.log([name, ...numbers].join('  '));
}
