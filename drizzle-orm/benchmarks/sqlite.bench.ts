import { bench, do_not_optimize, group } from 'mitata';
import { eq } from '~/sql/expressions/index.ts';
import type { BaseSQLiteDatabase } from '~/sqlite-core/index.ts';
import { sqliteUsers } from './schema.ts';

interface Statement {
	run(...params: unknown[]): unknown;
	get(...params: unknown[]): unknown;
	all(...params: unknown[]): unknown[];
}

interface Client {
	exec(query: string): unknown;
	prepare(query: string): Statement;
}

const CREATE_TABLE = `create table users (
	id integer primary key autoincrement,
	name text not null,
	email text not null,
	bio text,
	age integer not null,
	verified integer not null default 0,
	created_at integer not null
)`;
const INSERT = 'insert into users (name, email, bio, age, verified, created_at) values (?, ?, ?, ?, ?, ?)';
const SELECT_ALL = 'select id, name, email, bio, age, verified, created_at from users';
const SELECT_ONE = `${SELECT_ALL} where id = ?`;

// An in-memory database on the runtime's fastest synchronous driver: `bun:sqlite` on Bun, `better-sqlite3` on Node.
async function open(): Promise<{ client: Client; db: BaseSQLiteDatabase<'sync', unknown> }> {
	if ('Bun' in globalThis) {
		const { Database } = await import('bun:sqlite');
		const { drizzle } = await import('~/bun-sqlite/index.ts');
		const client = new Database(':memory:');
		return { client: client as Client, db: drizzle(client) };
	}

	const { default: Database } = await import('better-sqlite3');
	const { drizzle } = await import('~/better-sqlite3/index.ts');
	const client = new Database(':memory:');
	return { client, db: drizzle(client) };
}

const { client, db } = await open();

client.exec(CREATE_TABLE);
const insert = client.prepare(INSERT);
for (let id = 1; id <= 1000; id++) {
	insert.run(
		`User ${id}`,
		`user${id}@example.com`,
		id % 3 === 0 ? null : `Bio of user ${id}`,
		20 + (id % 50),
		id % 2,
		id,
	);
}

const rawAll = client.prepare(SELECT_ALL);
const rawOne = client.prepare(SELECT_ONE);
const preparedAll = db.select().from(sqliteUsers).prepare();

// A real driver end to end, next to the same statement run on the driver directly.
group(() => {
	bench('sqlite/driver: 1 row', () => {
		do_not_optimize(rawOne.get(500));
	});

	bench('sqlite/drizzle: 1 row', () => {
		do_not_optimize(db.select().from(sqliteUsers).where(eq(sqliteUsers.id, 500)).get());
	});

	bench('sqlite/driver: 1000 rows', () => {
		do_not_optimize(rawAll.all());
	});

	bench('sqlite/drizzle: 1000 rows', () => {
		do_not_optimize(db.select().from(sqliteUsers).all());
	});

	bench('sqlite/drizzle prepared: 1000 rows', () => {
		do_not_optimize(preparedAll.all());
	});
});
