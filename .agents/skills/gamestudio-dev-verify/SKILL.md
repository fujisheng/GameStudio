---
name: gamestudio-dev-verify
description: GameStudio 全仓（packages/*、apps/server、apps/web）开发、构建、类型检查、Vitest 19 套件回归及服务端 API / Playwright 实机验收指南。修改服务端、前端或协议代码时使用。
---

# GameStudio 全栈开发与验证（Dev & Verify）

## 1. 动工前必读上下文
- [AGENTS.md](AGENTS.md)
- [CONSTRAINTS.md](docs/_ledger/CONSTRAINTS.md) 与 [REPO_MAP.md](docs/_ledger/REPO_MAP.md)
- [gamestudio-architecture-v2.md](docs/tech/gamestudio-architecture-v2.md)
- [verification-baseline.md](docs/qa/verification-baseline.md)

## 2. 外置盘与环境变量硬约束
- 构建与测试命令务必注入：`TMPDIR=/Volumes/FData/MacStorage/Temporary/gamestudio`
- 控制面运行时数据目录：`STUDIO_DATA_DIR=/Volumes/FData/MacStorage/GameStudioData`
- 严禁将大量缓存或构建产物写入系统盘 `/tmp`。

## 3. 代码修改后的必行门禁
1. **快速门禁（`.gamestudio/gate.json`）**：
   `TMPDIR=/Volumes/FData/MacStorage/Temporary/gamestudio npm run typecheck`
2. **全仓构建、类型检查与全量单测**：
   ```bash
   TMPDIR=/Volumes/FData/MacStorage/Temporary/gamestudio npm run build && \
   TMPDIR=/Volumes/FData/MacStorage/Temporary/gamestudio npm run typecheck && \
   TMPDIR=/Volumes/FData/MacStorage/Temporary/gamestudio npm test
   ```
   须保证 `packages/protocol`、`packages/studio-mcp`、`apps/runner`、`apps/server`、`apps/web` 共 19 个测试文件全部通过。
3. **服务端 / 前端改动追加实测**：
   - 如运行中的 `apps/server` 已更换编译产物，需重启监听端口 `3900` 的服务后核对 `/knowledge`、`/ledgers`、`/dispatch` 返回；
   - 如涉及前端组件/样式改动，须在 Playwright `1360x860` 下确认 `0 console errors` 且桌面三栏几何无遮挡。
