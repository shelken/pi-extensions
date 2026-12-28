---
"@shelken/pi-co-authored-by": patch
---

修复 OMP eval 通过 `commit` 和 `sh()` 提交时漏写署名的问题。请用 `bun <包目录>/src/omp.ts` 启动 OMP。Pi codemode 的 `tools.bash()` 沿用现有署名方式。
