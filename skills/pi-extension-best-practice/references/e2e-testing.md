# 按变更选择测试

| 改动 | 验证重点 |
| --- | --- |
| 内部逻辑 | 在子包的 `tests/` 中覆盖受影响的边界和状态转换 |
| Provider、命令、工具或参数 | 通过公开的 `ExtensionAPI` 检查注册标识、参数格式和调用结果。命令名不带前导斜杠 |
| 生命周期 | 覆盖启动、模型切换和无界面路径。修改系统提示词时检查原有内容是否保留 |
| 扩展加载 | 核对根 `package.json` 的 `pi.extensions`。根目录的 `tests/extensions.test.ts` 用 Vitest 检查启用的入口和工厂，单独安装子包时还要检查子包自己的入口 |

## 隔离运行环境

- 导入扩展前将 `PI_CODING_AGENT_DIR` 指向临时目录，避免读写日常凭据、日志和缓存。需要网络响应时用本地服务，参考 `extensions/pi-dynamic-models/tests/cold-start.test.ts`
- 验证真实 Pi 加载时，从目标包的 `package.json` 取入口，关闭其他扩展，只加载目标扩展。检查实际注册的能力和输出，避免仅凭进程退出码判断成功
- 需要在线冒烟时，按 `docs/agents/workflow.md` 选择模型和命令。提交前按同一文件选择 `just verify` 的执行目录
