import { describe, expect, test } from 'vitest';
import { aliasedTable } from '~/alias.ts';
import { integer, pgTable, text, timestamp } from '~/pg-core/index.ts';
import { sql } from '~/sql/sql.ts';
import { Subquery } from '~/subquery.ts';
import { mapResultRow, orderSelectedFields } from '~/utils.ts';

const users = pgTable('users', {
	id: integer('id').primaryKey(),
	name: text('name').notNull(),
	createdAt: timestamp('created_at'),
});

const posts = pgTable('posts', {
	id: integer('id').primaryKey(),
	title: text('title').notNull(),
});

describe('mapResultRow', () => {
	test('columns', () => {
		const fields = orderSelectedFields({ id: users.id, name: users.name, createdAt: users.createdAt });

		expect(mapResultRow(fields, ['1', 'John', '2024-05-17 09:41:23.512'], undefined)).toEqual({
			id: 1,
			name: 'John',
			createdAt: new Date('2024-05-17T09:41:23.512Z'),
		});
		expect(mapResultRow(fields, [2, null, null], undefined)).toEqual({ id: 2, name: null, createdAt: null });
	});

	test('expressions', () => {
		const expression = sql`count(*)`.mapWith(Number);
		const fields = orderSelectedFields({
			raw: sql`1`,
			mapped: expression,
			aliased: sql`lower(${users.name})`.mapWith((value: string) => value.toUpperCase()).as('lower_name'),
			withColumn: sql`max(${users.createdAt})`.mapWith(users.createdAt),
			subquery: new Subquery(sql`select 1`.mapWith(String), {}, 'sq'),
		});

		expect(mapResultRow(fields, ['1', '2', 'john', '2024-05-17 09:41:23.512', 5], undefined)).toEqual({
			raw: '1',
			mapped: 2,
			aliased: 'JOHN',
			withColumn: new Date('2024-05-17T09:41:23.512Z'),
			subquery: '5',
		});
		expect(mapResultRow(fields, [null, null, null, null, null], undefined)).toEqual({
			raw: null,
			mapped: null,
			aliased: null,
			withColumn: null,
			subquery: null,
		});

		// A decoder that is set after the fields were first used is still picked up
		expression.mapWith(String);
		expect(mapResultRow(fields, ['1', '2', 'john', null, 5], undefined)).toMatchObject({ mapped: '2' });
	});

	test('nested objects keep the order of the selection', () => {
		const fields = orderSelectedFields({
			id: users.id,
			author: { name: users.name, meta: { createdAt: users.createdAt, id: users.id } },
			post: posts,
			upper: sql`upper(${users.name})`,
		});
		const result = mapResultRow<Record<string, any>>(fields, [1, 'John', null, 1, 10, 'Title', 'JOHN'], undefined);

		expect(result).toEqual({
			id: 1,
			author: { name: 'John', meta: { createdAt: null, id: 1 } },
			post: { id: 10, title: 'Title' },
			upper: 'JOHN',
		});
		expect(Object.keys(result)).toEqual(['id', 'author', 'post', 'upper']);
		expect(Object.keys(result['author'])).toEqual(['name', 'meta']);
	});

	test('objects of tables that were joined without a match are nullified', () => {
		const fields = orderSelectedFields({ users, posts });
		const joinsNotNullableMap = { users: true, posts: false };

		expect(mapResultRow(fields, [1, 'John', null, 10, 'Title'], joinsNotNullableMap)).toEqual({
			users: { id: 1, name: 'John', createdAt: null },
			posts: { id: 10, title: 'Title' },
		});
		expect(mapResultRow(fields, [1, 'John', null, null, null], joinsNotNullableMap)).toEqual({
			users: { id: 1, name: 'John', createdAt: null },
			posts: null,
		});
		// Without the map nothing is nullified
		expect(mapResultRow(fields, [1, 'John', null, null, null], undefined)).toEqual({
			users: { id: 1, name: 'John', createdAt: null },
			posts: { id: null, title: null },
		});
		// Tables that always have a row are kept, even when their first column is null
		expect(mapResultRow(fields, [null, 'John', null, null, null], joinsNotNullableMap)).toEqual({
			users: { id: null, name: 'John', createdAt: null },
			posts: null,
		});
	});

	test('only the first column of an object decides whether it is nullified', () => {
		const fields = orderSelectedFields({ post: { title: posts.title, id: posts.id } });

		expect(mapResultRow(fields, [null, 10], { posts: false })).toEqual({ post: null });
		expect(mapResultRow(fields, ['Title', null], { posts: false })).toEqual({ post: { title: 'Title', id: null } });
	});

	test('objects with columns of several tables are never nullified', () => {
		const fields = orderSelectedFields({ mixed: { postId: posts.id, userId: users.id }, expression: { one: sql`1` } });

		expect(mapResultRow(fields, [null, null, null], { users: false, posts: false })).toEqual({
			mixed: { postId: null, userId: null },
			expression: { one: null },
		});
	});

	test('aliased tables are nullified by their alias', () => {
		const authors = aliasedTable(users, 'authors');
		const fields = orderSelectedFields({ users, authors });

		expect(mapResultRow(fields, [null, null, null, null, null, null], { users: true, authors: false })).toEqual({
			users: { id: null, name: null, createdAt: null },
			authors: null,
		});
	});
});
