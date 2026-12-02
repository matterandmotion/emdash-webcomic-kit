import type { Check, CheckStatus } from "./doctor.js";
import type { MigratePlan } from "./migrate.js";
import { describeChange } from "./plan.js";

/** Plain-text reports for the terminal. Colour only when the output is a terminal. */

export interface Style {
	color: boolean;
}

const CODES = { red: 31, green: 32, yellow: 33, dim: 2, bold: 1 } as const;

export function paint(style: Style, code: keyof typeof CODES, text: string): string {
	return style.color ? `\u001b[${CODES[code]}m${text}\u001b[0m` : text;
}

const MARKS: Record<CheckStatus, { mark: string; code: keyof typeof CODES }> = {
	ok: { mark: "✓", code: "green" },
	warn: { mark: "!", code: "yellow" },
	fail: { mark: "✗", code: "red" },
	skip: { mark: "-", code: "dim" },
};

function indent(text: string, prefix: string): string {
	return text
		.split("\n")
		.map((line) => prefix + line)
		.join("\n");
}

export function formatChecks(checks: readonly Check[], style: Style): string {
	const lines: string[] = [];
	for (const check of checks) {
		const { mark, code } = MARKS[check.status];
		lines.push(`${paint(style, code, mark)} ${paint(style, "bold", check.title)}`);
		for (const detail of check.details) lines.push(indent(detail, "    "));
		if (check.fix && (check.status === "warn" || check.status === "fail")) {
			lines.push(`    ${paint(style, "dim", "→")} ${check.fix}`);
		}
	}
	const count = (status: CheckStatus) => checks.filter((check) => check.status === status).length;
	lines.push(
		"",
		`${count("ok")} passed, ${count("warn")} to look at, ${count("fail")} failed, ${count("skip")} skipped`,
	);
	return lines.join("\n");
}

export function formatPlan(plan: MigratePlan, style: Style): string {
	const lines: string[] = [
		`Site: ${plan.url}, signed in as ${plan.user.name ?? plan.user.email}`,
		"",
	];
	if (plan.changes.length === 0) {
		lines.push("Nothing to change.");
	} else {
		lines.push(paint(style, "bold", "Changes:"));
		plan.changes.forEach((change, index) => {
			lines.push(`  ${index + 1}. ${describeChange(change)}`);
		});
	}
	if (plan.conflicts.length > 0) {
		lines.push("", paint(style, "bold", "Left alone (fix these by hand):"));
		for (const conflict of plan.conflicts) {
			lines.push(
				`  ${paint(style, "red", "✗")} ${conflict.collection}.${conflict.field} ${conflict.reason}`,
			);
		}
	}
	if (plan.skipped.length > 0) {
		lines.push("", paint(style, "bold", "Not checked:"));
		for (const item of plan.skipped) lines.push(`  ${paint(style, "yellow", "!")} ${item}`);
	}
	if (plan.manual.length > 0) {
		lines.push("", paint(style, "bold", "To do by hand:"));
		for (const item of plan.manual) lines.push(indent(item, "  "));
	}
	return lines.join("\n");
}
