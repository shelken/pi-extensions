#!/usr/bin/env node
import { readFileSync, writeFileSync } from "node:fs";
import { parseArgs } from "node:util";

const KEV_URL = "https://www.cisa.gov/sites/default/files/feeds/known_exploited_vulnerabilities.json";

export function parseBunLock(text) {
  return JSON.parse(
    text.replace(/"(?:\\.|[^"\\])*"|(,)(\s*[}\]])/g, (m, comma, close) => (comma ? close : m)),
  );
}

function resolveLockKey(packages, parentKey, dep) {
  const parts = parentKey ? parentKey.split("/") : [];
  for (let i = parts.length; i >= 0; i--) {
    const key = i > 0 ? `${parts.slice(0, i).join("/")}/${dep}` : dep;
    if (key in packages) return key;
  }
  return null;
}

export function collectRuntimePackages(bunLockText) {
  const { workspaces = {}, packages = {} } = parseBunLock(bunLockText);
  const queue = [];
  for (const [wsPath, ws] of Object.entries(workspaces)) {
    if (wsPath === "") continue;
    for (const dep of Object.keys({ ...ws.dependencies, ...ws.optionalDependencies })) {
      const key = resolveLockKey(packages, ws.name ?? "", dep);
      if (key) queue.push(key);
    }
  }

  const seen = new Set();
  const runtime = new Set();
  while (queue.length > 0) {
    const key = queue.pop();
    if (seen.has(key)) continue;
    seen.add(key);

    const entry = packages[key];
    if (!Array.isArray(entry) || !entry[0]) continue;
    runtime.add(String(entry[0]));

    const meta = entry[2];
    if (!meta) continue;
    for (const dep of Object.keys({ ...meta.dependencies, ...meta.optionalDependencies })) {
      const next = resolveLockKey(packages, key, dep);
      if (next && !seen.has(next)) queue.push(next);
    }
  }
  return runtime;
}

export function evaluateFindings(osvJson, runtimeIds, kevSet = new Set()) {
  const findings = [];
  const seen = new Set();

  for (const res of osvJson.results ?? []) {
    for (const entry of res.packages ?? []) {
      const pkg = entry.package?.name ?? "";
      const version = entry.package?.version ?? "";
      const pkgId = `${pkg}@${version}`;
      const runtime = runtimeIds.has(pkgId);
      const vulnMap = new Map((entry.vulnerabilities ?? []).map((v) => [v.id, v]));

      for (const g of entry.groups ?? []) {
        const ids = g.ids ?? [];
        const aliases = [...new Set([...ids, ...(g.aliases ?? [])])];
        const id = aliases.find((x) => x.startsWith("CVE-")) ?? ids[0] ?? aliases[0] ?? "-";
        if (seen.has(`${pkgId}|${id}`)) continue;
        seen.add(`${pkgId}|${id}`);

        const vulns = ids.map((x) => vulnMap.get(x)).filter(Boolean);
        const score = Number.parseFloat(g.max_severity);
        const critical =
          Number.isFinite(score) && score > 0
            ? score >= 9
            : vulns.some((v) => String(v.database_specific?.severity ?? "").toUpperCase() === "CRITICAL");
        const fixed = [...new Set(
          vulns.flatMap((v) =>
            (v.affected ?? [])
              .filter((a) => !a.package?.name || a.package.name === pkg)
              .flatMap((a) => (a.ranges ?? []).flatMap((r) => (r.events ?? []).map((e) => e.fixed).filter(Boolean))),
          ),
        )].sort();
        const kev = kevSet === null ? null : aliases.some((x) => kevSet.has(x));
        const actionable = runtime && (kev === true || (critical && fixed.length > 0));
        const reason = actionable
          ? ""
          : [
              !runtime && "dev-only",
              kev !== true && !critical && `non-critical (${g.max_severity || "?"})`,
              kev !== true && fixed.length === 0 && "no-fix",
            ]
              .filter(Boolean)
              .join(", ");

        findings.push({
          id, aliases, pkg, version,
          scope: runtime ? "runtime" : "dev",
          severity: g.max_severity || "-",
          fixed, kev, actionable, reason,
        });
      }
    }
  }
  return findings;
}

export function filterSarif(sarifDoc, actionable) {
  const doc = structuredClone(sarifDoc);
  const kept = actionable.map((f) => ({ ids: new Set(f.aliases), tag: `${f.pkg}@${f.version}` }));
  for (const run of doc.runs ?? []) {
    const ruleMap = new Map((run.tool?.driver?.rules ?? []).map((r) => [r.id, r]));
    run.results = (run.results ?? []).filter((res) => {
      const ids = [res.ruleId, ...(ruleMap.get(res.ruleId)?.deprecatedIds ?? [])];
      const msg = String(res.message?.text ?? "");
      return kept.some((k) => ids.some((id) => k.ids.has(id)) && (!msg || msg.includes(k.tag)));
    });
    const used = new Set(run.results.map((r) => r.ruleId));
    if (run.tool?.driver?.rules) run.tool.driver.rules = run.tool.driver.rules.filter((r) => used.has(r.id));
  }
  return doc;
}

export function diffActionable(head, base) {
  const baseKeys = new Set(base.filter((f) => f.actionable).map((f) => `${f.pkg}@${f.version}|${f.id}`));
  return head.filter((f) => f.actionable && !baseKeys.has(`${f.pkg}@${f.version}|${f.id}`));
}

export function renderSummary(findings, newActionable = null) {
  const count = findings.filter((f) => f.actionable).length;
  const header = [
    "## OSV Dependency Scan",
    "",
    "Policy: only **runtime** dependencies with **CISA KEV** or **fixable Critical** (CVSS >= 9.0) alert/fail.",
    "",
    newActionable !== null
      ? `Actionable: **${count}** total, **${newActionable.length}** new in PR.`
      : `Actionable: **${count}**.`,
  ];
  if (findings.length === 0) return `${header.join("\n")}\n`;
  return `${[
    ...header,
    "",
    "| Status | Scope | Package | Fixed | CVSS | KEV | ID |",
    "| --- | --- | --- | --- | --- | --- | --- |",
    ...findings.map(
      (f) =>
        `| ${f.actionable ? "**ALERT**" : `filtered (${f.reason})`} | \`${f.scope}\` | \`${f.pkg}@${f.version}\` | \`${f.fixed.join(", ") || "-"}\` | ${f.severity} | ${f.kev === null ? "unknown" : f.kev ? "YES" : "no"} | \`${f.id}\` |`,
    ),
  ].join("\n")}\n`;
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const { values } = parseArgs({
    options: {
      json: { type: "string" },
      sarif: { type: "string" },
      "sarif-out": { type: "string" },
      "base-json": { type: "string" },
      "base-lock": { type: "string" },
      fail: { type: "boolean", default: false },
    },
  });
  if (!values.json) throw new Error("--json is required");

  const kevSet = await fetch(KEV_URL, { signal: AbortSignal.timeout(15_000) })
    .then((r) => (r.ok ? r.json() : Promise.reject(new Error(`HTTP ${r.status}`))))
    .then((d) => new Set((d.vulnerabilities ?? []).map((v) => v?.cveID).filter(Boolean)))
    .catch((e) => (process.stderr.write(`::warning::CISA KEV fetch failed: ${e.message}\n`), null));

  const runtime = collectRuntimePackages(readFileSync("bun.lock", "utf8"));
  const findings = evaluateFindings(JSON.parse(readFileSync(values.json, "utf8")), runtime, kevSet);
  const actionable = findings.filter((f) => f.actionable);

  if (values.sarif && values["sarif-out"]) {
    writeFileSync(values["sarif-out"], `${JSON.stringify(filterSarif(JSON.parse(readFileSync(values.sarif, "utf8")), actionable), null, 2)}\n`);
  }

  const newActionable =
    values["base-json"] && values["base-lock"]
      ? diffActionable(
          findings,
          evaluateFindings(
            JSON.parse(readFileSync(values["base-json"], "utf8")),
            collectRuntimePackages(readFileSync(values["base-lock"], "utf8")),
            kevSet,
          ),
        )
      : null;

  process.stdout.write(renderSummary(findings, newActionable));
  if (values.fail && (newActionable ?? actionable).length > 0) process.exitCode = 1;
}
