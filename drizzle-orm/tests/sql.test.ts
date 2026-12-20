import { describe, expect, test } from 'vitest';
import { aliasedTable } from '~/alias.ts';
import { CasingCache } from '~/casing.ts';
import { integer, jsonb, PgDialect, pgEnum, pgSchema, pgTable, QueryBuilder, text } from '~/pg-core/index.ts';
import { type BuildQueryConfig, Param, SQL, sql } from '~/sql/sql.ts';

const users = pgTable('users', {
	id: integer('id').primaryKey(),
	name: text('name').notNull(),
	settings: jsonb('settings'),
});
const auditLog = pgSchema('audit').table('log', {
	id: integer('id').primaryKey(),
});
const mood = pgEnum('mood', ['sad', 'happy']);

const dialect = new PgDialect();
const qb = new QueryBuilder();

function config(overrides: Partial<BuildQueryConfig> = {}): BuildQueryConfig {
	return {
		casing: new CasingCache(),
		escapeName: (name) => `"${name}"`,
		escapeParam: (num) => `$${num + 1}`,
		escapeString: (str) => `'${str}'`,
		...overrides,
	};
}

describe('sql rendering', () => {
	test('identifiers', () => {
		const u = aliasedTable(users, 'u');

		expect(
			dialect.sqlToQuery(
				sql`${users} ${users.id} ${auditLog} ${auditLog.id} ${u} ${u.id} ${sql.identifier('a b')} ${mood} ${
					sql.raw('raw')
				}`,
			),
		).toEqual({
			sql: '"users" "users"."id" "audit"."log" "audit"."log"."id" "u" "u"."id" "a b" "mood" raw',
			params: [],
		});
	});

	test('params', () => {
		const date = new Date(0);

		expect(
			dialect.sqlToQuery(
				sql`${1} ${'a'} ${null} ${true} ${date} ${sql.placeholder('p')} ${new Param({ a: 1 }, users.settings)}`,
			),
		).toEqual({
			sql: '$1 $2 $3 $4 $5 $6 $7',
			params: [1, 'a', null, true, date, sql.placeholder('p'), '{"a":1}'],
			typings: ['none', 'none', 'none', 'none', 'none', 'none', 'json'],
		});
	});

	test('nothing is rendered for undefined', () => {
		expect(dialect.sqlToQuery(sql`a${undefined}b${sql.empty()}c`)).toEqual({ sql: 'abc', params: [] });
	});

	test('arrays are rendered as lists', () => {
		expect(dialect.sqlToQuery(sql`${[1, 2]} ${[]} ${[[3], [users.id, sql`now()`]]}`)).toEqual({
			sql: '($1, $2) () (($3), ("users"."id", now()))',
			params: [1, 2, 3],
			typings: ['none', 'none', 'none'],
		});
	});

	test('nested expressions share the param numbering', () => {
		const inner = sql`${users.id} = ${1}`;

		expect(dialect.sqlToQuery(sql`${'a'} and (${inner}) and ${sql`${inner} or ${2}`} and ${'b'}`)).toEqual({
			sql: '$1 and ("users"."id" = $2) and "users"."id" = $3 or $4 and $5',
			params: ['a', 1, 1, 2, 'b'],
			typings: ['none', 'none', 'none', 'none', 'none'],
		});
	});

	test('aliased expressions, subqueries and query builders', () => {
		const aliased = sql`lower(${users.name})`.as('lower_name');
		const subquery = qb.select().from(users).where(sql`${users.id} = ${1}`).as('sq');
		const cte = qb.$with('cte').as(qb.select().from(users));

		expect(dialect.sqlToQuery(sql`${aliased} ${subquery} ${cte} ${qb.select({ id: users.id }).from(users)} ${2}`))
			.toEqual({
				sql:
					'"lower_name" (select "id", "name", "settings" from "users" where "users"."id" = $1) "sq" "cte" (select "id" from "users") $2',
				params: [1, 2],
				typings: ['none', 'none'],
			});
	});

	test('objects that wrap an expression', () => {
		const wrapper = { getSQL: () => sql`${users.id} = ${1}` };
		const bare = { getSQL: () => sql`${users.id} = ${2}`, shouldOmitSQLParens: () => true };
		const withoutAlias = new SQL.Aliased(sql`${3}`, undefined as any);

		expect(dialect.sqlToQuery(sql`${wrapper} ${bare} ${withoutAlias} ${[wrapper]}`)).toEqual({
			sql: '("users"."id" = $1) "users"."id" = $2 ($3) (("users"."id" = $4))',
			params: [1, 2, 3, 1],
			typings: ['none', 'none', 'none', 'none'],
		});
	});

	test('tables used by an expression', () => {
		expect(sql`${users} ${users.id} ${auditLog} ${[users]} ${sql`${users}`} ${1} ${'users'}`.usedTables).toEqual([
			'users',
			'audit.log',
		]);
	});

	test('inlined params', () => {
		const inlined = sql`${1} ${'a'} ${null} ${true} ${{ a: 1 }} ${[2, 'b']} ${sql`${3}`}`.inlineParams();

		expect(dialect.sqlToQuery(sql`${0} ${inlined} ${4}`)).toEqual({
			sql: `$1 1 'a' null true '{"a":1}' (2, 'b') 3 $2`,
			params: [0, 4],
			typings: ['none', 'none'],
		});
		expect(sql`${1} ${sql`${2}`}`.toQuery(config({ inlineParams: true }))).toEqual({ sql: '1 2', params: [] });
	});

	test('param numbering starts from the given index and advances it', () => {
		const paramStartIndex = { value: 5 };

		expect(sql`${1} ${sql`${2}`}`.toQuery(config({ paramStartIndex }))).toEqual({
			sql: '$6 $7',
			params: [1, 2],
			typings: ['none', 'none'],
		});
		expect(paramStartIndex.value).toBe(7);
	});

	test('columns are not qualified in indexes', () => {
		expect(dialect.sqlToQuery(sql`lower(${users.name}) = ${'a'}`, 'indexes')).toEqual({
			sql: 'lower("name") = $1',
			params: ['a'],
			typings: ['none'],
		});
	});

	test('queries with more params than fit in a function call', () => {
		const values = Array.from({ length: 200_000 }, (_, i) => i);
		const query = dialect.sqlToQuery(sql`select ${sql`${users.id} in ${values}`}`);

		expect(query.params).toEqual(values);
		expect(query.typings).toHaveLength(values.length);
		expect(query.sql.endsWith('$199999, $200000)')).toBe(true);
	});
});
