import { spawn } from "node:child_process";
import { once } from "node:events";
import { createCommitHookDirectory, removeCommitHookDirectory } from "./commit.ts";

// Bun 的 process.env 修改不会同步到 OMP 的原生 Git 和 shell，必须在启动前注入。
const hooksDir = createCommitHookDirectory();
try {
	const childEnv: NodeJS.ProcessEnv = { ...process.env, PI_CO_AUTHORED_BY_HOOKS: hooksDir };
	const count = process.env.GIT_CONFIG_COUNT || "0";
	if (/^\+?[0-9]{1,9}$/.test(count)) {
		const n = Number(count);
		childEnv.GIT_CONFIG_COUNT = String(n + 1);
		childEnv[`GIT_CONFIG_KEY_${n}`] = "core.hooksPath";
		childEnv[`GIT_CONFIG_VALUE_${n}`] = hooksDir;
	}
	const child = spawn("omp", process.argv.slice(2), {
		cwd: process.cwd(),
		stdio: "inherit",
		env: childEnv,
	});
	for (const signal of ["SIGINT", "SIGTERM", "SIGHUP"] as const) {
		process.on(signal, () => child.kill(signal));
	}
	const [code, signal] = await once(child, "exit");
	process.exitCode = code ?? (signal === "SIGINT" ? 130 : 1);
} finally {
	removeCommitHookDirectory(hooksDir);
}
