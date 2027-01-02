# pi-guard

硬禁止 agent 危险 bash 命令与机密路径读写，pi 与 omp 共用。

## 布局

- `src/index.ts`: 扩展入口，使用 `yaml` 解析权限文件并注册 guard
- `src/guard.ts`: `evaluateGuard`、`registerGuard` 与工具调用拦截逻辑
- `src/policy.ts`: 内置规则、权限文件分层合并与加载
- `src/shell.ts`: shell 词法与命令拆分工具
- `tests/`: vitest 单元测试
- `scripts/replay.ts`: 会话历史误伤重放脚本

## 约束

- **禁止执行任何危险的 rm 测试**：验证拦截一律使用纯内存函数 `evaluateGuard` 与 `guard.test.ts` 单元测试，绝不对真实或 `/tmp` 环境运行 `rm -rf` 等破坏性命令
- 不得在测试中读写开发者真实 home 机密路径（如真实 `~/.ssh`）
- 内置规则只放通用安全项；个人操作规范写在全局权限文件
- 扩展 factory 不做重 IO；权限文件加载放在 `session_start` 或首次 `tool_call` 的延迟路径
