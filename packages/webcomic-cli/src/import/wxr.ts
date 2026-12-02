import { createReadStream } from "node:fs";
import sax from "sax";

/**
 * Reads a WordPress export (WXR) into plain objects: every item (posts, custom
 * post types, attachments) with its meta, terms and comments, and every term
 * with its term meta. EmDash's own WXR parser leaves out comments, attachment
 * order and term meta, which comic plugins rely on, so this one keeps them.
 * It streams, so large exports don't need to fit in memory as text.
 */

export interface WxrTermRef {
	taxonomy: string;
	slug: string;
	name: string;
}

export interface WxrComment {
	id: number;
	author: string;
	email: string;
	url: string;
	/** "YYYY-MM-DD HH:MM:SS" in UTC. */
	dateGmt: string;
	date: string;
	content: string;
	/** "1" approved, "0" pending, "spam", "trash". */
	approved: string;
	/** "" or "comment" for comments; "pingback", "trackback" and others are skipped by importers. */
	type: string;
	parent: number;
}

export interface WxrItem {
	id: number;
	title: string;
	link: string;
	guid: string;
	content: string;
	excerpt: string;
	/** Local time, "YYYY-MM-DD HH:MM:SS". */
	postDate: string;
	/** UTC, "YYYY-MM-DD HH:MM:SS"; "0000-00-00 00:00:00" for drafts. */
	postDateGmt: string;
	postName: string;
	status: string;
	/** Set when the post is password-protected. */
	password: string;
	postType: string;
	parent: number;
	menuOrder: number;
	attachmentUrl: string;
	terms: WxrTermRef[];
	meta: Map<string, string>;
	comments: WxrComment[];
}

export interface WxrTerm {
	id: number;
	taxonomy: string;
	slug: string;
	name: string;
	/** The parent term's slug, or "". */
	parent: string;
	description: string;
	meta: Map<string, string>;
}

export interface Wxr {
	title: string;
	link: string;
	baseSiteUrl: string;
	baseBlogUrl: string;
	items: WxrItem[];
	terms: WxrTerm[];
}

function emptyItem(): WxrItem {
	return {
		id: 0,
		title: "",
		link: "",
		guid: "",
		content: "",
		excerpt: "",
		postDate: "",
		postDateGmt: "",
		postName: "",
		status: "",
		password: "",
		postType: "",
		parent: 0,
		menuOrder: 0,
		attachmentUrl: "",
		terms: [],
		meta: new Map(),
		comments: [],
	};
}

function emptyComment(): WxrComment {
	return {
		id: 0,
		author: "",
		email: "",
		url: "",
		dateGmt: "",
		date: "",
		content: "",
		approved: "",
		type: "",
		parent: 0,
	};
}

function emptyTerm(taxonomy = ""): WxrTerm {
	return { id: 0, taxonomy, slug: "", name: "", parent: "", description: "", meta: new Map() };
}

const int = (text: string) => Number.parseInt(text.trim(), 10) || 0;

/** Builds the parser; feed it text and call `result()` at the end. */
function createReader() {
	const wxr: Wxr = {
		title: "",
		link: "",
		baseSiteUrl: "",
		baseBlogUrl: "",
		items: [],
		terms: [],
	};
	const stack: string[] = [];
	let text = "";
	let item: WxrItem | null = null;
	let comment: WxrComment | null = null;
	let term: WxrTerm | null = null;
	let metaKey = "";
	let metaValue = "";
	let category: { domain: string; nicename: string } | null = null;

	const parser = sax.parser(true, { trim: false, normalize: false });

	parser.onopentag = (node) => {
		const name = node.name;
		stack.push(name);
		text = "";
		if (name === "item") item = emptyItem();
		else if (name === "wp:comment" && item) comment = emptyComment();
		else if (name === "wp:term") term = emptyTerm();
		else if (name === "wp:category" && !item) term = emptyTerm("category");
		else if (name === "wp:tag" && !item) term = emptyTerm("post_tag");
		else if (name === "wp:postmeta" || name === "wp:termmeta" || name === "wp:commentmeta") {
			metaKey = "";
			metaValue = "";
		} else if (name === "category" && item) {
			const attr = (key: string) => {
				const value = node.attributes[key];
				return typeof value === "string" ? value : "";
			};
			category = { domain: attr("domain"), nicename: attr("nicename") };
		}
	};

	const append = (chunk: string) => {
		text += chunk;
	};
	parser.ontext = append;
	parser.oncdata = append;

	parser.onclosetag = (name) => {
		stack.pop();
		const value = text;
		text = "";
		const parent = stack.at(-1);

		if (name === "item" && item) {
			wxr.items.push(item);
			item = null;
			return;
		}
		if (name === "wp:comment" && item && comment) {
			item.comments.push(comment);
			comment = null;
			return;
		}
		if ((name === "wp:term" || name === "wp:category" || name === "wp:tag") && term && !item) {
			if (term.slug) wxr.terms.push(term);
			term = null;
			return;
		}
		if (name === "wp:meta_key") {
			metaKey = value;
			return;
		}
		if (name === "wp:meta_value") {
			metaValue = value;
			return;
		}
		if (name === "wp:postmeta" && item) {
			if (metaKey) item.meta.set(metaKey, metaValue);
			return;
		}
		if (name === "wp:termmeta" && term) {
			if (metaKey) term.meta.set(metaKey, metaValue);
			return;
		}
		if (name === "category" && item && category) {
			if (category.domain && category.nicename) {
				item.terms.push({
					taxonomy: category.domain === "tag" ? "post_tag" : category.domain,
					slug: category.nicename,
					name: value.trim(),
				});
			}
			category = null;
			return;
		}

		if (comment && parent === "wp:comment") {
			switch (name) {
				case "wp:comment_id":
					comment.id = int(value);
					break;
				case "wp:comment_author":
					comment.author = value.trim();
					break;
				case "wp:comment_author_email":
					comment.email = value.trim();
					break;
				case "wp:comment_author_url":
					comment.url = value.trim();
					break;
				case "wp:comment_date":
					comment.date = value.trim();
					break;
				case "wp:comment_date_gmt":
					comment.dateGmt = value.trim();
					break;
				case "wp:comment_content":
					comment.content = value;
					break;
				case "wp:comment_approved":
					comment.approved = value.trim();
					break;
				case "wp:comment_type":
					comment.type = value.trim();
					break;
				case "wp:comment_parent":
					comment.parent = int(value);
					break;
			}
			return;
		}

		if (term && (parent === "wp:term" || parent === "wp:category" || parent === "wp:tag")) {
			switch (name) {
				case "wp:term_id":
					term.id = int(value);
					break;
				case "wp:term_taxonomy":
					term.taxonomy = value.trim();
					break;
				case "wp:term_slug":
				case "wp:category_nicename":
				case "wp:tag_slug":
					term.slug = value.trim();
					break;
				case "wp:term_name":
				case "wp:cat_name":
				case "wp:tag_name":
					term.name = value.trim();
					break;
				case "wp:term_parent":
				case "wp:category_parent":
					term.parent = value.trim();
					break;
				case "wp:term_description":
				case "wp:category_description":
				case "wp:tag_description":
					term.description = value;
					break;
			}
			return;
		}

		if (item && parent === "item") {
			switch (name) {
				case "title":
					item.title = value.trim();
					break;
				case "link":
					item.link = value.trim();
					break;
				case "guid":
					item.guid = value.trim();
					break;
				case "content:encoded":
					item.content = value;
					break;
				case "excerpt:encoded":
					item.excerpt = value;
					break;
				case "wp:post_id":
					item.id = int(value);
					break;
				case "wp:post_date":
					item.postDate = value.trim();
					break;
				case "wp:post_date_gmt":
					item.postDateGmt = value.trim();
					break;
				case "wp:post_name":
					item.postName = value.trim();
					break;
				case "wp:status":
					item.status = value.trim();
					break;
				case "wp:post_type":
					item.postType = value.trim();
					break;
				case "wp:post_password":
					item.password = value;
					break;
				case "wp:post_parent":
					item.parent = int(value);
					break;
				case "wp:menu_order":
					item.menuOrder = int(value);
					break;
				case "wp:attachment_url":
					item.attachmentUrl = value.trim();
					break;
			}
			return;
		}

		if (parent === "channel") {
			if (name === "title") wxr.title = value.trim();
			else if (name === "link") wxr.link = value.trim();
			else if (name === "wp:base_site_url") wxr.baseSiteUrl = value.trim();
			else if (name === "wp:base_blog_url") wxr.baseBlogUrl = value.trim();
		}
	};

	return {
		parser,
		result(): Wxr {
			if (!wxr.items.length && !wxr.terms.length && !wxr.title) {
				throw new Error("This doesn't look like a WordPress export (WXR) file.");
			}
			return wxr;
		},
	};
}

export function parseWxr(xml: string): Wxr {
	const reader = createReader();
	reader.parser.write(xml).close();
	return reader.result();
}

export function readWxrFile(path: string): Promise<Wxr> {
	return new Promise((resolve, reject) => {
		const reader = createReader();
		reader.parser.onerror = (error) => reject(new Error(`Couldn't read ${path}: ${error.message}`));
		const stream = createReadStream(path, { encoding: "utf8" });
		stream.on("data", (chunk) => {
			try {
				reader.parser.write(chunk as string);
			} catch (error) {
				stream.destroy();
				reject(error);
			}
		});
		stream.on("error", reject);
		stream.on("end", () => {
			try {
				reader.parser.close();
				resolve(reader.result());
			} catch (error) {
				reject(error);
			}
		});
	});
}
