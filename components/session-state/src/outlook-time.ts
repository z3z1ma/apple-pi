import { findIana } from "windows-iana";

export function outlookStart(start: { dateTime?: string; timeZone?: string } | undefined): number {
	const text = start?.dateTime ?? "";
	if (/Z$|[+-]\d\d:\d\d$/.test(text)) return Date.parse(text);
	const wall = Date.parse(`${text}Z`);
	if (!Number.isFinite(wall)) return Number.NaN;
	const zone = findIana(start?.timeZone ?? "UTC")[0] ?? start?.timeZone ?? "UTC";
	let format: Intl.DateTimeFormat;
	try {
		format = new Intl.DateTimeFormat("en-US", {
			timeZone: zone,
			hourCycle: "h23",
			year: "numeric",
			month: "2-digit",
			day: "2-digit",
			hour: "2-digit",
			minute: "2-digit",
			second: "2-digit",
		});
	} catch {
		throw new Error("Outlook returned an unsupported calendar time zone.");
	}
	let candidate = wall;
	for (let attempt = 0; attempt < 4; attempt++) {
		const parts = Object.fromEntries(format.formatToParts(candidate).map(({ type, value }) => [type, value]));
		const local = Date.UTC(
			Number(parts.year),
			Number(parts.month) - 1,
			Number(parts.day),
			Number(parts.hour),
			Number(parts.minute),
			Number(parts.second),
		);
		const difference = wall - local;
		if (Math.abs(difference) < 1000) return candidate;
		candidate += difference;
	}
	throw new Error("Outlook returned an invalid local calendar time.");
}
