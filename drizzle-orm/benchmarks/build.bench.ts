import { bench, do_not_optimize, group } from 'mitata';
import { drizzle as mysqlProxy } from '~/mysql-proxy/index.ts';
import { and, desc, eq, gt, inArray, like, or } from '~/sql/expressions/index.ts';
import { sql } from '~/sql/sql.ts';
import { drizzle as sqliteProxy } from '~/sqlite-proxy/index.ts';
import { comments, mysqlUsers, posts, sqliteUsers, users } from './schema.ts';
import { range, stubPgDb } from './stub.ts';

const pg = stubPgDb();
const mysql = mysqlProxy(async () => ({ rows: [] }));
const sqlite = sqliteProxy(async () => ({ rows: [] }));

const ids = range(500, (id) => id);
const newUser = { name: 'John', email: 'john@example.com', bio: 'Hello', age: 30 };
const newUsers = range(100, (id) => ({ ...newUser, email: `john${id}@example.com` }));
const newSqliteUsers = newUsers.map((user) => ({ ...user, createdAt: new Date(0) }));

// Each benchmark builds a query from scratch and renders it to SQL, which is what a non-prepared query costs
// before it reaches the driver.
group(() => {
	bench('build/pg select: by id', () => {
		do_not_optimize(pg.select().from(users).where(eq(users.id, 1)).toSQL());
	});

	bench('build/pg select: partial, 2 joins, filters, order, limit', () => {
		do_not_optimize(
			pg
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

	bench('build/pg select: inArray(500)', () => {
		do_not_optimize(pg.select().from(users).where(inArray(users.id, ids)).toSQL());
	});

	bench('build/pg insert: 1 row', () => {
		do_not_optimize(pg.insert(users).values(newUser).returning().toSQL());
	});

	bench('build/pg insert: 100 rows', () => {
		do_not_optimize(pg.insert(users).values(newUsers).toSQL());
	});

	bench('build/pg update: by id', () => {
		do_not_optimize(
			pg.update(users).set({ name: 'Jane', age: 31, verified: true }).where(eq(users.id, 1)).toSQL(),
		);
	});

	bench('build/pg delete: by id', () => {
		do_not_optimize(pg.delete(users).where(eq(users.id, 1)).toSQL());
	});

	bench('build/mysql select: by id', () => {
		do_not_optimize(mysql.select().from(mysqlUsers).where(eq(mysqlUsers.id, 1)).toSQL());
	});

	bench('build/mysql insert: 100 rows', () => {
		do_not_optimize(mysql.insert(mysqlUsers).values(newUsers).toSQL());
	});

	bench('build/sqlite select: by id', () => {
		do_not_optimize(sqlite.select().from(sqliteUsers).where(eq(sqliteUsers.id, 1)).toSQL());
	});

	bench('build/sqlite insert: 100 rows', () => {
		do_not_optimize(sqlite.insert(sqliteUsers).values(newSqliteUsers).toSQL());
	});
});
