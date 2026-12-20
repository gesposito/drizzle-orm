# Benchmarks

Runtime benchmarks of the ORM, on [mitata](https://github.com/evanwashere/mitata). They only measure: `pnpm test` is
what checks that results are right.

```sh
pnpm bench                        # everything, on Bun
pnpm bench requests/              # only the benchmarks whose name matches the filter, a regular expression
pnpm bench --save before.json     # also write the results to a file
pnpm bench:compare before.json after.json
pnpm bench:node                   # the same on Node, takes the same arguments
```

The driver is a stub: a `node-postgres` client that answers at once with rows made in memory, in the shape the driver
gives them. What is timed is the work of the ORM alone, with no network and no database.

| File                  | What it runs                                                                                                             |
| --------------------- | ------------------------------------------------------------------------------------------------------------------------ |
| `build.bench.ts`      | Building a query and rendering it to SQL                                                                                 |
| `execute.bench.ts`    | Selects and an insert, prepared or not                                                                                   |
| `relational.bench.ts` | Relational queries with nested relations                                                                                 |
| `requests.bench.ts`   | The requests of [drizzle-benchmarks](https://github.com/drizzle-team/drizzle-benchmarks), one by one and as its weighted mix |
| `decode.bench.ts`     | The text of a date or a time to a `Date`                                                                                 |

`[jit]` and `[default]` in a name say which row mappers the database uses: `drizzle({ jit: true })` or not.

## Reading the numbers

- The mappers of relational queries change the rows they are given, so those benchmarks make new rows for every query.
  Take the time of the `rows only` benchmark next to them off theirs.
- Run nothing else at the same time, and compare two runs of the same filter: what ran earlier in the process changes
  how the engine optimizes what runs later. A difference of a few percent between two runs is noise.
- `bench:node` bundles the suite before running it. Running the sources with `tsx` instead keeps the names of
  functions by wrapping every function made at run time, which was 14% of the time of a prepared query.
- Rows have timestamps that all differ. JavaScriptCore remembers the last date text it parsed, so rows that repeat one
  value look cheaper to decode than real ones.
