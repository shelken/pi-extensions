import assert from "node:assert/strict";
import { test } from "node:test";
import {
  collectRuntimePackages,
  diffActionable,
  evaluateFindings,
  filterSarif,
  parseBunLock,
  renderSummary,
} from "./osv-scan.mjs";

const SAMPLE_BUN_LOCK = `{
  "lockfileVersion": 1,
  "workspaces": {
    "": {
      "name": "@shelken/pi-extensions",
      "devDependencies": { "vitest": "5.1.2" },
    },
    "extensions/simple-plannotator": {
      "name": "@shelken/simple-plannotator",
      "dependencies": { "@plannotator/pi-extension": "^0.29.27" },
    },
  },
  "packages": {
    "@plannotator/pi-extension": ["@plannotator/pi-extension@0.29.29", "", { "dependencies": { "parse5": "^7.3.0" } }, "sha512-x"],
    "parse5": ["parse5@7.3.0", "", { "dependencies": { "entities": "^6.0.0" } }, "sha512-x"],
    "entities": ["entities@6.0.0", "", {}, "sha512-x"],
    "vitest": ["vitest@5.1.2", "", { "dependencies": { "vite": "^8.0.0" } }, "sha512-x"],
    "vite": ["vite@8.3.4", "", {}, "sha512-x"],
  },
}`;

test("parseBunLock 安全处理尾逗号且不破坏字符串内容", () => {
  const parsed = parseBunLock('{"a": "keep,]and,}", "b": [1, 2,],}');
  assert.deepEqual(parsed, { a: "keep,]and,}", b: [1, 2] });
});

test("collectRuntimePackages 仅收集子包 runtime 传递依赖并排除根 devDependencies", () => {
  const runtime = collectRuntimePackages(SAMPLE_BUN_LOCK);
  assert.deepEqual(
    [...runtime].sort(),
    ["@plannotator/pi-extension@0.29.29", "entities@6.0.0", "parse5@7.3.0"],
  );
  assert.equal(runtime.has("vite@8.3.4"), false);
});

test("evaluateFindings、filterSarif、diffActionable 仅放行 runtime 的 KEV 或可修复 Critical", () => {
  const runtime = collectRuntimePackages(SAMPLE_BUN_LOCK);
  const osvJson = {
    results: [
      {
        packages: [
          {
            package: { name: "vite", version: "8.3.4" },
            groups: [{ ids: ["GHSA-vite"], aliases: ["CVE-2026-140097"], max_severity: "9.1" }],
            vulnerabilities: [
              { id: "GHSA-vite", affected: [{ package: { name: "vite" }, ranges: [{ events: [{ fixed: "8.3.7" }] }] }] },
            ],
          },
          {
            package: { name: "parse5", version: "7.3.0" },
            groups: [{ ids: ["GHSA-parse5"], aliases: ["CVE-2026-133245"], max_severity: "8.7" }],
            vulnerabilities: [
              {
                id: "GHSA-parse5",
                database_specific: { severity: "CRITICAL" },
                affected: [{ package: { name: "parse5" }, ranges: [{ events: [{ fixed: "8.1.1" }] }] }],
              },
            ],
          },
          {
            package: { name: "entities", version: "6.0.0" },
            groups: [
              { ids: ["GHSA-crit-fix"], aliases: ["CVE-2026-999991"], max_severity: "9.8" },
              { ids: ["GHSA-crit-nofix"], aliases: ["CVE-2026-999992"], max_severity: "9.8" },
              { ids: ["GHSA-kev-high"], aliases: ["CVE-2026-999993"], max_severity: "7.5" },
            ],
            vulnerabilities: [
              { id: "GHSA-crit-fix", affected: [{ package: { name: "entities" }, ranges: [{ events: [{ fixed: "6.0.1" }] }] }] },
              { id: "GHSA-crit-nofix", affected: [{ package: { name: "entities" }, ranges: [{ events: [{ introduced: "0" }] }] }] },
              { id: "GHSA-kev-high", affected: [{ package: { name: "entities" }, ranges: [{ events: [{ introduced: "0" }] }] }] },
            ],
          },
        ],
      },
    ],
  };

  const findings = evaluateFindings(osvJson, runtime, new Set(["CVE-2026-999993"]));
  const byId = new Map(findings.map((f) => [f.id, f]));

  assert.equal(byId.get("CVE-2026-140097").actionable, false);
  assert.match(byId.get("CVE-2026-140097").reason, /dev-only/);
  assert.equal(byId.get("CVE-2026-133245").actionable, false);
  assert.match(byId.get("CVE-2026-133245").reason, /non-critical/);
  assert.equal(byId.get("CVE-2026-999991").actionable, true);
  assert.equal(byId.get("CVE-2026-999992").actionable, false);
  assert.match(byId.get("CVE-2026-999992").reason, /no-fix/);
  assert.equal(byId.get("CVE-2026-999993").actionable, true);

  const sarif = {
    version: "2.1.0",
    runs: [
      {
        tool: {
          driver: {
            name: "osv-scanner",
            rules: [
              { id: "CVE-2026-140097", deprecatedIds: ["GHSA-vite"] },
              { id: "CVE-2026-133245", deprecatedIds: ["GHSA-parse5"] },
              { id: "CVE-2026-999991", deprecatedIds: ["GHSA-crit-fix"] },
            ],
          },
        },
        results: [
          { ruleId: "CVE-2026-140097", message: { text: "Package 'vite@8.3.4' is vulnerable" } },
          { ruleId: "CVE-2026-133245", message: { text: "Package 'parse5@7.3.0' is vulnerable" } },
          { ruleId: "CVE-2026-999991", message: { text: "Package 'entities@6.0.0' is vulnerable" } },
        ],
      },
    ],
  };

  const filtered = filterSarif(sarif, findings.filter((f) => f.actionable));
  assert.deepEqual(filtered.runs[0].results.map((r) => r.ruleId), ["CVE-2026-999991"]);
  assert.deepEqual(filtered.runs[0].tool.driver.rules.map((r) => r.id), ["CVE-2026-999991"]);

  const newOnly = diffActionable(findings, [byId.get("CVE-2026-999991")]);
  assert.deepEqual(newOnly.map((f) => f.id), ["CVE-2026-999993"]);

  const md = renderSummary(findings, newOnly);
  assert.match(md, /Actionable: \*\*2\*\* total, \*\*1\*\* new in PR\./);

  const degraded = evaluateFindings(osvJson, runtime, null);
  assert.match(renderSummary(degraded), /\| unknown \|/);
});
