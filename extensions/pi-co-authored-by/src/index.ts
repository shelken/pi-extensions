import { mkdirSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { CONFIG_DIR_NAME, getAgentDir, isToolCallEventType, VERSION } from "@earendil-works/pi-coding-agent";
import {
	CO_AUTHOR_NAME,
	GENERATED_BY_NAME,
	createCommitHookDirectory,
	removeCommitHookDirectory,
	sanitizeTrailerValue,
	wrapBashWithCommitHook,
} from "./commit.ts";
import { resolveCoAuthorEmail, resolveGeneratorName } from "./config.ts";
import { isGitCommitCommand } from "./git-commit.ts";

function discardMetadata(path: string): void {
	try {
		rmSync(path, { force: true, recursive: true });
	} catch {
		// 清理失败也不能阻塞 eval，启动器退出时会删除整个临时目录。
	}
}

export default function (pi: ExtensionAPI) {
	let hooksDir: string | undefined;
	let sessionDir: string | undefined;

	function ensureHooksDir(): string {
		hooksDir ??= createCommitHookDirectory();
		return hooksDir;
	}

	pi.on("session_start", async () => {
		if (!process.env.PI_CO_AUTHORED_BY_HOOKS) ensureHooksDir();
	});

	pi.on("session_shutdown", async () => {
		if (sessionDir) discardMetadata(sessionDir);
		sessionDir = undefined;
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
			const id = ctx.sessionManager.getSessionId();
			if (!/^[\w.-]+$/.test(id)) return;
			const dir = join(evalHooks, `session-${id}`);
			const native = join(dir, "native");
			const temp = join(dir, ".tmp");
			const callId = event.toolCallId;
			const cell = callId && !/[/\0]/.test(callId) ? join(dir, `eval-${callId}`) : undefined;
			const author = sanitizeTrailerValue(`${CO_AUTHOR_NAME}: ${modelName} <${coAuthorEmail}>`);
			const generator = sanitizeTrailerValue(`${GENERATED_BY_NAME}: ${generatorName} ${VERSION}`);
			const metadata = `${author}\n${generator}\n`;
			try {
				if (sessionDir !== dir) {
					if (sessionDir) discardMetadata(sessionDir);
					mkdirSync(dir);
					sessionDir = dir;
				}
				// 同批 sh() 各自保留调用 ID，原生 commit 只有会话 ID 可关联。
				for (const file of [cell, native]) {
					if (!file) continue;
					writeFileSync(temp, metadata);
					renameSync(temp, file);
				}
			} catch {
				if (sessionDir === dir) {
					discardMetadata(temp);
					if (cell) discardMetadata(cell);
					discardMetadata(native);
				}
				if (ctx.hasUI) ctx.ui.notify("无法保存署名信息，本次 eval 提交可能缺少署名", "warning");
			}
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
