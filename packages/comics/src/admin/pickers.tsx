import { Select, Text } from "@cloudflare/kumo";
import { fetchContentList } from "@emdash-cms/admin";
import { useEffect, useState } from "react";
import { type FieldWidgetProps, stringOption } from "./types.js";

interface Entry {
	slug: string;
	title: string;
	series?: string;
	number?: number;
}

function useEntries(collection: string) {
	const [entries, setEntries] = useState<Entry[] | null>(null);
	const [error, setError] = useState<string | null>(null);
	useEffect(() => {
		let active = true;
		fetchContentList(collection, { limit: 100 })
			.then((result) => {
				if (!active) return;
				setEntries(
					result.items
						.filter((item) => item.slug)
						.map((item) => ({
							slug: item.slug as string,
							title: typeof item.data.title === "string" ? item.data.title : (item.slug as string),
							...(typeof item.data.series === "string" ? { series: item.data.series } : {}),
							...(typeof item.data.number === "number" ? { number: item.data.number } : {}),
						})),
				);
			})
			.catch((cause: unknown) => {
				if (active) setError(cause instanceof Error ? cause.message : String(cause));
			});
		return () => {
			active = false;
		};
	}, [collection]);
	return { entries, error };
}

function Picker({
	label,
	value,
	onChange,
	options,
	error,
	loading,
}: {
	label: string;
	value: string;
	onChange: (value: unknown) => void;
	options: Array<{ value: string; label: string }>;
	error: string | null;
	loading: boolean;
}) {
	// Keep a saved value selectable even if its entry isn't in the list.
	const all =
		value && !options.some((option) => option.value === value)
			? [{ value, label: `${value} (not found)` }, ...options]
			: options;
	return (
		<div style={{ display: "grid", gap: "0.25rem" }}>
			<Select
				label={label}
				hideLabel={false}
				value={value || null}
				placeholder={loading ? "Loading…" : "None"}
				// Show the entry's title, not the stored slug.
				renderValue={(selected: unknown) =>
					all.find((option) => option.value === selected)?.label ?? (loading ? "Loading…" : "None")
				}
				onValueChange={(next) => onChange(typeof next === "string" && next ? next : null)}
			>
				<Select.Option value="">{loading ? "Loading…" : "None"}</Select.Option>
				{all.map((option) => (
					<Select.Option key={option.value} value={option.value}>
						{option.label}
					</Select.Option>
				))}
			</Select>
			{error && <Text variant="error">{error}</Text>}
		</div>
	);
}

/**
 * Picks a series for the indexed `series` field, from the series collection
 * (schema option `collection`, default "series"). Stores the series slug.
 */
export function SeriesField({ value, onChange, label, options }: FieldWidgetProps) {
	const { entries, error } = useEntries(stringOption(options, "collection") ?? "series");
	return (
		<Picker
			label={label}
			value={typeof value === "string" ? value : ""}
			onChange={onChange}
			loading={entries === null && !error}
			error={error}
			options={(entries ?? []).map((entry) => ({ value: entry.slug, label: entry.title }))}
		/>
	);
}

/**
 * Picks a chapter for the indexed `chapter` field, from the chapters collection
 * (schema option `collection`, default "chapters"), labelled with its series'
 * title (from `seriesCollection`, default "series").
 */
export function ChapterField({ value, onChange, label, options }: FieldWidgetProps) {
	const { entries, error } = useEntries(stringOption(options, "collection") ?? "chapters");
	const { entries: series } = useEntries(stringOption(options, "seriesCollection") ?? "series");
	const seriesTitle = new Map((series ?? []).map((entry) => [entry.slug, entry.title]));
	const sorted = [...(entries ?? [])].sort(
		(a, b) => (a.series ?? "").localeCompare(b.series ?? "") || (a.number ?? 0) - (b.number ?? 0),
	);
	return (
		<Picker
			label={label}
			value={typeof value === "string" ? value : ""}
			onChange={onChange}
			loading={entries === null && !error}
			error={error}
			options={sorted.map((entry) => ({
				value: entry.slug,
				label: entry.series
					? `${seriesTitle.get(entry.series) ?? entry.series} · ${entry.title}`
					: entry.title,
			}))}
		/>
	);
}
