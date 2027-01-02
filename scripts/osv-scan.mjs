#!/usr/bin/env node
import { readFileSync, writeFileSync } from "node:fs";
import { parseArgs } from "node:util";

const CISA_KEV_URL = "https://www.cisa.gov/sites/default/files/feeds/known_exploited_vulnerabilities.json";

export function stripJsoncTrailingCommas(text) {
  let out = "";
  let inString = false;
  let escaped = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (inString) {
      out += ch;
      if (escaped) {
        escaped = false;
      } else if (ch === "\\") {
        escaped = true;
      } else if (ch === '"') {
        inString = false;
      }
      continue;
    }
    if (ch === '"') {
      inString = true;
      out += ch;
      continue;
    }
    if (ch === ",") {
      let j = i + 1;
      while (j < text.length && /\s/.test(text[j])) j++;
      if (text[j] === "}" || text[j] === "]") continue;
    }
    out += ch;
  }
  return out;
}

function splitPkgId(spec) {
  const at = spec.lastIndexOf("@");
  if (at <= 0) return { name: spec, version: "" };
  return { name: spec.slice(0, at), version: spec.slice(at + 1) };
}

function resolveLockEntry(packages, parentKey, depName) {
  const parts = parentKey ? parentKey.split("/") : [];
  for (let i = parts.length; i >= 0; i--) {
    const candidate = i > 0 ? `${parts.slice(0, i).join("/")}/${depName}` : depName;
    if (candidate in packages) return candidate;
  }
  return null;
}

export function collectRuntimePackages(bunLockText) {
  const lock = JSON.parse(stripJsoncTrailingCommas(bunLockText));
  const workspaces = lock.workspaces ?? {};
  const packages = lock.packages ?? {};
  const queue = [];

  for (const [wsPath, wsMeta] of Object.entries(workspaces)) {
    if (wsPath === "") continue;
    const deps = { ...wsMeta.dependencies, ...wsMeta.optionalDependencies };
    for (const depName of Object.keys(deps)) {
      const key = resolveLockEntry(packages, wsMeta.name ?? "", depName);
      if (key) queue.push(key);
    }
  }

  const visitedKeys = new Set();
  const runtimeIds = new Set();

  while (queue.length > 0) {
    const key = queue.pop();
    if (visitedKeys.has(key)) continue;
    visitedKeys.add(key);

    const entry = packages[key];
    if (!Array.isArray(entry) || !entry[0]) continue;
    const { name, version } = splitPkgId(String(entry[0]));
    if (name && version) runtimeIds.add(`${name}@${version}`);

    const meta = entry[2];
    if (!meta) continue;
    const nextDeps = { ...meta.dependencies, ...meta.optionalDependencies };
    for (const depName of Object.keys(nextDeps)) {
      const nextKey = resolveLockEntry(packages, key, depName);
      if (nextKey && !visitedKeys.has(nextKey)) queue.push(nextKey);
    }
  }

  return runtimeIds;
}

export function classifySeverity(maxSeverity, vulns) {
  const score = Number.parseFloat(maxSeverity);
  if (Number.isFinite(score)) {
    if (score >= 9.0) return { level: "Critical", score };
    if (score >= 7.0) return { level: "High", score };
    if (score >= 4.0) return { level: "Medium", score };
    if (score > 0) return { level: "Low", score };
  }
  const labels = vulns
    .map((v) => String(v?.database_specific?.severity ?? "").toUpperCase())
    .filter(Boolean);
  for (const [raw, norm] of [
    ["CRITICAL", "Critical"],
    ["HIGH", "High"],
    ["MODERATE", "Medium"],
    ["MEDIUM", "Medium"],
    ["LOW", "Low"],
  ]) {
    if (labels.includes(raw)) return { level: norm, score: null };
  }
  return { level: "Unknown", score: null };
}

function extractFixedVersions(vulns, pkgName) {
  const fixed = new Set();
  for (const v of vulns) {
    for (const aff of v.affected ?? []) {
      if (aff.package?.name && aff.package.name !== pkgName) continue;
      for (const range of aff.ranges ?? []) {
        for (const ev of range.events ?? []) {
          if (ev.fixed) fixed.add(ev.fixed);
        }
      }
    }
  }
  return [...fixed].sort();
}

export function evaluateFindings(osvJson, runtimeIds, kevSet = new Set()) {
  const findings = [];
  const seen = new Set();

  for (const result of osvJson.results ?? []) {
    for (const pkgEntry of result.packages ?? []) {
      const name = pkgEntry.package?.name ?? "";
      const version = pkgEntry.package?.version ?? "";
      const pkgKey = `${name}@${version}`;
      const scope = runtimeIds.has(pkgKey) ? "runtime" : "dev";
      const vulnById = new Map((pkgEntry.vulnerabilities ?? []).map((v) => [v.id, v]));

      for (const group of pkgEntry.groups ?? []) {
        const ids = group.ids ?? [];
        const aliases = [...new Set([...ids, ...(group.aliases ?? [])])];
        const primaryId = aliases.find((id) => id.startsWith("CVE-")) ?? ids[0] ?? aliases[0] ?? "-";
        const dedupKey = `${pkgKey}|${primaryId}`;
        if (seen.has(dedupKey)) continue;
        seen.add(dedupKey);

        const groupVulns = ids.map((id) => vulnById.get(id)).filter(Boolean);
        const { level: severity, score } = classifySeverity(group.max_severity, groupVulns);
        const fixed = extractFixedVersions(groupVulns, name);
        const hasFix = fixed.length > 0;
        const kev = aliases.some((id) => kevSet.has(id));

        const reasons = [];
        if (scope !== "runtime") reasons.push("dev-only");
        if (!kev) {
          if (severity !== "Critical") reasons.push(`non-critical (${severity})`);
          if (!hasFix) reasons.push("no-fix");
        }
        const actionable = scope === "runtime" && (kev || (severity === "Critical" && hasFix));

        findings.push({
          id: primaryId,
          aliases,
          pkg: name,
          version,
          scope,
          severity,
          score,
          fixed,
          hasFix,
          kev,
          actionable,
          filterReason: actionable ? "" : reasons.join(", "),
        });
      }
    }
  }

  const sevRank = { Critical: 0, High: 1, Medium: 2, Low: 3, Unknown: 4 };
  findings.sort(
    (a, b) =>
      Number(b.actionable) - Number(a.actionable) ||
      Number(b.kev) - Number(a.kev) ||
      (sevRank[a.severity] ?? 4) - (sevRank[b.severity] ?? 4) ||
      a.pkg.localeCompare(b.pkg) ||
      a.id.localeCompare(b.id),
  );
  return findings;
}

export function filterSarif(sarifDoc, actionableFindings) {
  const doc = structuredClone(sarifDoc);
  const kept = actionableFindings.map((f) => ({
    ids: new Set(f.aliases),
    pkgTag: `${f.pkg}@${f.version}`,
  }));

  for (const run of doc.runs ?? []) {
    const driver = run.tool?.driver;
    const ruleMap = new Map((driver?.rules ?? []).map((r) => [r.id, r]));

    run.results = (run.results ?? []).filter((res) => {
      const ruleId = String(res.ruleId ?? "");
      const rule = ruleMap.get(ruleId);
      const resultIds = [ruleId, ...(rule?.deprecatedIds ?? [])];
      const msg = String(res.message?.text ?? "");
      return kept.some(
        (k) => resultIds.some((id) => k.ids.has(id)) && (!msg || msg.includes(k.pkgTag)),
      );
    });

    const keptRuleIds = new Set(run.results.map((r) => r.ruleId));
    if (driver?.rules) {
      driver.rules = driver.rules.filter((r) => keptRuleIds.has(r.id));
    }
  }
  return doc;
}

export function diffActionable(headFindings, baseFindings) {
  const baseKeys = new Set(
    baseFindings.filter((f) => f.actionable).map((f) => `${f.pkg}@${f.version}|${f.id}`),
  );
  return headFindings.filter((f) => f.actionable && !baseKeys.has(`${f.pkg}@${f.version}|${f.id}`));
}

export function renderSummary(title, findings, { newActionable = null, kevLoaded = true } = {}) {
  const actionable = findings.filter((f) => f.actionable);
  const filtered = findings.filter((f) => !f.actionable);
  const lines = [`## ${title}`, ""];

  if (!kevLoaded) {
    lines.push("> Note: CISA KEV feed was unavailable; evaluated with OSV severity/fix data only.", "");
  }

  lines.push(
    `Policy: only **runtime** dependencies with **CISA KEV** or **fixable Critical** (CVSS >= 9.0) trigger Code Scanning alerts and PR failures.`,
    "",
  );

  if (newActionable !== null) {
    lines.push(
      newActionable.length > 0
        ? `PR introduces **${newActionable.length}** new actionable finding(s).`
        : "No new actionable findings introduced by this PR.",
      "",
    );
  }

  if (actionable.length > 0) {
    lines.push(
      `### Actionable Alerts (${actionable.length})`,
      "",
      "| Package | Version | Fixed | Severity | KEV | ID |",
      "| --- | --- | --- | --- | --- | --- |",
      ...actionable.map(
        (f) =>
          `| \`${f.pkg}\` | \`${f.version}\` | \`${f.fixed.join(", ") || "-"}\` | **${f.severity}**${f.score !== null ? ` (${f.score})` : ""} | ${f.kev ? "YES" : "no"} | \`${f.id}\` |`,
      ),
      "",
    );
  } else {
    lines.push("No actionable vulnerabilities found.", "");
  }

  if (filtered.length > 0) {
    lines.push(
      `### Filtered Findings (${filtered.length}, not uploaded to Code Scanning)`,
      "",
      "| Scope | Package | Version | Fixed | Severity | ID | Reason |",
      "| --- | --- | --- | --- | --- | --- | --- |",
      ...filtered.map(
        (f) =>
          `| \`${f.scope}\` | \`${f.pkg}\` | \`${f.version}\` | \`${f.fixed.join(", ") || "-"}\` | ${f.severity}${f.score !== null ? ` (${f.score})` : ""} | \`${f.id}\` | ${f.filterReason} |`,
      ),
      "",
    );
  }

  return `${lines.join("\n")}\n`;
}

async function fetchKevSet() {
  try {
    const res = await fetch(CISA_KEV_URL, { signal: AbortSignal.timeout(15_000) });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const data = await res.json();
    const ids = new Set(
      (data.vulnerabilities ?? []).map((v) => v?.cveID).filter(Boolean),
    );
    return { kevSet: ids, kevLoaded: true };
  } catch (err) {
    process.stderr.write(`::warning::Failed to fetch CISA KEV catalog: ${err.message}\n`);
    return { kevSet: new Set(), kevLoaded: false };
  }
}

async function main() {
  const { values } = parseArgs({
    options: {
      lockfile: { type: "string", default: "bun.lock" },
      json: { type: "string" },
      sarif: { type: "string" },
      "sarif-out": { type: "string" },
      "base-lockfile": { type: "string" },
      "base-json": { type: "string" },
      title: { type: "string", default: "OSV Dependency Scan" },
      "fail-on-actionable": { type: "boolean", default: false },
      "no-kev": { type: "boolean", default: false },
    },
  });

  if (!values.json) {
    throw new Error("--json is required");
  }

  const { kevSet, kevLoaded } = values["no-kev"]
    ? { kevSet: new Set(), kevLoaded: true }
    : await fetchKevSet();

  const runtimeIds = collectRuntimePackages(readFileSync(values.lockfile, "utf8"));
  const osvJson = JSON.parse(readFileSync(values.json, "utf8"));
  const findings = evaluateFindings(osvJson, runtimeIds, kevSet);
  const actionable = findings.filter((f) => f.actionable);

  if (values.sarif && values["sarif-out"]) {
    const rawSarif = JSON.parse(readFileSync(values.sarif, "utf8"));
    const filteredSarif = filterSarif(rawSarif, actionable);
    writeFileSync(values["sarif-out"], `${JSON.stringify(filteredSarif, null, 2)}\n`);
  }

  let newActionable = null;
  if (values["base-json"] && values["base-lockfile"]) {
    const baseRuntime = collectRuntimePackages(readFileSync(values["base-lockfile"], "utf8"));
    const baseFindings = evaluateFindings(
      JSON.parse(readFileSync(values["base-json"], "utf8")),
      baseRuntime,
      kevSet,
    );
    newActionable = diffActionable(findings, baseFindings);
  }

  const summary = renderSummary(values.title, findings, { newActionable, kevLoaded });
  process.stdout.write(summary);

  const blocking = newActionable ?? actionable;
  if (values["fail-on-actionable"] && blocking.length > 0) {
    process.stderr.write(`Found ${blocking.length} actionable vulnerability(ies).\n`);
    process.exitCode = 1;
  }
}

if (import.meta.url === `file://${process.argv[1]}`) {
  await main();
}
