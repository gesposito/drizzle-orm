import { bench, do_not_optimize } from 'mitata';
import { and, desc, eq, gt, inArray, like, or } from '~/sql/expressions/index.ts';
import { sql } from '~/sql/sql.ts';
import { comments, posts, users } from './schema.ts';
import { range, stubDb } from './stub.ts';

// Building a query and rendering it to SQL and params; nothing is executed
const db = stubDb([], false);

const ids = range(500, (id) => id);
const newUser = { name: 'John', email: 'john@example.com', bio: 'Hello', age: 30 };
const newUsers = range(100, (id) => ({ ...newUser, email: `john${id}@example.com` }));

bench('build/select: by id', () => {
	do_not_optimize(db.select().from(users).where(eq(users.id, 1)).toSQL());
});

bench('build/select: partial, 2 joins, filters, order, limit', () => {
	do_not_optimize(
		db
			.select({
				id: posts.id,
				title: posts.title,
				author: { id: users.id, name: users.name },
				comment: { id: comments.id, body: comments.body },
				isRecent: sql<boolean>`${posts.createdAt} > now() - interval '1 day'`.as('is_recent'),
			})
			.from(posts)
			.innerJoin(users, eq(posts.authorId, users.id))
			.leftJoin(comments, eq(comments.postId, posts.id))
			.where(and(eq(posts.published, true), or(gt(users.age, 18), like(users.name, 'A%'))))
			.orderBy(desc(posts.createdAt), posts.id)
			.limit(20)
			.offset(40)
			.toSQL(),
	);
});

bench('build/select: inArray(500)', () => {
	do_not_optimize(db.select().from(users).where(inArray(users.id, ids)).toSQL());
});

bench('build/insert: 1 row', () => {
	do_not_optimize(db.insert(users).values(newUser).returning().toSQL());
});

bench('build/insert: 100 rows', () => {
	do_not_optimize(db.insert(users).values(newUsers).toSQL());
});

bench('build/update: by id', () => {
	do_not_optimize(db.update(users).set({ name: 'Jane', age: 31, verified: true }).where(eq(users.id, 1)).toSQL());
});

bench('build/delete: by id', () => {
	do_not_optimize(db.delete(users).where(eq(users.id, 1)).toSQL());
});

bench('build/relational findMany: 2 levels of relations', () => {
	do_not_optimize(db.query.users.findMany({ with: { posts: { with: { comments: true } } } }).toSQL());
});
