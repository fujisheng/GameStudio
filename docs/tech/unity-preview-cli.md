---
status: canonical
version: 1.0
---

# Unity 实时预览自动化 CLI（`gs preview` / `gs-preview`）

`gs preview`（独立可执行入口 `gs-preview`）直接复用 `UnityLiveStreamService` 的原生实时预览能力，为本地 AI Agent（Worker / Integrator）与研发脚本提供无重复逻辑的命令行自动化接口，支持启停预览、等待就绪、鼠标/拖拽/滚轮/键盘/文本注入、场景控制、新鲜截图与 Console 读取。

## 1. 连接发现与安全边界

CLI 按以下优先级发现本地 RPC 端点（所有错误消息与输出均自动脱敏，绝不打印 token）：

1. 显式参数 `--config <path>`（读取指定 JSON）。
2. 环境变量 `GS_PREVIEW_ENDPOINT` / `GS_PREVIEW_SOCKET` + `GS_PREVIEW_TOKEN`（由 ACP 运行时仅向允许的角色自动注入；默认项目可用 `GS_PREVIEW_PROJECT_ID`）。
3. 本地配置文件 `${STUDIO_DATA_DIR}/run/preview-cli.json`（或 `--data-dir <dir>`；未设置时回退 `~/.gamestudio/run/preview-cli.json`），由 `SchedulingMcpGateway` 启动时以 `0600` 权限写入，仅绑定 `127.0.0.1` loopback 或本地 Unix socket，进程退出时自动清理。

角色权限边界：

- 允许调用 `gs-preview`：`worker`、`integrator`（以及本机持 `0600` 配置的开发者/脚本）。
- 严格禁止并自动剥离 `GS_PREVIEW_*` 环境变量：`coordinator`、`global_coordinator`、`explorer`。

## 2. 坐标约定与常用命令

所有指针坐标均为归一化比例 `[0, 1]`：`(0, 0)` 为画面左上角，`(1, 1)` 为画面右下角。`--project` 支持项目 UUID、`slug`、项目名称或本地工程路径。

```bash
# 列出已注册 Unity 项目
gs-preview projects

# 启动后台 Unity Editor 实时预览并等待就绪
gs-preview start --project 3dbubbleshoter --carrier editor_attach --wait --timeout-ms 120000

# 启动静默 Standalone Player（缓存瞬启或 --rebuild 重建）
gs-preview start --project 3dbubbleshoter --carrier standalone_player --wait
gs-preview start --project 3dbubbleshoter --carrier standalone_player --rebuild --wait

# 截取最新帧（--fresh 跳过缓存直接向 Unity 请求新快照）
gs-preview screenshot --project 3dbubbleshoter --fresh --out artifacts/before.jpg

# 交互宏命令：点击、拖拽、按键、文本、滚轮
gs-preview click --project 3dbubbleshoter 0.5 0.5
gs-preview drag --project 3dbubbleshoter 0.5 0.78 0.35 0.45 --steps 8 --duration-ms 250
gs-preview key --project 3dbubbleshoter Space --code Space --hold-ms 80
gs-preview type --project 3dbubbleshoter "hello"
gs-preview wheel --project 3dbubbleshoter 0.5 0.5 -120

# 批量事件（支持 delayMs 0..2000ms）
gs-preview interact --project 3dbubbleshoter --events '[{"type":"pointer_down","x":0.5,"y":0.7,"button":0,"buttons":1},{"type":"pointer_move","x":0.3,"y":0.4,"buttons":1,"delayMs":60},{"type":"pointer_up","x":0.3,"y":0.4,"button":0,"buttons":0,"delayMs":60}]'

# 控制指令与日志
gs-preview control --project 3dbubbleshoter --action set_resolution --width 1080 --height 1920
gs-preview control --project 3dbubbleshoter --action pause
gs-preview control --project 3dbubbleshoter --action resume
gs-preview console --project 3dbubbleshoter --limit 30 --level error

# 停止预览并回收后台进程
gs-preview stop --project 3dbubbleshoter
```

同样支持通过主 CLI 调用：`gs preview <subcommand> ...`。

## 3. MCP 工具对齐

`gs-unity-preview` MCP 服务与 `gs-preview` 共用同一套 `UnityLiveStreamService` 方法：

- `unity_preview_status`
- `unity_preview_start_live`（已扩展支持 `launchEditor`、`autoEnterPlay`、`backgroundEditor`、`width`、`height`、`sceneName`）
- `unity_preview_stop_live`
- `unity_preview_control`（已扩展支持 `set_resolution`、`exit_play`、`refresh_assets`、`open_visible_editor`、`width`、`height`）
- `unity_preview_interact`
- `unity_preview_screenshot`（已扩展支持 `fresh`）
- `unity_preview_console`
