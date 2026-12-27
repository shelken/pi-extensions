---
name: pi-extension-best-practice
description: 编写或审查本仓库的 Pi 扩展，检查生命周期、命令与 TUI、配置、日志、Provider 激活和测试
disable-model-invocation: true
---

# Pi 扩展开发与审查

## 工厂与生命周期

- 工厂只注册能力、初始化内存状态。把耗时操作推迟到 `session_start` 或实际调用时。宿主必须提前获取模型时，遵守仓库 `AGENTS.md` 的冷启动例外
- 优先复用 Pi 的 API、组件和转换函数。每次事件都使用本次回调的 `ctx`，避免跨会话持有 `ctx.ui`
- 修改 Provider 的 `session_start` 或 `model_select` 时，检查[激活流程](./references/session-start.md)

## 命令与界面

- 有用户配置时提供配置命令。保存设置后同步更新组件并重绘
- 使用 `ctx.ui.custom` 前确认当前为交互式 TUI。RPC 和打印模式直接返回结果。通知失败时保留主操作的结果

## 配置与日志

- 配置路径和覆盖顺序见仓库根目录的 `CODING_STANDARDS.md`。只读取已知字段，更新时保留未知字段。凭据与业务缓存分开存放
- 缓存放在 `{pi-agent-dir}/cache/<name>/`，日志放在 `{pi-agent-dir}/logs/<name>.log`。时间以 UTC ISO 8601 存储和传输，展示时转换为用户时区
- 限制日志大小并轮转。日志写入失败时主流程照常运行。默认记录错误和异常行为，调试模式只增加诊断细节
- 结构化数据写入日志前先脱敏，移除凭据、授权头、Cookie 和 URL 查询参数

## 验证

按[变更范围](./references/e2e-testing.md)选测试。提交前遵循仓库的 `docs/agents/workflow.md`，涉及包发布时查 `docs/versioning.md`
