---
name: gamestudio-desktop-release
description: GameStudio Tauri 2.4 macOS 桌面应用（GameStudio.app）与 Web 静态产物构建、外置盘缓存隔离及本地服务联调发布流程。需要更新或重打包桌面端时使用。
---

# GameStudio 桌面端打包与发布（Desktop Release）

## 1. 前置准备与外置盘约束
- Tauri 配置位于 `apps/desktop/src-tauri/tauri.conf.json`（`productName: "GameStudio"`，`identifier: "com.gamestudio.workbench"`，`frontendDist: "../../web/dist"`，窗体 `1320x860`、`Overlay` 标题栏）。
- 所有临时目录、Rust/Cargo 缓存与产物不得写入系统盘，打包命令需绑定 `/Volumes/FData` 下的 `TMPDIR` 与外置 Cargo 目录。

## 2. 构建与打包步骤
1. 先执行全仓构建以刷新控制面与 `apps/web/dist` 前端资源：
   ```bash
   TMPDIR=/Volumes/FData/MacStorage/Temporary/gamestudio npm run build
   ```
2. 在 `apps/desktop` 目录调用打包脚本（`"build:mac": "tauri build --bundles app"`），生成 macOS `.app` 包。
3. 将最新 `GameStudio.app` 归档至 `/Volumes/FData/GameStudio/artifacts/releases/GameStudio.app`，并清理过期冗余调试包，避免占用外置盘碎片空间。

## 3. 发版后验证要点
- 重启桌面端前先确认本地服务（如 `http://127.0.0.1:3900`）运行着同步的最新 `apps/server/dist` 与 `apps/web/dist`。
- 启动 `GameStudio.app` 确认窗口标题栏红绿灯（`x: 16, y: 24`）不与侧栏顶部控件重叠、三栏排版正常且能正常登录连接本地或远程控制面。
