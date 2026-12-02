import { describe, expect, it } from "vitest";
import {
	BATCH_LIST_LIMIT,
	type BatchRecord,
	type BatchStore,
	listBatches,
	MAX_BATCH_ENTRIES,
	parseBatchInput,
	saveBatch,
} from "../src/batches.js";
import { createPlugin } from "../src/index.js";

/** An in-memory stand-in for EmDash plugin storage, covering the queries batches.ts makes. */
function memoryStore() {
	const docs = new Map<string, BatchRecord>();
	const matches = (data: Record<string, unknown>, where: Record<string, unknown> = {}) =>
		Object.entries(where).every(([key, condition]) => {
			const value = data[key] as string;
			if (condition && typeof condition === "object") {
				const range = condition as { gte?: string; lt?: string };
				return (
					(range.gte === undefined || value >= range.gte) &&
					(range.lt === undefined || value < range.lt)
				);
			}
			return value === condition;
		});
	const store: BatchStore = {
		async get(id) {
			return docs.get(id) ?? null;
		},
		async put(id, data) {
			docs.set(id, structuredClone(data));
		},
		async query({ where, orderBy, limit }) {
			let items = [...docs]
				.map(([id, data]) => ({ id, data }))
				.filter((item) => matches({ ...item.data }, where));
			const [key, direction] = Object.entries(orderBy ?? {})[0] ?? [];
			if (key) {
				items.sort((a, b) => {
					const order = String((a.data as unknown as Record<string, unknown>)[key]).localeCompare(
						String((b.data as unknown as Record<string, unknown>)[key]),
					);
					return direction === "desc" ? -order : order;
				});
			}
			if (limit) items = items.slice(0, limit);
			return { items };
		},
		async deleteMany(ids) {
			return ids.filter((id) => docs.delete(id)).length;
		},
	};
	return { store, docs };
}

const ana = { id: "u1", name: "Ana" };
const input = (id: string, entries = [{ id: "e1", title: "Storm" }]) => ({
	id,
	collection: "comics",
	series: "lighthouse",
	entries,
});
const day = (n: number) => new Date(Date.UTC(2026, 11, n, 10));

describe("bulk upload history on the server", () => {
	it("checks what the browser sends", () => {
		expect(parseBatchInput(input("batch-0001"))).toEqual(input("batch-0001"));
		expect(parseBatchInput(null)).toEqual({ error: "Expected a JSON object" });
		expect(parseBatchInput({ ...input("x"), id: "x" })).toEqual({ error: "Invalid batch id" });
		expect(parseBatchInput({ ...input("batch-0001"), collection: "a b" })).toEqual({
			error: "Invalid collection",
		});
		expect(parseBatchInput({ ...input("batch-0001"), entries: [{ title: "No id" }] })).toEqual({
			error: "Each entry needs an id",
		});
		const tooMany = Array.from({ length: MAX_BATCH_ENTRIES + 1 }, (_, i) => ({ id: `e${i}` }));
		expect(parseBatchInput({ ...input("batch-0001"), entries: tooMany })).toHaveProperty("error");
		const { series: _, ...noSeries } = input("batch-0001");
		expect(parseBatchInput(noSeries)).toEqual(noSeries);
	});

	it("records a batch and adds to it, keeping who started it and when", async () => {
		const { store, docs } = memoryStore();
		await saveBatch(store, input("batch-0001"), ana, day(1));
		const more = input("batch-0001", [
			{ id: "e1", title: "Storm" },
			{ id: "e2", title: "Dawn" },
		]);
		const saved = await saveBatch(store, more, { id: "u1", name: "Ana B." }, day(2));
		expect(saved).toEqual({
			ok: true,
			batch: {
				id: "batch-0001",
				collection: "comics",
				series: "lighthouse",
				createdAt: day(1).toISOString(),
				by: ana,
				entries: more.entries,
			},
		});
		expect(docs.size).toBe(1);
	});

	it("doesn't let anyone else change a batch", async () => {
		const { store, docs } = memoryStore();
		await saveBatch(store, input("batch-0001"), ana, day(1));
		expect(await saveBatch(store, input("batch-0001", []), { id: "u2" }, day(1))).toEqual({
			ok: false,
			forbidden: true,
		});
		expect(docs.get("batch-0001")?.entries).toHaveLength(1);
	});

	it("lists a collection's recent batches, newest first, and forgets old ones", async () => {
		const { store, docs } = memoryStore();
		await saveBatch(store, input("batch-old1"), ana, new Date(Date.UTC(2026, 9, 1)));
		await saveBatch(store, input("batch-0001"), ana, day(1));
		await saveBatch(store, { ...input("batch-0002"), collection: "strips" }, ana, day(2));
		expect((await listBatches(store, "comics", day(3))).map((batch) => batch.id)).toEqual([
			"batch-0001",
		]);
		// Saving prunes what's past the retention period.
		expect(docs.has("batch-old1")).toBe(false);
		await saveBatch(store, input("batch-0003"), { id: "u2" }, day(3));
		expect((await listBatches(store, "comics", day(4))).map((batch) => batch.id)).toEqual([
			"batch-0003",
			"batch-0001",
		]);
		expect(BATCH_LIST_LIMIT).toBeGreaterThan(1);
	});

	it("serves the history through the plugin's routes", async () => {
		const { store } = memoryStore();
		const plugin = createPlugin();
		const routes = plugin.routes ?? {};
		expect(plugin.storage).toEqual({
			batches: { indexes: ["createdAt", ["collection", "createdAt"]] },
		});
		expect(routes.batches?.permission).toBe("content:create");
		expect(routes["save-batch"]?.permission).toBe("content:create");
		const ctx = (extra: Record<string, unknown>) =>
			({
				storage: { batches: store },
				request: new Request("https://example.com"),
				...extra,
			}) as never;

		await expect(
			routes["save-batch"]?.handler(ctx({ input: { id: "bad" }, user: ana })),
		).rejects.toMatchObject({ status: 400 });
		await expect(
			routes["save-batch"]?.handler(ctx({ input: input("batch-0001") })),
		).rejects.toMatchObject({
			status: 401,
		});
		await routes["save-batch"]?.handler(ctx({ input: input("batch-0001"), user: ana }));
		await expect(
			routes["save-batch"]?.handler(ctx({ input: input("batch-0001"), user: { id: "u2" } })),
		).rejects.toMatchObject({ status: 403 });
		const listed = (await routes.batches?.handler(ctx({ input: { collection: "comics" } }))) as {
			batches: Array<{ id: string; by: unknown }>;
		};
		expect(listed.batches.map((batch) => [batch.id, batch.by])).toEqual([["batch-0001", ana]]);
	});
});
