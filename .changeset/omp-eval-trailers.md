---
"@shelken/pi-co-authored-by": patch
---

修复 OMP eval 通过 `commit()` 和 `sh()` 提交时漏写署名的问题。请用 `bun --no-env-file --config=/dev/null "<包目录>/src/omp.ts"` 启动 OMP。启动器保留当前工作目录，原样传递所有参数。两个 Bun 参数只对启动器生效，不改变 OMP 自身的启动行为。Pi codemode 的 `tools.bash()` 沿用现有署名方式。
