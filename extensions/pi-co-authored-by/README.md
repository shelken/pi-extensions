# pi-co-authored-by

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
- OMP 启动入口让整个进程树继承临时 `core.hooksPath`。eval 署名依赖 OMP 传入的 `PI_SESSION_ID` 和 `PI_TOOL_CALL_ID`。同一会话使用最近一次 eval 的模型，较早的后台 `sh()` 在下一次 eval 开始后提交会漏写署名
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

普通 bash 提交可直接启动 `omp`。要启用 eval 署名，请用 Bun 运行包内的 `src/omp.ts`，后面照常传 `omp` 参数。用 `omp plugin list --json` 查看包的 `path`，装有 `jq` 时可以直接运行

```bash
pkg=$(omp plugin list --json | jq -r '.npm[] | select(.name == "@shelken/pi-co-authored-by") | .path')
bun "$pkg/src/omp.ts" --version
bun "$pkg/src/omp.ts"
```

OMP 的原生提交和内嵌 shell 在启动时继承 Git 配置。扩展加载后再改 Bun 的 `process.env` 对它们无效，因此仅重载扩展无法启用 eval 署名。要停用，退出后直接运行 `omp`

## 配置

默认邮箱为 `noreply@pi.dev`。可在 OMP 的 `config.yml` 或 Pi 的 `settings.json` 中设置 `coAuthor.email`。环境变量 `PI_CO_AUTHORED_BY_EMAIL` 优先，其次为 `CO_AUTHORED_BY_EMAIL`

## 验证

```bash
bun --filter @shelken/pi-co-authored-by test
```
