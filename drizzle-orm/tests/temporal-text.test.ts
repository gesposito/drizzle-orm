import { describe, expect, test } from 'vitest';
import { DrizzleError } from '~/errors.ts';
import { textToDate, textToDateWithTz } from '~/temporal-text.ts';

const utc = (...args: Parameters<typeof Date.UTC>) => new Date(Date.UTC(...args));
const pad = (value: number, width = 2) => String(value).padStart(width, '0');

describe('textToDate', () => {
	test('date', () => {
		expect(textToDate('2016-07-04')).toEqual(utc(2016, 6, 4));
		expect(textToDate('2024-02-29')).toEqual(utc(2024, 1, 29));
		expect(textToDate('1000-01-01')).toEqual(utc(1000, 0, 1));
		expect(textToDate('9999-12-31')).toEqual(utc(9999, 11, 31));
	});

	test('date and time at the UTC offset', () => {
		expect(textToDate('2024-05-17 09:41:23+00')).toEqual(utc(2024, 4, 17, 9, 41, 23));
		expect(textToDate('2024-05-17 09:41:23.5+00')).toEqual(utc(2024, 4, 17, 9, 41, 23, 500));
		expect(textToDate('2024-05-17 09:41:23.512+00')).toEqual(utc(2024, 4, 17, 9, 41, 23, 512));
		expect(textToDate('2024-05-17 09:41:23.512999+00')).toEqual(utc(2024, 4, 17, 9, 41, 23, 512));
		expect(textToDate('2024-12-31 23:59:59.999999+00')).toEqual(utc(2024, 11, 31, 23, 59, 59, 999));
	});

	test('date and time at the UTC offset, as in JSON', () => {
		expect(textToDate('2024-05-17T09:41:23+00:00')).toEqual(utc(2024, 4, 17, 9, 41, 23));
		expect(textToDate('2024-05-17T09:41:23.512345+00:00')).toEqual(utc(2024, 4, 17, 9, 41, 23, 512));
	});

	test('date and time at another offset', () => {
		expect(textToDate('2024-05-17 11:41:23.512+02')).toEqual(utc(2024, 4, 17, 9, 41, 23, 512));
		expect(textToDate('2024-05-17 04:11:23-05:30')).toEqual(utc(2024, 4, 17, 9, 41, 23));
		expect(textToDate('2024-05-17T11:41:23.512+02:00')).toEqual(utc(2024, 4, 17, 9, 41, 23, 512));
	});

	test('date and time without an offset is local time', () => {
		expect(textToDate('2024-05-17 09:41:23.512')).toEqual(new Date(2024, 4, 17, 9, 41, 23, 512));
	});

	test('values that only the slower parsers take', () => {
		expect(textToDate('10000-01-01')).toEqual(utc(10_000, 0, 1));
		expect(textToDate('0044-03-15 BC')).toEqual(utc(-43, 2, 15));
		expect(textToDate('infinity').getTime()).toBeNaN();
		expect(textToDate('-infinity').getTime()).toBeNaN();
		expect(() => textToDate('17.05.2024')).toThrow(DrizzleError);
	});

	test('every day around the ends of February', () => {
		for (const year of [1900, 1999, 2000, 2023, 2024, 2100, 2400]) {
			for (let time = Date.UTC(year, 1, 25); time <= Date.UTC(year, 2, 3); time += 86_400_000) {
				const date = new Date(time);
				const text = `${date.getUTCFullYear()}-${pad(date.getUTCMonth() + 1)}-${pad(date.getUTCDate())}`;
				expect(textToDate(text), text).toEqual(date);
				expect(textToDate(`${text} 00:00:00+00`), text).toEqual(date);
			}
		}
	});
});

describe('textToDateWithTz', () => {
	test('date and time is read as UTC', () => {
		expect(textToDateWithTz('2024-05-17 09:41:23')).toEqual(utc(2024, 4, 17, 9, 41, 23));
		expect(textToDateWithTz('2024-05-17T09:41:23')).toEqual(utc(2024, 4, 17, 9, 41, 23));
		expect(textToDateWithTz('2024-12-31 23:59:59')).toEqual(utc(2024, 11, 31, 23, 59, 59));
		expect(textToDateWithTz('1000-01-01 00:00:00')).toEqual(utc(1000, 0, 1));
	});

	test('fraction of a second, down to milliseconds', () => {
		expect(textToDateWithTz('2024-05-17 09:41:23.5')).toEqual(utc(2024, 4, 17, 9, 41, 23, 500));
		expect(textToDateWithTz('2024-05-17 09:41:23.51')).toEqual(utc(2024, 4, 17, 9, 41, 23, 510));
		expect(textToDateWithTz('2024-05-17 09:41:23.512')).toEqual(utc(2024, 4, 17, 9, 41, 23, 512));
		expect(textToDateWithTz('2024-05-17 09:41:23.5129')).toEqual(utc(2024, 4, 17, 9, 41, 23, 512));
		expect(textToDateWithTz('2024-05-17T09:41:23.512999')).toEqual(utc(2024, 4, 17, 9, 41, 23, 512));
		expect(textToDateWithTz('2024-05-17 09:41:23.000001')).toEqual(utc(2024, 4, 17, 9, 41, 23));
	});

	test('values that only the slower parsers take', () => {
		expect(textToDateWithTz('10000-01-01 00:00:00')).toEqual(utc(10_000, 0, 1));
		expect(textToDateWithTz('0044-03-15 12:30:00 BC')).toEqual(utc(-43, 2, 15, 12, 30));
		expect(textToDateWithTz('infinity').getTime()).toBeNaN();
		expect(() => textToDateWithTz('17.05.2024 09:41:23')).toThrow(DrizzleError);
	});

	test('every second of a day, sampled', () => {
		const day = Date.UTC(2024, 1, 29);
		for (let second = 0; second < 86_400; second += 61) {
			const date = new Date(day + second * 1000 + (second % 1000));
			const text = `2024-02-29 ${pad(date.getUTCHours())}:${pad(date.getUTCMinutes())}:${pad(date.getUTCSeconds())}.${
				pad(date.getUTCMilliseconds(), 3)
			}`;
			expect(textToDateWithTz(text), text).toEqual(date);
		}
	});
});
