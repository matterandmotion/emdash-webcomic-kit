import { describe, expect, it } from "vitest";
import { legacyRedirects } from "../src/legacy-redirects.js";

const find = legacyRedirects({
	"?p=12": "/the-lighthouse/arrival",
	"?comic=fog": "/the-lighthouse/fog",
	"?comic=caf%c3%a9": "/night-shift/café",
	"?p=99": "https://elsewhere.example/",
	"?p=98": "//elsewhere.example/",
	"p=97": "/no-question-mark",
});
const at = (address: string) => find(new URL(address, "https://comic.example"));

describe("legacyRedirects", () => {
	it("finds old front-page addresses", () => {
		expect(at("/?p=12")).toBe("/the-lighthouse/arrival");
		expect(at("/index.php?p=12")).toBe("/the-lighthouse/arrival");
		expect(at("/?comic=fog")).toBe("/the-lighthouse/fog");
	});

	it("ignores other parameters and their order", () => {
		expect(at("/?utm_source=feed&p=12")).toBe("/the-lighthouse/arrival");
		expect(at("/?p=12&replytocom=5")).toBe("/the-lighthouse/arrival");
	});

	it("matches however the address is encoded, and encodes the new path", () => {
		expect(at("/?comic=caf%C3%A9")).toBe("/night-shift/caf%C3%A9");
		expect(at("/?comic=café")).toBe("/night-shift/caf%C3%A9");
	});

	it("leaves everything else alone", () => {
		expect(at("/")).toBeNull();
		expect(at("/?p=13")).toBeNull();
		expect(at("/?p=")).toBeNull();
		expect(at("/?%E0%A4%A=1")).toBeNull();
		expect(at("/the-lighthouse?p=12")).toBeNull();
		expect(at("/archive?comic=fog")).toBeNull();
	});

	it("never redirects to another site", () => {
		expect(at("/?p=99")).toBeNull();
		expect(at("/?p=98")).toBeNull();
		expect(at("/?p=97")).toBeNull();
	});

	it("does nothing with an empty map", () => {
		expect(legacyRedirects({})(new URL("https://comic.example/?p=1"))).toBeNull();
	});
});
