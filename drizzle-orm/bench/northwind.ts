// The schema, relations and data shapes of https://github.com/drizzle-team/drizzle-benchmarks
import { snakeCase } from '~/pg-core/casing.ts';
import { date, doublePrecision, integer, serial, text, varchar } from '~/pg-core/index.ts';
import { defineRelations } from '~/relations.ts';
import { range } from './stub.ts';

export const customers = snakeCase.table('customers', {
	id: serial().primaryKey(),
	companyName: text().notNull(),
	contactName: varchar().notNull(),
	contactTitle: varchar().notNull(),
	address: varchar().notNull(),
	city: varchar().notNull(),
	postalCode: varchar(),
	region: varchar(),
	country: varchar().notNull(),
	phone: varchar().notNull(),
	fax: varchar(),
});

export const employees = snakeCase.table('employees', {
	id: serial().primaryKey(),
	lastName: varchar().notNull(),
	firstName: varchar(),
	title: varchar().notNull(),
	titleOfCourtesy: varchar().notNull(),
	birthDate: date({ mode: 'date' }).notNull(),
	hireDate: date({ mode: 'date' }).notNull(),
	address: varchar().notNull(),
	city: varchar().notNull(),
	postalCode: varchar().notNull(),
	country: varchar().notNull(),
	homePhone: varchar().notNull(),
	extension: integer().notNull(),
	notes: text().notNull(),
	recipientId: integer(),
});

export const orders = snakeCase.table('orders', {
	id: serial().primaryKey(),
	orderDate: date({ mode: 'date' }).notNull(),
	requiredDate: date({ mode: 'date' }).notNull(),
	shippedDate: date({ mode: 'date' }),
	shipVia: integer().notNull(),
	freight: doublePrecision().notNull(),
	shipName: varchar().notNull(),
	shipCity: varchar().notNull(),
	shipRegion: varchar(),
	shipPostalCode: varchar(),
	shipCountry: varchar().notNull(),
	customerId: integer().notNull(),
	employeeId: integer().notNull(),
});

export const suppliers = snakeCase.table('suppliers', {
	id: serial().primaryKey(),
	companyName: varchar().notNull(),
	contactName: varchar().notNull(),
	contactTitle: varchar().notNull(),
	address: varchar().notNull(),
	city: varchar().notNull(),
	region: varchar(),
	postalCode: varchar().notNull(),
	country: varchar().notNull(),
	phone: varchar().notNull(),
});

export const products = snakeCase.table('products', {
	id: serial().primaryKey(),
	name: text().notNull(),
	quantityPerUnit: varchar().notNull(),
	unitPrice: doublePrecision().notNull(),
	unitsInStock: integer().notNull(),
	unitsOnOrder: integer().notNull(),
	reorderLevel: integer().notNull(),
	discontinued: integer().notNull(),
	supplierId: serial().notNull(),
});

export const details = snakeCase.table('order_details', {
	unitPrice: doublePrecision().notNull(),
	quantity: integer().notNull(),
	discount: doublePrecision().notNull(),
	orderId: integer().notNull(),
	productId: integer().notNull(),
});

export const relations = defineRelations({ customers, employees, orders, suppliers, products, details }, (r) => ({
	orders: {
		details: r.many.details(),
	},
	details: {
		order: r.one.orders({ from: r.details.orderId, to: r.orders.id }),
		product: r.one.products({ from: r.details.productId, to: r.products.id }),
	},
	employees: {
		recipient: r.one.employees({ from: r.employees.recipientId, to: r.employees.id }),
	},
	products: {
		supplier: r.one.suppliers({ from: r.products.supplierId, to: r.suppliers.id }),
	},
}));

// Rows as `node-postgres` hands them over: `date` columns as text, the rest already parsed. A root row is the values of
// one of these objects in order; a relation is the object itself, as it comes inside JSON.
const pad = (value: number) => String(value).padStart(2, '0');
const day = (seed: number) => `${1990 + (seed % 30)}-${pad(1 + (seed % 12))}-${pad(1 + (seed % 28))}`;

export const customer = (id: number) => ({
	id,
	companyName: `Company ${id}`,
	contactName: `Contact ${id}`,
	contactTitle: 'Sales Representative',
	address: `${id} Main Street`,
	city: 'Springfield',
	postalCode: id % 2 ? '12345' : null,
	region: 'Oregon',
	country: 'United States',
	phone: '(555) 010-0000',
	fax: '(555) 010-0001',
});

export const employee = (id: number) => ({
	id,
	lastName: `Last ${id}`,
	firstName: `First ${id}`,
	title: 'Sales Manager',
	titleOfCourtesy: 'Ms.',
	birthDate: day(id),
	hireDate: day(id * 7 + 3),
	address: `${id} Oak Avenue`,
	city: 'Springfield',
	postalCode: '12345',
	country: 'United States',
	homePhone: '(555) 010-0002',
	extension: 4321,
	notes: 'Education includes a BA in psychology. Joined the company as a sales representative.',
	recipientId: id > 1 ? id - 1 : null,
});

export const supplier = (id: number) => ({
	id,
	companyName: `Supplier ${id}`,
	contactName: `Contact ${id}`,
	contactTitle: 'Purchasing Manager',
	address: `${id} Harbor Road`,
	city: 'Springfield',
	region: 'Oregon',
	postalCode: '12345',
	country: 'United States',
	phone: '(555) 010-0003',
});

export const product = (id: number) => ({
	id,
	name: `Product ${id}`,
	quantityPerUnit: '10 boxes x 20 bags',
	unitPrice: 18.5,
	unitsInStock: 39,
	unitsOnOrder: 0,
	reorderLevel: 10,
	discontinued: 0,
	supplierId: (id % 1000) + 1,
});

export const order = (id: number) => ({
	id,
	orderDate: day(id),
	requiredDate: day(id + 30),
	shippedDate: id % 7 ? day(id + 10) : null,
	shipVia: 3,
	freight: 32.38,
	shipName: `${id} Ship Street`,
	shipCity: 'Springfield',
	shipRegion: 'Oregon',
	shipPostalCode: '12345',
	shipCountry: 'United States',
	customerId: 85,
	employeeId: 5,
});

/** An order has 6.2 products on average in the seed of the benchmark */
export const orderDetails = (orderId: number) =>
	range(
		6,
		(productId) => ({ unitPrice: 18.5, quantity: 12, discount: 0, orderId, productId, product: product(productId) }),
	);

/** The selection of the two routes that sum up the details of an order */
export const orderSummary = (id: number): unknown[] => [
	id,
	id % 7 ? day(id + 10) : null,
	`${id} Ship Street`,
	'Springfield',
	'United States',
	6,
	72,
	1332,
];
