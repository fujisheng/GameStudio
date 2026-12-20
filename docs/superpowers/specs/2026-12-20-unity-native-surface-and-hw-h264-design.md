---
status: draft
version: 3.1
doc_type: design-spec
date: 2026-12-20
---

# GameStudio Unity 双通道原生预览与硬件编码推流架构设计（macOS + Windows）

## 1. 意图与背景（Why）

GameStudio v2.0 已上线 `gs.unity-game-preview` v2.0.0（双模：WebGL 沙箱 + Live 实时推流）。当前 Live 模式采用 Unity C# `AsyncGPUReadback` + CPU `EncodeArrayToJPG` → Node Base64 JSON WebSocket → 前端 `new Image()` 绘制，能够满足零依赖跨端试玩和 AI QA 巡检，但在高帧率（60/120 FPS）与高分辨率（1080p/Retina）下存在三个物理上限：
1. 本机桌面端仍要走一遍显存回读、CPU JPEG 有损压缩与 Base64 解码，浪费本机 GPU 能力且延迟在 45~90 ms；
2. 远程浏览器/移动端/Relay 受限于 MJPEG 码率与 Relay v1 Base64 JSON 隧道，易卡顿且 CPU 编码开销高；
3. Node 端每帧 Base64 + JSON 序列化造成额外 CPU 与前端 GC 抖动。

**目标体验**：同一套 `gs.unity-game-preview` 插件在 **macOS 与 Windows 双平台**做到「本地原生极致性能 + 远程全场景硬件编码推流」自动择优：
- **本地（本机 `GameStudio.app` 连本机控制面）**：走**共享显存原生零拷贝直显**（macOS `IOSurface` + `CALayer` / Windows `DXGI Shared NT Handle` + `D3D11 Flip-Model`），0 编解码开销、原画质（最高 4K / Retina）、60/120 FPS，且 **Editor 附着与后台无感隐藏的 Standalone Player 均支持**；
- **远程（安全上下文 Web / 桌面 / 手机 / Relay + 纯 HTTP 局域网浏览器）**：走 **GPU 原生硬件编码 H.264**（macOS `VideoToolbox` / Windows `Media Foundation` 自动调度 NVENC/QSV/AMF）→ **Binary WebSocket + Relay Binary Tunnel v2** → 前端优先 **WebCodecs `VideoDecoder`**、纯 HTTP 局域网浏览器自动走 **Annex-B → fMP4 + MSE (`<video>`)** 硬件解码；
- **无痛兜底与三模共存**：不支持硬件编码或 H.264 解码的极端环境自动降级为 **Binary JPEG + `createImageBitmap`**；原有 **WebGL / WASM 沙箱**保持 100% 向后兼容。

---

## 2. 目标、非目标与红线（Goals / Non-Goals / Anti-Goals）

### 2.1 目标（Goals）
1. **双平台原生桥接插件（`native/unity-bridge/`）**：提供 macOS（`GameStudioUnityBridge.bundle`，ObjC++ Universal arm64+x64）与 Windows（`GameStudioUnityBridge.dll`，C++ x64 MSVC）两套轻量原生插件，统一 C ABI，同时实现**全分辨率共享显存发布**与 **GPU 零回读 H.264 硬件编码（支持双观众独立降采样与帧步调）**。
2. **后台无感隐藏的 Standalone Player**：macOS 自动写入 `LSUIElement = true`（不进 Dock、不抢焦点）+ 禁用 App Nap；Windows 自动应用 `WS_EX_TOOLWINDOW | WS_EX_NOACTIVATE` + 离屏定位（不进任务栏），并具备隐藏窗口防节流验证与 Offscreen RenderTexture Camera 兜底捕获通路。
3. **双平台 Tauri 2.4 原生渲染子层（`apps/desktop/src-tauri/`）**：macOS 基于 `IOSurfaceLookup` + 事件穿透 `NSView`/`CALayer`，Windows 基于 `OpenSharedResourceByName` + 事件穿透子 `HWND` / `D3D11 Flip-Model SwapChain`，与前端预览槽位 DOM 矩形实时同步并在弹窗/切页时自动隐藏。
4. **全链路二进制视频传输（Control Plane + Relay Binary Tunnel v2）**：
   - `WsHub` + `UnityLiveStreamService` 支持 `GSUF` 二进制帧零拷贝转发与按订阅者路由；
   - 同步升级 `packages/protocol/src/relay.ts`、`apps/server/src/relay/relay-tunnel-client.ts` 与 `apps/relay/src/relay-server.ts` 支持向后兼容的 **`GSRB` Binary Tunnel v2** 与 GOP 感知背压丢帧保护，消除远程 Relay 的 Base64 JSON 膨胀与队头阻塞。
5. **全浏览器 H.264 硬件解码（WebCodecs + 纯 HTTP 局域网 MSE/fMP4）**：前端同时内置 `UnityWebCodecsDecoder`（`<canvas>`，低延迟，用于 localhost/HTTPS/Tauri/Capacitor）、`UnityMseH264Decoder`（轻量 Annex-B → fMP4 封装 + `MediaSource` `<video>` 追帧，用于纯 HTTP 局域网浏览器如 `http://192.168.x.x:3900`）与 `UnityBinaryJpegDecoder`（`createImageBitmap` 兜底）。
6. **全功能与 CI 闭环**：`unity_preview_screenshot`（HTTP 与 Worker MCP）在任意模式下均可用；GitHub Actions `macos-15` / `macos-15-intel` / `windows-latest` 无需 Unity Editor 即可编译原生插件并打包进 `server-runtime`。

### 2.2 明确非目标（Non-Goals）
- **远程游戏音频同步（WebAudio / Opus）**：已确认留作二期增量，本期聚焦画面、键鼠输入、Console 与截帧。
- **Linux 原生共享显存（DMA-BUF）**：Linux 自动降级至 `mjpeg_binary` 或 WebGL 沙箱。
- **Unity Vulkan / OpenGL / D3D12 共享显存首版适配**：本期覆盖主流默认后端（macOS **Metal**、Windows **D3D11**）；若工程显式切到 D3D12/Vulkan/GLES，原生插件自动汇报 `nativeSurfaceCapable: false` 并优雅回退 `mjpeg_binary`。
- **移动端原生共享显存**：Android/iOS 客户端始终走远程 `hw_h264`（WebCodecs）/ `mjpeg_binary`。

### 2.3 反目标 / 绝对红线（Anti-Goals）
- **禁止污染目标 Unity 工程 Git 状态**：严禁改动 `Packages/manifest.json`；所有注入的 `.cs`、`.bundle`、`.dll`、`.meta` 必须位于 `Assets/GameStudioPreviewBridge/` 并通过 `.git/info/exclude` 排除。
- **禁止破坏无 Unity 环境的 CI 与旧版 Relay 兼容**：原生插件编译不依赖本机 Unity 安装目录；Relay Binary Tunnel v2 必须通过握手能力协商向后兼容 v1 服务端与 v1 节点。
- **禁止原生层穿帮遮挡前端 UI**：打开弹窗、设置页、下拉菜单（`StudioSelect`）、右键菜单、或切离预览页时，原生子层必须立即隐藏，且绝不拦截鼠标/滚轮/键盘事件。
- **禁止中途加入黑屏、隐藏窗口 0 FPS 节流或帧堆积**：远程新观众加入立即补发 SPS+PPS+IDR；解码慢于推流时丢弃过期帧并释放 `VideoFrame`/`ImageBitmap`；Relay/WS 拥塞时优先丢非关键帧保护 HTTP API 与心跳。
- **禁止违背 `CONSTRAINTS.md`**：外置盘缓存隔离、Windows 子进程 `windowsHide: true`、不新增全局顶栏、禁用原生 `<select>`、Worker MCP 严格禁止注入总控（`coordinator` / `global_coordinator`）。

---

## 3. 备选方案对比与选型结论（Approaches）

| 方案 | 本地直显 | 远程硬编 | 优劣与取舍 | 结论 |
| :--- | :--- | :--- | :--- | :--- |
| **方案一：统一轻量原生桥接（共享显存 + GPU 内硬编 + Binary WS/Relay v2 + WebCodecs/MSE）** | macOS `IOSurface` + `CALayer`；Windows `DXGI Named NT Handle` + `D3D11` | macOS `VideoToolbox`；Windows `Media Foundation`（NVENC/QSV/AMF），零显存回读 | 需维护跨平台原生 C/ObjC++/C++ 代码，但**零外部依赖（免装 FFmpeg）、零 Git 污染、单端口穿透、本地 Editor/Player 均支持且无 Z-order 窗口边框问题** | **已选定** |
| 方案二：原生窗口贴合（`-parentHWND` / 无边框子窗）+ 服务端 FFmpeg | Windows `-parentHWND`；macOS `NSWindow addChildWindow` | Unity 像素回读 + 服务端拉起 `ffmpeg` 硬编 | 代码量少 ~40%，但 macOS **Editor 附着无法走原生**、窗口贴合易出现弹窗 Z-order 穿帮、多一跳原始帧拷贝且强依赖外部 FFmpeg | 放弃 |
| 方案三：共享显存 + Unity 官方 `com.unity.webrtc` | 同方案一 | `com.unity.webrtc` 标准 WebRTC | 远程弱网与音频体验好，但会改动用户 `Packages/manifest.json`（破坏零 Git 污染）且在 Relay 穿透下引入 STUN/TURN 复杂度 | 放弃 |

---

## 4. 总体架构、分辨率/帧率策略与模式仲裁

```mermaid
flowchart LR
  subgraph Unity["Unity Process (Editor PlayMode / Hidden Standalone Player)"]
    CAP["ScreenCapture / Offscreen Camera RT"]
    NP["GameStudioUnityBridge (.bundle / .dll)"]
    FB["C# AsyncGPUReadback Fallback (<=720p24)"]
    CAP --> NP
    CAP -. fallback .-> FB
  end

  subgraph LocalPath["本地零拷贝通道 (本机 Tauri Desktop)"]
    SHM["IOSurfaceID / DXGI Local\\NamedHandle (<=4K 60/120Hz)"]
    HOST["Tauri Native Surface Host (CALayer / D3D11 Child)"]
    NP -->|"GPU Blit"| SHM -->|"Zero-Copy Lookup"| HOST
  end

  subgraph RemotePath["远程硬件编码通道 (Web / LAN HTTP / Mobile / Relay v2)"]
    ENC["GPU Downscale + VideoToolbox / MF H.264 (<=1080p60)"]
    TCP["127.0.0.1 TCP (GSUF Binary + JSON)"]
    SRV["UnityLiveStreamService + WsHub (WS Binary)"]
    RLY["Relay Binary Tunnel v2 (GSRB + GOP Backpressure)"]
    WC["WebCodecs VideoDecoder (Canvas)"]
    MSE["Annex-B -> fMP4 + MSE (Video, Plain-HTTP LAN)"]
    JPG["Binary JPEG -> createImageBitmap"]
    NP -->|"Zero-Readback GPU Encode"| ENC --> TCP
    FB -->|"Binary JPEG"| TCP
    TCP --> SRV
    SRV -->|"Direct Binary WS"| WC
    SRV -->|"Direct Binary WS (HTTP LAN)"| MSE
    SRV -->|"GSRB Binary"| RLY --> WC
    SRV -. fallback .-> JPG
  end

  INPUT["Frontend Input Layer (Mouse / Wheel / Key)"] -->|"WS JSON"| SRV -->|"TCP JSON"| Unity
```

### 4.1 分辨率与帧率分级策略（架构默认决断）

为同时兼顾本机 Retina 120Hz 与远程 1080p60 码率约束，协议与原生 C ABI 将**本地表面尺寸**与**远程推流规格**解耦：
- **协议上限升级（`packages/protocol/src/unity-live-preview.ts`）**：
  - `width` 上限放开至 `3840`，`height` 上限放开至 `2160`，`fps` 上限放开至 `120`；
  - `UnityLiveStartBodySchema` 新增可选 `streamWidth`（默认 `1920`）、`streamHeight`（默认 `1080`）、`streamFps`（默认 `60`）、`bitrateKbps`（默认 `4500`，范围 `500..25000`）；原有 `width/height/fps` 字段继续兼容旧调用方。
- **按通道独立规格**：
  1. **`native_surface`**：按 Unity 当前视口 / Standalone 渲染尺寸（最高 4K Retina）跟随显示器刷新率（60/120Hz）直接写入共享显存；Standalone Player 在用户切换视口预设（`desktop`/`tablet`/`mobile`）或显式 `set_resolution` 时调整渲染尺寸，常规窗口微调由原生层 GPU 保持比例缩放（避免频繁 `Screen.SetResolution` 闪屏）。
  2. **`hw_h264` / `native_and_h264`**：当本机与远程同时观看（`native_and_h264`）时，原生插件在 GPU 内部对共享纹理执行一次零回读 **GPU 缩放（Metal Blit/MPS 或 D3D11 VideoProcessor）+ 帧步调门控**，以 `streamWidth × streamHeight @ streamFps`（默认 `1920×1080 @ 60fps`）送入硬件编码器，本地共享显存保持完整原画质 60/120Hz。
  3. **`mjpeg_binary` 兜底安全上限**：触发 CPU `EncodeArrayToJPG` 降级时，服务端与桥接自动钳制采集上限为 **`1280×720 @ 24fps`**，防止高分辨率 CPU JPEG 编码卡死 Unity 主线程。

### 4.2 订阅者粒度模式仲裁（架构默认决断）

- **`{ type: "set_transport", transport }` 为单连接偏好（Per-Subscriber）**：每个 WS 客户端独立维护 `{ clientKind: "desktop_local" | "remote_web", preferredTransport: "auto" | "native_surface" | "hw_h264" | "mjpeg_binary", supportsWebCodecs: boolean, supportsMseH264: boolean, binaryFrames: boolean }`，某个客户端手动切模式不会破坏其他观众。
- **服务端统一计算会话级 `captureMode` 与连接级 `effectiveTransport`**：
  - `UnityLiveCaptureModeSchema = z.enum(["off", "native_surface", "hw_h264", "mjpeg_binary", "native_and_h264", "native_and_mjpeg"])`；
  - **过滤广播**：仅向 `effectiveTransport` 为 `hw_h264` 或 `mjpeg_binary` 的 socket 发送二进制视频帧；`effectiveTransport === "native_surface"` 的本机桌面端 socket **接收 0 字节视频帧**（只收 JSON 状态与 Console）。
  - **单远程编码器原则**：由于安全上下文走 WebCodecs、纯 HTTP 局域网走 MSE/fMP4，几乎所有现代浏览器均具备 H.264 硬解能力；仅当存在既不支持 WebCodecs 也不支持 MSE 的老旧客户端，或 Unity 侧 `hwEncoderAvailable = false` 时，远程流才退回 `mjpeg_binary`。
  - 服务端在连接状态变更时向对应 socket 单播 `{ type: "subscriber_state", effectiveTransport, captureMode }`，同时在 `UnityLiveStatus` 中暴露会话级 `captureMode`、`transport`（向后兼容摘要字段）、`nativeSurface`、`nativePluginLoaded`、`hwEncoderAvailable`、`hwEncoderName` 与 `graphicsApi`。

---

## 5. 详细模块设计

### 5.1 协议扩展（`packages/protocol/src/unity-live-preview.ts` & `relay.ts`）

1. **`GSUF` 二进制帧头（16 字节大端，与 v2.0 保持 wire-compatible）**：
   - `[0..3]` Magic `0x47535546` (`"GSUF"`)；`[4]` Version `1`；`[5]` CodecId（`1 = JPEG`，`2 = H264_ANNEX_B`）；`[6..7]` Width；`[8..9]` Height；`[10..11]` Flags（`bit0 = keyframe`，`bit1 = sps_pps_prepended`）；`[12..15]` PayloadLen。
   - **H.264 关键帧硬契约**：凡 `flags & 1` 的 IDR 帧必须在 IDR NAL 之前拼接 Annex-B 起始码（`00 00 00 01`）格式的 **SPS + PPS**，保证 WebCodecs 与 MSE/fMP4 无需带外配置即可从任意 IDR 冷启和重连恢复。
2. **`UnityLiveStatusSchema` 与控制消息扩展**：
   - `UnityNativeSurfaceInfoSchema`：`kind ("macos_iosurface" | "windows_dxgi_named")`, `surfaceId: number | null`, `secondarySurfaceId?: number | null`, `activeSlot?: 0 | 1`, `sharedName: string | null`, `width`, `height`, `pixelFormat ("bgra8" | "rgba8")`, `flippedY: boolean`, `generation: number`, `pid: number`。
   - 新增服务端 → 客户端 WS 事件：`{ type: "subscriber_state", effectiveTransport, captureMode }`；
   - 新增客户端 → 服务端 WS 指令：`subscribe` 扩展 `clientKind / preferredTransport / supportsWebCodecs / supportsMseH264 / binaryFrames`；新增 `{ type: "set_transport", transport }`、`{ type: "request_keyframe" }`。

### 5.2 Unity 原生桥接插件（`native/unity-bridge/`）与无感后台 Standalone Player

- **目录与编译**：
  - `native/unity-bridge/include/`：`gs_unity_bridge.h` + 精简 ABI 头文件（`IUnityInterface.h`, `IUnityGraphics.h`, `IUnityGraphicsMetal.h`, `IUnityGraphicsD3D11.h`，不依赖本机 Unity 安装目录）。
  - `native/unity-bridge/common/packet_ring.hpp`：8 MB 有界 SPSC 环缓冲（超限时丢非关键帧，保留最新关键帧）。
  - `native/unity-bridge/macos/gs_unity_bridge_macos.mm`（`clang++ -std=c++17 -ObjC++ -fobjc-arc`，Universal arm64+x64 `.bundle`）。
  - `native/unity-bridge/windows/gs_unity_bridge_win.cpp`（MSVC `cl.exe`，x64 `.dll`）。
- **统一 C ABI（`extern "C"`）**：
  - `UnityRenderingEvent gs_bridge_get_render_event_func()`（通过 `GL.IssuePluginEvent` 在 Unity 渲染线程执行）
  - `int gs_bridge_get_capabilities(GsBridgeCapabilities* out)`
  - `int gs_bridge_configure(const GsBridgeConfig* cfg)`（含 `captureMode`、`surfaceWidth/Height`、`streamWidth/Height/Fps`、`bitrateKbps`、`projectId`）
  - `void gs_bridge_submit_texture(void* nativeTexPtr, int width, int height, int isFlippedY)`
  - `int gs_bridge_get_surface_info(GsSurfaceInfo* out)`
  - `int gs_bridge_poll_packet(uint8_t* dst, int dstCap, GsPacketMeta* outMeta)`
  - `void gs_bridge_request_keyframe()`
  - `void gs_bridge_configure_background_window(int hideFromTaskbarOrDock)`（Standalone Player 后台无感窗口初始化与防 App Nap）
  - `void gs_bridge_shutdown()`
- **macOS Metal + IOSurface + VideoToolbox**：
  - 双缓冲 `IOSurfaceRef`（`kCVPixelFormatType_32BGRA`, `kIOSurfaceIsGlobal = true`）包装为 `id<MTLTexture>`，渲染线程 Blit Unity 源纹理并统一 Y 轴方向，递增 `activeSlot` / `generation`；
  - `hw_h264` / `native_and_h264`：当 `streamWidth/Height` 与源尺寸不同时在 Metal 内做一次 GPU 缩放到独立编码纹理，用 `CVPixelBufferCreateWithIOSurface` 零回读喂入 `VTCompressionSessionEncodeFrame`（`RealTime = true`, `AllowFrameReordering = false`, GOP = `2 * streamFps`），回调将 AVCC 转为 Annex-B 并对 IDR 前置 SPS+PPS 推入环缓冲。
- **Windows D3D11 + DXGI Named Handle + Media Foundation**：
  - 共享纹理（`DXGI_FORMAT_B8G8R8A8_UNORM`, `D3D11_RESOURCE_MISC_SHARED_NTHANDLE`），通过 `IDXGIResource1::CreateSharedHandle(..., L"Local\\GameStudioUnitySurface_<projectId>_<gen>", &handle)` 导出给同会话 Tauri 进程；
  - `hw_h264` / `native_and_h264`：`MFTEnumEx(MFT_CATEGORY_VIDEO_ENCODER, MFT_ENUM_FLAG_HARDWARE | MFT_ENUM_FLAG_SORTANDFILTER, ..., MFVideoFormat_H264)` + `IMFDXGIDeviceManager` + `CLSID_VideoProcessorMFT`（在 GPU 内一步完成缩放 + BGRA→NV12），开启 `CODECAPI_AVLowLatencyMode = TRUE`、`B-frame = 0`，Annex-B 写入环缓冲；无硬件 MFT 时回报 `hwEncoderAvailable = false` 自动降级。
- **无感后台 Standalone Player（用户已选定 A3）**：
  - **macOS**：`StandaloneBuilder.cs` 构建完成后自动给 `GameStudioPreviewPlayer.app/Contents/Info.plist` 注入 `LSUIElement = true`（不进 Dock、不切应用菜单栏）；运行时原生插件调用 `NSProcessInfo beginActivityWithOptions:(NSActivityUserInitiatedAllowingIdleSystemSleep | NSActivityLatencyCritical)` 彻底关闭 App Nap，并将 Player 主 `NSWindow` 置为 `alphaValue = 0.0` + `ignoresMouseEvents = YES` + `orderOut:/离屏非激活态`；
  - **Windows**：原生插件查找当前进程 Unity 主 `HWND`，修改扩展样式为 `WS_EX_TOOLWINDOW | WS_EX_NOACTIVATE`（隐藏任务栏图标、不抢焦点）并移至离屏坐标，配合 `SetThreadExecutionState(ES_CONTINUOUS)` 与 `Application.runInBackground = true`；
  - **隐藏窗口防节流保障**：在 `GameStudioLiveBridge.cs` 中强制 `Application.runInBackground = true`、`QualitySettings.vSyncCount = 0`；同时监控连续采集间隔——若在隐藏窗口下 `ScreenCapture.CaptureScreenshotIntoRenderTexture` 发生系统级 Backbuffer 节流（连续 >500ms 帧率低于预期 50%），自动切换到 **Offscreen RenderTexture 捕获模式**（遍历激活 `Camera.allCameras` 按 `depth` 渲染至离屏 `RenderTexture`，并挂载 Screen-Space UI Canvas 兼容层），且本机 Apple Silicon macOS 15.5 上必须跑真实 Standalone 实机验证确认 60 FPS 不节流。
- **零污染部署与按需截图**：
  - `bridge-generator.ts` 按 `manifest.json` SHA-256 增量拷贝原生库与 `.meta` 至 `Assets/GameStudioPreviewBridge/Plugins/{macOS|x86_64}/`，并确保整个目录处于 `.git/info/exclude`；
  - 收到 `request_snapshot` 时，无论当前处于 `native_surface` 还是 `hw_h264`，C# 均触发一帧按需 JPEG 回传以支持 HTTP / Worker MCP 截帧。

### 5.3 Tauri 桌面端原生渲染宿主页（`apps/desktop/src-tauri/`）

- **构建集成**：`Cargo.toml` 新增构建依赖 `cc = "1"`；`build.rs` 按 `CARGO_CFG_TARGET_OS` 编译 `native/macos_surface_host.mm` 或 `native/windows_surface_host.cpp` 为静态库并链接系统图形框架；Rust 侧新增 `src/unity_native_surface.rs`（含完整纯 Rust 坐标/状态机单测，保证无 GUI CI 下 `cargo test --lib` 稳定全绿）。
- **macOS（`macos_surface_host.mm`）**：主 `NSWindow.contentView` 添加 `GSUnitySurfaceView : NSView`（`hitTest:` 恒返回 `nil` 事件穿透；`wantsLayer = YES`），经 `CVDisplayLink` 同步屏幕刷新率调用 `IOSurfaceLookup(activeSurfaceId)` 更新 `layer.contents`（`CATransaction` 禁用隐式动画），CSS 坐标自动转换到 AppKit 底左坐标系并兼容 `titleBarStyle: "Overlay"`。
- **Windows（`windows_surface_host.cpp`）**：在主 `HWND` 上创建 `WS_CHILD | WS_CLIPSIBLINGS` + `WS_EX_TRANSPARENT | WS_EX_NOACTIVATE` 子 `HWND`（`WM_NCHITTEST` 返回 `HTTRANSPARENT`），D3D11 渲染线程通过 `OpenSharedResourceByName` 打开命名共享纹理并 `CopyResource` 到 `DXGI_SWAP_EFFECT_FLIP_DISCARD` SwapChain 以显示刷新率呈现；坐标按物理像素 `(x * dpr, y * dpr, w * dpr, h * dpr)` 同步。
- **Tauri IPC 命令**：`unity_native_surface_capabilities`、`unity_native_surface_attach`、`unity_native_surface_update_rect`、`unity_native_surface_detach`；并在主窗口关闭/隐藏托盘/最小化/退出时自动 `detach()`。

### 5.4 服务端二进制转发与 Relay Binary Tunnel v2（用户已选定 A2）

- **Control Plane（`apps/server/src/plugins/unity-preview/`）**：
  - `live-stream-service.ts` 保留 `GSUF` 原始 `Buffer`（零 Base64/JSON），维护 `lastKeyframePacket: Buffer | null`，新远程订阅者加入立即补发并请求新 IDR；
  - 对慢客户端按 `ws.bufferedAmount > 2 MiB` 执行 **GOP 感知丢帧**（丢弃非关键帧，保留关键帧并标记待下次 IDR 恢复）；
  - `plugin.ts` 对 `binaryFrames !== false` 客户端直接 `ws.send(buf, { binary: true })`，保留对旧 JSON 订阅者的兼容路径。
- **Relay Binary Tunnel v2（`packages/protocol/src/relay.ts` + `apps/server/src/relay/relay-tunnel-client.ts` + `apps/relay/src/relay-server.ts`）**：
  - **向后兼容能力协商**：`node.register` 新增可选 `capabilities?: { binaryWsFrames?: boolean }`（保持兼容旧版 `protocolVersion: 1`），新版 Relay 在 `node.registered` 回传 `negotiatedCapabilities: { binaryWsFrames: true }`；旧 Relay 或旧 Node 自动平滑运行在 v1 Base64 模式，绝不报错断连。
  - **`GSRB` 二进制隧道帧格式**（走同一条 WSS 隧道的原生 WebSocket Binary Frame，与 JSON Text Frame 正交共存）：
    - `[0..3]` Magic `0x47535242` (`"GSRB"`)；`[4]` Version `1`；`[5]` Kind（`1 = ws_binary_forward`）；`[6..7]` `connIdLen` (uint16 BE)；`[8..8+connIdLen]` UTF-8 `connId`；余下字节为原始二进制负载（如 `GSUF` 视频帧）。
  - **零校验零拷贝 + 隧道优先级保护**：Relay 收到 `GSRB` 二进制帧时跳过 `JSON.parse` 与 Zod 全量校验，直接解析 8 字节头找到目标 `clientWs` 并零拷贝转发；当 `tunnelWs.bufferedAmount` 或 `clientWs.bufferedAmount > 2 MiB` 且负载为 `GSUF` 非关键帧（`flags & 1 === 0`）时立即丢弃，确保视频流永不阻塞 HTTP API 代理与 60s Relay 心跳。

### 5.5 前端三引擎解码器与原生表面同步（用户已选定 A1）

- **`apps/web/src/lib/plugins/builtin/unity-live-decoder.ts`**：
  - `parseGsufBinaryFrame(buf: ArrayBuffer)` + `parseAvcCodecFromAnnexB(nalBytes: Uint8Array)`（从 SPS NAL 提取 `avc1.PPCCLL`）；
  - **引擎 1：`UnityWebCodecsDecoder`**（`<canvas>`）：安全上下文下优先启用，`VideoDecoder` 硬解 + 单槽 `pendingFrame: VideoFrame` rAF 绘制防堆积；
  - **引擎 2：`UnityMseH264Decoder`**（`<video>`，用于纯 HTTP 局域网等无 `VideoDecoder` 环境）：轻量自研浏览器端 **Annex-B → fMP4（`ftyp` + `moov` + `moof`/`mdat`）封装器**（按首帧 SPS/PPS 生成初始化段，随后每帧/每片段封装 media segment 喂入 `MediaSource` `SourceBuffer`，配合定时追帧 `buffered.end(0) - currentTime > 0.25s` 自动快进至实时前沿并清理历史缓冲区防内存增长）；
  - **引擎 3：`UnityBinaryJpegDecoder`**（`<canvas>`）：`createImageBitmap` + 单槽丢弃队列兜底。
- **`apps/web/src/lib/plugins/builtin/useUnityNativeSurface.ts`**：
  - 判定 `isTauriRuntime() && isLocalDesktopServerConnection()` 且 `unity_native_surface_capabilities().supported`；
  - `ResizeObserver` + `scroll` + `window.resize`（rAF 节流）同步预览容器坐标；
  - `MutationObserver` + `visibilitychange` 监听全局覆盖层（`[role="dialog"], [role="alertdialog"], [role="listbox"], [role="menu"], [data-gs-overlay="true"]`），弹窗/下拉菜单打开瞬间调用 `unity_native_surface_update_rect({ visible: false })`，关闭后瞬间恢复。
- **`UnityLiveStreamStage.tsx`**：
  - 头部新增 `StudioSelect` 传输模式切换（`自动择优` / `本地原生 (0延迟)` / `硬件编码 H.264` / `兼容 JPEG`），禁用原生 `<select>`；
  - 根据 `effectiveTransport` 与解码引擎动态渲染：透明 DOM 输入槽（本机原生）/ `<canvas>`（WebCodecs / Binary JPEG）/ `<video>`（纯 HTTP 局域网 MSE H.264，配透明输入覆盖层统一捕获键鼠事件）。

### 5.6 构建与 CI 流水线

- 新增 `scripts/build-unity-native-bridge.mjs`：macOS 用 `clang++` 编译 `.bundle`（支持 `--arch arm64|x64|universal`），Windows 用 MSVC `cl.exe` 编译 `.dll`，输出至 `apps/server/dist/native-plugins/unity-bridge/{macos|windows}/` 并生成 `manifest.json`（SHA-256）。
- 更新 `scripts/stage-desktop-server.mjs`：自动打包 `apps/server/dist/native-plugins/` 进 `server-runtime`。
- 更新 `.github/workflows/release.yml`：在 `build-desktop-macos` 与 `build-desktop-windows` 中，于 `stage-desktop-server.mjs` 前运行 `node scripts/build-unity-native-bridge.mjs`，并同步执行 `cargo test --manifest-path src-tauri/Cargo.toml --lib`。

---

## 6. 验收与测试策略

1. **协议 / Relay v2 / 服务端测试（Vitest）**：`GSRB` 二进制帧编解码、Relay v1/v2 双向兼容握手、GOP 拥塞丢帧（验证 HTTP/心跳不被阻塞）、Binary WS `GSUF` 零拷贝传输、按订阅者多观众模式仲裁（`native_and_h264` 过滤广播）、新观众 IDR 补发、非 JPEG 模式 `request_snapshot` 截图与 MCP 工具全通过。
2. **前端测试（Vitest + jsdom）**：`GSUF` 解析、SPS `avc1.*` 提取、Mock `VideoDecoder` 单槽防堆积、**Annex-B → fMP4 muxer（校验合法 `ftyp`/`moov`/`moof`/`mdat` box 结构）与 Mock `MediaSource` 追帧**、`createImageBitmap` 兜底、`useUnityNativeSurface` 几何同步与弹窗自动隐藏守卫。
3. **桌面端 Rust 测试（`cargo test --lib`）**：macOS/Windows 坐标变换、DPI 缩放、状态机幂等性与退场清理（双平台无 GUI CI 必过）。
4. **本机 Apple Silicon macOS 15.5 实机闭环验证**：编译 `GameStudioUnityBridge.bundle` + 运行原生探针验证跨进程 `IOSurfaceLookup` 与 `VideoToolbox` Annex-B SPS/PPS/IDR 输出 + 编译本地 `GameStudio.app` 实机联调 `3DBubbleShoter` / `ForestJam`（验证 `LSUIElement` 无 Dock 图标隐藏窗口下 60 FPS 不节流、原生零拷贝显示、以及远程 WebCodecs 与纯 HTTP MSE 播放）。
5. **Windows CI 编译与单测验证**：通过 GitHub Actions `windows-latest` 验证 `GameStudioUnityBridge.dll`（MSVC）+ Tauri `windows_surface_host.cpp` + `cargo test --lib` + NSIS 打包全绿。

---

## 7. 留给实现者自行决断的工程细节（Left to Builder）

- 原生 C++ 环缓冲具体容量（建议 4~8 MB）与超限丢帧策略细节；
- H.264 默认码率随分辨率的映射阶梯（如 720p ~3.5 Mbps、1080p ~6 Mbps）；
- `CATransaction` / D3D11 SwapChain 设备丢失（`DXGI_ERROR_DEVICE_REMOVED`）的自动重建重试退避；
- fMP4 muxer 的内部 timescale（如 90000Hz）与 `SourceBuffer` 清理窗口阈值、以及测试 mock 辅助工具实现。
