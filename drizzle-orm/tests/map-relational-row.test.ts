import { describe, expect, test } from 'vitest';
import { drizzle } from '~/node-postgres/index.ts';
import { integer, pgTable, text, timestamp } from '~/pg-core/index.ts';
import { relations } from '~/relations.ts';

const users = pgTable('users', {
	id: integer('id').primaryKey(),
	name: text('name').notNull(),
	createdAt: timestamp('created_at'),
});

const posts = pgTable('posts', {
	id: integer('id').primaryKey(),
	authorId: integer('author_id'),
	title: text('title').notNull(),
});

const schema = {
	users,
	posts,
	usersRelations: relations(users, ({ many }) => ({ posts: many(posts) })),
	postsRelations: relations(posts, ({ one }) => ({
		author: one(users, { fields: [posts.authorId], references: [users.id] }),
	})),
};

/** A database that answers every query with the given rows, the way `node-postgres` returns them in array mode. */
function databaseReturning(rows: unknown[][]) {
	return drizzle({ client: { query: async () => ({ rows }) } as any, schema });
}

describe('relational query results', () => {
	test('columns and extras', async () => {
		const db = databaseReturning([
			['1', 'John', '2024-05-17 09:41:23.512', 'john'],
			[2, 'Jane', null, null],
		]);

		const result = await db.query.users.findMany({
			extras: (table, { sql }) => ({ lowerName: sql<string>`lower(${table.name})`.as('lower_name') }),
		});

		expect(result).toEqual([
			{ id: 1, name: 'John', createdAt: new Date('2024-05-17T09:41:23.512Z'), lowerName: 'john' },
			{ id: 2, name: 'Jane', createdAt: null, lowerName: null },
		]);
		expect(Object.keys(result[0]!)).toEqual(['id', 'name', 'createdAt', 'lowerName']);
	});

	test('nested relations', async () => {
		const db = databaseReturning([
			[1, 'John', null, [[10, '1', 'First', [1, 'John', '2024-05-17 09:41:23.512']], [11, null, 'Second', null]]],
			[2, 'Jane', null, []],
		]);

		const result = await db.query.users.findMany({ with: { posts: { with: { author: true } } } });

		expect(result).toEqual([
			{
				id: 1,
				name: 'John',
				createdAt: null,
				posts: [
					{
						id: 10,
						authorId: 1,
						title: 'First',
						author: { id: 1, name: 'John', createdAt: new Date('2024-05-17T09:41:23.512Z') },
					},
					{ id: 11, authorId: null, title: 'Second', author: null },
				],
			},
			{ id: 2, name: 'Jane', createdAt: null, posts: [] },
		]);
	});

	test('relations that the driver returns as JSON strings', async () => {
		const db = databaseReturning([
			[10, 1, 'First', JSON.stringify([1, 'John', null])],
			[11, null, 'Second', 'null'],
		]);

		expect(await db.query.posts.findMany({ with: { author: true } })).toEqual([
			{ id: 10, authorId: 1, title: 'First', author: { id: 1, name: 'John', createdAt: null } },
			{ id: 11, authorId: null, title: 'Second', author: null },
		]);

		const usersDb = databaseReturning([[1, 'John', null, JSON.stringify([[10, 1, 'First'], [11, 1, 'Second']])]]);

		expect(await usersDb.query.users.findFirst({ with: { posts: true } })).toEqual({
			id: 1,
			name: 'John',
			createdAt: null,
			posts: [{ id: 10, authorId: 1, title: 'First' }, { id: 11, authorId: 1, title: 'Second' }],
		});
	});

	test('a prepared query maps every execution', async () => {
		const db = databaseReturning([[1, 'John', null, [[10, 1, 'First']]]]);
		const prepared = db.query.users.findMany({ with: { posts: true } }).prepare('users_with_posts');
		const expected = [{ id: 1, name: 'John', createdAt: null, posts: [{ id: 10, authorId: 1, title: 'First' }] }];

		expect(await prepared.execute()).toEqual(expected);
		expect(await prepared.execute()).toEqual(expected);
	});
});
