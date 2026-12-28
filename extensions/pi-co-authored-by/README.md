# pi-co-authored-by

> [!WARNING]
> **已停止维护**：本插件已停止维护，不再继续适配 OMP、Pi 等不同 harness 的扩展 API。
>
> 在 Git >= 2.54 环境下，建议改用 Git 原生 config-based hooks（`[hook "..."]`）直接读取各 agent 原生环境变量与会话文件，不修改 `core.hooksPath`，也无需额外插件或启动器。

agent 通过 bash、Pi codemode 的 `tools.bash()` 或 OMP eval 提交时，自动追加两条 trailer。OMP eval 需要使用下方的启动入口

```text
Co-Authored-By: <model> <noreply@pi.dev>
Generated-By: pi <version>
```

插件通过临时 `core.hooksPath` 转发 Git hook，不修改仓库配置或安装仓库 hook

初始 fork 自 [bruno-garcia/pi-co-authored-by](https://github.com/bruno-garcia/pi-co-authored-by)。

## 功能

- bash 和 Pi codemode 只处理直接执行的 `git commit`，支持 `git -C`、heredoc 和 shell 分组。脚本内的间接提交不触发命令包装
- OMP eval 支持 `commit.draft()` 返回的草稿调用 `commit()`，也支持 `sh()` 执行的 `git commit`
- 识别 `env`、`sudo`、`timeout`、`rtk` 等透明前缀，以及 `mise exec`/`mise x` 的 `--` 之后的命令；没有 `--` 的 `mise exec git commit` 里 git 是工具名，不算
- 模型名取当前 session；没有则 `unknown`
- 与仓库已有 hook 兼容：先写 trailer，再转发执行原 hook（`pre-commit`、`commit-msg`、`pre-push` 等都会照常运行）

## 已知限制

- bash 包装命令的子进程都会继承配置。同一条命令中在其他仓库提交也会带上 trailer
- OMP 和子进程通过 `GIT_CONFIG_*` 环境变量继承临时 `core.hooksPath`。`git config --get core.hooksPath` 和读取 Git 配置的工具会看到临时目录，`pre-commit install` 可能拒绝安装。请在 OMP 外的终端中安装 hook 或查看原配置，也可以退出后直接运行 `omp`
- `sh()` 按会话和 eval 调用 ID 署名。原生 `commit()` 使用独立的调用 ID，只能使用该会话最近一次 eval 的模型和邮箱。写入署名信息失败时，eval 继续执行，提交可能缺少署名
- OMP 正常退出时删除临时目录。强制终止启动器可能留下临时目录
- 命令里自带 `-c core.hooksPath=<dir>` 时，按 Git 配置优先级会覆盖本插件的设置：此时只运行该目录的用户 hook，不写 trailer
- `GIT_CONFIG_COUNT` 不是规范值（前导空格、位数过多、非数字等）时不做任何注入，交给 git 自己处理，此时不写 trailer
- 命令识别器不展开参数，`${x:-; #}` 这类展开内含 `;`/换行的少见写法可能漏判

## 安装

### Pi

```bash
pi install npm:@shelken/pi-co-authored-by
```

装好后 `/reload`。之后 agent 提交即可，无需额外命令。

### OMP

```bash
omp install @shelken/pi-co-authored-by
```

普通 bash 提交可直接启动 `omp`。要启用 eval 署名，请先在可信目录中用 `omp plugin list --json` 查找包的 `path`。装有 `jq` 时可以这样获取路径

```bash
pkg=$(omp plugin list --json | jq -r '.npm[] | select(.name == "@shelken/pi-co-authored-by") | .path')
```

切到项目目录后运行以下命令。启动器保留当前工作目录，原样传递所有参数。子命令和 `--cwd` 的用法与直接运行 `omp` 相同

```bash
bun --no-env-file --config=/dev/null "$pkg/src/omp.ts" --version
bun --no-env-file --config=/dev/null "$pkg/src/omp.ts"
```

请保留两个 Bun 参数，防止 Bun 在执行启动器代码前加载项目的 `.env` 和 `bunfig.toml` 预加载脚本。这两个参数只对启动器生效。OMP 仍按自身的启动规则加载项目配置

OMP 的原生提交和内嵌 shell 在启动时继承 Git 配置。扩展加载后再改 Bun 的 `process.env` 对它们无效，因此仅重载扩展无法启用 eval 署名。要停用，退出后直接运行 `omp`

## 配置

默认邮箱为 `noreply@pi.dev`。可在 OMP 的 `config.yml` 或 Pi 的 `settings.json` 中设置 `coAuthor.email`。环境变量 `PI_CO_AUTHORED_BY_EMAIL` 优先，其次为 `CO_AUTHORED_BY_EMAIL`

## 验证

```bash
bun --filter @shelken/pi-co-authored-by test
```
