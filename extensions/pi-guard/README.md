# pi-guard

硬禁止 agent 危险 bash 命令与机密路径读写（`bash` / `read` / `write` / `edit` 等工具调用），pi 与 Oh My Pi（omp）共用。无交互放行、无风险分。

## 定位

- 拦截配合的 agent 手滑：误删大范围目录、误读凭据、执行未落盘的下载脚本
- 不防对抗性绕过：`bun -e 'readFileSync(".env")'` 这类解释器内读取不在范围内，隔离交给沙箱
- 误伤按缺陷处理：拦截只落在真实危险目标上，规则变更用会话重放衡量误伤
- 内置规则只放通用安全项；个人操作规范（如全仓暂存、硬 reset、全盘 `find`）写在全局权限文件，拒绝理由给出替代做法

## 安装

```bash
pi install npm:@shelken/pi-guard
omp plugin install npm:@shelken/pi-guard
```

monorepo 本地开发时，根 `pi.extensions` 已包含入口，把本仓加入 `settings.json` 的 `packages` 即可。装好后 `/reload`。

## 权限配置

权限文件按「内置 → 全局 → 项目」叠加，新会话生效；缺文件静默当空，坏 YAML 该层 fail-open 并告警（其余层与内置规则仍然生效）。同一目录下 `.yml` 优先于 `.yaml`。

| 层 | pi | omp |
|---|---|---|
| 全局 | `{pi-agent-dir}/permissions.{yml,yaml}`（通常 `~/.pi/agent`） | `{omp-agent-dir}/permissions.{yml,yaml}`（通常 `~/.omp/agent`） |
| 项目 | `.pi/permissions.{yml,yaml}` | `.omp/permissions.{yml,yaml}` |

### 配置示例

```yaml
default_reason: "BLOCKED BY USER (GLOBAL)"   # 可选；项目层可覆盖

deny_commands:
  - "git reset --hard"                       # 字符串 = pattern
  - pattern: "git add -A"
    reason: "先用 git status --short 核对变更，再用 git add -- 文件路径 逐项暂存。"
  - "-find ~"                                # 仅全局：按 value 全等移除用户命令规则

deny_paths:
  - "~/.specific.zsh"
  - path: ".env"
    reason: "项目 env 禁止读写"
  - "-~/.aws/*"                              # 仅全局：移除同名内置路径规则
```

- 命令侧按 shell 简单命令 argv 匹配（词法、管道拆分、去赋值与 `sudo` 等包装），不是整行子串；`*` 仅在单个 argv 参数槽位内做 glob 匹配（不跨参数）
- 规则入库与匹配前都会展开 `~` / `$HOME` / `${HOME}`，使 `find ~` 能拦住绝对 home 路径
- 未知顶层键忽略；解析失败的单条坏项只忽略该项，坏 YAML 层整体 fail-open

### 减号规则边界

- 只有**全局** `deny_paths` 里的 `-值` 可以移除同名内置路径规则（命令侧的 `-值` 只移除全局用户命令规则）
- **内置命令不可移除**：`rm -rf` 危险目标、`env`/`printenv`/`export` 全量输出、`dd of=/dev/*`、`mkfs*`、下载管道执行等硬编码检查无法用 `-值` 关闭
- **项目层不能放宽**：项目配置只能追加规则；项目层的 `-值` 会被忽略并报告 item 错误，同名项目路径规则也不会替换内置规则

## 内置规则摘要

**命令：**

- `rm -rf` 指向 `/`、`~`、`.`、`..` 及其全量通配（含 `$HOME`、`../*`、`./.*` 等变体）
- 全量环境变量输出：`env`、`printenv`、`export`、`export -p`（保留按名查询与 `env -i` 等安全用法）
- 裸设备写入与格式化：`dd of=/dev/*`（`/dev/null` 除外）、`mkfs*`
- 下载直接执行：`curl`/`wget` 管道给 shell 或解释器（从 stdin 读程序）
- 嵌套脚本递归判定：命令替换、反引号、`sh -c`、`eval`、被执行脚本的 heredoc

**路径：**

- SSH：`~/.ssh` 与 `~/.ssh/*`（仅放行 `config`、`known_hosts*`、`*.pub`）
- 云与密钥配置：`~/.aws`、`~/.azure`、`~/.gcp`、`~/.gnupg`、`~/.config/sops/age`
- 认证与令牌文件：`~/.netrc`、`~/.pypirc`、`~/.git-credentials`、`~/.config/gh/hosts.yml`、`~/.kube/config`、`~/.docker/config.json`
- 终端历史：`~/.bash_history`、`~/.zsh_history`、`~/.zhistory`、`~/.node_repl_history`、`~/.python_history`
- 环境文件：`.env`、`.env.*`（仅放行 `*.tpl`、`*.example`、`*.sample`、`*.template` 模板）
- bash 元数据命令（`ls`/`stat`/`test`/`echo`/`printf`/`git check-ignore`）不视为读取；写入、重定向、管道后读取照拦

完整清单见 `src/policy.ts`。命中时返回 `{ block: true, reason }`，理由带 `! FORBIDDEN COMMAND|PATH` 或 `! FORBIDDEN BY USER` 前缀。

## 误伤重放

用 omp 历史会话（`~/.omp/agent/sessions`）重放被 guard 拦截过的调用，观察规则变更后的当前判定：

```bash
bun extensions/pi-guard/scripts/replay.ts extensions/pi-guard/src/guard.ts
OMP_AGENT_DIR=/tmp/agent-new bun extensions/pi-guard/scripts/replay.ts extensions/pi-guard/src/guard.ts --samples "rm -rf *"
```

`OMP_AGENT_DIR` 指定重放时使用的 agent 配置目录（读取其权限文件）；`--samples <规则>` 会打印命中该规则的历史调用样本。脚本只读会话记录，不执行任何历史命令。

## 开发与验证

```bash
bun --filter @shelken/pi-guard test
bun run check
bun run lint
```
