import type { CasingCache } from '~/casing.ts';
import { entityKind, is } from '~/entity.ts';
import { isPgEnum } from '~/pg-core/columns/enum.ts';
import type { SelectResult } from '~/query-builders/select.types.ts';
import { Subquery } from '~/subquery.ts';
import { tracer } from '~/tracing.ts';
import type { Assume, Equal } from '~/utils.ts';
import { ViewBaseConfig } from '~/view-common.ts';
import type { AnyColumn } from '../column.ts';
import { Column } from '../column.ts';
import { IsAlias, Table } from '../table.ts';

/**
 * This class is used to indicate a primitive param value that is used in `sql` tag.
 * It is only used on type level and is never instantiated at runtime.
 * If you see a value of this type in the code, its runtime value is actually the primitive param value.
 */
export class FakePrimitiveParam {
	static readonly [entityKind]: string = 'FakePrimitiveParam';
}

export type Chunk =
	| string
	| Table
	| View
	| AnyColumn
	| Name
	| Param
	| Placeholder
	| SQL;

export interface BuildQueryConfig {
	casing: CasingCache;
	escapeName(name: string): string;
	escapeParam(num: number, value: unknown): string;
	escapeString(str: string): string;
	prepareTyping?: (encoder: DriverValueEncoder<unknown, unknown>) => QueryTypingsValue;
	paramStartIndex?: { value: number };
	inlineParams?: boolean;
	invokeSource?: 'indexes' | undefined;
}

export type QueryTypingsValue = 'json' | 'decimal' | 'time' | 'timestamp' | 'uuid' | 'date' | 'none';

export interface Query {
	sql: string;
	params: unknown[];
}

export interface QueryWithTypings extends Query {
	typings?: QueryTypingsValue[];
}

/**
 * Any value that implements the `getSQL` method. The implementations include:
 * - `Table`
 * - `Column`
 * - `View`
 * - `Subquery`
 * - `SQL`
 * - `SQL.Aliased`
 * - `Placeholder`
 * - `Param`
 */
export interface SQLWrapper {
	getSQL(): SQL;
	shouldOmitSQLParens?(): boolean;
}

export function isSQLWrapper(value: unknown): value is SQLWrapper {
	return value !== null && value !== undefined && typeof (value as any).getSQL === 'function';
}

export class StringChunk implements SQLWrapper {
	static readonly [entityKind]: string = 'StringChunk';

	readonly value: string[];

	constructor(value: string | string[]) {
		this.value = Array.isArray(value) ? value : [value];
	}

	getSQL(): SQL<unknown> {
		return new SQL([this]);
	}
}

const enum ChunkKind {
	Other,
	StringChunk,
	Name,
	SQL,
	Table,
	Column,
	View,
	Param,
	Placeholder,
	Aliased,
	Subquery,
}

const chunkKindsByPrototype = new WeakMap<object, ChunkKind>();

function classifyChunk(chunk: object): ChunkKind {
	if (is(chunk, StringChunk)) return ChunkKind.StringChunk;
	if (is(chunk, Name)) return ChunkKind.Name;
	if (is(chunk, SQL)) return ChunkKind.SQL;
	if (is(chunk, Table)) return ChunkKind.Table;
	if (is(chunk, Column)) return ChunkKind.Column;
	if (is(chunk, View)) return ChunkKind.View;
	if (is(chunk, Param)) return ChunkKind.Param;
	if (is(chunk, Placeholder)) return ChunkKind.Placeholder;
	if (is(chunk, SQL.Aliased)) return ChunkKind.Aliased;
	if (is(chunk, Subquery)) return ChunkKind.Subquery;
	return ChunkKind.Other;
}

/**
 * Tells which kind of chunk an object is. Like the outcome of `is()`, the kind depends only on the prototype of the
 * object, so it is remembered per prototype: finding it out again takes one lookup instead of a chain of `is()` calls.
 */
function chunkKindOf(chunk: object): ChunkKind {
	const prototype = Object.getPrototypeOf(chunk);
	if (prototype === null) {
		return classifyChunk(chunk);
	}

	let kind = chunkKindsByPrototype.get(prototype);
	if (kind === undefined) {
		kind = classifyChunk(chunk);
		chunkKindsByPrototype.set(prototype, kind);
	}
	return kind;
}

export class SQL<T = unknown> implements SQLWrapper {
	static readonly [entityKind]: string = 'SQL';

	declare _: {
		brand: 'SQL';
		type: T;
	};

	/** @internal */
	decoder: DriverValueDecoder<T, any> = noopDecoder;
	private shouldInlineParams = false;

	/** @internal */
	usedTables: string[] = [];

	constructor(readonly queryChunks: SQLChunk[]) {
		for (const chunk of queryChunks) {
			if (typeof chunk === 'object' && chunk !== null && chunkKindOf(chunk) === ChunkKind.Table) {
				const table = chunk as Table;
				const schemaName = table[Table.Symbol.Schema];

				this.usedTables.push(
					schemaName === undefined
						? table[Table.Symbol.Name]
						: schemaName + '.' + table[Table.Symbol.Name],
				);
			}
		}
	}

	append(query: SQL): this {
		this.queryChunks.push(...query.queryChunks);
		return this;
	}

	toQuery(config: BuildQueryConfig): QueryWithTypings {
		return tracer.startActiveSpan('drizzle.buildSQL', (span) => {
			const query = this.buildQueryFromSourceParams(this.queryChunks, config);
			span?.setAttributes({
				'drizzle.query.text': query.sql,
				'drizzle.query.params': JSON.stringify(query.params),
			});
			return query;
		});
	}

	buildQueryFromSourceParams(chunks: SQLChunk[], config: BuildQueryConfig): Query {
		const query: QueryWithTypings = { sql: '', params: [] };
		const paramStartIndex = config.paramStartIndex || { value: 0 };
		const inlineParams = !!(config.inlineParams || this.shouldInlineParams);

		for (const chunk of chunks) {
			this.appendChunk(query, chunk, config, paramStartIndex, inlineParams);
		}

		return query;
	}

	/**
	 * Renders a chunk and everything nested in it straight into `query`, so that building a query allocates nothing
	 * per chunk.
	 */
	private appendChunk(
		query: QueryWithTypings,
		chunk: SQLChunk,
		config: BuildQueryConfig,
		paramStartIndex: { value: number },
		inlineParams: boolean,
	): void {
		if (chunk === undefined) {
			return;
		}

		if (typeof chunk === 'object' && chunk !== null) {
			if (Array.isArray(chunk)) {
				let separator = '(';
				for (const element of chunk) {
					query.sql += separator;
					separator = ', ';
					this.appendChunk(query, element, config, paramStartIndex, inlineParams);
				}
				query.sql += separator === '(' ? '()' : ')';
				return;
			}

			switch (chunkKindOf(chunk)) {
				case ChunkKind.StringChunk: {
					const value = (chunk as StringChunk).value;
					query.sql += value.length === 1 && typeof value[0] === 'string' ? value[0] : value.join('');
					return;
				}
				case ChunkKind.Name: {
					query.sql += config.escapeName((chunk as Name).value);
					return;
				}
				case ChunkKind.SQL: {
					const inlineChunkParams = inlineParams || (chunk as SQL).shouldInlineParams;
					for (const nestedChunk of (chunk as SQL).queryChunks) {
						this.appendChunk(query, nestedChunk, config, paramStartIndex, inlineChunkParams);
					}
					return;
				}
				case ChunkKind.Table: {
					const table = chunk as Table;
					const schemaName = table[Table.Symbol.Schema];
					const tableName = table[Table.Symbol.Name];
					query.sql += schemaName === undefined || table[IsAlias]
						? config.escapeName(tableName)
						: config.escapeName(schemaName) + '.' + config.escapeName(tableName);
					return;
				}
				case ChunkKind.Column: {
					const column = chunk as Column;
					const columnName = config.casing.getColumnCasing(column);
					if (config.invokeSource === 'indexes') {
						query.sql += config.escapeName(columnName);
						return;
					}

					const schemaName = column.table[Table.Symbol.Schema];
					query.sql += column.table[IsAlias] || schemaName === undefined
						? config.escapeName(column.table[Table.Symbol.Name]) + '.' + config.escapeName(columnName)
						: config.escapeName(schemaName) + '.' + config.escapeName(column.table[Table.Symbol.Name]) + '.'
							+ config.escapeName(columnName);
					return;
				}
				case ChunkKind.View: {
					const view = (chunk as View)[ViewBaseConfig];
					query.sql += view.schema === undefined || view.isAlias
						? config.escapeName(view.name)
						: config.escapeName(view.schema) + '.' + config.escapeName(view.name);
					return;
				}
				case ChunkKind.Param: {
					const param = chunk as Param;
					if (is(param.value, Placeholder)) {
						this.appendParam(query, param, 'none', config, paramStartIndex);
						return;
					}

					const mappedValue = param.value === null ? null : param.encoder.mapToDriverValue(param.value);

					if (is(mappedValue, SQL)) {
						this.appendChunk(query, mappedValue, config, paramStartIndex, inlineParams);
						return;
					}

					if (inlineParams) {
						query.sql += this.mapInlineParam(mappedValue, config);
						return;
					}

					const typing = config.prepareTyping ? config.prepareTyping(param.encoder) : 'none';
					this.appendParam(query, mappedValue, typing, config, paramStartIndex);
					return;
				}
				case ChunkKind.Placeholder: {
					this.appendParam(query, chunk, 'none', config, paramStartIndex);
					return;
				}
				case ChunkKind.Aliased: {
					if ((chunk as SQL.Aliased).fieldAlias !== undefined) {
						query.sql += config.escapeName((chunk as SQL.Aliased).fieldAlias);
						return;
					}
					break;
				}
				case ChunkKind.Subquery: {
					const subquery = (chunk as Subquery)._;
					if (subquery.isWith) {
						query.sql += config.escapeName(subquery.alias);
						return;
					}
					query.sql += '(';
					this.appendChunk(query, subquery.sql, config, paramStartIndex, inlineParams);
					query.sql += ') ' + config.escapeName(subquery.alias);
					return;
				}
			}
		}

		if (isPgEnum(chunk)) {
			query.sql += chunk.schema
				? config.escapeName(chunk.schema) + '.' + config.escapeName(chunk.enumName)
				: config.escapeName(chunk.enumName);
			return;
		}

		if (isSQLWrapper(chunk)) {
			if (chunk.shouldOmitSQLParens?.()) {
				this.appendChunk(query, chunk.getSQL(), config, paramStartIndex, inlineParams);
				return;
			}
			query.sql += '(';
			this.appendChunk(query, chunk.getSQL(), config, paramStartIndex, inlineParams);
			query.sql += ')';
			return;
		}

		if (inlineParams) {
			query.sql += this.mapInlineParam(chunk, config);
			return;
		}

		this.appendParam(query, chunk, 'none', config, paramStartIndex);
	}

	private appendParam(
		query: QueryWithTypings,
		value: unknown,
		typing: QueryTypingsValue,
		config: BuildQueryConfig,
		paramStartIndex: { value: number },
	): void {
		query.sql += config.escapeParam(paramStartIndex.value++, value);
		query.params.push(value);
		if (query.typings === undefined) {
			query.typings = [];
		}
		query.typings.push(typing);
	}

	private mapInlineParam(
		chunk: unknown,
		{ escapeString }: BuildQueryConfig,
	): string {
		if (chunk === null) {
			return 'null';
		}
		if (typeof chunk === 'number' || typeof chunk === 'boolean') {
			return chunk.toString();
		}
		if (typeof chunk === 'string') {
			return escapeString(chunk);
		}
		if (typeof chunk === 'object') {
			const mappedValueAsString = chunk.toString();
			if (mappedValueAsString === '[object Object]') {
				return escapeString(JSON.stringify(chunk));
			}
			return escapeString(mappedValueAsString);
		}
		throw new Error('Unexpected param value: ' + chunk);
	}

	getSQL(): SQL {
		return this;
	}

	as(alias: string): SQL.Aliased<T>;
	/**
	 * @deprecated
	 * Use ``sql<DataType>`query`.as(alias)`` instead.
	 */
	as<TData>(): SQL<TData>;
	/**
	 * @deprecated
	 * Use ``sql<DataType>`query`.as(alias)`` instead.
	 */
	as<TData>(alias: string): SQL.Aliased<TData>;
	as(alias?: string): SQL<T> | SQL.Aliased<T> {
		// TODO: remove with deprecated overloads
		if (alias === undefined) {
			return this;
		}

		return new SQL.Aliased(this, alias);
	}

	mapWith<
		TDecoder extends
			| DriverValueDecoder<any, any>
			| DriverValueDecoder<any, any>['mapFromDriverValue'],
	>(decoder: TDecoder): SQL<GetDecoderResult<TDecoder>> {
		this.decoder = typeof decoder === 'function' ? { mapFromDriverValue: decoder } : decoder;
		return this as SQL<GetDecoderResult<TDecoder>>;
	}

	inlineParams(): this {
		this.shouldInlineParams = true;
		return this;
	}

	/**
	 * This method is used to conditionally include a part of the query.
	 *
	 * @param condition - Condition to check
	 * @returns itself if the condition is `true`, otherwise `undefined`
	 */
	if(condition: any | undefined): this | undefined {
		return condition ? this : undefined;
	}
}

export type GetDecoderResult<T> = T extends Column ? T['_']['data'] : T extends
	| DriverValueDecoder<infer TData, any>
	| DriverValueDecoder<infer TData, any>['mapFromDriverValue'] ? TData
: never;

/**
 * Any DB name (table, column, index etc.)
 */
export class Name implements SQLWrapper {
	static readonly [entityKind]: string = 'Name';

	protected brand!: 'Name';

	constructor(readonly value: string) {}

	getSQL(): SQL<unknown> {
		return new SQL([this]);
	}
}

/**
 * Any DB name (table, column, index etc.)
 * @deprecated Use `sql.identifier` instead.
 */
export function name(value: string): Name {
	return new Name(value);
}

export interface DriverValueDecoder<TData, TDriverParam> {
	mapFromDriverValue(value: TDriverParam): TData;
}

export interface DriverValueEncoder<TData, TDriverParam> {
	mapToDriverValue(value: TData): TDriverParam | SQL;
}

export function isDriverValueEncoder(value: unknown): value is DriverValueEncoder<any, any> {
	return typeof value === 'object' && value !== null && 'mapToDriverValue' in value
		&& typeof (value as any).mapToDriverValue === 'function';
}

export const noopDecoder: DriverValueDecoder<any, any> = {
	mapFromDriverValue: (value) => value,
};

export const noopEncoder: DriverValueEncoder<any, any> = {
	mapToDriverValue: (value) => value,
};

export interface DriverValueMapper<TData, TDriverParam>
	extends DriverValueDecoder<TData, TDriverParam>, DriverValueEncoder<TData, TDriverParam>
{}

export const noopMapper: DriverValueMapper<any, any> = {
	...noopDecoder,
	...noopEncoder,
};

/** Parameter value that is optionally bound to an encoder (for example, a column). */
export class Param<TDataType = unknown, TDriverParamType = TDataType> implements SQLWrapper {
	static readonly [entityKind]: string = 'Param';

	protected brand!: 'BoundParamValue';

	/**
	 * @param value - Parameter value
	 * @param encoder - Encoder to convert the value to a driver parameter
	 */
	constructor(
		readonly value: TDataType,
		readonly encoder: DriverValueEncoder<TDataType, TDriverParamType> = noopEncoder,
	) {}

	getSQL(): SQL<unknown> {
		return new SQL([this]);
	}
}

/** @deprecated Use `sql.param` instead. */
export function param<TData, TDriver>(
	value: TData,
	encoder?: DriverValueEncoder<TData, TDriver>,
): Param<TData, TDriver> {
	return new Param(value, encoder);
}

/**
 * Anything that can be passed to the `` sql`...` `` tagged function.
 */
export type SQLChunk =
	| StringChunk
	| SQLChunk[]
	| SQLWrapper
	| SQL
	| Table
	| View
	| Subquery
	| AnyColumn
	| Param
	| Name
	| undefined
	| FakePrimitiveParam
	| Placeholder;

export function sql<T>(strings: TemplateStringsArray, ...params: any[]): SQL<T>;
/*
	The type of `params` is specified as `SQLChunk[]`, but that's slightly incorrect -
	in runtime, users won't pass `FakePrimitiveParam` instances as `params` - they will pass primitive values
	which will be wrapped in `Param`. That's why the overload specifies `params` as `any[]` and not as `SQLSourceParam[]`.
	This type is used to make our lives easier and the type checker happy.
*/
export function sql(strings: TemplateStringsArray, ...params: SQLChunk[]): SQL {
	const queryChunks: SQLChunk[] = [];
	if (params.length > 0 || (strings.length > 0 && strings[0] !== '')) {
		queryChunks.push(new StringChunk(strings[0]!));
	}
	for (const [paramIndex, param] of params.entries()) {
		queryChunks.push(param, new StringChunk(strings[paramIndex + 1]!));
	}

	return new SQL(queryChunks);
}

export namespace sql {
	export function empty(): SQL {
		return new SQL([]);
	}

	/** @deprecated - use `sql.join()` */
	export function fromList(list: SQLChunk[]): SQL {
		return new SQL(list);
	}

	/**
	 * Convenience function to create an SQL query from a raw string.
	 * @param str The raw SQL query string.
	 */
	export function raw(str: string): SQL {
		return new SQL([new StringChunk(str)]);
	}

	/**
	 * Join a list of SQL chunks with a separator.
	 * @example
	 * ```ts
	 * const query = sql.join([sql`a`, sql`b`, sql`c`]);
	 * // sql`abc`
	 * ```
	 * @example
	 * ```ts
	 * const query = sql.join([sql`a`, sql`b`, sql`c`], sql`, `);
	 * // sql`a, b, c`
	 * ```
	 */
	export function join(chunks: SQLChunk[], separator?: SQLChunk): SQL {
		const result: SQLChunk[] = [];
		for (const [i, chunk] of chunks.entries()) {
			if (i > 0 && separator !== undefined) {
				result.push(separator);
			}
			result.push(chunk);
		}
		return new SQL(result);
	}

	/**
	 * Create a SQL chunk that represents a DB identifier (table, column, index etc.).
	 * When used in a query, the identifier will be escaped based on the DB engine.
	 * For example, in PostgreSQL, identifiers are escaped with double quotes.
	 *
	 * **WARNING: This function does not offer any protection against SQL injections, so you must validate any user input beforehand.**
	 *
	 * @example ```ts
	 * const query = sql`SELECT * FROM ${sql.identifier('my-table')}`;
	 * // 'SELECT * FROM "my-table"'
	 * ```
	 */
	export function identifier(value: string): Name {
		return new Name(value);
	}

	export function placeholder<TName extends string>(name: TName): Placeholder<TName> {
		return new Placeholder(name);
	}

	export function param<TData, TDriver>(
		value: TData,
		encoder?: DriverValueEncoder<TData, TDriver>,
	): Param<TData, TDriver> {
		return new Param(value, encoder);
	}
}

export namespace SQL {
	export class Aliased<T = unknown> implements SQLWrapper {
		static readonly [entityKind]: string = 'SQL.Aliased';

		declare _: {
			brand: 'SQL.Aliased';
			type: T;
		};

		/** @internal */
		isSelectionField = false;

		constructor(
			readonly sql: SQL,
			readonly fieldAlias: string,
		) {}

		getSQL(): SQL {
			return this.sql;
		}

		/** @internal */
		clone() {
			return new Aliased(this.sql, this.fieldAlias);
		}
	}
}

export class Placeholder<TName extends string = string, TValue = any> implements SQLWrapper {
	static readonly [entityKind]: string = 'Placeholder';

	declare protected: TValue;

	constructor(readonly name: TName) {}

	getSQL(): SQL {
		return new SQL([this]);
	}
}

/** @deprecated Use `sql.placeholder` instead. */
export function placeholder<TName extends string>(name: TName): Placeholder<TName> {
	return new Placeholder(name);
}

export function fillPlaceholders(params: unknown[], values: Record<string, unknown>): unknown[] {
	return params.map((p) => {
		if (is(p, Placeholder)) {
			if (!(p.name in values)) {
				throw new Error(`No value for placeholder "${p.name}" was provided`);
			}

			return values[p.name];
		}

		if (is(p, Param) && is(p.value, Placeholder)) {
			if (!(p.value.name in values)) {
				throw new Error(`No value for placeholder "${p.value.name}" was provided`);
			}

			return p.encoder.mapToDriverValue(values[p.value.name]);
		}

		return p;
	});
}

export type ColumnsSelection = Record<string, unknown>;

const IsDrizzleView = Symbol.for('drizzle:IsDrizzleView');

export abstract class View<
	TName extends string = string,
	TExisting extends boolean = boolean,
	TSelection extends ColumnsSelection = ColumnsSelection,
> implements SQLWrapper {
	static readonly [entityKind]: string = 'View';

	declare _: {
		brand: 'View';
		viewBrand: string;
		name: TName;
		existing: TExisting;
		selectedFields: TSelection;
	};

	/** @internal */
	[ViewBaseConfig]: {
		name: TName;
		originalName: TName;
		schema: string | undefined;
		selectedFields: ColumnsSelection;
		isExisting: TExisting;
		query: TExisting extends true ? undefined : SQL;
		isAlias: boolean;
	};

	/** @internal */
	[IsDrizzleView] = true;

	declare readonly $inferSelect: InferSelectViewModel<View<Assume<TName, string>, TExisting, TSelection>>;

	constructor(
		{ name, schema, selectedFields, query }: {
			name: TName;
			schema: string | undefined;
			selectedFields: ColumnsSelection;
			query: SQL | undefined;
		},
	) {
		this[ViewBaseConfig] = {
			name,
			originalName: name,
			schema,
			selectedFields,
			query: query as (TExisting extends true ? undefined : SQL),
			isExisting: !query as TExisting,
			isAlias: false,
		};
	}

	getSQL(): SQL<unknown> {
		return new SQL([this]);
	}
}

export function isView(view: unknown): view is View {
	return typeof view === 'object' && view !== null && IsDrizzleView in view;
}

export function getViewName<T extends View>(view: T): T['_']['name'] {
	return view[ViewBaseConfig].name;
}

export type InferSelectViewModel<TView extends View> =
	Equal<TView['_']['selectedFields'], { [x: string]: unknown }> extends true ? { [x: string]: unknown }
		: SelectResult<
			TView['_']['selectedFields'],
			'single',
			Record<TView['_']['name'], 'not-null'>
		>;

// Defined separately from the Column class to resolve circular dependency
Column.prototype.getSQL = function() {
	return new SQL([this]);
};

// Defined separately from the Table class to resolve circular dependency
Table.prototype.getSQL = function() {
	return new SQL([this]);
};

// Defined separately from the Column class to resolve circular dependency
Subquery.prototype.getSQL = function() {
	return new SQL([this]);
};
