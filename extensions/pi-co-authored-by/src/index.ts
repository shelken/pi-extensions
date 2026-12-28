import { renameSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { CONFIG_DIR_NAME, getAgentDir, isToolCallEventType, VERSION } from "@earendil-works/pi-coding-agent";
import {
	CO_AUTHOR_NAME,
	GENERATED_BY_NAME,
	createCommitHookDirectory,
	removeCommitHookDirectory,
	wrapBashWithCommitHook,
} from "./commit.ts";
import { resolveCoAuthorEmail, resolveGeneratorName } from "./config.ts";
import { isGitCommitCommand } from "./git-commit.ts";

export default function (pi: ExtensionAPI) {
	let hooksDir: string | undefined;
	let sessionFile: string | undefined;

	function ensureHooksDir(): string {
		hooksDir ??= createCommitHookDirectory();
		return hooksDir;
	}

	pi.on("session_start", async () => {
		if (!process.env.PI_CO_AUTHORED_BY_HOOKS) ensureHooksDir();
	});

	pi.on("session_shutdown", async () => {
		if (sessionFile) rmSync(sessionFile, { force: true });
		sessionFile = undefined;
		removeCommitHookDirectory(hooksDir);
		hooksDir = undefined;
	});

	pi.on("tool_call", async (event, ctx) => {
		const evalHooks = event.toolName === "eval" && process.env.PI_CO_AUTHORED_BY_HOOKS;
		const bash = isToolCallEventType("bash", event) && isGitCommitCommand(event.input.command);
		if (!evalHooks && !bash) return;

		const model = ctx.model;
		const modelName = model ? (model.name || `${model.provider}/${model.id}`) : "unknown";

		const generatorName = resolveGeneratorName(CONFIG_DIR_NAME);
		const coAuthorEmail = resolveCoAuthorEmail(CONFIG_DIR_NAME, getAgentDir());

		if (evalHooks) {
			// 原生 commit 每次生成新的 toolCallId，和 sh() 共享的是 session ID。
			const id = ctx.sessionManager.getSessionId();
			if (!/^[\w.-]+$/.test(id)) return;
			const file = join(evalHooks, `session-${id}`);
			if (sessionFile && sessionFile !== file) rmSync(sessionFile, { force: true });
			sessionFile = file;
			const author = `${CO_AUTHOR_NAME}: ${modelName} <${coAuthorEmail}>`;
			const generator = `${GENERATED_BY_NAME}: ${generatorName} ${VERSION}`;
			const metadata = [event.toolCallId, author, generator].map(line => line.replace(/[\r\n]/g, " "));
			writeFileSync(`${file}.tmp`, `${metadata.join("\n")}\n`);
			renameSync(`${file}.tmp`, file);
			return;
		}

		if (!bash) return;
		event.input.command = wrapBashWithCommitHook(
			event.input.command,
			ensureHooksDir(),
			modelName,
			VERSION,
			{
				generatorName,
				coAuthorEmail,
			},
		);
	});
}
