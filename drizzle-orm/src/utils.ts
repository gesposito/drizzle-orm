import type { Cache } from './cache/core/cache.ts';
import type { AnyColumn } from './column.ts';
import { Column } from './column.ts';
import { is } from './entity.ts';
import type { Logger } from './logger.ts';
import type { SelectedFieldsOrdered } from './operations.ts';
import type { TableLike } from './query-builders/select.types.ts';
import { Param, SQL, View } from './sql/sql.ts';
import { Subquery } from './subquery.ts';
import { getTableName, Table } from './table.ts';
import { ViewBaseConfig } from './view-common.ts';

const enum FieldKind {
	/** A column that returns the value of the driver as it is */
	PlainColumn,
	Column,
	SQL,
	Subquery,
	AliasedSQL,
}

interface RowMappingStep {
	kind: FieldKind;
	field: SelectedFieldsOrdered<AnyColumn>[number]['field'];
	/** Key of the value in the object that holds it */
	key: string;
	/** Path of the object that holds the value, empty for the result itself */
	parentPath: string[];
	/** Steps with the same number put their value in the same object */
	parent: number;
	/**
	 * Set on the column that decides whether the object it belongs to is replaced with `null`, which happens when the
	 * value of that column is `null` and the table of this name was joined in a way that may yield no row
	 */
	nullifyTable: string | undefined;
}

const rowMappingSteps = new WeakMap<SelectedFieldsOrdered<AnyColumn>, RowMappingStep[]>();

function buildRowMappingSteps(columns: SelectedFieldsOrdered<AnyColumn>): RowMappingStep[] {
	const parents = new Map<string, number>([['[]', 0]]);
	// Nested object key -> the step of its first column, for as long as all columns in the nested object are from the
	// same table
	const nullifySteps = new Map<string, RowMappingStep | false>();

	return columns.map(({ path, field }) => {
		const parentPath = path.slice(0, -1);
		const parentKey = JSON.stringify(parentPath);
		let parent = parents.get(parentKey);
		if (parent === undefined) {
			parent = parents.size;
			parents.set(parentKey, parent);
		}

		const step: RowMappingStep = {
			kind: is(field, Column)
				? (field.mapFromDriverValue === Column.prototype.mapFromDriverValue ? FieldKind.PlainColumn : FieldKind.Column)
				: is(field, SQL)
				? FieldKind.SQL
				: is(field, Subquery)
				? FieldKind.Subquery
				: FieldKind.AliasedSQL,
			field,
			key: path.at(-1)!,
			parentPath,
			parent,
			nullifyTable: undefined,
		};

		// Keys that every object inherits have never been nullified
		if (is(field, Column) && path.length === 2 && !(path[0]! in Object.prototype)) {
			const objectName = path[0]!;
			const tableName = getTableName(field.table);
			const nullifyStep = nullifySteps.get(objectName);
			if (nullifyStep === undefined) {
				step.nullifyTable = tableName;
				nullifySteps.set(objectName, step);
			} else if (nullifyStep !== false && nullifyStep.nullifyTable !== tableName) {
				nullifyStep.nullifyTable = undefined;
				nullifySteps.set(objectName, false);
			}
		}

		return step;
	});
}

/** @internal */
export function mapResultRow<TResult>(
	columns: SelectedFieldsOrdered<AnyColumn>,
	row: unknown[],
	joinsNotNullableMap: Record<string, boolean> | undefined,
): TResult {
	// What to do with each value depends only on the selected fields, so it is worked out once and not for every row
	let steps = rowMappingSteps.get(columns);
	if (steps === undefined) {
		steps = buildRowMappingSteps(columns);
		rowMappingSteps.set(columns, steps);
	}

	const result: Record<string, any> = {};
	let node = result;
	let parent = 0;
	let nullified: string[] | undefined;

	let columnIndex = 0;
	for (const step of steps) {
		if (step.parent !== parent) {
			node = result;
			for (const pathChunk of step.parentPath) {
				if (!(pathChunk in node)) {
					node[pathChunk] = {};
				}
				node = node[pathChunk];
			}
			parent = step.parent;
		}

		const rawValue = row[columnIndex++]!;
		let value: unknown;
		if (rawValue === null) {
			value = null;
		} else {
			switch (step.kind) {
				case FieldKind.PlainColumn: {
					value = rawValue;
					break;
				}
				case FieldKind.Column: {
					value = (step.field as AnyColumn).mapFromDriverValue(rawValue);
					break;
				}
				case FieldKind.SQL: {
					value = (step.field as SQL).decoder.mapFromDriverValue(rawValue);
					break;
				}
				case FieldKind.Subquery: {
					value = (step.field as Subquery)._.sql.decoder.mapFromDriverValue(rawValue);
					break;
				}
				case FieldKind.AliasedSQL: {
					value = (step.field as SQL.Aliased).sql.decoder.mapFromDriverValue(rawValue);
					break;
				}
			}
		}
		node[step.key] = value;

		if (
			value === null && step.nullifyTable !== undefined && joinsNotNullableMap
			&& !joinsNotNullableMap[step.nullifyTable]
		) {
			if (nullified === undefined) {
				nullified = [];
			}
			nullified.push(step.parentPath[0]!);
		}
	}

	// Nullify all nested objects that are nullable
	if (nullified !== undefined) {
		for (const objectName of nullified) {
			result[objectName] = null;
		}
	}

	return result as TResult;
}

/** @internal */
export function orderSelectedFields<TColumn extends AnyColumn>(
	fields: Record<string, unknown>,
	pathPrefix?: string[],
): SelectedFieldsOrdered<TColumn> {
	return Object.entries(fields).reduce<SelectedFieldsOrdered<AnyColumn>>((result, [name, field]) => {
		if (typeof name !== 'string') {
			return result;
		}

		const newPath = pathPrefix ? [...pathPrefix, name] : [name];
		if (is(field, Column) || is(field, SQL) || is(field, SQL.Aliased) || is(field, Subquery)) {
			result.push({ path: newPath, field });
		} else if (is(field, Table)) {
			result.push(...orderSelectedFields(field[Table.Symbol.Columns], newPath));
		} else {
			result.push(...orderSelectedFields(field as Record<string, unknown>, newPath));
		}
		return result;
	}, []) as SelectedFieldsOrdered<TColumn>;
}

export function haveSameKeys(left: Record<string, unknown>, right: Record<string, unknown>) {
	const leftKeys = Object.keys(left);
	const rightKeys = Object.keys(right);

	if (leftKeys.length !== rightKeys.length) {
		return false;
	}

	for (const [index, key] of leftKeys.entries()) {
		if (key !== rightKeys[index]) {
			return false;
		}
	}

	return true;
}

/** @internal */
export function mapUpdateSet(table: Table, values: Record<string, unknown>): UpdateSet {
	const entries: [string, UpdateSet[string]][] = Object.entries(values)
		.filter(([, value]) => value !== undefined)
		.map(([key, value]) => {
			// eslint-disable-next-line unicorn/prefer-ternary
			if (is(value, SQL) || is(value, Column)) {
				return [key, value];
			} else {
				return [key, new Param(value, table[Table.Symbol.Columns][key])];
			}
		});

	if (entries.length === 0) {
		throw new Error('No values to set');
	}

	return Object.fromEntries(entries);
}

export type UpdateSet = Record<string, SQL | Param | AnyColumn | null | undefined>;

export type OneOrMany<T> = T | T[];

export type Update<T, TUpdate> =
	& {
		[K in Exclude<keyof T, keyof TUpdate>]: T[K];
	}
	& TUpdate;

export type Simplify<T> =
	& {
		// @ts-ignore - "Type parameter 'K' has a circular constraint", not sure why
		[K in keyof T]: T[K];
	}
	& {};

export type Not<T extends boolean> = T extends true ? false : true;

export type IsNever<T> = [T] extends [never] ? true : false;

export type IsUnion<T, U extends T = T> = (T extends any ? (U extends T ? false : true) : never) extends false ? false
	: true;

export type SingleKeyObject<T, TError extends string, K = keyof T> = IsNever<K> extends true ? never
	: IsUnion<K> extends true ? DrizzleTypeError<TError>
	: T;

export type FromSingleKeyObject<T, Result, TError extends string, K = keyof T> = IsNever<K> extends true ? never
	: IsUnion<K> extends true ? DrizzleTypeError<TError>
	: Result;

export type SimplifyMappedType<T> = [T] extends [unknown] ? T : never;

export type ShallowRecord<K extends keyof any, T> = SimplifyMappedType<{ [P in K]: T }>;

export type Assume<T, U> = T extends U ? T : U;

export type Equal<X, Y> = (<T>() => T extends X ? 1 : 2) extends (<T>() => T extends Y ? 1 : 2) ? true : false;

export interface DrizzleTypeError<T extends string> {
	$drizzleTypeError: T;
}

export type ValueOrArray<T> = T | T[];

/** @internal */
export function applyMixins(baseClass: any, extendedClasses: any[]) {
	for (const extendedClass of extendedClasses) {
		for (const name of Object.getOwnPropertyNames(extendedClass.prototype)) {
			if (name === 'constructor') continue;

			Object.defineProperty(
				baseClass.prototype,
				name,
				Object.getOwnPropertyDescriptor(extendedClass.prototype, name) || Object.create(null),
			);
		}
	}
}

export type Or<T1, T2> = T1 extends true ? true : T2 extends true ? true : false;

export type IfThenElse<If, Then, Else> = If extends true ? Then : Else;

export type PromiseOf<T> = T extends Promise<infer U> ? U : T;

export type Writable<T> = {
	-readonly [P in keyof T]: T[P];
};

export type NonArray<T> = T extends any[] ? never : T;

export function getTableColumns<T extends Table>(table: T): T['_']['columns'] {
	return table[Table.Symbol.Columns];
}

export function getViewSelectedFields<T extends View>(view: T): T['_']['selectedFields'] {
	return view[ViewBaseConfig].selectedFields;
}

/** @internal */
export function getTableLikeName(table: TableLike): string | undefined {
	return is(table, Subquery)
		? table._.alias
		: is(table, View)
		? table[ViewBaseConfig].name
		: is(table, SQL)
		? undefined
		: table[Table.Symbol.IsAlias]
		? table[Table.Symbol.Name]
		: table[Table.Symbol.BaseName];
}

export type ColumnsWithTable<
	TTableName extends string,
	TForeignTableName extends string,
	TColumns extends AnyColumn<{ tableName: TTableName }>[],
> = { [Key in keyof TColumns]: AnyColumn<{ tableName: TForeignTableName }> };

export type Casing = 'snake_case' | 'camelCase';

export interface DrizzleConfig<TSchema extends Record<string, unknown> = Record<string, never>> {
	logger?: boolean | Logger;
	schema?: TSchema;
	casing?: Casing;
	cache?: Cache;
}
export type ValidateShape<T, ValidShape, TResult = T> = T extends ValidShape
	? Exclude<keyof T, keyof ValidShape> extends never ? TResult
	: DrizzleTypeError<
		`Invalid key(s): ${Exclude<(keyof T) & (string | number | bigint | boolean | null | undefined), keyof ValidShape>}`
	>
	: never;

export type KnownKeysOnly<T, U> = {
	[K in keyof T]: K extends keyof U ? T[K] : never;
};

export type IsAny<T> = 0 extends (1 & T) ? true : false;

/** @internal */
export function getColumnNameAndConfig<
	TConfig extends Record<string, any> | undefined,
>(a: string | TConfig | undefined, b: TConfig | undefined) {
	return {
		name: typeof a === 'string' && a.length > 0 ? a : '' as string,
		config: typeof a === 'object' ? a : b as TConfig,
	};
}

export type IfNotImported<T, Y, N> = unknown extends T ? Y : N;

export type ImportTypeError<TPackageName extends string> =
	`Please install \`${TPackageName}\` to allow Drizzle ORM to connect to the database`;

export type RequireAtLeastOne<T, Keys extends keyof T = keyof T> = Keys extends any
	? Required<Pick<T, Keys>> & Partial<Omit<T, Keys>>
	: never;

type ExpectedConfigShape = {
	logger?: boolean | {
		logQuery(query: string, params: unknown[]): void;
	};
	schema?: Record<string, never>;
	casing?: 'snake_case' | 'camelCase';
};

// If this errors, you must update config shape checker function with new config specs
const _: DrizzleConfig = {} as ExpectedConfigShape;
const __: ExpectedConfigShape = {} as DrizzleConfig;

export function isConfig(data: any): boolean {
	if (typeof data !== 'object' || data === null) return false;

	if (data.constructor.name !== 'Object') return false;

	if ('logger' in data) {
		const type = typeof data['logger'];
		if (
			type !== 'boolean' && (type !== 'object' || typeof data['logger']['logQuery'] !== 'function')
			&& type !== 'undefined'
		) return false;

		return true;
	}

	if ('schema' in data) {
		const type = typeof data['schema'];
		if (type !== 'object' && type !== 'undefined') return false;

		return true;
	}

	if ('casing' in data) {
		const type = typeof data['casing'];
		if (type !== 'string' && type !== 'undefined') return false;

		return true;
	}

	if ('mode' in data) {
		if (data['mode'] !== 'default' || data['mode'] !== 'planetscale' || data['mode'] !== undefined) return false;

		return true;
	}

	if ('connection' in data) {
		const type = typeof data['connection'];
		if (type !== 'string' && type !== 'object' && type !== 'undefined') return false;

		return true;
	}

	if ('client' in data) {
		const type = typeof data['client'];
		if (type !== 'object' && type !== 'function' && type !== 'undefined') return false;

		return true;
	}

	if (Object.keys(data).length === 0) return true;

	return false;
}

export type NeonAuthToken = string | (() => string | Promise<string>);

export const textDecoder = typeof TextDecoder === 'undefined' ? null : new TextDecoder();
