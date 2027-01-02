---
"@shelken/pi-guard": minor
---

从 nix-config 回迁并重构 pi/omp 双宿主 guard：支持 `permissions.{yml,yaml}` 分层权限、硬禁危险 bash 命令与机密路径读写，改用 `yaml` 依赖解析权限文件。
