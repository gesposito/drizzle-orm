import { expect, test } from 'vitest';
import { aliasedTable } from '~/alias.ts';
import {
	date,
	integer,
	json,
	jsonb,
	numeric,
	PgDialect,
	pgTable,
	text,
	time,
	timestamp,
	uuid,
} from '~/pg-core/index.ts';
import { sql } from '~/sql/sql.ts';

const table = pgTable('typings', {
	id: integer('id'),
	name: text('name'),
	json: json('json'),
	jsonb: jsonb('jsonb'),
	numeric: numeric('numeric'),
	time: time('time'),
	timestamp: timestamp('timestamp'),
	timestampString: timestamp('timestamp_string', { mode: 'string' }),
	date: date('date', { mode: 'date' }),
	dateString: date('date_string'),
	uuid: uuid('uuid'),
});

const dialect = new PgDialect();

test('the typing of a parameter follows the column that encodes it', () => {
	const now = new Date('2024-05-17T09:41:23.512Z');
	const query = sql`select ${1}, ${sql.param(1, table.id)}, ${sql.param('a', table.name)}, ${
		sql.param({}, table.json)
	}, ${sql.param({}, table.jsonb)}, ${sql.param('1.5', table.numeric)}, ${sql.param('09:41', table.time)}, ${
		sql.param(now, table.timestamp)
	}, ${sql.param('2024-05-17', table.timestampString)}, ${sql.param(now, table.date)}, ${
		sql.param('2024-05-17', table.dateString)
	}, ${sql.param('6c84fb90-12c4-11e1-840d-7b25c5ee775a', table.uuid)}`;
	const typings = [
		'none',
		'none',
		'none',
		'json',
		'json',
		'decimal',
		'time',
		'timestamp',
		'timestamp',
		'date',
		'date',
		'uuid',
	];

	expect(dialect.sqlToQuery(query).typings).toEqual(typings);
	expect(dialect.sqlToQuery(query).typings).toEqual(typings);
});

test('the typing of a parameter of an aliased column is the one of the column', () => {
	const alias = aliasedTable(table, 'alias');

	expect(dialect.sqlToQuery(sql`${sql.param({}, alias.jsonb)} ${sql.param(1, alias.id)}`).typings).toEqual([
		'json',
		'none',
	]);
});

test('encoders that are not columns have no typing', () => {
	expect(dialect.prepareTyping({ mapToDriverValue: (value) => value })).toBe('none');
	expect(dialect.prepareTyping(undefined as any)).toBe('none');
});
