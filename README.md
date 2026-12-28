# pi-extensions

个人 pi 扩展 mono repo。根 `package.json` 作为本地 pi package，`pi.extensions` 决定实际加载哪些子包入口。

## 子 package

| Package | npm | 用途 |
|---|---|---|
| `pi-add-dir` | `@shelken/pi-add-dir` | 向当前会话添加外部目录，并加载其上下文文件和 skills。 |
| `pi-auto-model-prompts` | `@shelken/pi-auto-model-prompts` | 按模型加载额外 system prompt。 |
| `pi-co-authored-by`（已停止维护） | `@shelken/pi-co-authored-by` | 已改用 Git 2.54+ 原生 config-based hook 方案。原用于在 agent 执行 `git commit` 时追加 Co-Authored-By / Generated-By trailer。 |
| `pi-command-history` | `@shelken/pi-command-history` | 按工作目录持久化输入历史，支持快捷键回填。 |
| `pi-status-bar` | `@shelken/pi-status-bar` | 编辑器上方一行状态条（模型、思考、目录、上下文、分支、缓存、费用），下方显示上一条提示；不替换编辑器。 |
| `pi-dynamic-models` | `@shelken/pi-dynamic-models` | 自动发现 provider 远端模型，并用 models.dev registry 补全模型参数。 |
| `pi-guard` | `@shelken/pi-guard` | **已归档**：源码已从本仓删除。guard 改由 [shelken/nix-config](https://github.com/shelken/nix-config) 的 `modules/features/ai/omp/extensions/guard` 维护，pi 与 Oh My Pi 共用。 |
| `pi-inline-skills` | `@shelken/pi-inline-skills` | 输入 `/` 时内联补全 skill，并自动展开已加载 skill 内容。 |
| `pi-title` | `@shelken/pi-title` | **弃用**：已禁用入口。曾复用 session 缓存前缀自动生成会话标题。 |
| `simple-plannotator` | `@shelken/simple-plannotator` | 基于浏览器的代码审查和 Markdown 标注（`/pnr` `/pna` `/pnl`）。 |
| `copy-cut` | `@shelken/copy-cut` | `alt+shift+x` 剪切输入框文本到剪贴板。 |
| `pi-sounds` | `@shelken/pi-sounds` | Agent 任务完成/事件提示音扩展，内置经典轻量提示音。 |
| `pi-background-lean` | `@shelken/pi-background-lean` | **弃用**：已禁用入口，请直接用 pi-background。曾精简其模型可见文字，但会诱发模型 sleep 等待。 |

新增、移除或改名任何子 package 时，必须同步更新本表和根 `package.json` 的 `pi.extensions`。

子包用法、配置与初始来源见各自目录下的 `README.md`。

## 临时禁用某个插件

不想完全删除子包目录，只想临时禁用时，在根 `package.json` 的 `pi.extensions` 中注释或删除对应入口行即可。例如禁用 `pi-command-history`：

```diff
  "pi": {
    "extensions": [
-     "./extensions/pi-command-history/src/index.ts",
    ]
  }
```

重新加载 pi 即可生效。

## 本地使用

把本仓库作为本地 pi package 加到 `{pi-agent-dir}/settings.json` 的 `packages`：

```json
{
  "packages": ["/path/to/pi-extensions"]
}
```

修改后在 pi 中 `/reload` 即可加载。只加载根 `package.json` 的 `pi.extensions` 里列出的入口。

## 验证

```bash
bun install
just verify
```

## 版本与发布

子包独立 semver，用 changesets 管理；当前子包均为 public，经 CI 发 npm。清单与流程见 [`docs/versioning.md`](docs/versioning.md)。
