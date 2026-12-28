import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { describe, expect, it, vi } from "vitest";
import coAuthoredBy from "../src/index.ts";
import { createCommitHookDirectory, removeCommitHookDirectory } from "../src/commit.ts";
import { createIsolatedGitEnvironment } from "./git-env.ts";

function asApi(stub: any): ExtensionAPI {
  // SAFETY: 测试桩只实现被测路径调用的方法，经单次断言收敛到 ExtensionAPI
  return stub as ExtensionAPI;
}

describe("pi-co-authored-by extension", () => {
  it("registers its lifecycle and bash hooks", () => {
    const events: string[] = [];
    const pi = asApi({
      on: vi.fn((event: string) => events.push(event)),
    });

    coAuthoredBy(pi);

    expect(events).toEqual(["session_start", "session_shutdown", "tool_call"]);
  });

  it("intercepts git commit tool calls with resolved host and co-author trailer", async () => {
    const handlers: Record<string, Function> = {};
    const pi = asApi({
      on: vi.fn((event: string, handler: Function) => {
        handlers[event] = handler;
      }),
    });

    coAuthoredBy(pi);

    const toolCallEvent = {
      toolName: "bash",
      input: { command: "git commit -m 'test msg'" },
    };

    const ctx = {
      model: { name: "TestBot" },
      cwd: process.cwd(),
    };

    try {
      await handlers.session_start();
      await handlers.tool_call(toolCallEvent, ctx);
      expect(toolCallEvent.input.command).toContain("PI_CO_AUTHORED_BY_CO_AUTHOR=");
      expect(toolCallEvent.input.command).toContain("PI_CO_AUTHORED_BY_GENERATED_BY=");
      expect(toolCallEvent.input.command).toContain("Co-Authored-By: TestBot");
    } finally {
      await handlers.session_shutdown();
    }
  });

  it.each(["codemode", "commit", "sh"])("writes trailers through %s", async (route) => {
    const handlers: Record<string, Function> = {};
    coAuthoredBy(asApi({ on(name: string, handler: Function) { handlers[name] = handler; } }));
    const cwd = mkdtempSync(join(tmpdir(), "pi-co-authored-by-route-"));
    const ctx = { cwd, model: { name: "TestBot" }, sessionManager: { getSessionId: () => "session-a" } };
    vi.stubEnv("PI_CO_AUTHORED_BY_EMAIL", "bot@example.com");
    const hooks = route === "codemode" ? undefined : createCommitHookDirectory();
    vi.stubEnv("PI_CO_AUTHORED_BY_HOOKS", hooks);
    const env = createIsolatedGitEnvironment();
    try {
      execFileSync("git", ["init", "-q"], { cwd, env });
      execFileSync("git", ["config", "user.name", "Tester"], { cwd, env });
      execFileSync("git", ["config", "user.email", "tester@example.com"], { cwd, env });
      writeFileSync(join(cwd, ".git/hooks/prepare-commit-msg"), '#!/bin/sh\necho user-hook >> "$1"\n', { mode: 0o755 });
      await handlers.session_start({}, ctx);
      const input = { command: "git commit -q --allow-empty -m subject" };
      if (route === "codemode") {
        await handlers.tool_call({ toolName: "bash", parentToolCallId: "code", input }, ctx);
      } else {
        await handlers.tool_call({ toolName: "eval", toolCallId: "call", input: { language: "js" } }, ctx);
      }
      const toolId = route === "commit" ? "prelude-commit-1" : "call";
      env.PI_SESSION_ID = "session-a";
      env.PI_TOOL_CALL_ID = toolId;
      if (hooks) {
        const args = route === "commit"
          ? ["git", "commit", "--allow-empty", "-qm", "subject"]
          : ["bash", "-c", input.command];
        execFileSync(join(hooks, "run"), ['exec "${@:2}"', ...args], { cwd, env });
      } else {
        execFileSync("bash", ["-c", input.command], { cwd, env });
      }
      const message = execFileSync("git", ["log", "-1", "--format=%B"], { cwd, env, encoding: "utf8" });
      expect(message).toContain("user-hook");
      expect(message).toContain("Co-Authored-By: TestBot <bot@example.com>");
      expect(message.match(/^Generated-By: /gm)).toHaveLength(1);
    } finally {
      await handlers.session_shutdown({}, ctx);
      removeCommitHookDirectory(hooks);
      rmSync(cwd, { recursive: true, force: true });
      vi.unstubAllEnvs();
    }
  });

  it("keeps both sh calls in an eval batch isolated by session and call ID", async () => {
    const cwd = mkdtempSync(join(tmpdir(), "pi-co-authored-by-sessions-"));
    const hooks = createCommitHookDirectory();
    vi.stubEnv("PI_CO_AUTHORED_BY_HOOKS", hooks);
    vi.stubEnv("PI_CO_AUTHORED_BY_EMAIL", "bot@example.com");
    const env = {
      ...createIsolatedGitEnvironment(),
      GIT_CONFIG_COUNT: "+1", GIT_CONFIG_KEY_0: "user.name", GIT_CONFIG_VALUE_0: "Existing User",
    };
    const sessions: Array<() => Promise<void>> = [];
    const start = async (id: string, name: string) => {
      const handlers: Record<string, Function> = {};
      coAuthoredBy(asApi({ on(event: string, handler: Function) { handlers[event] = handler; } }));
      const ctx = { cwd, model: { name }, sessionManager: { getSessionId: () => id } };
      sessions.push(() => handlers.session_shutdown({}, ctx));
      await handlers.session_start({}, ctx);
      await handlers.tool_call({ toolName: "eval", toolCallId: "cell", input: {} }, ctx);
      return { handlers, ctx };
    };
    const commit = (id: string, message: string, toolId = "prelude-commit-1") => execFileSync(join(hooks, "run"), [
      'git commit --allow-empty -qm "$2" && git log -1 --format="%an%n%B"', message,
    ], { cwd, encoding: "utf8", env: { ...env, PI_SESSION_ID: id, PI_TOOL_CALL_ID: toolId } });
    try {
      const a = await start("a", "First");
      await start("b", "Second");
      execFileSync("git", ["init", "-q"], { cwd, env });
      execFileSync("git", ["config", "user.email", "tester@example.com"], { cwd, env });
      await a.handlers.tool_call({ toolName: "eval", toolCallId: "call|second", input: {} }, {
        ...a.ctx, model: { name: "Next" },
      });
      expect(commit("a", "first sh", "cell")).toContain("Co-Authored-By: First <bot@example.com>");
      expect(commit("a", "second sh", "call|second")).toContain("Co-Authored-By: Next <bot@example.com>");
      const native = commit("a", "subject\n\nCo-Authored-By: Next <bot@example.com>\nGenerated-By: pi old");
      expect(native).toContain("Existing User");
      expect(native.match(/^Co-Authored-By: .+$/gm)).toEqual(["Co-Authored-By: Next <bot@example.com>"]);
      expect(native.match(/^Generated-By: /gm)).toHaveLength(1);
      expect(commit("a", "unrelated", "other-tool")).not.toContain("Co-Authored-By");
      const input = { command: "git commit -q --allow-empty -m wrapped && git log -1 --format=%B" };
      await a.handlers.tool_call({ toolName: "bash", input }, { ...a.ctx, model: { name: "BashBot" } });
      const wrapped = execFileSync(join(hooks, "run"), [input.command], {
        cwd, encoding: "utf8", env: { ...env, PI_SESSION_ID: "a", PI_TOOL_CALL_ID: "bash" },
      });
      expect(wrapped.match(/^Co-Authored-By: .+$/gm)).toEqual(["Co-Authored-By: BashBot <bot@example.com>"]);
      expect(wrapped.match(/^Generated-By: /gm)).toHaveLength(1);
      await a.handlers.session_shutdown({}, a.ctx);
      expect(commit("a", "closed")).not.toContain("Co-Authored-By");
      expect(commit("b", "active")).toContain("Co-Authored-By: Second <bot@example.com>");
      expect(commit("a", "closed sh", "cell")).not.toContain("Co-Authored-By");
    } finally {
      await Promise.all(sessions.map(close => close()));
      removeCommitHookDirectory(hooks);
      rmSync(cwd, { recursive: true, force: true });
      vi.unstubAllEnvs();
    }
  });

  it("continues eval without stale metadata when publishing fails", async () => {
    const hooks = createCommitHookDirectory();
    const handlers: Record<string, Function> = {};
    const ctx = {
      model: { name: "First" }, sessionManager: { getSessionId: () => "a" },
      hasUI: true, ui: { notify: vi.fn() },
    };
    const event = { toolName: "eval", toolCallId: "cell", input: {} };
    vi.stubEnv("PI_CO_AUTHORED_BY_HOOKS", hooks);
    try {
      coAuthoredBy(asApi({ on(name: string, handler: Function) { handlers[name] = handler; } }));
      await handlers.session_start({}, ctx);
      await handlers.tool_call(event, ctx);
      const session = join(hooks, "session-a");
      rmSync(join(session, "eval-cell"));
      mkdirSync(join(session, "eval-cell"));
      await handlers.tool_call(event, ctx);
      expect(readdirSync(session, { withFileTypes: true }).filter(entry => entry.isFile())).toEqual([]);
      removeCommitHookDirectory(hooks);
      await handlers.tool_call(event, ctx);
      expect(existsSync(hooks)).toBe(false);
      expect(ctx.ui.notify).toHaveBeenCalledTimes(2);
    } finally {
      await handlers.session_shutdown({}, ctx);
      removeCommitHookDirectory(hooks);
      vi.unstubAllEnvs();
    }
  });

  // mise 会把环境透传给子进程，runner 注入的 GIT_CONFIG_* 因此对 `mise exec -- git commit` 同样生效
  it.skipIf(!hasMise())("writes trailers for a real `mise exec -- git commit`", async () => {
    const handlers: Record<string, Function> = {};
    const pi = asApi({
      on: vi.fn((event: string, handler: Function) => {
        handlers[event] = handler;
      }),
    });
    coAuthoredBy(pi);
    const repo = mkdtempSync(join(tmpdir(), "pi-co-authored-by-mise-"));
    try {
      await handlers.session_start();
      const toolCallEvent = {
        toolName: "bash",
        input: { command: "mise exec -- git commit --allow-empty -q -m 'via mise'" },
      };
      await handlers.tool_call?.(toolCallEvent, { model: { name: "TestBot" }, cwd: repo });

      const env = createIsolatedGitEnvironment();
      execFileSync("git", ["init", "-q"], { cwd: repo, env });
      execFileSync("git", ["config", "user.name", "Tester"], { cwd: repo, env });
      execFileSync("git", ["config", "user.email", "tester@example.com"], { cwd: repo, env });
      execFileSync("bash", ["-c", `set -euo pipefail\n${toolCallEvent.input.command}`], { cwd: repo, env });

      const message = execFileSync("git", ["log", "-1", "--format=%B"], { cwd: repo, env, encoding: "utf8" });
      expect(message).toContain("via mise");
      expect(message).toContain("Co-Authored-By: TestBot <");
      expect(message).toContain("Generated-By: ");
    } finally {
      rmSync(repo, { recursive: true, force: true });
      await handlers.session_shutdown?.();
    }
  });
});

function hasMise(): boolean {
  try {
    execFileSync("mise", ["--version"], { stdio: "ignore" });
    return true;
  } catch {
    return false;
  }
}
