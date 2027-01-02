import { spawn } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import path from "node:path";
import { parse } from "yaml";
import type {
  GuardExtensionAPI,
  GuardHost,
  GuardSessionStartHandler,
  GuardToolCallHandler,
  GuardToolCallResult,
  GuardToolInput,
  GuardToolValue,
} from "../src/guard.ts";

const args = process.argv.slice(2);
const sampleIdx = args.indexOf("--samples");
const sampleRule = sampleIdx === -1 ? undefined : args[sampleIdx + 1];
const target = args.find((a, i) => a !== "--samples" && (sampleIdx === -1 || i !== sampleIdx + 1));
if (target === undefined) throw new Error("用法：bun replay.ts <guard.ts 路径> [--samples <规则>]");
const modulePath = path.resolve(target);
const sessionsDir = path.join(homedir(), ".omp/agent/sessions");

type Blocked = { tool: string; input: GuardToolInput; cwd: string };

function ruleOf(reason: string): string {
  return reason.match(/\n(?:path|command): ([^\n]*)/)?.[1] ?? reason.split("\n")[0];
}

function isToolInput(value: GuardToolValue): value is GuardToolInput {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isStringValue(value: GuardToolValue): value is string {
  return typeof value === "string";
}

async function findSessionFiles(dir: string): Promise<string[]> {
  if (!existsSync(dir)) return [];
  return await new Promise<string[]>((resolve, reject) => {
    const child = spawn("rg", ["-l", "--no-messages", "! FORBIDDEN", dir, "--glob=*.jsonl"], {
      stdio: ["ignore", "pipe", "pipe"],
    });
    const chunks: string[] = [];
    const stderrChunks: string[] = [];
    child.stdout.setEncoding("utf8");
    child.stderr.setEncoding("utf8");
    child.stdout.on("data", (chunk: string) => chunks.push(chunk));
    child.stderr.on("data", (chunk: string) => stderrChunks.push(chunk));
    child.on("error", reject);
    child.on("close", (code, signal) => {
      if (signal) {
        reject(new Error(`rg terminated by signal ${signal}`));
        return;
      }
      if (code === 1) {
        resolve([]);
        return;
      }
      if (code !== 0) {
        const detail = stderrChunks.join("").trim();
        reject(new Error(`rg exited with code ${code}${detail ? `: ${detail}` : ""}`));
        return;
      }
      resolve(chunks.join("").trim().split("\n").filter(Boolean));
    });
  });
}

const files = await findSessionFiles(sessionsDir);

const blocked: Blocked[] = [];
for (const file of files) {
  let cwd = "/tmp";
  const calls = new Map<string, { name: string; input: GuardToolInput }>();
  for (const line of readFileSync(file, "utf8").split("\n")) {
    if (!line) continue;
    let entry: GuardToolValue;
    try {
      entry = JSON.parse(line);
    } catch {
      continue;
    }
    if (!isToolInput(entry)) continue;
    if (isStringValue(entry.type) && entry.type === "session" && isStringValue(entry.cwd)) {
      cwd = entry.cwd;
    }
    const messageValue = entry.message;
    const msg = isToolInput(messageValue) ? messageValue : null;
    if (msg && isStringValue(msg.role) && msg.role === "assistant" && Array.isArray(msg.content)) {
      for (const c of msg.content) {
        if (!isToolInput(c)) continue;
        if (
          isStringValue(c.type) &&
          c.type === "toolCall" &&
          isStringValue(c.id) &&
          isStringValue(c.name)
        ) {
          const argsValue = c.arguments;
          const input = isToolInput(argsValue) ? argsValue : {};
          calls.set(c.id, { name: c.name, input });
        }
      }
    }
    if (!msg || !isStringValue(msg.role) || msg.role !== "toolResult" || !isStringValue(msg.toolCallId)) {
      continue;
    }
    const content = msg.content;
    const text = Array.isArray(content)
      ? content.map((c) => (isToolInput(c) && isStringValue(c.text) ? c.text : "")).join("")
      : "";
    const call = calls.get(msg.toolCallId);
    if (text.startsWith("! FORBIDDEN") && call) blocked.push({ tool: call.name, input: call.input, cwd });
  }
}

type RegisterGuard = (pi: GuardExtensionAPI, host: GuardHost) => void;

interface GuardModule {
  registerGuard?: RegisterGuard;
}

function isRegisterGuard(value: RegisterGuard | undefined): value is RegisterGuard {
  return typeof value === "function";
}

class ReplayPi implements GuardExtensionAPI {
  toolCallHandler: GuardToolCallHandler | undefined;

  on(event: "session_start", handler: GuardSessionStartHandler): void;
  on(event: "tool_call", handler: GuardToolCallHandler): void;
  on(
    event: "session_start" | "tool_call",
    handler: GuardSessionStartHandler | GuardToolCallHandler,
  ): void {
    if (event !== "tool_call") return;
    // SAFETY: 重载签名保证 tool_call 分支的 handler 一定是 GuardToolCallHandler
    this.toolCallHandler = handler as GuardToolCallHandler;
  }
}

// 目标 guard.ts 路径由命令行参数运行时决定，只能动态导入
const guard: GuardModule = await import(modulePath);
const registerGuard = guard.registerGuard;
if (!isRegisterGuard(registerGuard)) {
  throw new Error(`${modulePath} 未导出 registerGuard（传 guard.ts，不是 index.ts）`);
}
const pi = new ReplayPi();
registerGuard(pi, {
  agentDir: process.env.OMP_AGENT_DIR ?? path.join(homedir(), ".omp/agent"),
  configDirName: ".omp",
  parseYaml: parse,
});
const handler = pi.toolCallHandler;
if (handler === undefined) throw new Error(`${modulePath} 未注册 tool_call`);

const byRule = new Map<string, Blocked[]>();
for (const call of blocked) {
  const result: GuardToolCallResult = handler({ toolName: call.tool, input: call.input }, { cwd: call.cwd });
  if (!result?.block || !result.reason) continue;
  const key = `${result.reason.split("\n")[0]} | ${ruleOf(result.reason)}`;
  byRule.set(key, [...(byRule.get(key) ?? []), call]);
}

const stillBlocked = [...byRule.values()].reduce((n, list) => n + list.length, 0);
console.log(`历史拦截 ${blocked.length}，当前仍拦截 ${stillBlocked}`);
for (const [key, list] of [...byRule].sort((a, b) => b[1].length - a[1].length)) {
  console.log(`${list.length}\t${key}`);
}

if (sampleRule !== undefined) {
  console.log(`\n# ${sampleRule}`);
  for (const [key, list] of byRule) {
    if (!key.endsWith(`| ${sampleRule}`)) continue;
    for (const call of list) {
      const i = call.input;
      const text = String(i.command ?? i.path ?? (Array.isArray(i.paths) ? i.paths.join(";") : i.input ?? ""));
      console.log(`[${call.tool}] ${text.replace(/\s+/g, " ").slice(0, 200)}`);
    }
  }
}
