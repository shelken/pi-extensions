import { spawn } from "node:child_process";
import { once } from "node:events";
import { join } from "node:path";
import { createCommitHookDirectory, removeCommitHookDirectory } from "./commit.ts";

// Bun 的 process.env 修改不会同步到 OMP 的原生 Git 和 shell，必须在启动前注入。
const hooksDir = createCommitHookDirectory();
try {
	// npm 安装的 omp 可能再次启动 Bun，避免它从项目目录加载 bunfig 和 .env。
	const args = ['exec omp --cwd "$2" "${@:3}"', process.cwd(), ...process.argv.slice(2)];
	const child = spawn(join(hooksDir, "run"), args, {
		cwd: hooksDir,
		stdio: "inherit",
		env: { ...process.env, PI_CO_AUTHORED_BY_HOOKS: hooksDir },
	});
	for (const signal of ["SIGINT", "SIGTERM", "SIGHUP"] as const) {
		process.on(signal, () => child.kill(signal));
	}
	const [code, signal] = await once(child, "exit");
	process.exitCode = code ?? (signal === "SIGINT" ? 130 : 1);
} finally {
	removeCommitHookDirectory(hooksDir);
}
