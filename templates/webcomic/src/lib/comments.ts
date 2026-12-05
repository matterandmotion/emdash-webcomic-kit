/**
 * Supporter-only comments (emdash-payments).
 *
 * The switch is payments' own setting: *Supporter-only comments*
 * (`supporterCommentCollections`, such as `comics`), with *Tier needed to
 * comment* (`supporterCommentTier`; empty: any tier). It is off until the
 * creator lists a collection there. The plugin's `comment:beforeCreate` hook
 * is the real check: it refuses comments there from anyone but supporters and
 * staff (EmDash answers `403 COMMENT_REJECTED`).
 *
 * Comic pages are cached and the same for everyone, so the page only says
 * whether the rule is on (a site setting, not anything about the reader), and
 * the browser decides what to show: the form to supporters and staff, a
 * "become a supporter" link to other readers, a sign-in link to visitors.
 * A cached page catches up with a changed setting when it's next rendered
 * (within five minutes; src/lib/cache.ts), the plugin within 30 seconds.
 */
import { getTiers } from "@matterandmotion/emdash-payments/astro";
import { getPluginSetting } from "emdash";
import { PAYMENTS_PLUGIN_ID } from "./support";

/** Parsed as emdash-payments parses them (collection and tier slugs). */
const COLLECTION_SLUG = /^[a-z][a-z0-9_]{0,63}$/;
const TIER_SLUG = /^[a-z0-9][a-z0-9_-]{0,63}$/;

export interface CommentRule {
	/** Whether only supporters (and staff) may comment on this collection. */
	supportersOnly: boolean;
	/** The tier they need, or a higher one; null: any tier. */
	tier: { slug: string; name: string; rank: number } | null;
	/**
	 * The rank a reader's best tier needs. 0 with no tier set (any tier);
	 * Infinity when the setting names a tier that doesn't exist, which lets
	 * nobody but staff through, as the plugin does.
	 */
	minRank: number;
}

const OFF: CommentRule = { supportersOnly: false, tier: null, minRank: 0 };

/** The collections in payments' `supporterCommentCollections` setting. */
export function commentCollections(value: unknown): string[] {
	if (typeof value !== "string") return [];
	return value
		.split(/[\s,]+/)
		.map((item) => item.trim().toLowerCase())
		.filter((item) => COLLECTION_SLUG.test(item));
}

/** Whether comments on `collection` are for supporters, and which tier they need. */
export async function commentRule(
	astro: { locals: unknown; response?: { headers: Headers } },
	collection: string,
): Promise<CommentRule> {
	try {
		const listed = await getPluginSetting<string>(
			PAYMENTS_PLUGIN_ID,
			"supporterCommentCollections",
		);
		if (!commentCollections(listed).includes(collection)) return OFF;
		const setting = await getPluginSetting<string>(PAYMENTS_PLUGIN_ID, "supporterCommentTier");
		const slug = typeof setting === "string" ? setting.trim().toLowerCase() : "";
		if (!TIER_SLUG.test(slug)) return { supportersOnly: true, tier: null, minRank: 0 };
		const tier = (await getTiers(astro, { pluginId: PAYMENTS_PLUGIN_ID })).find(
			(item) => item.slug === slug,
		);
		return tier
			? { supportersOnly: true, tier, minRank: tier.rank }
			: { supportersOnly: true, tier: null, minRank: Number.POSITIVE_INFINITY };
	} catch {
		// Payments isn't installed, or the settings can't be read: the page
		// shows the plain form and the plugin's hook, if any, still decides.
		return OFF;
	}
}
