/**
 * Release times on pages. Pages are rendered (and public ones cached) without
 * knowing the reader's time zone, so they print times in UTC inside
 * `<time datetime>` elements, and `<LocalTimes>` rewrites them in the
 * reader's own time zone in the browser.
 */

const UTC_FORMAT = new Intl.DateTimeFormat("en", {
	dateStyle: "medium",
	timeStyle: "short",
	timeZone: "UTC",
});

/** "Dec 8, 2026, 9:00 AM UTC", or null for a missing or broken date. */
export function utcTime(value: string | Date | null | undefined): string | null {
	if (!value) return null;
	const date = value instanceof Date ? value : new Date(value);
	if (Number.isNaN(date.getTime())) return null;
	return `${UTC_FORMAT.format(date)} UTC`;
}
