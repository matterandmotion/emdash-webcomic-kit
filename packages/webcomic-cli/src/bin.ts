#!/usr/bin/env node
import { createInterface } from "node:readline/promises";
import { type Io, main } from "./cli.js";

const io: Io = {
	stdout: (text) => process.stdout.write(text),
	stderr: (text) => process.stderr.write(text),
	interactive: Boolean(process.stdout.isTTY && process.stdin.isTTY),
	async prompt(question) {
		const rl = createInterface({ input: process.stdin, output: process.stdout });
		try {
			return await rl.question(question);
		} finally {
			rl.close();
		}
	},
	cwd: process.cwd(),
	env: process.env,
};

main(process.argv.slice(2), io).then(
	(code) => {
		process.exitCode = code;
	},
	(error: unknown) => {
		process.stderr.write(`${error instanceof Error ? (error.stack ?? error.message) : error}\n`);
		process.exitCode = 1;
	},
);
