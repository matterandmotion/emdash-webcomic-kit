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
import { type CommentRule, getCommentRule } from "@matterandmotion/emdash-payments/astro";
import { PAYMENTS_PLUGIN_ID } from "./support";

export type { CommentRule };

/**
 * Whether comments on `collection` are for supporters, and which tier they
 * need: payments' `getCommentRule()`, the rule its hook enforces. `minRank` is
 * the rank a reader's best tier needs (a reader without a tier counts as 0):
 * 0 when anyone may comment, 1 for any tier, the tier's rank, and Infinity
 * when the setting names a tier that doesn't exist (only staff then). When
 * payments can't be reached the page shows the plain form; the hook, if it
 * runs, still decides.
 */
export function commentRule(
	astro: { locals: unknown; response?: { headers: Headers } },
	collection: string,
): Promise<CommentRule> {
	return getCommentRule(astro, collection, { pluginId: PAYMENTS_PLUGIN_ID });
}
