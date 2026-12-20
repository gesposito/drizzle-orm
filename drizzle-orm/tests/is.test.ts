import { describe, test } from 'vitest';
import { Column, entityKind, is, SQL, sql } from '~/index.ts';
import { PgArray, PgColumn, PgSerial, pgTable, serial } from '~/pg-core/index.ts';

const pgExampleTable = pgTable('test', {
	a: serial('a').array(),
});

describe.concurrent('is', () => {
	test('Column', ({ expect }) => {
		expect(is(pgExampleTable.a, Column)).toBe(true);
		expect(is(pgExampleTable.a, PgColumn)).toBe(true);
		expect(is(pgExampleTable.a, PgArray)).toBe(true);
		expect(is(pgExampleTable.a, PgSerial)).toBe(false);
	});

	test('gives the same answer on repeated calls', ({ expect }) => {
		for (let i = 0; i < 3; i++) {
			expect(is(pgExampleTable.a, Column)).toBe(true);
			expect(is(pgExampleTable.a, PgSerial)).toBe(false);
			expect(is(pgExampleTable.a, SQL)).toBe(false);
			expect(is(sql`1`, SQL)).toBe(true);
			expect(is(sql`1`, Column)).toBe(false);
			expect(is({}, SQL)).toBe(false);
			expect(is([], Column)).toBe(false);
		}
	});

	test('values that are not objects', ({ expect }) => {
		for (const value of [undefined, null, 0, 1, '', 'a', true, Symbol('a'), () => {}]) {
			expect(is(value, Column)).toBe(false);
		}
	});

	test('class with the same entity kind from another copy of the library', ({ expect }) => {
		class OtherSQL {
			static readonly [entityKind]: string = 'SQL';
		}
		class OtherSQLChild extends OtherSQL {
			static override readonly [entityKind]: string = 'OtherSQLChild';
		}

		for (let i = 0; i < 3; i++) {
			expect(is(new OtherSQL(), SQL)).toBe(true);
			expect(is(new OtherSQLChild(), SQL)).toBe(true);
			expect(is(new OtherSQL(), Column)).toBe(false);
			expect(is(sql`1`, OtherSQL)).toBe(true);
			expect(is(sql`1`, OtherSQLChild)).toBe(false);
		}
	});

	test('class that is not a Drizzle entity', ({ expect }) => {
		class NotAnEntity {}

		for (let i = 0; i < 3; i++) {
			expect(is(new NotAnEntity(), NotAnEntity as any)).toBe(true);
			expect(() => is({}, NotAnEntity as any)).toThrowError(`Class "NotAnEntity" doesn't look like a Drizzle entity`);
			expect(() => is(sql`1`, NotAnEntity as any)).toThrowError(
				`Class "NotAnEntity" doesn't look like a Drizzle entity`,
			);
		}
	});
});
