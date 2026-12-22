---
status: canonical
version: 1.0
---

# Unity 实时预览输入支持矩阵与 UPM 包迁移清单

本文档记录 GameStudio Unity 实时预览（`editor_play` / `packaged`）当前在前端、控制面、原生桥接插件与 Unity 运行时侧的输入支持矩阵，以及从 `bridge-generator.ts` 单文件注入向独立 UPM 包（`com.gamestudio.preview.live`）演进的迁移清单。

> 关联架构约束：当前阶段不在业务工程 `Assets/` 下新增额外生成文件，所有 Unity 侧输入适配逻辑均已收口至既有 `Assets/GameStudioLiveBridge/GameStudioLiveBridge.cs` 内的 `IPreviewInputAdapter` 契约与编译/反射守卫之后。

## 1. 输入支持矩阵（Input Support Matrix）

| 输入能力 | 前端采集（`UnityLiveStreamStage`） | 协议 / 服务端转发 | New Input System（`InputSystemInputAdapter`） | Legacy Input（`LegacySimulatedTouchInputAdapter` + `NativeOsInputAdapter`） | UGUI EventSystem（`UguiEventSystemInputAdapter`） | URUI / FUI（`UruiReflectionInputAdapter`） | 自定义 `IPreviewInputAdapter` |
| --- | --- | --- | --- | --- | --- | --- | --- |
| 鼠标左/右/中键按下与抬起 | 已支持（`button` 0/1/2、`buttons` 位掩码、`pointerId`） | `pointer_down` / `pointer_up` 透传 | 已支持（虚拟 `Mouse` 写入 `leftButton`/`rightButton`/`middleButton`） | 左键走 `SimulateTouch`；右/中键走原生 `gs_bridge_inject_pointer` / `gs_bridge_inject_editor_pointer` | 已支持（`InputButton.Left/Right/Middle` + `pointerDown`/`pointerUp`/`pointerClick`；检测到 `InputSystemUIInputModule` 时自动避免双触发） | 已支持（反射调用 `SendPointer`，传递 `PointerPhase` 与按钮信息） | 通过 `HandleEvent(in PreviewInputEvent, PreviewInputContext)` 全量接收 |
| 鼠标拖拽与双击 | 已支持（Pointer Capture、松开前 flush 末帧坐标、`clickCount` 1–4） | `pointer_move` / `pointer_down.clickCount` | 已支持（虚拟 `Mouse` position + delta + button state） | 单指拖拽走 `SimulateTouch`（含 `TouchPhase.Stationary` 保活）；右键拖拽依赖原生 OS 注入 | 已支持（`initializePotentialDrag` / `beginDrag` / `drag` / `endDrag` / `drop`，按按钮分槽） | 已支持（反射 `SendPointer` phase 转换） | 全量接收 |
| 鼠标悬停进入/离开 | 已支持（`pointer_enter` / `pointer_leave`） | 已支持 | 已支持（移动坐标更新，不伪造按键） | 移动坐标通过原生注入更新 | 已支持（`pointerEnterHandler` / `pointerExitHandler` 跟踪） | 视目标运行时 `SendPointer` 实现而定 | 全量接收 |
| 滚轮 X / Y | 已支持（原生非被动 `wheel` 监听，`preventDefault` + `stopPropagation`，带 `deltaMode` 与 `modifiers`） | `wheel` 透传 | 已支持（虚拟 `Mouse` `scroll` 写入 X/Y） | 原生 `gs_bridge_inject_pointer`（Windows 含 `WM_MOUSEHWHEEL` 横向滚轮） | 已支持（`scrollHandler`） | 已支持（反射透传 wheel delta/modifiers） | 全量接收 |
| 键盘按下/抬起/长按重复/修饰键 | 已支持（仅画布聚焦时采集；保留 `Escape` 与 OS `Meta` 组合键；含 `code` / `key` / `repeat` / `ctrlKey` / `shiftKey` / `altKey` / `metaKey` / `modifiers`） | `key_down` / `key_up` 透传 | 已支持（虚拟 `Keyboard` + `MapDomCodeToInputSystemKey` + `KeyboardState`） | **受限**：通过 `NativeOsInputAdapter`（`gs_bridge_inject_key`）向窗口派发；见下方平台限制 | 支持反射向聚焦的 `InputField` / `TMP_InputField` 转发导航/退格/提交/取消，并支持 `submitHandler`/`cancelHandler`/`moveHandler` | 可选反射探测 `SendKey`（存在即调用） | 全量接收 |
| 文本输入与 IME 组合 | 已支持（可打印字符 `text_input` + `compositionstart`/`compositionend` 组合提交，避免组合期重复发键） | `text_input` 透传 | 已支持（虚拟 `Keyboard` `QueueTextEvent`） | Standalone/前台窗口通过 `NativeOsInputAdapter`（Windows `WM_CHAR` / macOS `NSEvent`） | 支持反射写入聚焦的 `InputField` / `TMP_InputField` | 可选反射探测 `SendText`（存在即调用） | 全量接收 |
| 触控与多指 / 取消 | 已支持（`pointerType: "touch" | "pen" | "mouse"`、`pointerId`、`pressure`、`pointer_cancel`） | `pointer_*` 与 `pointer_cancel` 透传 | 已支持（虚拟 `Touchscreen` + `TouchState` 多指追踪） | 已支持（`_simMultiTouches` 多指模拟与 `pointer_cancel` 清理） | 单指针主路径兼容 | 反射 `SendPointer` | 全量接收 |
| 失焦 / 断连 / 停止状态重置 | 表面失焦、`window.blur`、`visibilitychange`、切换/卸载/停止预览时释放全部按住的按钮、触点、按键并发送 `focus_change(false)` | 最后一个 WS 订阅者断开及 `stopLiveSession` 时下发 `focus_change(false)` | 调用 `ResetState()` 释放虚拟键盘/鼠标/触点状态 | 调用 `ResetState()` 清理模拟触控并复位原生按键 | 调用 `ResetState()` 清空按下/拖拽/悬停槽 | 调用 `ResetState()` | 调用 `ResetState()`（`OnDestroy` / `exit_play` / `ReadLoop` 断连均触发 `ResetAllInputState()`） |

### 1.1 平台与运行模式限制（macOS / Windows）

| 运行形态 | macOS | Windows | 说明与建议 |
| --- | --- | --- | --- |
| Standalone Player（真机包预览） | 原生指针/滚轮/按键（`NSEvent`）与虚拟输入设备均可用 | 原生指针/滚轮（含 `WM_MOUSEHWHEEL`）/按键（`WM_KEYDOWN`/`WM_KEYUP`/`WM_CHAR`）与虚拟输入设备均可用 | 推荐优先使用 New Input System；Legacy 模式下建议配合显式焦点管理。 |
| 前台 Unity Editor Play | 可通过原生窗口事件与虚拟设备注入 | 可通过原生窗口事件与虚拟设备注入 | 若项目使用 `InputSystemUIInputModule`，UGUI 兜底适配器自动退避防止双触发。 |
| 后台 / Batchmode Unity Editor Play | **Legacy `Input.GetKey` / `Input.GetKeyDown` 受 OS 焦点限制无法稳定接收无窗口键盘事件** | **同左**：Legacy Input Manager 依赖 OS 窗口消息队列聚焦状态 | 鼠标单/多指点击与拖拽已由 `LegacySimulatedTouchInputAdapter`（`SimulateTouch`）保障；如需后台无焦点完整键盘/文本输入，推荐启用 New Input System（`InputSystemInputAdapter`）或接入自定义 `IPreviewInputAdapter`。 |

> 防冲突说明：`GameStudioLiveBridge.cs` 仅在 `UguiEventSystemInputAdapter` 中通过反射探测 `InputSystemUIInputModule` 进行双触发退避；其他输入栈互不硬耦合。

## 2. UPM 包迁移清单（`com.gamestudio.preview.live`）

当前版本仍由 [bridge-generator.ts](file:///Volumes/FData/worktrees/GameStudio/preview-simplify/apps/server/src/plugins/unity-preview/bridge-generator.ts) 向目标 Unity 工程 `Assets/GameStudioLiveBridge/` 写入以下既有文件（本轮未新增任何生成文件）：

### 2.1 当前仍在 `bridge-generator.ts` 生成的文件与原生二进制

| 生成路径 | 导出常量 / 来源 | 职责 | 目标 UPM 位置 |
| --- | --- | --- | --- |
| `Assets/GameStudioLiveBridge/GameStudioLiveBridge.cs` | `UNITY_LIVE_BRIDGE_RUNTIME_CS` | WS 通信、帧采集、输入帧隔离、`PreviewInputEvent`/`PreviewInputContext`/`IPreviewInputAdapter` 注册表、5 个默认适配器 | `Runtime/` 核心程序集 + 各可选适配器子程序集 |
| `Assets/GameStudioLiveBridge/Editor/GameStudioEditorLiveBridge.cs` | `UNITY_EDITOR_LIVE_BRIDGE_CS` | Editor Play 附着、场景切换、控制台采集与状态同步 | `Editor/GameStudio.Preview.Editor.asmdef` |
| `Assets/GameStudioLiveBridge/Editor/GameStudioStandaloneBuilder.cs` | `UNITY_STANDALONE_BUILDER_CS` | 后台无头 Standalone Player 构建入口 | `Editor/GameStudio.Preview.Editor.asmdef` |
| `Assets/GameStudioLiveBridge/Plugins/macOS/GameStudioUnityBridge.bundle` | `native/unity-bridge/macos/gs_unity_bridge_macos.mm` | macOS Metal / IOSurface / VideoToolbox 与 `gs_bridge_inject_key` / 指针注入 | `Plugins/macOS/` |
| `Assets/GameStudioLiveBridge/Plugins/x86_64/GameStudioUnityBridge.dll` | `native/unity-bridge/windows/gs_unity_bridge_win.cpp` | Windows DXGI 捕获、`WM_MOUSEHWHEEL` 与 `gs_bridge_inject_key` / 指针注入 | `Plugins/x86_64/` |

> 同步迁移的共享头文件：[gs_unity_bridge.h](file:///Volumes/FData/worktrees/GameStudio/preview-simplify/native/unity-bridge/include/gs_unity_bridge.h)。

### 2.2 已隔离的可插拔输入适配器边界（可直接拆出为子程序集）

`GameStudioLiveBridge.cs` 内已定义统一契约：

- `public struct PreviewInputEvent`
- `public sealed class PreviewInputContext`
- `public interface IPreviewInputAdapter`（`AdapterId` / `Priority` / `IsAvailable` / `HandleEvent` / `TickFrame` / `ResetState` / `Dispose`）
- `RegisterInputAdapter` / `UnregisterInputAdapter`

5 个内置默认适配器与目标 UPM `versionDefines` 拆分建议：

| 适配器类 | 优先级 | 当前守卫 | 目标 UPM 子程序集 |
| --- | --- | --- | --- |
| `LegacySimulatedTouchInputAdapter` | 400 | `#if ENABLE_LEGACY_INPUT_MANAGER` | `Adapters/Legacy/`（随 `ENABLE_LEGACY_INPUT_MANAGER` 启用） |
| `NativeOsInputAdapter` | 350 | `DllNotFoundException` / `EntryPointNotFoundException` 运行时守卫 | `Runtime/` 或 `Adapters/NativeOs/` |
| `InputSystemInputAdapter` | 300 | `#if ENABLE_INPUT_SYSTEM` | `Adapters/InputSystem/`（`com.unity.inputsystem` `versionDefines`） |
| `UruiReflectionInputAdapter` | 200 | 纯反射探测 `URUI.Hosting.Surface`（零硬引用） | `Adapters/Urui/`（可选独立包或保留反射适配器） |
| `UguiEventSystemInputAdapter` | 100 | `#if !GAMESTUDIO_DISABLE_UGUI`（含 `InputSystemUIInputModule` 防双触发探测） | `Adapters/Ugui/`（`com.unity.ugui` `versionDefines`） |

### 2.3 后续 UPM 落地步骤建议

1. 新建独立 UPM 包目录（`package.json`：`com.gamestudio.preview.live`），拆出 `Runtime/`、`Editor/`、`Plugins/` 与上述 `Adapters/*` asmdef。
2. 在 GameStudio 启动 Unity 预览或初始化项目时写入 `Packages/manifest.json`（本地 `file:` 或 registry 引用），替换 `bridge-generator.ts` 的文件覆盖逻辑，并迁移 `.git/info/exclude` 策略。
3. 保留 `RegisterInputAdapter` 公共 API，允许项目通过 `[RuntimeInitializeOnLoadMethod]` 注册自定义 UI/输入栈适配器（如 Rewired、FairyGUI、自研输入层）。
