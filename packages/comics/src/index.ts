import { definePlugin, type PluginDescriptor } from "emdash";
import { portableTextBlocks } from "./blocks.js";
import { transcriptText } from "./transcripts.js";

export { CHARACTER_CARD_BLOCK, COMIC_EMBED_BLOCK } from "./blocks.js";
export { isAnimatedImage, type MediaLike, originalMediaUrl } from "./media.js";
export { MAX_TRANSCRIPT_LENGTH, transcriptText } from "./transcripts.js";

export const PLUGIN_ID = "mm-comics";
/** Kept in step with package.json (a test checks it). */
export const VERSION = "0.0.0";
const PACKAGE = "@matterandmotion/emdash-comics";

export interface ComicsOptions {
	/** The comics collection. Default "comics". */
	collection?: string;
	/** The repeater holding the comic's pages. Default "pages". */
	pagesField?: string;
	/** The searchable text field transcripts are copied into. Default "transcript_text". */
	transcriptField?: string;
	/**
	 * The admin sidebar folder for the bulk upload page. It joins collections
	 * with the same `group`. Default "Comics".
	 */
	adminGroup?: string;
}

interface ResolvedOptions {
	collection: string;
	pagesField: string;
	transcriptField: string;
}

function resolve(options: ComicsOptions): ResolvedOptions {
	return {
		collection: options.collection ?? "comics",
		pagesField: options.pagesField ?? "pages",
		transcriptField: options.transcriptField ?? "transcript_text",
	};
}

/** The plugin's admin pages; the admin entry exports a component for each path. */
export function adminPages(options: Pick<ComicsOptions, "adminGroup"> = {}) {
	return [
		{
			path: "/bulk-upload",
			label: "Bulk upload",
			icon: "upload",
			group: options.adminGroup ?? "Comics",
		},
	];
}

/**
 * Register in `astro.config.mjs`: `emdash({ plugins: [comics()] })`. It's a
 * native plugin, so it runs in-process and can't be sandboxed.
 */
export function comics(options: ComicsOptions = {}): PluginDescriptor<ComicsOptions> {
	return {
		id: PLUGIN_ID,
		version: VERSION,
		displayName: "Comics",
		description:
			"Comic page editor, bulk upload, comic blocks, searchable transcripts and reader components.",
		format: "native",
		entrypoint: PACKAGE,
		adminEntry: `${PACKAGE}/admin`,
		componentsEntry: `${PACKAGE}/blocks`,
		adminPages: adminPages(options),
		options,
	};
}

/** Copies page transcripts into the transcript field when a comic's pages are saved. */
export function withTranscript(
	content: Record<string, unknown>,
	options: Pick<ResolvedOptions, "pagesField" | "transcriptField">,
): Record<string, unknown> | undefined {
	// Partial updates that don't touch the pages leave the transcript alone.
	if (!(options.pagesField in content)) return undefined;
	const text = transcriptText(content[options.pagesField]);
	if (content[options.transcriptField] === text) return undefined;
	return { ...content, [options.transcriptField]: text };
}

/** Called by EmDash's native plugin loader. */
export function createPlugin(options: ComicsOptions = {}) {
	const settings = resolve(options);
	return definePlugin({
		id: PLUGIN_ID,
		version: VERSION,
		capabilities: ["content:write"],
		hooks: {
			"content:beforeSave": {
				priority: 60,
				timeout: 2000,
				handler: async (event) => {
					if (event.collection !== settings.collection) return;
					return withTranscript(event.content, settings);
				},
			},
		},
		admin: { entry: `${PACKAGE}/admin`, portableTextBlocks, pages: adminPages(options) },
	});
}

export default comics;
