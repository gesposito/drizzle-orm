import { drizzle } from '~/node-postgres/index.ts';
import { relations } from './schema.ts';

export function range<T>(length: number, map: (index: number) => T): T[] {
	const items = new Array<T>(length);
	for (let i = 0; i < length; ++i) items[i] = map(i + 1);
	return items;
}

/** The row mappers a database can use: the ones generated for a query (`jit: true`) and the ones all queries share */
export const mapperKinds = [{ tag: 'jit', jit: true }, { tag: 'default', jit: false }] as const;

export type Rows = unknown[][];

/**
 * A `node-postgres` database whose client answers every query with `rows`, so that only the work of the ORM is timed.
 *
 * Give a function when the query is relational: its mappers change the rows they are given, so each query needs new ones.
 */
export function stubDb(rows: Rows | (() => Rows), jit: boolean) {
	const query = typeof rows === 'function'
		? () => Promise.resolve({ rows: rows(), rowCount: 0 })
		: () => Promise.resolve({ rows, rowCount: rows.length });

	return drizzle({ client: { query } as any, relations, jit });
}

const pad = (value: number) => String(value).padStart(2, '0');

/**
 * Timestamps as PostgreSQL writes them, all different: an engine may remember the last date text it parsed, which makes
 * rows that repeat one value look cheaper to decode than real ones.
 */
export const timestamps = range(
	997,
	(i) =>
		`2024-${pad(1 + (i % 12))}-${pad(1 + (i % 28))} ${pad(i % 24)}:${pad((i * 7) % 60)}:${pad((i * 13) % 60)}.${
			100 + ((i * 31) % 900)
		}`,
);
/** The same, as they are written inside JSON */
export const jsonTimestamps = timestamps.map((text) => text.replace(' ', 'T'));

// Rows as `node-postgres` hands them over in array mode: dates and timestamps as text, the rest already parsed
export const userRow = (id: number): unknown[] => [
	id,
	`User ${id}`,
	`user${id}@example.com`,
	id % 3 === 0 ? null : `Bio of user ${id}`,
	20 + (id % 50),
	id % 2 === 0,
	'member',
	id % 4 === 0 ? null : id - 1,
	{ theme: 'dark', locale: 'en' },
	timestamps[id % timestamps.length],
];

export const postRow = (id: number, authorId: number): unknown[] => [
	id,
	authorId,
	`Post ${id}`,
	`Body of post ${id}`,
	id % 2 === 0,
	timestamps[(id * 3 + authorId) % timestamps.length],
];

/** Users with five posts of three comments each; relations come as JSON that the driver has parsed */
export const usersWithPosts = (count: number): Rows =>
	range(count, (userId) => [
		...userRow(userId),
		range(5, (postId) => ({
			id: postId,
			authorId: userId,
			title: `Post ${postId}`,
			body: `Body of post ${postId}`,
			published: postId % 2 === 0,
			createdAt: jsonTimestamps[(userId * 5 + postId) % jsonTimestamps.length],
			comments: range(3, (commentId) => ({
				id: commentId,
				postId,
				authorId: userId,
				body: `Comment ${commentId}`,
				createdAt: jsonTimestamps[(userId * 15 + postId * 3 + commentId) % jsonTimestamps.length],
			})),
		})),
	]);
