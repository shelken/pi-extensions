import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, isAbsolute, join } from "node:path";
import { fileURLToPath } from "node:url";
import { expect, it } from "vitest";
import { createIsolatedGitEnvironment } from "./git-env.ts";

const launcher = fileURLToPath(new URL("../src/omp.ts", import.meta.url));
const args = ["--cwd", "sub dir", "launch", "two words", "$HOME"];
const existing = { GIT_CONFIG_KEY_0: "user.name", GIT_CONFIG_VALUE_0: "Test User" };

function launch(
	config: NodeJS.ProcessEnv = {},
	options: { env?: NodeJS.ProcessEnv; setup?: (cwd: string) => void } = {},
) {
	const cwd = realpathSync(mkdtempSync(join(tmpdir(), "omp project-")));
	try {
		options.setup?.(cwd);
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
			env: { ...env, ...config, ...options.env, PATH: `${cwd}:${env.PATH}`, RECORD: record },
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

it("records an absolute hooks directory under a relative TMPDIR and cleans it up", () => {
	const result = launch(
		{},
		{
			env: { TMPDIR: "tmp-rel" },
			setup: (cwd) => mkdirSync(join(cwd, "tmp-rel")),
		},
	);
	expect(isAbsolute(result.hooks)).toBe(true);
	expect(dirname(result.hooks)).toBe(join(result.cwd, "tmp-rel"));
	expect(result.config).toMatchObject({ GIT_CONFIG_VALUE_0: result.hooks });
	expect(existsSync(result.hooks)).toBe(false);
});

it("forwards user hooks for commits in another repository when TMPDIR is relative", () => {
	const root = realpathSync(mkdtempSync(join(tmpdir(), "omp cross-repo-")));
	try {
		const projectA = join(root, "project-a");
		const otherRepo = join(root, "project-b");
		mkdirSync(join(projectA, "tmp-rel"), { recursive: true });
		mkdirSync(otherRepo, { recursive: true });
		const env = createIsolatedGitEnvironment();
		execFileSync("git", ["init", "-q", otherRepo], { env });
		execFileSync("git", ["-C", otherRepo, "config", "user.name", "Test User"], { env });
		execFileSync("git", ["-C", otherRepo, "config", "user.email", "test@example.com"], { env });
		const marker = join(otherRepo, "original-hook-ran");
		const originalHook = join(otherRepo, ".git", "hooks", "prepare-commit-msg");
		mkdirSync(dirname(originalHook), { recursive: true });
		writeFileSync(originalHook, "#!/bin/sh\ntouch original-hook-ran\n", { mode: 0o755 });
		writeFileSync(
			join(projectA, "omp"),
			`#!/usr/bin/env bash\ngit -C "$OTHER_REPO" commit --allow-empty -m "cross-repo"\n`,
			{ mode: 0o755 },
		);
		execFileSync("bun", ["--no-env-file", "--config=/dev/null", launcher], {
			cwd: projectA,
			env: { ...env, TMPDIR: "tmp-rel", PATH: `${projectA}:${env.PATH}`, OTHER_REPO: otherRepo },
		});
		expect(existsSync(marker)).toBe(true);
		const subject = execFileSync("git", ["-C", otherRepo, "log", "-1", "--format=%s"], { env, encoding: "utf8" }).trim();
		expect(subject).toBe("cross-repo");
	} finally {
		rmSync(root, { recursive: true, force: true });
	}
});
