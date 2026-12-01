/**
 * Portable Text blocks for posts and pages: embed a comic, or show a cast
 * member's card. Editors pick them from the slash menu and fill in a slug;
 * the renderers (`./blocks`) look the entry up when the page renders.
 */

export const COMIC_EMBED_BLOCK = "comic-embed";
export const CHARACTER_CARD_BLOCK = "character-card";

export const portableTextBlocks = [
	{
		type: COMIC_EMBED_BLOCK,
		label: "Comic",
		icon: "image",
		description: "Show a comic's first page, linked to the comic.",
		category: "Comics",
		fields: [
			{
				type: "text_input" as const,
				action_id: "comic",
				label: "Comic slug",
				placeholder: "the-first-page",
			},
			{
				type: "text_input" as const,
				action_id: "caption",
				label: "Caption (optional)",
			},
		],
	},
	{
		type: CHARACTER_CARD_BLOCK,
		label: "Character card",
		icon: "user",
		description: "Show a cast member's portrait and introduction.",
		category: "Comics",
		fields: [
			{
				type: "text_input" as const,
				action_id: "character",
				label: "Cast member slug",
				placeholder: "captain-ada",
			},
		],
	},
];
