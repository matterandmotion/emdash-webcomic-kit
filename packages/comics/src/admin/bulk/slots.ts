/**
 * Release slots from `emdash-releases`: its `slots/reserve` route holds a
 * series' next free release times for a while, so two uploads can't schedule
 * comics at the same time, and `slots/release` lets go of a hold. Scheduling a
 * comic at a held time ends that slot's hold. One call reserves at most 12
 * slots, so a bigger batch takes several calls, each with a token of its own.
 *
 * Everything here is pure; the page passes in the function that calls the route.
 */

/** Most slots one `slots/reserve` call holds. */
export const SLOTS_PER_CALL = 12;

/** How long a hold lasts, in minutes (the route allows 5 to 120). */
export const HOLD_MINUTES = 60;

/** The route's answer. */
export type ReserveResponse =
	| { ok: true; token: string; expiresAt: string; slots: string[]; schedule?: string }
	| { ok: false; error: string };

export interface ReserveRequest {
	count: number;
	/** Only times after this (ISO). */
	after?: string | undefined;
}

/** Release times held for one upload, possibly across several calls. */
export interface SlotHold {
	collection: string;
	series: string;
	/** One per `slots/reserve` call; `slots/release` takes them one at a time. */
	tokens: string[];
	/** ISO times, in order. */
	slots: string[];
	/** When the first of the calls' holds runs out. */
	expiresAt: string;
	/** The series' schedule as the plugin reads it, such as "Mon, Thu 09:00 UTC". */
	schedule?: string | undefined;
}

export type ReserveOutcome =
	| { ok: true; hold: SlotHold }
	/** `hold` has whatever was reserved before the failure, to release. */
	| { ok: false; error: string; hold: SlotHold | null };

function merge(
	hold: SlotHold | null,
	base: Pick<SlotHold, "collection" | "series">,
	answer: Extract<ReserveResponse, { ok: true }>,
): SlotHold {
	const slots = [...(hold?.slots ?? []), ...answer.slots].sort();
	const expiresAt = hold && hold.expiresAt < answer.expiresAt ? hold.expiresAt : answer.expiresAt;
	return {
		...base,
		tokens: [...(hold?.tokens ?? []), answer.token],
		slots,
		expiresAt,
		schedule: answer.schedule ?? hold?.schedule,
	};
}

/**
 * Reserves `count` more slots after the hold's last one (or from now), calling
 * the route as often as it takes. Stops early when the series runs out of
 * free times.
 */
export async function reserveSlots(
	reserve: (request: ReserveRequest) => Promise<ReserveResponse>,
	target: Pick<SlotHold, "collection" | "series">,
	count: number,
	current: SlotHold | null = null,
): Promise<ReserveOutcome> {
	let hold = current;
	let wanted = Math.max(0, Math.floor(count));
	while (wanted > 0) {
		const after = hold?.slots.at(-1);
		const answer = await reserve({
			count: Math.min(wanted, SLOTS_PER_CALL),
			...(after ? { after } : {}),
		});
		if (!answer.ok) return { ok: false, error: answer.error, hold };
		hold = merge(hold, target, answer);
		if (answer.slots.length === 0) {
			return { ok: false, error: "no-free-slots", hold };
		}
		wanted -= answer.slots.length;
	}
	if (!hold) return { ok: false, error: "invalid-input", hold: null };
	return { ok: true, hold };
}

/** Whether a hold has run out (or will within a minute) at `now`. */
export function holdExpired(hold: SlotHold, now: Date = new Date()): boolean {
	return Date.parse(hold.expiresAt) <= now.getTime() + 60_000;
}

/** What went wrong, for the editor. */
export function slotErrorMessage(error: string, seriesName: string): string {
	switch (error) {
		case "no-schedule":
			return `${seriesName} has no release schedule. Set one in the series' Release schedule field (such as "Mon, Thu 09:00") and publish the series, or release on a cadence instead.`;
		case "invalid-schedule":
			return `emdash-releases can't read ${seriesName}'s release schedule. Use days and a time, such as "Mon, Thu 09:00".`;
		case "hiatus":
			return `${seriesName} is on hiatus with no end date, so no slots can be reserved. Set Hiatus until, or turn the hiatus off.`;
		case "not-managed":
			return "emdash-releases doesn't manage this collection. It needs an early_access_at date field: run `emdash-webcomic migrate`, or check the plugin's Collections setting.";
		case "no-free-slots":
			return `${seriesName}'s schedule has no more free release times to reserve.`;
		case "forbidden":
			return "Only administrators can reserve release slots. Ask one to run this upload, or release on a cadence instead.";
		default:
			return `Couldn't reserve release slots (${error}).`;
	}
}
