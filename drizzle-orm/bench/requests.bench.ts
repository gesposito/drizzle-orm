import { bench, do_not_optimize } from 'mitata';
import { drizzle } from '~/node-postgres/index.ts';
import { asc, eq } from '~/sql/expressions/index.ts';
import { sql } from '~/sql/sql.ts';
import {
	customer,
	details,
	employee,
	order,
	orderDetails,
	orders,
	orderSummary,
	product,
	relations,
	supplier,
} from './northwind.ts';
import { mapperKinds, range, type Rows } from './stub.ts';

// The requests of https://github.com/drizzle-team/drizzle-benchmarks, which loads an HTTP server in front of PostgreSQL.
// Here the driver is a stub, so the numbers are the time the ORM adds to one request. The server prepares every query;
// the same requests without preparing them show what building the query costs.
//
// The mappers of relational queries change the rows they are given, so the driver makes new rows for every request:
// take the time of `rows only` off the others to get the time spent in the ORM.

// One client for every route: it answers with new rows of the route that is about to run
let nextRows: () => Rows = () => [];
const client = { query: () => Promise.resolve({ rows: nextRows(), rowCount: 0 }) };
const createDb = (jit: boolean) => drizzle({ client: client as any, relations, jit });
type Db = ReturnType<typeof createDb>;

interface Runnable extends PromiseLike<unknown> {
	prepare(name: string): { execute(args?: Record<string, unknown>): PromiseLike<unknown> };
}

interface Route {
	name: string;
	/** Requests out of the 372,000 of the benchmark; its two full-text search routes are left out */
	weight: number;
	rows: () => Rows;
	args: Record<string, unknown>;
	/** `args` holds the values of a request, or placeholders for them when the query is prepared */
	query: (db: Db, args: any) => Runnable;
}

const byId = { id: '7' };
const page = (limit: number) => ({ limit, offset: limit * 3 });
const summary = (db: Db) =>
	db
		.select({
			id: orders.id,
			shippedDate: orders.shippedDate,
			shipName: orders.shipName,
			shipCity: orders.shipCity,
			shipCountry: orders.shipCountry,
			productsCount: sql<number>`count(${details.productId})::int`,
			quantitySum: sql<number>`sum(${details.quantity})::int`,
			totalPrice: sql<number>`sum(${details.quantity} * ${details.unitPrice})::real`,
		})
		.from(orders)
		.leftJoin(details, eq(details.orderId, orders.id));

const routes: Route[] = [
	{
		name: 'customer by id',
		weight: 20_000,
		rows: () => [Object.values(customer(7))],
		args: byId,
		query: (db, args) => db.query.customers.findFirst({ where: { id: args.id } }),
	},
	{
		name: 'employee with recipient',
		weight: 5000,
		rows: () => [[...Object.values(employee(7)), employee(6)]],
		args: byId,
		query: (db, args) => db.query.employees.findMany({ with: { recipient: true }, where: { id: args.id } }),
	},
	{
		name: 'supplier by id',
		weight: 30_000,
		rows: () => [Object.values(supplier(7))],
		args: byId,
		query: (db, args) => db.query.suppliers.findFirst({ where: { id: args.id } }),
	},
	{
		name: 'product with supplier',
		weight: 100_000,
		rows: () => [[...Object.values(product(7)), supplier(8)]],
		args: byId,
		query: (db, args) => db.query.products.findMany({ where: { id: args.id }, with: { supplier: true } }),
	},
	{
		name: 'order with details',
		weight: 100_000,
		rows: () => [orderSummary(7)],
		args: byId,
		query: (db, args) => summary(db).where(eq(orders.id, args.id)).groupBy(orders.id).orderBy(asc(orders.id)),
	},
	{
		name: 'order with details and products',
		weight: 100_000,
		rows: () => [[...Object.values(order(7)), orderDetails(7)]],
		args: byId,
		query: (db, args) =>
			db.query.orders.findMany({ with: { details: { with: { product: true } } }, where: { id: args.id } }),
	},
	{
		name: '50 customers',
		weight: 2000,
		rows: () => range(50, (id) => Object.values(customer(id))),
		args: page(50),
		query: (db, args) =>
			db.query.customers.findMany({ limit: args.limit, offset: args.offset, orderBy: { id: 'asc' } }),
	},
	{
		name: '20 employees',
		weight: 1000,
		rows: () => range(20, (id) => Object.values(employee(id))),
		args: page(20),
		query: (db, args) =>
			db.query.employees.findMany({ limit: args.limit, offset: args.offset, orderBy: { id: 'asc' } }),
	},
	{
		name: '50 suppliers',
		weight: 1000,
		rows: () => range(50, (id) => Object.values(supplier(id))),
		args: page(50),
		query: (db, args) =>
			db.query.suppliers.findMany({ limit: args.limit, offset: args.offset, orderBy: { id: 'asc' } }),
	},
	{
		name: '50 products',
		weight: 3000,
		rows: () => range(50, (id) => Object.values(product(id))),
		args: page(50),
		query: (db, args) => db.query.products.findMany({ limit: args.limit, offset: args.offset, orderBy: { id: 'asc' } }),
	},
	{
		name: '50 orders with details',
		weight: 10_000,
		rows: () => range(50, orderSummary),
		args: page(50),
		query: (db, args) => summary(db).groupBy(orders.id).orderBy(asc(orders.id)).limit(args.limit).offset(args.offset),
	},
];

function placeholders(args: Record<string, unknown>): Record<string, unknown> {
	const result: Record<string, unknown> = {};
	for (const key of Object.keys(args)) result[key] = sql.placeholder(key);
	return result;
}

/** The whole mix at a thousandth of its size, with the routes spread out */
function schedule(runs: (() => PromiseLike<unknown>)[]): (() => PromiseLike<unknown>)[] {
	const requests: { run: () => PromiseLike<unknown>; at: number }[] = [];
	for (const [index, route] of routes.entries()) {
		const count = route.weight / 1000;
		for (let i = 0; i < count; ++i) requests.push({ run: runs[index]!, at: (i + 0.5) / count });
	}
	return requests.sort((a, b) => a.at - b.at).map(({ run }) => run);
}

const requestsInMix = schedule(routes.map(() => () => Promise.resolve())).length;

for (const route of routes) {
	bench(`requests/${route.name}: rows only`, () => {
		do_not_optimize(route.rows());
	});
}
const allRows = schedule(routes.map((route) => () => Promise.resolve(route.rows())));
bench(`requests/mix of ${requestsInMix}: rows only`, () => {
	for (const rows of allRows) do_not_optimize(rows());
});

for (const { tag, jit } of mapperKinds) {
	const db = createDb(jit);

	for (const prepare of [true, false]) {
		const mode = prepare ? 'prepared' : 'not prepared';

		const runs = routes.map((route) => {
			if (!prepare) {
				return () => {
					nextRows = route.rows;
					return route.query(db, route.args);
				};
			}

			const statement = route.query(db, placeholders(route.args)).prepare(
				`${route.name} ${tag}`.replaceAll(' ', '_'),
			);
			return () => {
				nextRows = route.rows;
				return statement.execute(route.args);
			};
		});

		for (const [index, route] of routes.entries()) {
			const run = runs[index]!;
			bench(`requests/${route.name}: ${mode} [${tag}]`, async () => {
				await run();
			});
		}

		const mix = schedule(runs);
		bench(`requests/mix of ${requestsInMix}: ${mode} [${tag}]`, async () => {
			for (const run of mix) await run();
		});
	}
}
