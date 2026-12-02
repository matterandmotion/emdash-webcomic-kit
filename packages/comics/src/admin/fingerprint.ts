/**
 * Image fingerprints: a hash of an image file's bytes, in the format EmDash
 * uses for media (`sha1:<hex>`). Each comic page keeps the fingerprint of the
 * file it came from (`sourceHash`), and the segments of a split strip all keep
 * the original file's. The bulk uploader compares them to spot images that are
 * already in a comic, whatever the comic's title or slug.
 *
 * SHA-1 only tells identical files apart here; nothing relies on it being
 * hard to forge.
 */
export const FINGERPRINT = /^sha1:[0-9a-f]{40}$/;

export async function fingerprint(file: Blob): Promise<string> {
	const digest = await crypto.subtle.digest("SHA-1", await file.arrayBuffer());
	const hex = Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, "0"));
	return `sha1:${hex.join("")}`;
}

/** Like `fingerprint`, but undefined when the file can't be read. */
export async function tryFingerprint(file: Blob): Promise<string | undefined> {
	try {
		return await fingerprint(file);
	} catch {
		return undefined;
	}
}
