/**
 * The `componentsEntry` module: Astro renderers for this plugin's Portable
 * Text blocks, keyed by block type. EmDash's `<PortableText>` picks them up.
 */
import CharacterCard from "./CharacterCard.astro";
import ComicEmbed from "./ComicEmbed.astro";

export const blockComponents = {
	"comic-embed": ComicEmbed,
	"character-card": CharacterCard,
};
