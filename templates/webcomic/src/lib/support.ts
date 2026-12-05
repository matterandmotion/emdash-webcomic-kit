/**
 * Supporting the comic (emdash-payments): the support page, the account
 * page's membership sections and the private supporter feed.
 *
 * emdash-payments keeps the tiers, products, tips and keys in its own
 * settings (the admin's Payments pages), and the addresses of your Patreon
 * and Ko-fi pages too (*Your Patreon page* and *Your Ko-fi page* in its
 * settings): /support links to each one that's set.
 */

/**
 * Your Cloudflare Turnstile site key (public), when emdash-payments has a
 * Turnstile secret key: guest checkouts then need the widget, which the
 * payments buttons on /support show with this key. Without it, visitors who
 * aren't signed in are asked to sign in instead (the buttons decide that
 * themselves).
 */
export const TURNSTILE_SITE_KEY = "";

/** A supporter's private feed of early-access comics (with `?token=`). */
export const SUPPORTER_FEED_PATH = "/feed/supporters.xml";

/** The page linked-email confirmation links open (payments' `linkConfirmPath`). */
export const EMAIL_CONFIRM_PATH = "/account/emails/confirm";

/** emdash-payments' plugin ID (an `r_…` ID if you install it from the registry). */
export const PAYMENTS_PLUGIN_ID = "mm-payments";
