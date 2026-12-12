/**
 * Browser code for bookmarks, follows and "continue reading"
 * (emdash-bookmarks). Comic, series and home pages are route-cached and
 * identical for everyone, so nothing about the reader is in their HTML: the
 * buttons start unpressed and this code asks the plugin for the reader's
 * state after the page loads. Signed-out visitors' bookmarks, follows and
 * progress stay in this browser (the plugin's guest mode) and move to their
 * account the first time they load a page signed in.
 *
 * Every component that needs it calls `startBookmarks()`, which sets up all
 * the buttons on the page once.
 */
import {
	DEFAULT_ENDPOINT,
	type GuestProgress,
	initBookmarks,
	readGuest,
} from "@matterandmotion/emdash-bookmarks/browser";

/** The comic collection, as the buttons name it. */
export const COMICS = "comics";

let started: Promise<{ signedIn: boolean | null }> | null = null;

/** Sets up every bookmark, follow and progress element on the page, once. */
export function startBookmarks(): Promise<{ signedIn: boolean | null }> {
	started ??= initBookmarks({ endpoint: DEFAULT_ENDPOINT });
	return started;
}

/** Where the reader left off in one series. */
export interface Place {
	series: string;
	/** The comic's ID. */
	id: string;
	at: string;
}

async function post(route: string, body: Record<string, unknown>) {
	try {
		const response = await fetch(`${DEFAULT_ENDPOINT}/${route}`, {
			method: "POST",
			credentials: "same-origin",
			headers: { "content-type": "application/json", "X-EmDash-Request": "1" },
			body: JSON.stringify(body),
		});
		if (!response.ok) return { status: response.status, data: null };
		const json = (await response.json()) as { data?: Record<string, unknown> };
		return { status: response.status, data: json.data ?? null };
	} catch {
		return { status: 0, data: null };
	}
}

function isPlace(value: unknown): value is { series: string; id: string; updatedAt?: string } {
	const item = value as { collection?: unknown; series?: unknown; id?: unknown } | null;
	return (
		item?.collection === COMICS && typeof item.series === "string" && typeof item.id === "string"
	);
}

function fromGuest(items: GuestProgress[]): Place[] {
	return items
		.filter((item) => item.collection === COMICS && item.series)
		.map((item) => ({ series: item.series as string, id: item.id, at: item.at }))
		.sort((a, b) => b.at.localeCompare(a.at));
}

/**
 * Where the reader left off, newest first, one per series: from their
 * account when signed in, else from this browser. `series` asks about one.
 */
export async function readingPlaces(series?: string): Promise<Place[]> {
	const { signedIn } = await startBookmarks();
	if (signedIn !== false) {
		const answer = series
			? await post("progress/get", { collection: COMICS, series })
			: await post("progress/list", { limit: 20 });
		if (answer.data?.ok === true) {
			const items = series ? [answer.data.progress] : (answer.data.items as unknown[]);
			return (Array.isArray(items) ? items : [])
				.filter(isPlace)
				.map((item) => ({ series: item.series, id: item.id, at: item.updatedAt ?? "" }));
		}
		if (signedIn === true || (answer.status !== 401 && answer.status !== 403)) return [];
	}
	return fromGuest(readGuest().progress).filter((place) => !series || place.series === series);
}

/** A comic's address from its ID: /comic/<id> redirects to /<series>/<slug>. */
export function comicHref(id: string): string {
	return `/comic/${encodeURIComponent(id)}`;
}
