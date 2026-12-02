import { createHash } from "node:crypto";
import type { Database } from "../database.js";
import type { PlannedComment } from "./types.js";

/**
 * Comments go straight into EmDash's comments table, the way EmDash's own
 * WordPress importer writes them: its REST API can only add comments as a
 * visitor, with today's date. Each comment gets an ID derived from the import
 * and its source ID, so running the import again inserts nothing twice.
 *
 * Replies thread onto the root of their conversation, as in EmDash's import.
 */

export const COMMENTS_TABLE = "_emdash_comments";

/** The columns this writes; checked against the site's table before writing. */
export const COMMENT_COLUMNS = [
	"id",
	"collection",
	"content_id",
	"parent_id",
	"author_name",
	"author_email",
	"author_user_id",
	"body",
	"status",
	"created_at",
	"updated_at",
] as const;

const CROCKFORD = "0123456789ABCDEFGHJKMNPQRSTVWXYZ";

/**
 * A ULID whose time part is the comment's date and whose random part comes
 * from a hash of `key`, so the same comment always gets the same ID.
 */
export function stableUlid(time: number, key: string): string {
	let timePart = "";
	let t = Math.max(0, Math.floor(time));
	for (let i = 0; i < 10; i++) {
		timePart = CROCKFORD[t % 32] + timePart;
		t = Math.floor(t / 32);
	}
	const digest = createHash("sha256").update(key).digest();
	let randomPart = "";
	// 16 characters × 5 bits = 80 bits from the digest.
	let bits = 0;
	let value = 0;
	for (const byte of digest) {
		value = (value << 8) | byte;
		bits += 8;
		while (bits >= 5 && randomPart.length < 16) {
			bits -= 5;
			randomPart += CROCKFORD[(value >> bits) & 31];
		}
		if (randomPart.length === 16) break;
		value &= (1 << bits) - 1;
	}
	return timePart + randomPart;
}

export interface CommentRow {
	id: string;
	collection: string;
	contentId: string;
	parentId: string | null;
	authorName: string;
	authorEmail: string;
	body: string;
	status: string;
	createdAt: string;
}

/** One comic's comments as table rows, replies attached to their thread's root. */
export function commentRows(
	importKey: string,
	collection: string,
	contentId: string,
	comments: readonly PlannedComment[],
): CommentRow[] {
	const ids = new Map<string, string>();
	const roots = new Map<string, string>();
	const rows: CommentRow[] = [];
	const ordered = comments.toSorted(
		(a, b) => a.date.localeCompare(b.date) || Number(a.id) - Number(b.id),
	);
	for (const comment of ordered) {
		const id = stableUlid(Date.parse(comment.date), `${importKey}:comment:${comment.id}`);
		ids.set(comment.id, id);
		const parentRoot = comment.parent ? roots.get(comment.parent) : undefined;
		roots.set(comment.id, parentRoot ?? id);
		rows.push({
			id,
			collection,
			contentId,
			parentId: parentRoot ?? null,
			authorName: comment.author,
			authorEmail: comment.email,
			body: comment.body,
			status: comment.status,
			createdAt: comment.date,
		});
	}
	return rows;
}

function sqlString(value: string | null): string {
	if (value === null) return "NULL";
	// biome-ignore lint/suspicious/noControlCharactersInRegex: strips NUL characters, which SQL text can't carry
	return `'${value.replace(/\u0000/g, "").replaceAll("'", "''")}'`;
}

/** `INSERT OR IGNORE` statements for the rows. */
export function insertStatements(rows: readonly CommentRow[]): string[] {
	return rows.map(
		(row) =>
			`INSERT OR IGNORE INTO ${COMMENTS_TABLE} (${COMMENT_COLUMNS.join(", ")}) VALUES (${[
				row.id,
				row.collection,
				row.contentId,
				row.parentId,
				row.authorName,
				row.authorEmail,
				null,
				row.body,
				row.status,
				row.createdAt,
				row.createdAt,
			]
				.map(sqlString)
				.join(", ")})`,
	);
}

/** Why comments can't be written to this database, or null when they can. */
export async function checkCommentsTable(database: Database): Promise<string | null> {
	const rows = await database.query(`PRAGMA table_info(${COMMENTS_TABLE})`);
	const columns = new Set(rows.map((row) => String(row.name)));
	if (columns.size === 0) return `The database has no ${COMMENTS_TABLE} table.`;
	const missing = COMMENT_COLUMNS.filter((column) => !columns.has(column));
	if (missing.length > 0) {
		return `The ${COMMENTS_TABLE} table has changed (no ${missing.join(", ")}), so comments were left out. Update emdash-webcomic-cli.`;
	}
	return null;
}
