import { DrizzleError } from '~/errors.ts';

// Date and time values as PostgreSQL and CockroachDB write them in ISO `DateStyle`, to `Date`

const temporalTextRe =
	/^(\d{4,})-(\d\d)-(\d\d)(?:[ T](\d\d):(\d\d):(\d\d)(?:\.(\d+))?)?(?:([+-])(\d\d)(?::(\d\d))?(?::(\d\d))?)?( BC)?$/;

const parseTemporalText = (v: string): Date => {
	const m = temporalTextRe.exec(v);
	if (m === null) {
		if (v === 'infinity' || v === '-infinity') return new Date(Number.NaN);
		throw new DrizzleError({
			message:
				`Unable to decode date/time value "${v}": only ISO output is supported, set the session's \`DateStyle\` to \`ISO\``,
		});
	}

	const year = m[12] === undefined ? +m[1]! : 1 - +m[1]!;
	const fraction = m[7];
	const ms = fraction === undefined ? 0 : +(fraction.length >= 3 ? fraction.slice(0, 3) : fraction.padEnd(3, '0'));
	const timeless = m[4] === undefined;

	const sign = m[8] === '-' ? -1 : 1;
	const offsetH = m[8] === undefined ? 0 : sign * +m[9]!;
	const offsetM = m[10] === undefined ? 0 : sign * +m[10];
	const offsetS = m[11] === undefined ? 0 : sign * +m[11];
	// `Date.UTC` maps years 0 - 99 to 1900 - 1999 - those are computed 400 years (146097 days) later
	const shift = year >= 0 && year <= 99 ? 400 : 0;
	const time = Date.UTC(
		year + shift,
		+m[2]! - 1,
		+m[3]!,
		(timeless ? 0 : +m[4]!) - offsetH,
		(timeless ? 0 : +m[5]!) - offsetM,
		(timeless ? 0 : +m[6]!) - offsetS,
		ms,
	);

	return new Date(shift === 0 ? time : time - 146097 * 86400000);
};

const isEngineParsable = (v: string): boolean => {
	const first = v.charCodeAt(0);
	if (first < 49 || first > 57 || v.charCodeAt(4) !== 45) return false;
	if (v.charCodeAt(v.length - 1) === 67) return false;
	const offsetSign = v.charCodeAt(v.length - 9);
	return offsetSign !== 43 && offsetSign !== 45;
};

const daysBeforeMonth = [0, 31, 59, 90, 120, 151, 181, 212, 243, 273, 304, 334];
const daysInMonth = [31, 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];

/**
 * Milliseconds since the epoch of `YYYY-MM-DD` or `YYYY-MM-DD[ T]HH:MM:SS[.F{1,6}]` in the first `end` characters of
 * `v`, read as UTC. `NaN` for any other shape and for any value out of range: those are left to the slower parsers.
 */
const plainUtcTime = (v: string, end: number): number => {
	if (v.charCodeAt(4) !== 45 || v.charCodeAt(7) !== 45) return Number.NaN;

	const y0 = v.charCodeAt(0) - 48;
	const y1 = v.charCodeAt(1) - 48;
	const y2 = v.charCodeAt(2) - 48;
	const y3 = v.charCodeAt(3) - 48;
	const m0 = v.charCodeAt(5) - 48;
	const m1 = v.charCodeAt(6) - 48;
	const d0 = v.charCodeAt(8) - 48;
	const d1 = v.charCodeAt(9) - 48;
	// a char that is not a digit makes one of these negative
	const yearDigits = y0 - 1 | 9 - y0 | y1 | 9 - y1 | y2 | 9 - y2 | y3 | 9 - y3;
	const monthAndDayDigits = m0 | 9 - m0 | m1 | 9 - m1 | d0 | 9 - d0 | d1 | 9 - d1;
	if ((yearDigits | monthAndDayDigits) < 0) return Number.NaN;

	const year = y0 * 1000 + y1 * 100 + y2 * 10 + y3;
	const month = m0 * 10 + m1;
	const day = d0 * 10 + d1;
	if (month < 1 || month > 12 || day < 1) return Number.NaN;
	const leap = (year % 4 === 0 && year % 100 !== 0) || year % 400 === 0;
	if (day > daysInMonth[month - 1]! + (leap && month === 2 ? 1 : 0)) return Number.NaN;

	const y = year - 1;
	const days = y * 365 + ((y / 4) | 0) - ((y / 100) | 0) + ((y / 400) | 0) + daysBeforeMonth[month - 1]!
		+ (leap && month > 2 ? 1 : 0) + day - 719163;
	if (end === 10) return days * 86400000;

	const separator = v.charCodeAt(10);
	if ((separator !== 32 && separator !== 84) || v.charCodeAt(13) !== 58 || v.charCodeAt(16) !== 58) return Number.NaN;
	const h0 = v.charCodeAt(11) - 48;
	const h1 = v.charCodeAt(12) - 48;
	const i0 = v.charCodeAt(14) - 48;
	const i1 = v.charCodeAt(15) - 48;
	const s0 = v.charCodeAt(17) - 48;
	const s1 = v.charCodeAt(18) - 48;
	if ((h0 | 2 - h0 | h1 | 9 - h1 | i0 | 5 - i0 | i1 | 9 - i1 | s0 | 5 - s0 | s1 | 9 - s1) < 0) return Number.NaN;
	const hours = h0 * 10 + h1;
	if (hours > 23) return Number.NaN;

	let ms = 0;
	if (end > 19) {
		if (v.charCodeAt(19) !== 46 || end === 20 || end > 26) return Number.NaN;
		for (let i = 20, scale = 100; i < end; ++i, scale = (scale / 10) | 0) {
			const digit = v.charCodeAt(i) - 48;
			if ((digit | 9 - digit) < 0) return Number.NaN;
			ms += digit * scale;
		}
	}

	return days * 86400000 + hours * 3600000 + (i0 * 10 + i1) * 60000 + (s0 * 10 + s1) * 1000 + ms;
};

/** A date, or a date and time that ends in the UTC offset `+00` / `+00:00`; without an offset the time is local */
export const textToDate = (v: string): Date => {
	const { length } = v;
	let end = 10;
	if (length !== 10) {
		if (length < 22 || v.charCodeAt(length - 1) !== 48 || v.charCodeAt(length - 2) !== 48) end = 0;
		// the engine takes an offset of hours alone after ` `, not after `T`
		else if (v.charCodeAt(length - 3) === 43) end = v.charCodeAt(10) === 32 ? length - 3 : 0;
		else if (
			v.charCodeAt(length - 3) === 58 && v.charCodeAt(length - 4) === 48 && v.charCodeAt(length - 5) === 48
			&& v.charCodeAt(length - 6) === 43
		) end = length - 6;
		else end = 0;
	}
	if (end >= 19 || end === 10) {
		const time = plainUtcTime(v, end);
		if (time === time) return new Date(time);
	}
	return isEngineParsable(v) ? new Date(v) : parseTemporalText(v);
};

/** A date and time without an offset, read as UTC */
export const textToDateWithTz = (v: string): Date => {
	const { length } = v;
	if (length >= 19 && length <= 26) {
		const time = plainUtcTime(v, length);
		if (time === time) return new Date(time);
	}
	return isEngineParsable(v) ? new Date(v + '+0000') : parseTemporalText(v);
};
