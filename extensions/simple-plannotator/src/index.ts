/**
 * pn — Minimal Plannotator for Pi
 *
 * Three slash commands:
 *   /pnr        — Open browser-based code review for local git changes
 *   /pna <path> — Open browser-based annotation for a markdown file or folder
 *   /pnl        — Annotate the last assistant message
 *
 * Depends on @plannotator/pi-extension for server infrastructure and browser UIs.
 */

import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { isAbsolute, resolve } from "node:path";
import type {
  ExtensionAPI,
  ExtensionContext,
} from "@earendil-works/pi-coding-agent";

// 启动时不拉 plannotator 整图（~500ms+）；命令触发时再加载。
type PlannotatorBrowser =
  typeof import("@plannotator/pi-extension/plannotator-browser");

let browserPromise: Promise<PlannotatorBrowser> | undefined;
function loadBrowser(): Promise<PlannotatorBrowser> {
  return (browserPromise ??= import(
    "@plannotator/pi-extension/plannotator-browser"
  ));
}

/** Shared result handling for all browser session decisions. */
function handleDecision(
  pi: ExtensionAPI,
  ctx: ExtensionContext,
  label: string,
  result: { exit?: boolean; approved?: boolean; feedback?: string },
): void {
  if (result.exit) {
    ctx.ui.notify(`${label} closed.`, "info");
  } else if (result.approved) {
    ctx.ui.notify(`${label} approved.`, "info");
  } else if (result.feedback) {
    pi.sendUserMessage(result.feedback, { deliverAs: "followUp" });
  } else {
    ctx.ui.notify(`${label} closed (no feedback).`, "info");
  }
}

/**
 * 反馈可能在 /new、/resume、/reload 之后才到，那时命令捕获的 pi 与 ctx 已失效、调用即抛；
 * 未处理的 rejection 会让宿主进程退出，所以过期会话的结果直接丢弃
 */
function awaitDecision<
  T extends { exit?: boolean; approved?: boolean; feedback?: string },
>(
  pi: ExtensionAPI,
  ctx: ExtensionContext,
  label: string,
  session: { waitForDecision: () => Promise<T> },
  describeError: (err: unknown) => string,
): void {
  session
    .waitForDecision()
    .then(
      (result) => handleDecision(pi, ctx, label, result),
      (err) => ctx.ui.notify(`${label} failed: ${describeError(err)}`, "error"),
    )
    .catch(() => {});
}

export default function pn(pi: ExtensionAPI): void {
  // ── /pnr: Code Review ────────────────────────────────────────────

  pi.registerCommand("pnr", {
    description: "Open code review for local git changes",
    handler: async (_args, ctx) => {
      const {
        hasReviewBrowserHtml,
        startCodeReviewBrowserSession,
        getStartupErrorMessage,
      } = await loadBrowser();

      if (!hasReviewBrowserHtml()) {
        ctx.ui.notify(
          "Code review UI not available. Rebuild @plannotator/pi-extension.",
          "error",
        );
        return;
      }

      try {
        const session = await startCodeReviewBrowserSession(ctx, {});
        ctx.ui.notify("Code review opened in browser.", "info");

        awaitDecision(pi, ctx, "Code review", session, getStartupErrorMessage);
      } catch (err) {
        ctx.ui.notify(
          `Failed to start code review: ${getStartupErrorMessage(err)}`,
          "error",
        );
      }
    },
  });

  // ── /pna: Annotate ───────────────────────────────────────────────

  pi.registerCommand("pna", {
    description: "Open annotation UI for a markdown file or folder",
    handler: async (args, ctx) => {
      const normalized = normalizeUserPath(args ?? "");
      if (!normalized) {
        ctx.ui.notify("Usage: /pna <file.md | folder/>", "error");
        return;
      }

      const {
        hasPlanBrowserHtml,
        startMarkdownAnnotationSession,
        getStartupErrorMessage,
      } = await loadBrowser();

      if (!hasPlanBrowserHtml()) {
        ctx.ui.notify(
          "Annotation UI not available. Rebuild @plannotator/pi-extension.",
          "error",
        );
        return;
      }

      const absPath = isAbsolute(normalized)
        ? normalized
        : resolve(ctx.cwd, normalized);

      if (!existsSync(absPath)) {
        ctx.ui.notify(`Not found: ${absPath}`, "error");
        return;
      }

      try {
        const isDir = statSync(absPath).isDirectory();
        let session: Awaited<
          ReturnType<typeof startMarkdownAnnotationSession>
        >;

        if (isDir) {
          if (!scanMarkdownFiles(absPath)) {
            ctx.ui.notify(`No markdown files found in ${normalized}`, "error");
            return;
          }
          ctx.ui.notify(
            `Opening annotation UI for folder ${normalized}...`,
            "info",
          );
          session = await startMarkdownAnnotationSession(
            ctx,
            absPath,
            "",
            "annotate-folder",
            absPath,
          );
        } else {
          const content = readFileSync(absPath, "utf-8");
          ctx.ui.notify(`Opening annotation UI for ${normalized}...`, "info");
          session = await startMarkdownAnnotationSession(
            ctx,
            absPath,
            content,
            "annotate",
          );
        }

        awaitDecision(pi, ctx, "Annotation", session, getStartupErrorMessage);
      } catch (err) {
        ctx.ui.notify(
          `Failed to open UI: ${getStartupErrorMessage(err)}`,
          "error",
        );
      }
    },
  });

  // ── /pnl: Annotate Last Message ──────────────────────────────

  pi.registerCommand("pnl", {
    description: "Annotate the last assistant message",
    handler: async (_args, ctx) => {
      const {
        hasPlanBrowserHtml,
        getLastAssistantMessageText,
        startLastMessageAnnotationSession,
        getStartupErrorMessage,
      } = await loadBrowser();

      if (!hasPlanBrowserHtml()) {
        ctx.ui.notify(
          "Annotation UI not available. Rebuild @plannotator/pi-extension.",
          "error",
        );
        return;
      }

      try {
        const lastText = await getLastAssistantMessageText(ctx);
        if (!lastText) {
          ctx.ui.notify("No assistant message found in session.", "error");
          return;
        }

        ctx.ui.notify("Opening annotation UI for last message...", "info");
        const session = await startLastMessageAnnotationSession(ctx, lastText);

        awaitDecision(pi, ctx, "Annotation", session, getStartupErrorMessage);
      } catch (err) {
        ctx.ui.notify(
          `Failed to open UI: ${getStartupErrorMessage(err)}`,
          "error",
        );
      }
    },
  });
}

/** Normalize a user-provided path: strip @ prefix, quotes, expand ~ to home directory. */
export function normalizeUserPath(raw: string): string {
  const trimmed = raw.trim();
  const unquoted = trimmed.replace(/^["']|["']$/g, "");
  // Strip @ prefix from file references (e.g. @file.md -> file.md)
  const stripped = unquoted.startsWith("@") ? unquoted.slice(1) : unquoted;
  return expandHomePath(stripped);
}

export function expandHomePath(input: string): string {
  const home = homedir();
  if (input === "~") return home;
  if (input.startsWith("~/") || input.startsWith("~\\")) {
    return home + input.slice(1);
  }
  return input;
}

function scanMarkdownFiles(dirPath: string, depth = 0): boolean {
  if (depth > 8) return false;
  try {
    const entries = readdirSync(dirPath, { withFileTypes: true });
    for (const entry of entries) {
      if (entry.name.startsWith(".")) continue;
      const fullPath = resolve(dirPath, entry.name);
      if (entry.isDirectory()) {
        if (scanMarkdownFiles(fullPath, depth + 1)) return true;
      } else if (/\.mdx?$/i.test(entry.name)) {
        return true;
      }
    }
  } catch {
    /* permission denied, skip */
  }
  return false;
}
