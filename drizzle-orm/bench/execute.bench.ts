import { bench } from 'mitata';
import { eq } from '~/sql/expressions/index.ts';
import { sql } from '~/sql/sql.ts';
import { posts, users } from './schema.ts';
import { mapperKinds, postRow, range, stubDb, userRow } from './stub.ts';

// Building a query, handing it to the driver and mapping its rows. Every row has one `timestamp` to decode
const newUser = { name: 'John', email: 'john@example.com', bio: 'Hello', age: 30 };
// one post in five has no author
const postsWithAuthor = range(
	1000,
	(id) => [...postRow(id, id), ...(id % 5 === 0 ? userRow(id).fill(null) : userRow(id))],
);

for (const { tag, jit } of mapperKinds) {
	const one = stubDb([userRow(1)], jit);
	const thousand = stubDb(range(1000, userRow), jit);
	const joined = stubDb(postsWithAuthor, jit);

	const preparedOne = one.select().from(users).where(eq(users.id, sql.placeholder('id'))).prepare(`one_${tag}`);
	const preparedThousand = thousand.select().from(users).prepare(`thousand_${tag}`);
	const preparedJoined = joined.select().from(posts).leftJoin(users, eq(posts.authorId, users.id)).prepare(
		`joined_${tag}`,
	);

	bench(`execute/select: 1 row [${tag}]`, async () => {
		await one.select().from(users).where(eq(users.id, 1));
	});

	bench(`execute/select: 1000 rows [${tag}]`, async () => {
		await thousand.select().from(users);
	});

	bench(`execute/select: left join, 1000 rows [${tag}]`, async () => {
		await joined.select().from(posts).leftJoin(users, eq(posts.authorId, users.id));
	});

	bench(`execute/insert: 1 row, returning [${tag}]`, async () => {
		await one.insert(users).values(newUser).returning();
	});

	bench(`execute/prepared select: 1 row [${tag}]`, async () => {
		await preparedOne.execute({ id: 1 });
	});

	bench(`execute/prepared select: 1000 rows [${tag}]`, async () => {
		await preparedThousand.execute();
	});

	bench(`execute/prepared select: left join, 1000 rows [${tag}]`, async () => {
		await preparedJoined.execute();
	});
}
