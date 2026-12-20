/**
 * Runtime benchmarks for the hot paths of the ORM: entity checks, query building, and response mapping.
 *
 * ```sh
 * pnpm bench                        # everything, on Node
 * pnpm bench build/                 # only the benchmarks whose name matches the filter
 * pnpm bench --save before.json     # also write the results to a file
 * pnpm bench:compare before.json after.json
 * bun benchmarks/index.ts           # the same suite on Bun
 * ```
 */
import { run } from 'mitata';
import { writeFileSync } from 'node:fs';

const args = process.argv.slice(2);
const saveIndex = args.indexOf('--save');
const saveTo = saveIndex === -1 ? undefined : args.splice(saveIndex, 2)[1];
const filter = args[0];

await import('./entity.bench.ts');
await import('./build.bench.ts');
await import('./execute.bench.ts');
await import('./relational.bench.ts');
await import('./sqlite.bench.ts');

const { benchmarks } = await run({ filter: filter ? new RegExp(filter) : undefined, throw: true });

if (saveTo) {
	const results: Record<string, { avg: number; p50: number; p99: number }> = {};
	for (const { alias, runs } of benchmarks) {
		const stats = runs[0]?.stats;
		if (stats) {
			results[alias] = { avg: stats.avg, p50: stats.p50, p99: stats.p99 };
		}
	}
	writeFileSync(saveTo, JSON.stringify(results, null, '\t'));
}
