import { bench, do_not_optimize } from 'mitata';
import { textToDate, textToDateWithTz } from '~/temporal-text.ts';
import { jsonTimestamps, timestamps } from './stub.ts';

// Turning the text PostgreSQL sends for a date or a time into a `Date`, one value per iteration
const dates = timestamps.map((text) => text.slice(0, 10));
const withOffset = timestamps.map((text) => `${text}+00`);
const jsonWithOffset = jsonTimestamps.map((text) => `${text}+00:00`);

function decode(name: string, values: string[], decoder: (value: string) => Date): void {
	let next = 0;
	bench(`decode/${name}`, () => {
		if (next === values.length) next = 0;
		do_not_optimize(decoder(values[next++]!));
	});
}

decode('date', dates, textToDate);
decode('timestamp', timestamps, textToDateWithTz);
decode('timestamp, in JSON', jsonTimestamps, textToDateWithTz);
decode('timestamp with time zone', withOffset, textToDate);
decode('timestamp with time zone, in JSON', jsonWithOffset, textToDate);
