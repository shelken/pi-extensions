import { execFileSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { expect, it } from "vitest";
import { createIsolatedGitEnvironment } from "./git-env.ts";

const launcher = fileURLToPath(new URL("../src/omp.ts", import.meta.url));
const args = ["--cwd", "sub dir", "launch", "two words", "$HOME"];
const existing = { GIT_CONFIG_KEY_0: "user.name", GIT_CONFIG_VALUE_0: "Test User" };

function launch(config: NodeJS.ProcessEnv = {}) {
	const cwd = realpathSync(mkdtempSync(join(tmpdir(), "omp project-")));
	try {
		const env = createIsolatedGitEnvironment();
		const record = join(cwd, "record.json");
		writeFileSync(join(cwd, "omp"), `#!/usr/bin/env bun
const hooks = process.env.PI_CO_AUTHORED_BY_HOOKS;
const config = Object.fromEntries(Object.entries(process.env).filter(([key]) => key.startsWith("GIT_CONFIG_")));
await Bun.write(process.env.RECORD, JSON.stringify({
	cwd: process.cwd(), args: process.argv.slice(2), hooks, config,
	installed: await Bun.file(hooks + "/commit-msg").exists(),
}));
`, { mode: 0o755 });
		execFileSync("bun", ["--no-env-file", "--config=/dev/null", launcher, ...args], {
			cwd,
			env: { ...env, ...config, PATH: `${cwd}:${env.PATH}`, RECORD: record },
		});
		const result = JSON.parse(readFileSync(record, "utf8"));
		expect(result).toMatchObject({ cwd, args, installed: true });
		expect(existsSync(result.hooks)).toBe(false);
		return result;
	} finally {
		rmSync(cwd, { recursive: true, force: true });
	}
}

const isolated = { GIT_CONFIG_GLOBAL: "/dev/null", GIT_CONFIG_SYSTEM: "/dev/null" };

it("preserves the project directory and arguments and installs hooks for the child", () => {
	const { hooks, config } = launch();
	expect(config).toEqual({ ...isolated, GIT_CONFIG_COUNT: "1", GIT_CONFIG_KEY_0: "core.hooksPath", GIT_CONFIG_VALUE_0: hooks });
});

it.each(["1", "+001"])("appends hooks after GIT_CONFIG_COUNT=%s", (count) => {
	const { hooks, config } = launch({ ...existing, GIT_CONFIG_COUNT: count });
	expect(config).toEqual({
		...isolated,
		...existing,
		GIT_CONFIG_COUNT: "2",
		GIT_CONFIG_KEY_1: "core.hooksPath",
		GIT_CONFIG_VALUE_1: hooks,
	});
});

it.each([" 1", "1234567890", "+"])("leaves invalid GIT_CONFIG_COUNT=%s and all slots untouched", (count) => {
	const original = { ...existing, GIT_CONFIG_COUNT: count };
	expect(launch(original).config).toEqual({ ...isolated, ...original });
});
