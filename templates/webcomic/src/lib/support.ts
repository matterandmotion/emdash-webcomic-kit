/**
 * Supporting the comic (emdash-payments): the support page, the account
 * page's membership sections and the private supporter feed.
 *
 * emdash-payments keeps the tiers, products, tips and keys in its own
 * settings (the admin's Payments pages). It keeps no addresses of your pages
 * elsewhere, so add them here: each link shows on /support once it's set.
 */
export const SUPPORT_ELSEWHERE = {
	/** Your Patreon page, such as "https://www.patreon.com/yourcomic". */
	patreon: "",
	/** Your Ko-fi page, such as "https://ko-fi.com/yourcomic". */
	kofi: "",
};

/**
 * Your Cloudflare Turnstile site key (public), when emdash-payments has a
 * Turnstile secret key: guest checkouts then need the widget. Without a site
 * key here, visitors who aren't signed in are asked to sign in instead.
 */
export const TURNSTILE_SITE_KEY = "";

/** A supporter's private feed of early-access comics (with `?token=`). */
export const SUPPORTER_FEED_PATH = "/feed/supporters.xml";

/** The page linked-email confirmation links open (payments' `linkConfirmPath`). */
export const EMAIL_CONFIRM_PATH = "/account/emails/confirm";

/** emdash-payments' plugin ID (an `r_…` ID if you install it from the registry). */
export const PAYMENTS_PLUGIN_ID = "mm-payments";

/** Guest checkout as the payments components take it: on only when it can work here. */
export function guestCheckout(
	guest: { enabled: boolean; turnstile: boolean } | null | undefined,
): boolean {
	return Boolean(guest?.enabled && (!guest.turnstile || TURNSTILE_SITE_KEY));
}
