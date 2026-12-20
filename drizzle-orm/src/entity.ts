export const entityKind = Symbol.for('drizzle:entityKind');
export const hasOwnEntityKind = Symbol.for('drizzle:hasOwnEntityKind');

export interface DrizzleEntity {
	[entityKind]: string;
}

export type DrizzleEntityClass<T> =
	& ((abstract new(...args: any[]) => T) | (new(...args: any[]) => T))
	& DrizzleEntity;

const resultsByPrototype = new WeakMap<object, Map<DrizzleEntityClass<any>, boolean>>();

export function is<T extends DrizzleEntityClass<any>>(value: any, type: T): value is InstanceType<T> {
	if (!value || typeof value !== 'object') {
		return false;
	}

	if (value instanceof type) { // eslint-disable-line no-instanceof/no-instanceof
		return true;
	}

	// The checks below are expensive, most calls end up here, and their outcome depends only on the prototype of the
	// value and on the class, so it is remembered per prototype and class.
	const prototype = Object.getPrototypeOf(value);
	if (prototype === null) {
		return hasEntityKindOf(value, type);
	}

	let results = resultsByPrototype.get(prototype);
	if (results === undefined) {
		results = new Map();
		resultsByPrototype.set(prototype, results);
	}

	let result = results.get(type);
	if (result === undefined) {
		result = hasEntityKindOf(value, type);
		results.set(type, result);
	}

	return result;
}

function hasEntityKindOf(value: any, type: DrizzleEntityClass<any>): boolean {
	if (!Object.prototype.hasOwnProperty.call(type, entityKind)) {
		throw new Error(
			`Class "${
				type.name ?? '<unknown>'
			}" doesn't look like a Drizzle entity. If this is incorrect and the class is provided by Drizzle, please report this as a bug.`,
		);
	}

	let cls = Object.getPrototypeOf(value).constructor;
	if (cls) {
		// Traverse the prototype chain to find the entityKind
		while (cls) {
			if (entityKind in cls && cls[entityKind] === type[entityKind]) {
				return true;
			}

			cls = Object.getPrototypeOf(cls);
		}
	}

	return false;
}
