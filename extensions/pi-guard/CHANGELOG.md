# @shelken/pi-guard

## 0.8.0

### Minor Changes

- [#163](https://github.com/shelken/pi-extensions/pull/163) [`d6ef9f0`](https://github.com/shelken/pi-extensions/commit/d6ef9f001a9aadbb5ca6984b7fa94acb8728abf8) Thanks [@shelken](https://github.com/shelken)! - 从 nix-config 回迁并重构 pi/omp 双宿主 guard：支持 `permissions.{yml,yaml}` 分层权限、硬禁危险 bash 命令与机密路径读写，改用 `yaml` 依赖解析权限文件。

## 0.7.1

### Patch Changes

- [#63](https://github.com/shelken/pi-extensions/pull/63) [`7858497`](https://github.com/shelken/pi-extensions/commit/7858497f27bcdf60e896e5c06581950453ee9a2c) Thanks [@renovate](https://github.com/apps/renovate)! - fix(deps): update 插件 runtime 依赖

## 0.7.0

### Minor Changes

- [`d6d89e3`](https://github.com/shelken/pi-extensions/commit/d6d89e3e1baff4a914adb5dc70d0dae8649882e9) Thanks [@shelken](https://github.com/shelken)! - 扩充内置环境枚举与凭据路径规则，并加入可复用的隔离安全审计脚本

## 0.6.0

### Minor Changes

- [`2229136`](https://github.com/shelken/pi-extensions/commit/22291367104c07c283c1be4f7efdb3b5795edd99) Thanks [@shelken](https://github.com/shelken)! - deny_commands 改为按 shell 简单命令 argv 匹配，消除 `env` 误伤参数/引号内子串

## 0.5.0

### Minor Changes

- [`1fbabc0`](https://github.com/shelken/pi-extensions/commit/1fbabc085036fb9a17cd1afa6ec13b8c5e8f6cb4) Thanks [@shelken](https://github.com/shelken)! - 规则入库时物化 home 绝对副本（`~` / `$HOME` → 当前用户路径）；匹配前对 command/path 同样展开，使 `find ~` 能拦住 `find $HOME` 与绝对 home 路径

## 0.5.0

### Minor Changes

- 规则入库时物化 home 绝对副本（`~` / `$HOME` / `${HOME}` → 当前用户 HOME）；匹配前对 command/path 同样展开，匹配阶段只见处理后的路径。`find ~` 现可拦 `find /Users/you` 与 `find $HOME`；`-find ~` 同步移除绝对副本

## 0.4.0

### Minor Changes

- [#26](https://github.com/shelken/pi-extensions/pull/26) [`2bfcf44`](https://github.com/shelken/pi-extensions/commit/2bfcf44bfe597f426103de8de77985c1de168563) Thanks [@shelken](https://github.com/shelken)! - 命令无 _ 改为短语边界匹配（非前缀 includes）；前缀/通配须显式写 _

## 0.3.0

### Minor Changes

- [`6db4113`](https://github.com/shelken/pi-extensions/commit/6db41135d8884e9d413843deaa35af022a035fc2) Thanks [@shelken](https://github.com/shelken)! - 路径根边界匹配；reason 带 command/path/reason 前缀；default_reason 不覆盖 builtin

## 0.2.0

### Minor Changes

- [`6b96861`](https://github.com/shelken/pi-extensions/commit/6b96861d2fd095984333e3dbc13d578d99fe853a) Thanks [@shelken](https://github.com/shelken)! - `evaluateGuard` 实现命令与路径硬禁（子串/`*`、path 归一与 bash 双针）。

- [`42194bd`](https://github.com/shelken/pi-extensions/commit/42194bd1814115385002df98edddee3952cac762) Thanks [@shelken](https://github.com/shelken)! - 策略合并：内置 deny 清单、permissions.yaml 层解析、`-value` 移除与 default_reason 覆盖。

- [`ea380e4`](https://github.com/shelken/pi-extensions/commit/ea380e4643751d7cf1f7e9b7f6d9d8a1b9314cf8) Thanks [@shelken](https://github.com/shelken)! - 新增 pi-guard 脚手架：导出 `evaluateGuard` 空壳（当前恒 allow），拦截规则后续落地。

- [`1174359`](https://github.com/shelken/pi-extensions/commit/11743593a1e13cde3a1f4c5a89d03dfd0a6f9efa) Thanks [@shelken](https://github.com/shelken)! - 接入 tool_call 硬禁与 permissions.yaml 加载（fail-open 警告）。

### Patch Changes

- [`0f2dfc8`](https://github.com/shelken/pi-extensions/commit/0f2dfc86aa6fa6029c9e9c40846f2ae25e037533) Thanks [@shelken](https://github.com/shelken)! - 规范依赖声明：宿主 `@earendil-works/*` peer 下限 `>=0.80.0`；`typebox` 改为 pi-add-dir 真依赖；清理根死依赖并同步文档清单。

- [`4eb4086`](https://github.com/shelken/pi-extensions/commit/4eb40869481335622eaa96cb6325f1d6bb97100a) Thanks [@shelken](https://github.com/shelken)! - 硬禁 reason 改为两行大写协议：`! FORBIDDEN COMMAND|PATH|BY USER` + body。
