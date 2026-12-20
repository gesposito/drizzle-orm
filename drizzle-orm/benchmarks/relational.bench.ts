import { bench, do_not_optimize, group } from 'mitata';
import { commentRow, postRow, range, stubPgDb, userRow } from './stub.ts';

// Relations come back from Postgres as nested JSON arrays, in selection order.
const rows = range(100, (userId) => [
	...userRow(userId),
	range(5, (postId) => [
		...postRow(postId, userId),
		range(3, (commentId) => commentRow(commentId, postId, userId)),
	]),
]);

const db = stubPgDb(rows);
const empty = stubPgDb();

const prepared = db.query.users.findMany({ with: { posts: { with: { comments: true } } } }).prepare('users_with_posts');

group(() => {
	bench('relational/pg findMany: build, 2 levels', () => {
		do_not_optimize(empty.query.users.findMany({ with: { posts: { with: { comments: true } } } }).toSQL());
	});

	bench('relational/pg findFirst: build + execute, no relations', async () => {
		await empty.query.users.findFirst();
	});

	bench('relational/pg findMany: build + execute, 100 users x 5 posts x 3 comments', async () => {
		await db.query.users.findMany({ with: { posts: { with: { comments: true } } } });
	});

	bench('relational/pg findMany: prepared, 100 users x 5 posts x 3 comments', async () => {
		await prepared.execute();
	});
});
