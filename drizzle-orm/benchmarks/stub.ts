import { drizzle } from '~/node-postgres/index.ts';
import { pgSchema } from './schema.ts';

/**
 * A `node-postgres` database whose client resolves immediately with the given rows, so a benchmark measures only
 * the work Drizzle does around the driver call: building the query, preparing it and mapping the response.
 */
export function stubPgDb(rows: unknown[][] = []) {
	const result = { rows, rowCount: rows.length };
	const client = { query: () => Promise.resolve(result) };
	return drizzle({ client: client as any, schema: pgSchema });
}

const CREATED_AT = '2024-05-17 09:41:23.512';

/** A `users` row as `node-postgres` returns it in array mode. */
export function userRow(id: number): unknown[] {
	return [
		id,
		`User ${id}`,
		`user${id}@example.com`,
		id % 3 === 0 ? null : `Bio of user ${id}`,
		20 + (id % 50),
		id % 2 === 0,
		'member',
		id % 4 === 0 ? null : id - 1,
		{ theme: 'dark', locale: 'en' },
		CREATED_AT,
	];
}

/** A `posts` row as `node-postgres` returns it in array mode. */
export function postRow(id: number, authorId: number): unknown[] {
	return [id, authorId, `Post ${id}`, `Body of post ${id}`, id % 2 === 0, CREATED_AT];
}

/** A `comments` row as `node-postgres` returns it in array mode. */
export function commentRow(id: number, postId: number, authorId: number): unknown[] {
	return [id, postId, authorId, `Comment ${id}`, CREATED_AT];
}

export function range<T>(length: number, map: (index: number) => T): T[] {
	return Array.from({ length }, (_, index) => map(index + 1));
}
