import { describe, expect, it } from "vitest";
import { callsReaderGuard, stripCodeComments } from "../src/project.js";
import { READERS_PACKAGE, reservedRoutes } from "../src/requirements.js";

describe("callsReaderGuard", () => {
	const imported = `import { readerGuard } from "${READERS_PACKAGE}/middleware";\n`;

	it("needs the import and a call", () => {
		expect(
			callsReaderGuard(`${imported}export const onRequest = readerGuard();`, READERS_PACKAGE),
		).toBe(true);
		expect(
			callsReaderGuard(
				`import { sequence } from "astro:middleware";\n${imported}export const onRequest = sequence(readerGuard({ minRole: 20 }), other);`,
				READERS_PACKAGE,
			),
		).toBe(true);
		expect(callsReaderGuard(`${imported}export const onRequest = other;`, READERS_PACKAGE)).toBe(
			false,
		);
		expect(callsReaderGuard("export const onRequest = readerGuard();", READERS_PACKAGE)).toBe(
			false,
		);
	});

	it("ignores comments, but not strings", () => {
		expect(
			callsReaderGuard(`${imported}// export const onRequest = readerGuard();\n`, READERS_PACKAGE),
		).toBe(false);
		expect(
			callsReaderGuard(
				`${imported}/* readerGuard() */ export const onRequest = x;`,
				READERS_PACKAGE,
			),
		).toBe(false);
		expect(stripCodeComments('const a = "http://x"; // note\nconst b = `/* kept */`;')).toBe(
			'const a = "http://x"; \nconst b = `/* kept */`;',
		);
	});
});

describe("reservedRoutes", () => {
	it("adds the pages emdash-readers injects and the template's /early", () => {
		expect(
			reservedRoutes(["_emdash", "archive"], ["mm-readers", "mm-releases", "mm-series"]),
		).toEqual(["_emdash", "account", "archive", "early", "sign-in", "sign-out"]);
		expect(reservedRoutes(["_emdash"], [])).toEqual(["_emdash"]);
	});
});
