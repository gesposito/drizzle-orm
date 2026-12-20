import { bench, group } from 'mitata';
import { eq } from '~/sql/expressions/index.ts';
import { sql } from '~/sql/sql.ts';
import { posts, users } from './schema.ts';
import { postRow, range, stubPgDb, userRow } from './stub.ts';

const one = stubPgDb(range(1, userRow));
const hundred = stubPgDb(range(100, userRow));
const thousand = stubPgDb(range(1000, userRow));
const joined = stubPgDb(
	range(1000, (id) => [...postRow(id, id), ...(id % 5 === 0 ? userRow(id).fill(null) : userRow(id))]),
);

const preparedById = one.select().from(users).where(eq(users.id, sql.placeholder('id'))).prepare('user_by_id');
const preparedAll = thousand.select().from(users).prepare('all_users');

// The driver is stubbed out, so these measure what Drizzle adds to a round trip: building and preparing the query,
// and mapping the response rows.
group(() => {
	bench('execute/pg select: 1 row', async () => {
		await one.select().from(users).where(eq(users.id, 1));
	});

	bench('execute/pg select: 100 rows', async () => {
		await hundred.select().from(users);
	});

	bench('execute/pg select: 1000 rows', async () => {
		await thousand.select().from(users);
	});

	bench('execute/pg select: left join, 1000 rows', async () => {
		await joined.select().from(posts).leftJoin(users, eq(posts.authorId, users.id));
	});

	bench('execute/pg prepared: 1 row', async () => {
		await preparedById.execute({ id: 1 });
	});

	bench('execute/pg prepared: 1000 rows', async () => {
		await preparedAll.execute();
	});

	bench('execute/pg insert: 1 row', async () => {
		await one.insert(users).values({ name: 'John', email: 'john@example.com', age: 30 });
	});
});
