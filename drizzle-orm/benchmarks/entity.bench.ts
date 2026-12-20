import { bench, do_not_optimize, group } from 'mitata';
import { Column } from '~/column.ts';
import { is } from '~/entity.ts';
import { Param, SQL, sql } from '~/sql/sql.ts';
import { Subquery } from '~/subquery.ts';
import { Table } from '~/table.ts';
import { users } from './schema.ts';

const values: unknown[] = [users, users.id, sql`1`, new Param(1), { plain: true }];

group(() => {
	bench('entity/is: hit', () => {
		do_not_optimize(is(users.id, Column));
		do_not_optimize(is(users, Table));
	});

	// Every chunk of a query goes through a chain of `is()` checks, and most of them miss.
	bench('entity/is: miss', () => {
		for (const value of values) {
			do_not_optimize(is(value, SQL));
			do_not_optimize(is(value, Table));
			do_not_optimize(is(value, Subquery));
		}
	});
});
