import { bench, do_not_optimize } from 'mitata';
import { mapperKinds, stubDb, userRow, usersWithPosts } from './stub.ts';

// Relational queries. Their mappers change the rows they are given, so the driver makes new rows for every query:
// take the time of `rows only` off the others to get the time spent in the ORM
const USERS = 100;
const withPosts = { with: { posts: { with: { comments: true } } } } as const;

bench(`relational/rows only: ${USERS} users x 5 posts x 3 comments`, () => {
	do_not_optimize(usersWithPosts(USERS));
});

for (const { tag, jit } of mapperKinds) {
	const one = stubDb(() => [userRow(1)], jit);
	const nested = stubDb(() => usersWithPosts(USERS), jit);
	const prepared = nested.query.users.findMany(withPosts).prepare(`nested_${tag}`);

	bench(`relational/findFirst: no relations [${tag}]`, async () => {
		await one.query.users.findFirst({ where: { id: 1 } });
	});

	bench(`relational/findMany: ${USERS} users x 5 posts x 3 comments [${tag}]`, async () => {
		await nested.query.users.findMany(withPosts);
	});

	bench(`relational/prepared findMany: ${USERS} users x 5 posts x 3 comments [${tag}]`, async () => {
		await prepared.execute();
	});
}
