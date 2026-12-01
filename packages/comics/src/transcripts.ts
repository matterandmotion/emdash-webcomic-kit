/**
 * Comic transcripts. Each page in the `pages` repeater can carry a transcript;
 * the plugin copies them into one plain-text field so search can index and
 * show them (raw repeater JSON makes poor search snippets).
 */

/** EmDash's text fields hold plenty, but a transcript this long is a mistake. */
export const MAX_TRANSCRIPT_LENGTH = 50_000;

/** Joins the pages' transcripts, in page order, separated by blank lines. */
export function transcriptText(pages: unknown): string {
	if (!Array.isArray(pages)) return "";
	const parts: string[] = [];
	for (const page of pages) {
		if (typeof page !== "object" || page === null) continue;
		const transcript = (page as { transcript?: unknown }).transcript;
		if (typeof transcript === "string" && transcript.trim()) parts.push(transcript.trim());
	}
	return parts.join("\n\n").slice(0, MAX_TRANSCRIPT_LENGTH);
}
