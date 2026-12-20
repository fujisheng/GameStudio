# Unity Dual-Transport Native Surface & Hardware H.264 Live Preview Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Upgrade `gs.unity-game-preview` (and Relay Tunnel) across macOS and Windows so local `GameStudio.app` desktop previews render zero-copy shared GPU surfaces (60/120 FPS Retina via `IOSurface` / `DXGI Named NT Handle`) while remote/LAN/mobile/Relay viewers receive GPU hardware-encoded H.264 over binary WebSockets + Relay Binary Tunnel v2 (decoded via WebCodecs or plain-HTTP LAN Annex-B→fMP4 MSE), with hidden background Standalone Player execution and automatic fallback to binary JPEG.

**Architecture:** A minimal cross-platform Unity native plugin (`native/unity-bridge/`, compiled without Unity Editor installed via vendored minimal ABI headers) publishes shared GPU textures and encodes H.264 Annex-B (VideoToolbox / Media Foundation) with zero CPU readback. Tauri 2.4 (`apps/desktop/src-tauri/`) hosts hit-test-transparent native render surfaces (`CALayer`/`IOSurface` on macOS, `D3D11 Flip-Model`/`OpenSharedResourceByName` on Windows) synced to the preview DOM slot with automatic modal/route hide guards. Control plane (`WsHub` + `UnityLiveStreamService`) and `apps/relay` forward raw `GSUF` binary frames via zero-Base64 `GSRB` Relay Binary Tunnel v2 with per-subscriber mode arbitration and GOP-aware backpressure dropping.

**Tech Stack:** TypeScript (ESM, Zod, Fastify 5, `ws`, Vitest, React 19, Vite 7), C++17 / Objective-C++ (Metal, IOSurface, CoreVideo, VideoToolbox, D3D11, DXGI, Media Foundation), Rust / Tauri 2.4 (`cc` crate), WebCodecs (`VideoDecoder`), MSE (`MediaSource` + custom fMP4 muxer), GitHub Actions (`macos-15`, `macos-15-intel`, `windows-latest`).

**Spec:** [docs/superpowers/specs/2026-12-20-unity-native-surface-and-hw-h264-design.md](../../specs/2026-12-20-unity-native-surface-and-hw-h264-design.md)

## Global Constraints

- **External Disk Isolation:** All builds, tests, Cargo target caches, and temp files MUST stay on `/Volumes/FData` (`TMPDIR=/Volumes/FData/MacStorage/Temporary/gamestudio`, `CARGO_HOME=/Volumes/FData/MacStorage/Toolchains/cargo`, `RUSTUP_HOME=/Volumes/FData/MacStorage/Toolchains/rustup`, `CARGO_TARGET_DIR=/Volumes/FData/MacStorage/Caches/gamestudio-tauri-target`).
- **Zero Git Pollution in Target Unity Projects:** Never edit target project `Packages/manifest.json`; all injected `.cs`, `.bundle`, `.dll`, and `.meta` files live strictly under `Assets/GameStudioPreviewBridge/` and are excluded via `.git/info/exclude`.
- **Headless CI Native Compilation:** `native/unity-bridge/` MUST compile on `macos-15`, `macos-15-intel`, and `windows-latest` with ZERO Unity Editor installation (minimal Unity PluginAPI headers vendored in `native/unity-bridge/include/`).
- **Backward Compatibility:** Relay v2 capability negotiation (`capabilities.binaryWsFrames`) MUST keep `protocolVersion: 1` compatible with un-upgraded v1 Relay servers and v1 Studio nodes. Legacy JSON WS subscribers, `gs-unity-preview` Worker MCP (strictly forbidden for `coordinator`/`global_coordinator`), WebGL Sandbox mode, and `windowsHide: true` static guards MUST remain 100% green.
- **UI & Theme Constraints (`CONSTRAINTS.md`):** Zero native `<select>` elements (use `StudioSelect`), no new global top bar, full `--gs-*` Light/Dark token compatibility, and zero native overlay Z-order bleed over modals/dropdowns/menus/tabs.
- **Deferred Scope:** Remote audio streaming, Linux DMA-BUF, and Unity D3D12/Vulkan native sharing are out of scope (clean fallback to `mjpeg_binary`).

## Review Focus

1. **Mid-stream remote viewer join & decoder reset (black screen risk):** A remote WebCodecs or MSE client joins an already-streaming `hw_h264` session mid-GOP (after an IDR) or reconnects after a transient drop -> server MUST immediately replay cached SPS+PPS+IDR (`lastKeyframePacket`) AND send `request_keyframe` to Unity, while decoders ignore leading non-keyframes until a valid SPS+PPS+IDR arrives. (Pinned in Tasks 3 & 6)
2. **Slow Relay/LAN link causing head-of-line blocking on HTTP/heartbeats:** Video throughput exceeds link bandwidth (`bufferedAmount > 2 MiB`) -> Relay v2 and `UnityLiveStreamService` MUST drop non-keyframe `GSUF` video packets (never dropping JSON control/HTTP/ping packets) and wait for the next IDR. (Pinned in Tasks 2 & 3)
3. **Plain-HTTP LAN browser (`window.VideoDecoder === undefined`) concurrent with local desktop `native_surface`:** Local desktop must stay on `native_surface` receiving 0 video WS bytes while plain-HTTP LAN browser receives `hw_h264` binary frames and decodes via Annex-B→fMP4 MSE `<video>` without crashing or downgrading the session to CPU JPEG. (Pinned in Tasks 3, 6 & 7)
4. **Native overlay Z-order bleed on modal/popover/route switch or window hide-to-tray:** Opening `StudioSelect`, Settings, a dialog, or switching away from Preview / hiding main window to tray -> native `NSView` / child `HWND` MUST hide or detach immediately so interactive UI is never covered and no orphan GPU handles leak. (Pinned in Tasks 5 & 7)
5. **Screenshot / Worker MCP in non-JPEG modes & hidden Standalone Player stall:** Calling `POST .../live/screenshot` or `unity_preview_screenshot` MCP while running in `native_surface` or `hw_h264` (0 JPEG frames cached) -> server sends `request_snapshot` and resolves with a fresh JPEG within 3s (or explicit timeout error); hidden `LSUIElement` / `WS_EX_TOOLWINDOW` Standalone Player monitors frame interval and auto-switches to offscreen Camera RenderTexture capture if swapchain backbuffer stalls. (Pinned in Tasks 3 & 4)

---

## File Map

| Subsystem | Files Created | Files Modified |
| :--- | :--- | :--- |
| Protocol (Task 1) | `packages/protocol/tests/unity-live-and-relay-v2.test.ts` | `packages/protocol/src/unity-live-preview.ts`, `packages/protocol/src/relay.ts`, `packages/protocol/src/index.ts` |
| Relay v2 (Task 2) | `apps/relay/tests/relay-binary-tunnel-v2.test.ts` | `apps/server/src/relay/relay-tunnel-client.ts`, `apps/relay/src/relay-server.ts` |
| Server Live Transport (Task 3) | `apps/server/tests/unity-live-v3-transport.test.ts` | `apps/server/src/plugins/unity-preview/live-stream-service.ts`, `apps/server/src/plugins/unity-preview/plugin.ts` |
| Unity Native Bridge & Build (Task 4) | `native/unity-bridge/include/{gs_unity_bridge.h,IUnityInterface.h,IUnityGraphics.h,IUnityGraphicsMetal.h,IUnityGraphicsD3D11.h}`, `native/unity-bridge/common/packet_ring.hpp`, `native/unity-bridge/macos/gs_unity_bridge_macos.mm`, `native/unity-bridge/windows/gs_unity_bridge_win.cpp`, `scripts/build-unity-native-bridge.mjs`, `apps/server/tests/unity-native-bridge-deploy.test.ts` | `apps/server/src/plugins/unity-preview/bridge-generator.ts`, `scripts/stage-desktop-server.mjs`, `.github/workflows/release.yml` |
| Tauri Native Surface Host (Task 5) | `apps/desktop/src-tauri/src/unity_native_surface.rs`, `apps/desktop/src-tauri/native/macos_surface_host.mm`, `apps/desktop/src-tauri/native/windows_surface_host.cpp` | `apps/desktop/src-tauri/Cargo.toml`, `apps/desktop/src-tauri/build.rs`, `apps/desktop/src-tauri/src/lib.rs` |
| Web Tri-Engine Decoders (Task 6) | `apps/web/src/lib/plugins/builtin/unity-live-fmp4-muxer.ts`, `apps/web/src/lib/plugins/builtin/unity-live-decoder.ts`, `apps/web/tests/unity-live-decoder.test.ts` | — |
| Web Native Surface & Stage UI (Task 7) | `apps/web/src/lib/plugins/builtin/useUnityNativeSurface.ts` | `apps/web/src/lib/runtime.ts`, `apps/web/src/lib/plugins/builtin/UnityLiveStreamStage.tsx`, `apps/web/tests/unity-live-preview-ui.test.tsx`, `docs/tech/plugin-platform-and-game-preview-architecture.md` |

---

### Task 1: Protocol v3.1 (Unity Dual-Transport Schemas) & Relay Binary Tunnel v2 Frame Codec

**Files:**
- Modify: `packages/protocol/src/unity-live-preview.ts`
- Modify: `packages/protocol/src/relay.ts`
- Modify: `packages/protocol/src/index.ts`
- Test: `packages/protocol/tests/unity-live-and-relay-v2.test.ts`

**Interfaces:**
- Produces (`@gamestudio/protocol`):
  - `UNITY_LIVE_FRAME_FLAG_KEYFRAME = 1`, `UNITY_LIVE_FRAME_FLAG_SPS_PPS = 2`
  - `UnityLiveTransportSchema` (`"auto" | "native_surface" | "hw_h264" | "mjpeg_binary"`)
  - `UnityLiveCaptureModeSchema` (`"off" | "native_surface" | "hw_h264" | "mjpeg_binary" | "native_and_h264" | "native_and_mjpeg"`)
  - `UnityNativeSurfaceInfoSchema` (`kind: "macos_iosurface" | "windows_dxgi_named"`, `surfaceId`, `secondarySurfaceId?`, `activeSlot?`, `sharedName`, `width`, `height`, `pixelFormat`, `flippedY`, `generation`, `pid`)
  - Extended `UnityLiveStatusSchema` (bounds up to `3840x2160` & `120` fps + optional `transport`, `requestedTransport`, `captureMode`, `nativePluginLoaded`, `hwEncoderAvailable`, `hwEncoderName`, `graphicsApi`, `nativeSurface`)
  - Extended `UnityLiveStartBodySchema` (bounds up to `3840x2160` & `120` fps + optional `transport`, `streamWidth`, `streamHeight`, `streamFps`, `bitrateKbps`)
  - Extended `UnityLiveClientWsMessageSchema` (`subscribe` adds `clientKind`, `preferredTransport`, `supportsWebCodecs`, `supportsMseH264`, `binaryFrames`; new variants `set_transport`, `request_keyframe`)
  - Extended `UnityLiveServerWsEventSchema` (new variant `subscriber_state` `{ effectiveTransport, captureMode }`)
  - `RELAY_BINARY_FRAME_MAGIC = 0x47535242` (`"GSRB"`), `RELAY_BINARY_KIND_WS_FORWARD = 1`
  - `encodeRelayBinaryFrame(connId: string, payload: Uint8Array, kind?: number): Uint8Array`
  - `decodeRelayBinaryFrame(raw: Uint8Array): { version: number; kind: number; connId: string; payload: Uint8Array } | null`
  - `isGsufNonKeyframePacket(payload: Uint8Array): boolean`
  - Extended `RelayTunnelRegisterMessageSchema` (`capabilities?: { binaryWsFrames?: boolean }`) and `RelayTunnelRegisteredMessageSchema` (`negotiatedCapabilities?: { binaryWsFrames?: boolean }`)

- [ ] **Step 1: Write the failing protocol unit test**

Create `packages/protocol/tests/unity-live-and-relay-v2.test.ts` testing:
1. `UnityLiveStartBodySchema.parse({ width: 3840, height: 2160, fps: 120, transport: "auto", streamWidth: 1920, streamHeight: 1080, streamFps: 60, bitrateKbps: 6000 })` succeeds while defaults remain valid when `{}` is passed.
2. `UnityLiveStatusSchema` accepts v2 payloads (without new optional fields) AND v3 payloads containing `captureMode: "native_and_h264"`, `nativeSurface: { kind: "macos_iosurface", surfaceId: 42, sharedName: null, width: 2560, height: 1440, pixelFormat: "bgra8", flippedY: true, generation: 3, pid: 999 }`.
3. `UnityLiveClientWsMessageSchema` validates `set_transport`, `request_keyframe`, and enriched `subscribe` (`clientKind: "desktop_local"`, `supportsWebCodecs: true`, `supportsMseH264: true`, `binaryFrames: true`), and `UnityLiveServerWsEventSchema` validates `subscriber_state`.
4. `encodeRelayBinaryFrame("conn-42", payload)` round-trips cleanly through `decodeRelayBinaryFrame`, rejects wrong magic/truncated frames with `null`, and `isGsufNonKeyframePacket` returns `true` for `GSUF` H.264 delta frames (`flags = 0`) and `false` for IDR keyframes (`flags = 1`) or non-`GSUF` payloads.
5. `RelayTunnelRegisterMessageSchema` and `RelayTunnelRegisteredMessageSchema` parse both legacy v1 payloads (without `capabilities`) and v2 payloads (`capabilities: { binaryWsFrames: true }`, `negotiatedCapabilities: { binaryWsFrames: true }`).

- [ ] **Step 2: Run test to verify it fails**

Run: `TMPDIR=/Volumes/FData/MacStorage/Temporary/gamestudio npx vitest run packages/protocol/tests/unity-live-and-relay-v2.test.ts`
Expected: FAIL (`encodeRelayBinaryFrame` / new schemas not exported).

- [ ] **Step 3: Implement protocol extensions in `packages/protocol/src/unity-live-preview.ts` and `packages/protocol/src/relay.ts`**

- Update `unity-live-preview.ts` with exact types/schemas/bounds listed in Interfaces (`width` 160..3840, `height` 120..2160, `fps` 1..120 on status, `5..120` on start/control, `bitrateKbps` 500..25000 default 4500).
- Update `relay.ts` with optional `capabilities` / `negotiatedCapabilities`, `encodeRelayBinaryFrame`, `decodeRelayBinaryFrame`, and `isGsufNonKeyframePacket` (using `DataView` / `Uint8Array` + `TextEncoder`/`TextDecoder` so `@gamestudio/protocol` stays browser + Node isomorphic with zero `node:buffer` dependency!).
- Confirm `packages/protocol/src/index.ts` re-exports all new symbols.

- [ ] **Step 4: Build `@gamestudio/protocol` and run tests**

Run: `TMPDIR=/Volumes/FData/MacStorage/Temporary/gamestudio npm run build -w @gamestudio/protocol && TMPDIR=/Volumes/FData/MacStorage/Temporary/gamestudio npx vitest run packages/protocol/tests/unity-live-and-relay-v2.test.ts`
Expected: PASS (all tests green, `tsc` build clean).

- [ ] **Step 5: Commit Task 1**

```bash
git add packages/protocol/src/unity-live-preview.ts packages/protocol/src/relay.ts packages/protocol/src/index.ts packages/protocol/tests/unity-live-and-relay-v2.test.ts
git commit -m "feat(protocol): add Unity dual-transport schemas and Relay GSRB binary tunnel v2 codec"
```

---

### Task 2: Relay Binary Tunnel v2 & GOP-Aware Backpressure Protection

**Files:**
- Modify: `apps/server/src/relay/relay-tunnel-client.ts`
- Modify: `apps/relay/src/relay-server.ts`
- Test: `apps/relay/tests/relay-binary-tunnel-v2.test.ts`

**Interfaces:**
- Consumes (`@gamestudio/protocol`): `encodeRelayBinaryFrame`, `decodeRelayBinaryFrame`, `isGsufNonKeyframePacket`, `RelayTunnelRegisterMessageSchema`, `RelayTunnelRegisteredMessageSchema`
- Produces:
  - `RelayTunnelClient`: sends `capabilities: { binaryWsFrames: true }` in `tunnel.register`, tracks `negotiatedBinaryWsFrames`, forwards local binary WS frames as raw `GSRB` binary frames when negotiated (falling back to v1 Base64 JSON when not negotiated), decodes inbound `GSRB` frames to `localWs.send(payload, { binary: true })`, drops `GSUF` non-keyframe frames when `tunnelWs.bufferedAmount > maxVideoBufferedBytes` (default `2 * 1024 * 1024`, injectable via constructor option for deterministic tests).
  - `RelayServer`: negotiates `binaryWsFrames: true` on `tunnel.registered`, routes inbound `GSRB` binary tunnel frames directly to `bridge.clientWs.send(payload)` without `JSON.parse`/Zod validation, forwards binary client WS messages back via `GSRB` when negotiated, drops `GSUF` non-keyframe frames when `clientWs.bufferedAmount > maxVideoBufferedBytes` (default `2 * 1024 * 1024`, injectable via options).

- [ ] **Step 1: Write failing Relay Binary Tunnel v2 integration tests**

Create `apps/relay/tests/relay-binary-tunnel-v2.test.ts` (spinning up a real `RelayServer` + real local WS/HTTP upstream + `RelayTunnelClient`) covering:
1. **v2 Binary round-trip**: `RelayTunnelClient` connects to `RelayServer`, negotiates `binaryWsFrames: true`, upstream sends a binary `GSUF` H.264 frame -> remote client receives exact identical binary `Buffer` (verify tunnel frame on wire was binary `GSRB`, zero Base64 JSON `ws.message` emitted for binary frames).
2. **v1 Backward compatibility**: When a v1 node registers without `capabilities`, `RelayServer` replies without `binaryWsFrames: true` and falls back cleanly to v1 Base64 JSON `ws.message` forwarding; when a v2 `RelayTunnelClient` connects to a mock v1 Relay that omits `negotiatedCapabilities`, client falls back cleanly to v1 Base64 JSON.
3. **GOP-aware backpressure (Review Focus #2)**: With `maxVideoBufferedBytes` set low (e.g. `128`), flood `GSUF` non-keyframe packets + a concurrent HTTP GET `/healthz` + `GSUF` IDR keyframe -> verify non-keyframes are dropped while BOTH the HTTP `/healthz` response (`200 OK`) and the IDR keyframe arrive cleanly without stalling or disconnecting heartbeat.

- [ ] **Step 2: Run test to verify it fails**

Run: `TMPDIR=/Volumes/FData/MacStorage/Temporary/gamestudio npx vitest run apps/relay/tests/relay-binary-tunnel-v2.test.ts`
Expected: FAIL (`negotiatedCapabilities` / binary `GSRB` handling not implemented).

- [ ] **Step 3: Implement Relay Binary Tunnel v2 in `apps/server/src/relay/relay-tunnel-client.ts` and `apps/relay/src/relay-server.ts`**

- In `relay-tunnel-client.ts`:
  - Send `capabilities: { binaryWsFrames: true }` in `tunnel.register`; set `this.binaryWsNegotiated = Boolean(msg.negotiatedCapabilities?.binaryWsFrames)` on `tunnel.registered` (reset to `false` on disconnect).
  - In `socket.on("message", (rawData, isBinary))`: when `isBinary`, call `decodeRelayBinaryFrame` and forward `payload` directly to `this.activeWs.get(frame.connId)` without touching JSON/Zod.
  - In `localWs.on("message", (raw, isBinary))`: when `isBinary && this.binaryWsNegotiated`, check `this.ws.bufferedAmount > maxVideoBufferedBytes && isGsufNonKeyframePacket(buf)` -> drop delta frame cleanly; else `this.ws.send(encodeRelayBinaryFrame(msg.connId, buf), { binary: true })`.
- In `relay-server.ts`:
  - Record `node.binaryWsNegotiated = Boolean(msg.capabilities?.binaryWsFrames)` and echo `negotiatedCapabilities: { binaryWsFrames: node.binaryWsNegotiated }` in `tunnel.registered`.
  - In tunnel socket `on("message", (raw, isBinary))`: when `isBinary`, fast-path decode `GSRB`, check `clientWs.bufferedAmount > maxVideoBufferedBytes && isGsufNonKeyframePacket(frame.payload)` -> drop delta frame; else `clientWs.send(frame.payload)`.
  - In client WS `on("message", (raw, isBinary))`: when `isBinary && node.binaryWsNegotiated`, send `GSRB` binary frame to tunnel socket.

- [ ] **Step 4: Run new & existing Relay tests**

Run: `TMPDIR=/Volumes/FData/MacStorage/Temporary/gamestudio npx vitest run apps/relay/tests/relay-binary-tunnel-v2.test.ts apps/relay/tests/relay-server.test.ts apps/server/tests/relay-integration.test.ts`
Expected: PASS (all v1 + v2 tests green).

- [ ] **Step 5: Commit Task 2**

```bash
git add apps/server/src/relay/relay-tunnel-client.ts apps/relay/src/relay-server.ts apps/relay/tests/relay-binary-tunnel-v2.test.ts
git commit -m "feat(relay): add GSRB binary tunnel v2 with backward-compatible negotiation and GOP backpressure"
```

---

### Task 3: Server Binary WS Broadcast, Multi-Subscriber Mode Arbitration & On-Demand Snapshots

**Files:**
- Modify: `apps/server/src/plugins/unity-preview/live-stream-service.ts`
- Modify: `apps/server/src/plugins/unity-preview/plugin.ts`
- Test: `apps/server/tests/unity-live-v3-transport.test.ts`

**Interfaces:**
- Consumes: Task 1 protocol types (`UnityLiveTransport`, `UnityLiveCaptureMode`, `UnityNativeSurfaceInfo`, `UNITY_LIVE_FRAME_FLAG_KEYFRAME`)
- Produces (`UnityLiveStreamService`):
  - `subscribeClient(projectId, listener, options?: { clientKind?: "desktop_local" | "remote_web"; preferredTransport?: UnityLiveTransport; supportsWebCodecs?: boolean; supportsMseH264?: boolean; binaryFrames?: boolean; onBinaryFrame?: (gsufPacket: Buffer) => void; getBufferedAmount?: () => number }): SubscriberHandle` (`{ unsubscribe: () => void; updatePreferences: (patch) => void; requestKeyframe: () => void }`)
  - `captureScreenshot(projectId, options?: { fileName?: string; timeoutMs?: number }): Promise<{ filePath; width; height; codec; ts; dataBase64 }>` (async! Reuses cached JPEG in `mjpeg_binary`, or sends `{ type: "request_snapshot", requestId }` to Unity bridge and awaits one-shot JPEG response within `timeoutMs` default 3000ms in `native_surface` / `hw_h264`)
  - Bridge JSON messages handled: `hello` (reads `nativePluginLoaded`, `nativeSurfaceCapable`, `hwEncoderAvailable`, `hwEncoderName`, `graphicsApi`), `surface_ready` (updates `sess.nativeSurface` and broadcasts `state`), `snapshot_result` (`{ requestId, width, height, dataBase64 }` resolving pending `captureScreenshot` promises).
  - Bridge JSON commands emitted: `set_stream_mode` (`{ mode, surfaceWidth, surfaceHeight, streamWidth, streamHeight, streamFps, bitrateKbps, quality }` — clamping `streamWidth <= 1280, streamHeight <= 720, streamFps <= 24` when `mode` uses `mjpeg_binary`!), `request_keyframe`, `request_snapshot`.

- [ ] **Step 1: Write failing tests for v3 transport arbitration, binary WS, keyframe replay & non-JPEG snapshots**

Create `apps/server/tests/unity-live-v3-transport.test.ts` covering:
1. **Local desktop only (`desktop_local` + `nativeSurfaceCapable: true`)**: bridge receives `set_stream_mode` `{ mode: "native_surface" }`, client receives `subscriber_state` `{ effectiveTransport: "native_surface", captureMode: "native_surface" }`, and receives **0** binary video frames when video packets are emitted; `surface_ready` updates `status.nativeSurface`.
2. **Simultaneous local desktop + remote WebCodecs / plain-HTTP MSE viewer (Review Focus #3)**: adding a `remote_web` subscriber (`supportsWebCodecs: false, supportsMseH264: true, binaryFrames: true`) switches Unity to `captureMode: "native_and_h264"`, sends `subscriber_state` `{ effectiveTransport: "hw_h264" }` to remote while keeping local desktop on `native_surface` (still 0 binary WS frames to local, raw `GSUF` binary `Buffer` to remote).
3. **Per-subscriber `set_transport`**: local desktop switches itself to `hw_h264` via `{ type: "set_transport", transport: "hw_h264" }` without changing remote subscriber; switching back to `auto` restores `native_surface`.
4. **Mid-stream join keyframe replay & GOP backpressure (Review Focus #1 & #2)**: after an IDR (`flags = 1`) and delta (`flags = 0`) arrive, a second remote binary WS client joins -> immediately receives the cached IDR binary `GSUF` packet AND Unity receives `{ type: "request_keyframe" }`; when a subscriber reports `bufferedAmount > 2 MiB`, delta frames are dropped while IDR keyframes still pass.
5. **On-demand `request_snapshot` in `native_surface` / `hw_h264` (Review Focus #5)**: with 0 JPEG frames cached, `POST .../live/screenshot` (and MCP `unity_preview_screenshot`) sends `{ type: "request_snapshot", requestId }` to Unity, receives `snapshot_result`, writes `.jpg` to disk, and returns `200` with `filePath` and dimensions.
6. **CPU JPEG safety cap**: when `hwEncoderAvailable: false`, remote subscriber receives `mjpeg_binary` and Unity's `set_stream_mode` clamps `streamWidth <= 1280`, `streamHeight <= 720`, `streamFps <= 24`.

- [ ] **Step 2: Run test to verify it fails**

Run: `TMPDIR=/Volumes/FData/MacStorage/Temporary/gamestudio npx vitest run apps/server/tests/unity-live-v3-transport.test.ts`
Expected: FAIL (new subscriber options, `set_stream_mode`, binary WS path, and async `request_snapshot` not implemented).

- [ ] **Step 3: Implement v3 transport engine in `live-stream-service.ts` and `plugin.ts`**

- Refactor `ProjectLiveSession` to store rich subscriber entries, `nativePluginLoaded`, `nativeSurfaceCapable`, `hwEncoderAvailable`, `hwEncoderName`, `graphicsApi`, `nativeSurface`, `captureMode`, `lastKeyframePacket: Buffer | null`, `pendingSnapshots: Map<string, { resolve; reject; timer }>`, and `streamWidth/streamHeight/streamFps/bitrateKbps`.
- Keep raw `GSUF` `Buffer` (`body`) in `handleBridgeVideoPacket` — forward directly to `sub.onBinaryFrame(body)` with GOP backpressure check (`sub.getBufferedAmount() > 2 * 1024 * 1024 && !(flags & 1)` -> drop); only base64-encode for legacy `binaryFrames === false` subscribers!
- Implement deterministic `computeCaptureAndSubscriberModes(sess)` + `recomputeStreamMode(sess)` emitting `set_stream_mode` to Unity (with 720p24 safety clamp for `mjpeg_binary` / `native_and_mjpeg`) and `subscriber_state` to each client.
- Update `plugin.ts` WS handler: parse `?projectId=&clientKind=&binaryFrames=&supportsWebCodecs=&supportsMseH264=&preferredTransport=` query params + `subscribe` / `set_transport` / `request_keyframe` messages; wire `onBinaryFrame: (buf) => ws.send(buf, { binary: true })` and `getBufferedAmount: () => ws.bufferedAmount`; update `POST .../live/screenshot` route to `await liveService.captureScreenshot(...)`.

- [ ] **Step 4: Run v3 + existing v2 Unity server tests**

Run: `TMPDIR=/Volumes/FData/MacStorage/Temporary/gamestudio npx vitest run apps/server/tests/unity-live-v3-transport.test.ts apps/server/tests/unity-live-preview-integration.test.ts apps/server/tests/unity-live-stream-service.test.ts apps/server/tests/windows-silent-spawn-and-acp.test.ts`
Expected: PASS (all existing v2 tests + all new v3 tests green).

- [ ] **Step 5: Commit Task 3**

```bash
git add apps/server/src/plugins/unity-preview/live-stream-service.ts apps/server/src/plugins/unity-preview/plugin.ts apps/server/tests/unity-live-v3-transport.test.ts
git commit -m "feat(unity-preview): add binary WS GSUF streaming, per-subscriber arbitration, and on-demand snapshots"
```

---

### Task 4: Cross-Platform Unity Native Bridge Plugin (macOS Metal/IOSurface/VideoToolbox + Windows D3D11/DXGI/Media Foundation), Build Pipeline & Hidden Standalone Bridge

**Files:**
- Create: `native/unity-bridge/include/IUnityInterface.h`
- Create: `native/unity-bridge/include/IUnityGraphics.h`
- Create: `native/unity-bridge/include/IUnityGraphicsMetal.h`
- Create: `native/unity-bridge/include/IUnityGraphicsD3D11.h`
- Create: `native/unity-bridge/include/gs_unity_bridge.h`
- Create: `native/unity-bridge/common/packet_ring.hpp`
- Create: `native/unity-bridge/macos/gs_unity_bridge_macos.mm`
- Create: `native/unity-bridge/windows/gs_unity_bridge_win.cpp`
- Create: `scripts/build-unity-native-bridge.mjs`
- Modify: `apps/server/src/plugins/unity-preview/bridge-generator.ts`
- Modify: `scripts/stage-desktop-server.mjs`
- Modify: `.github/workflows/release.yml`
- Test: `apps/server/tests/unity-native-bridge-deploy.test.ts`

**Interfaces:**
- Produces:
  - Native C ABI in `native/unity-bridge/include/gs_unity_bridge.h`:
    - `gs_bridge_get_render_event_func`, `gs_bridge_get_capabilities`, `gs_bridge_configure`, `gs_bridge_submit_texture`, `gs_bridge_get_surface_info`, `gs_bridge_poll_packet`, `gs_bridge_request_keyframe`, `gs_bridge_configure_background_window`, `gs_bridge_shutdown`, plus self-test entry `gs_bridge_macos_selftest_encode_frame` (macOS test hook verifying real `IOSurfaceLookup` + `VideoToolbox` Annex-B SPS/PPS/IDR output without needing Unity Editor running!).
  - Build script `scripts/build-unity-native-bridge.mjs`: CLI `--arch <arm64|x64|universal> --optional`, outputs `apps/server/dist/native-plugins/unity-bridge/{macos/GameStudioUnityBridge.bundle, windows/GameStudioUnityBridge.dll}` + `manifest.json` (`{ platform, arch, sha256, relativePath }`).
  - `ensureUnityLiveBridgeInstalled(unityProjectPath, workspaceRoot?, options?: { nativePluginsRoot? })`: deploys C# scripts + platform native binary & Unity `.meta` incrementally by SHA-256 into `Assets/GameStudioPreviewBridge/Plugins/{macOS|x86_64}/` while excluding `Assets/GameStudioPreviewBridge/` in `.git/info/exclude`.

- [ ] **Step 1: Write failing tests for native bridge deployment, `LSUIElement` plist patching, C# P/Invoke + stall fallback & macOS real native smoke test**

Create `apps/server/tests/unity-native-bridge-deploy.test.ts` verifying:
1. `ensureUnityLiveBridgeInstalled` copies mock macOS `.bundle` / Windows `.dll` + proper Unity plugin importer `.meta` files into `Assets/GameStudioPreviewBridge/Plugins/{macOS|x86_64}/`, skips redundant copies when SHA-256 matches, and writes `.git/info/exclude` so `git status --short` stays empty.
2. Generated `GameStudioStandaloneBuilder.cs` contains `LSUIElement` macOS `Info.plist` post-build patching so Standalone Player stays out of Dock.
3. Generated `GameStudioLiveBridge.cs` contains `[DllImport("GameStudioUnityBridge")]`, `DllNotFoundException` fallback, `set_stream_mode`, `request_keyframe`, `request_snapshot` -> `snapshot_result`, `surface_ready`, `Application.runInBackground = true`, and hidden-window stall detection switching to offscreen `Camera.allCameras` RenderTexture capture (Review Focus #5).
4. On `process.platform === "darwin"`: runs `scripts/build-unity-native-bridge.mjs` to compile real `GameStudioUnityBridge.bundle` and runs a tiny `clang++` native probe invoking `gs_bridge_macos_selftest_encode_frame` to prove **real macOS Metal `IOSurface` creation + `IOSurfaceLookup` + real `VideoToolbox` Annex-B H.264 output starting with `00 00 00 01` SPS (NAL 7), PPS (NAL 8), and IDR (NAL 5)**!

- [ ] **Step 2: Run test to verify it fails**

Run: `TMPDIR=/Volumes/FData/MacStorage/Temporary/gamestudio npx vitest run apps/server/tests/unity-native-bridge-deploy.test.ts`
Expected: FAIL (`scripts/build-unity-native-bridge.mjs` and native plugin deployment not implemented).

- [ ] **Step 3: Implement `native/unity-bridge/**` (macOS + Windows) and `scripts/build-unity-native-bridge.mjs`**

- Vendor minimal ABI headers (`IUnityInterface.h`, `IUnityGraphics.h`, `IUnityGraphicsMetal.h`, `IUnityGraphicsD3D11.h`) and define `gs_unity_bridge.h` + `packet_ring.hpp` (8 MB bounded SPSC ring dropping oldest delta on overflow while preserving keyframes).
- Implement `gs_unity_bridge_macos.mm`:
  - `UnityPluginLoad` registers `IUnityGraphics` & `IUnityGraphicsMetal` device hook.
  - Render-thread event creates double-buffered `IOSurfaceRef` (`kCVPixelFormatType_32BGRA`, `kIOSurfaceIsGlobal = true`), blits Unity `id<MTLTexture>` into active slot (with optional Metal shader/blit vertical flip + GPU downscale texture for `streamWidth × streamHeight` when `native_and_h264`), wraps encoded `IOSurface` via `CVPixelBufferCreateWithIOSurface` into `VTCompressionSession` (`kCMVideoCodecType_H264`, `RealTime = true`, `AllowFrameReordering = false`, Annex-B conversion with SPS+PPS prepended on every IDR).
  - `gs_bridge_configure_background_window`: disables App Nap via `NSProcessInfo beginActivityWithOptions` and hides/cloaks Standalone `NSWindow` (`alphaValue = 0.0`, `ignoresMouseEvents = YES`, non-activating offscreen).
  - Export `gs_bridge_macos_selftest_encode_frame` creating a synthetic Metal/IOSurface BGRA frame, verifying `IOSurfaceLookup(id) != NULL`, encoding via `VTCompressionSession`, and outputting Annex-B bytes.
- Implement `gs_unity_bridge_win.cpp`:
  - `UnityPluginLoad` registers `IUnityGraphics` & `IUnityGraphicsD3D11` (`ID3D11Device` / `ID3D11DeviceContext`).
  - Render-thread event creates `D3D11_RESOURCE_MISC_SHARED_NTHANDLE` `DXGI_FORMAT_B8G8R8A8_UNORM` texture with `IDXGIResource1::CreateSharedHandle(nullptr, DXGI_SHARED_RESOURCE_READ, L"Local\\GameStudioUnitySurface_<projectId>_<gen>", &handle)`.
  - Hardware H.264 encoder: `MFTEnumEx` (`MFT_CATEGORY_VIDEO_ENCODER`, `MFT_ENUM_FLAG_HARDWARE`, `MFVideoFormat_H264`) + `IMFDXGIDeviceManager` + `CLSID_VideoProcessorMFT` (GPU scale + BGRA→NV12) + `CODECAPI_AVLowLatencyMode = TRUE` + `B-frames = 0`, Annex-B + SPS/PPS prepend on IDR, clean `hwEncoderAvailable = false` fallback when no HW MFT exists.
  - `gs_bridge_configure_background_window`: locates current-process Unity `HWND`, sets `WS_EX_TOOLWINDOW | WS_EX_NOACTIVATE` + offscreen placement + `SetThreadExecutionState(ES_CONTINUOUS)`.
- Implement `scripts/build-unity-native-bridge.mjs` compiling macOS `.bundle` via `clang++` (with `Info.plist`) and Windows `.dll` via MSVC `cl.exe` (supporting `--optional` on Linux), writing `manifest.json`.

- [ ] **Step 4: Upgrade `bridge-generator.ts`, `stage-desktop-server.mjs`, and `.github/workflows/release.yml`**

- Update `GameStudioLiveBridge.cs` in `bridge-generator.ts` to integrate `[DllImport("GameStudioUnityBridge")]`, `GL.IssuePluginEvent`, `set_stream_mode`, `request_keyframe`, `request_snapshot` -> `snapshot_result`, `surface_ready`, background window cloak, offscreen Camera RenderTexture stall fallback, and `DllNotFoundException` fallback to `mjpeg_binary` (<=720p24).
- Update `GameStudioStandaloneBuilder.cs` to patch macOS `Info.plist` with `<key>LSUIElement</key><true/>` after `BuildPipeline.BuildPlayer`.
- Update `ensureUnityLiveBridgeInstalled` to deploy host native binary + Unity `.meta` by SHA-256 hash.
- Update `scripts/stage-desktop-server.mjs` to copy `apps/server/dist/native-plugins/` into `server-runtime/apps/server/dist/native-plugins/`.
- Update `.github/workflows/release.yml` to run `node scripts/build-unity-native-bridge.mjs --arch ...` in both `build-desktop-macos` and `build-desktop-windows` before `stage-desktop-server.mjs`.

- [ ] **Step 5: Run tests (including real macOS Metal/IOSurface/VideoToolbox probe!)**

Run: `TMPDIR=/Volumes/FData/MacStorage/Temporary/gamestudio npx vitest run apps/server/tests/unity-native-bridge-deploy.test.ts apps/server/tests/unity-live-stream-service.test.ts apps/server/tests/windows-silent-spawn-and-acp.test.ts`
Expected: PASS (real `.bundle` builds cleanly, `IOSurfaceLookup` succeeds, `VideoToolbox` outputs valid Annex-B SPS+PPS+IDR, zero Git pollution).

- [ ] **Step 6: Commit Task 4**

```bash
git add native/unity-bridge scripts/build-unity-native-bridge.mjs scripts/stage-desktop-server.mjs .github/workflows/release.yml apps/server/src/plugins/unity-preview/bridge-generator.ts apps/server/tests/unity-native-bridge-deploy.test.ts
git commit -m "feat(unity-bridge): add macOS Metal/VideoToolbox and Windows D3D11/MF native plugins with hidden standalone support"
```

---

### Task 5: Tauri 2.4 Desktop Native Surface Host (macOS `CALayer/IOSurface` + Windows `D3D11/DXGI`)

**Files:**
- Modify: `apps/desktop/src-tauri/Cargo.toml`
- Modify: `apps/desktop/src-tauri/build.rs`
- Create: `apps/desktop/src-tauri/native/macos_surface_host.mm`
- Create: `apps/desktop/src-tauri/native/windows_surface_host.cpp`
- Create: `apps/desktop/src-tauri/src/unity_native_surface.rs`
- Modify: `apps/desktop/src-tauri/src/lib.rs`

**Interfaces:**
- Consumes: Tauri `AppHandle` / `WebviewWindow` (`raw_window_handle`), `UnityNativeSurfaceInfo` JSON contract from Task 1.
- Produces (Tauri IPC commands exposed to `@gamestudio/web`):
  - `unity_native_surface_capabilities() -> NativeSurfaceCapabilities` (`{ supported: bool, platform: "macos" | "windows" | "other", backend: "iosurface" | "dxgi_named" | "none" }`)
  - `unity_native_surface_attach(params: AttachNativeSurfaceParams) -> NativeSurfaceAttachResult`
  - `unity_native_surface_update_rect(rect: NativeSurfaceRect) -> bool` (`{ x, y, width, height, dpr, visible }`)
  - `unity_native_surface_detach() -> bool`

- [ ] **Step 1: Write pure-Rust unit tests first in `apps/desktop/src-tauri/src/unity_native_surface.rs`**

Add `#[cfg(test)] mod tests` testing:
1. `compute_macos_flipped_frame(content_h, rect)` accurately converts CSS top-left `(x=280, y=64, w=960, h=540)` in a `content_h=860` window to AppKit bottom-left `(x=280, y=256, w=960, h=540)` and clamps negative/zero dimensions safely.
2. `compute_windows_physical_rect(rect)` accurately scales CSS logical rect by `dpr = 1.5` / `2.0` and clamps minimum dimensions.
3. `NativeSurfaceState` transitions cleanly through `Idle -> Attached -> Hidden -> Attached -> Detached`, rejects invalid/empty `sharedName` on Windows or `surfaceId == 0` on macOS, and guarantees idempotent `detach()` on close/hide-to-tray (Review Focus #4).

- [ ] **Step 2: Run `cargo test --lib` to verify RED**

Run: `CARGO_HOME=/Volumes/FData/MacStorage/Toolchains/cargo RUSTUP_HOME=/Volumes/FData/MacStorage/Toolchains/rustup CARGO_TARGET_DIR=/Volumes/FData/MacStorage/Caches/gamestudio-tauri-target PATH="/Volumes/FData/MacStorage/Toolchains/cargo/bin:$PATH" cargo test --manifest-path apps/desktop/src-tauri/Cargo.toml --lib unity_native_surface`
Expected: FAIL (`unity_native_surface` module not wired yet).

- [ ] **Step 3: Implement `build.rs`, `macos_surface_host.mm`, `windows_surface_host.cpp`, `unity_native_surface.rs`, and wire IPC + lifecycle hooks in `lib.rs`**

- Add `cc = "1"` to `[build-dependencies]` and `raw-window-handle = "0.6"` (already in Tauri tree) to `[dependencies]` in `Cargo.toml`.
- Update `build.rs` to compile `native/macos_surface_host.mm` (`-ObjC++`, `-fobjc-arc`, frameworks `Cocoa`, `QuartzCore`, `IOSurface`, `CoreVideo`) on macOS and `native/windows_surface_host.cpp` (libs `d3d11`, `dxgi`, `user32`) on Windows via `cc::Build`.
- Implement `macos_surface_host.mm`: `GSUnitySurfaceView : NSView` (`hitTest:` returns `nil`, `wantsLayer = YES`), `CVDisplayLink` callback updating `layer.contents` from `IOSurfaceLookup(surfaceId)` inside `CATransaction` (supporting double-buffered slot & `flippedY` transform), thread-safe dispatch to main queue for frame/visibility/detach updates.
- Implement `windows_surface_host.cpp`: borderless `WS_CHILD | WS_CLIPSIBLINGS` + `WS_EX_TRANSPARENT | WS_EX_NOACTIVATE` child `HWND` (`WM_NCHITTEST -> HTTRANSPARENT`), background render thread opening `Local\GameStudioUnitySurface_*` via `ID3D11Device1::OpenSharedResourceByName`, copying to `DXGI_SWAP_EFFECT_FLIP_DISCARD` swap chain, presenting at VSync, clean shutdown event on detach.
- Wire the 4 commands in `lib.rs`'s `tauri::generate_handler![...]` and call `detach_native_surface_if_active(&app)` in `WindowEvent::CloseRequested`, `WindowEvent::Destroyed`, `RunEvent::Exit`, and tray hide paths.

- [ ] **Step 4: Run `cargo test --lib` to verify GREEN**

Run: `CARGO_HOME=/Volumes/FData/MacStorage/Toolchains/cargo RUSTUP_HOME=/Volumes/FData/MacStorage/Toolchains/rustup CARGO_TARGET_DIR=/Volumes/FData/MacStorage/Caches/gamestudio-tauri-target PATH="/Volumes/FData/MacStorage/Toolchains/cargo/bin:$PATH" cargo test --manifest-path apps/desktop/src-tauri/Cargo.toml --lib`
Expected: PASS (all existing desktop Rust tests + new `unity_native_surface` tests green, native ObjC++ links cleanly).

- [ ] **Step 5: Commit Task 5**

```bash
git add apps/desktop/src-tauri/Cargo.toml apps/desktop/src-tauri/Cargo.lock apps/desktop/src-tauri/build.rs apps/desktop/src-tauri/native apps/desktop/src-tauri/src/unity_native_surface.rs apps/desktop/src-tauri/src/lib.rs
git commit -m "feat(desktop): add Tauri native zero-copy Unity surface host for macOS IOSurface and Windows DXGI"
```

---

### Task 6: Frontend Tri-Engine Decoder (WebCodecs + Plain-HTTP LAN Annex-B→fMP4 MSE + Binary JPEG `createImageBitmap`)

**Files:**
- Create: `apps/web/src/lib/plugins/builtin/unity-live-fmp4-muxer.ts`
- Create: `apps/web/src/lib/plugins/builtin/unity-live-decoder.ts`
- Test: `apps/web/tests/unity-live-decoder.test.ts`

**Interfaces:**
- Consumes (`@gamestudio/protocol`): `UNITY_LIVE_FRAME_MAGIC`, `UNITY_LIVE_FRAME_HEADER_BYTES`, `UNITY_LIVE_CODEC_ID_JPEG`, `UNITY_LIVE_CODEC_ID_H264`, `UNITY_LIVE_FRAME_FLAG_KEYFRAME`
- Produces:
  - `parseGsufBinaryFrame(buffer: ArrayBuffer): ParsedGsufFrame | null` (`{ version, codec: "jpeg" | "h264", width, height, keyframe, payload: Uint8Array }`)
  - `splitAnnexBNalus(data: Uint8Array): Uint8Array[]`
  - `parseAvcCodecFromAnnexB(data: Uint8Array): { codec: string; sps: Uint8Array; pps: Uint8Array } | null`
  - `Fmp4H264Muxer`: `buildInitSegment(sps, pps, width, height): Uint8Array` and `buildMediaSegment(nalus, isKeyframe, durationTicks): Uint8Array` (produces valid ISO-BMFF `ftyp`+`moov` and `moof`+`mdat` boxes with `avcC`, `trun`, `tfdt`!)
  - `detectBrowserH264DecodeCapabilities(): { supportsWebCodecs: boolean; supportsMseH264: boolean }`
  - `UnityWebCodecsDecoder`: `pushFrame(frame)`, `reset()`, `dispose()` (single-slot `VideoFrame` rAF drop-stale-frames, waits for first IDR keyframe before decoding delta frames)
  - `UnityMseH264Decoder`: attaches to `HTMLVideoElement`, queues `SourceBuffer.appendBuffer` segments sequentially, chases live edge when `buffered.end(0) - video.currentTime > 0.25`, trims old buffered range > 5s behind live edge, `dispose()` revokes object URL cleanly
  - `UnityBinaryJpegDecoder`: decodes binary JPEG via `createImageBitmap(new Blob([payload], { type: "image/jpeg" }))` with single-slot coalescing (drops superseded frames while decode is in-flight) and closes every bitmap immediately after `drawImage`

- [ ] **Step 1: Write failing unit tests for GSUF parser, Annex-B→fMP4 muxer & all 3 decoders**

Create `apps/web/tests/unity-live-decoder.test.ts` testing:
1. `parseGsufBinaryFrame` parses valid JPEG and H.264 `GSUF` buffers and returns `null` for truncated/wrong-magic buffers.
2. `parseAvcCodecFromAnnexB` extracts `avc1.42E01F` (and exact SPS/PPS NAL bytes) from synthetic Annex-B (`00 00 00 01 67 42 E0 1F ... 00 00 00 01 68 CE 3C 80 00 00 00 01 65 ...`).
3. `Fmp4H264Muxer.buildInitSegment` emits well-formed `ftyp` + `moov` containing `avcC` box with exact SPS/PPS; `buildMediaSegment` emits `moof` (with `mfhd`, `traf`, `tfhd`, `tfdt`, `trun` sample flags marking IDR vs delta) + `mdat` (length-prefixed AVCC NALs).
4. `UnityWebCodecsDecoder` (Review Focus #1): ignores leading delta frames before first IDR, configures mock `VideoDecoder` with `avc: { format: "annexb" }` and extracted `avc1.*`, drops stale pending `VideoFrame` (calling `.close()`) when a second decoded frame arrives before rAF paints.
5. `UnityMseH264Decoder` (Review Focus #3): feeds init segment + media segments sequentially into mock `MediaSource`/`SourceBuffer` without overlapping `updating === true` appends, seeks `video.currentTime` forward when lag exceeds `0.25s`, and cleanly revokes `ObjectURL` on `dispose()`.
6. `UnityBinaryJpegDecoder`: coalesces rapid frames so in-flight `createImageBitmap` skips intermediate superseded frames and calls `bitmap.close()` after `drawImage`.

- [ ] **Step 2: Run test to verify it fails**

Run: `TMPDIR=/Volumes/FData/MacStorage/Temporary/gamestudio npx vitest run apps/web/tests/unity-live-decoder.test.ts`
Expected: FAIL (files do not exist yet).

- [ ] **Step 3: Implement `unity-live-fmp4-muxer.ts` and `unity-live-decoder.ts`**

- Keep `unity-live-fmp4-muxer.ts` pure, zero-dependency, big-endian `DataView` ISO-BMFF box builder (~240 lines) with strict Annex-B start-code splitting (handles both 3-byte `00 00 01` and 4-byte `00 00 00 01`).
- Implement `UnityWebCodecsDecoder`, `UnityMseH264Decoder`, and `UnityBinaryJpegDecoder` cleanly in `unity-live-decoder.ts`.

- [ ] **Step 4: Run decoder tests and `@gamestudio/web` typecheck**

Run: `TMPDIR=/Volumes/FData/MacStorage/Temporary/gamestudio npx vitest run apps/web/tests/unity-live-decoder.test.ts && TMPDIR=/Volumes/FData/MacStorage/Temporary/gamestudio npm run typecheck -w @gamestudio/web`
Expected: PASS.

- [ ] **Step 5: Commit Task 6**

```bash
git add apps/web/src/lib/plugins/builtin/unity-live-fmp4-muxer.ts apps/web/src/lib/plugins/builtin/unity-live-decoder.ts apps/web/tests/unity-live-decoder.test.ts
git commit -m "feat(web): add WebCodecs, plain-HTTP LAN Annex-B->fMP4 MSE, and binary JPEG createImageBitmap decoders"
```

---

### Task 7: Frontend Native Surface Sync Hook, Dual-Transport Stage UI, Docs & Full Verification Gate

**Files:**
- Modify: `apps/web/src/lib/runtime.ts`
- Create: `apps/web/src/lib/plugins/builtin/useUnityNativeSurface.ts`
- Modify: `apps/web/src/lib/plugins/builtin/UnityLiveStreamStage.tsx`
- Modify: `apps/web/tests/unity-live-preview-ui.test.tsx`
- Modify: `docs/tech/plugin-platform-and-game-preview-architecture.md`

**Interfaces:**
- Consumes: Task 5 Tauri IPC commands (`unity_native_surface_*`), Task 6 decoders (`unity-live-decoder.ts`), Task 3 WS binary frames + `subscriber_state` + `set_transport`
- Produces:
  - `apps/web/src/lib/runtime.ts`: `getUnityNativeSurfaceCapabilities()`, `attachUnityNativeSurface(...)`, `updateUnityNativeSurfaceRect(...)`, `detachUnityNativeSurface()`, `isConnectedToLocalDesktopServer()`
  - `useUnityNativeSurface(params)`: attaches/detaches native surface on local Tauri desktop when `effectiveTransport === "native_surface"` & `liveStatus.nativeSurface` is present, tracks DOM slot rect via `ResizeObserver`/`scroll`/`resize`, auto-hides whenever any modal/popover/menu/listbox (`[role="dialog"], [role="alertdialog"], [role="listbox"], [role="menu"], [data-gs-overlay="true"]`) is mounted or `document.hidden === true`.

- [ ] **Step 1: Add failing UI tests in `apps/web/tests/unity-live-preview-ui.test.tsx`**

Expand `unity-live-preview-ui.test.tsx` with 3 focused test cases:
1. **Binary WS + WebCodecs H.264 mode**: WS opens with `binaryFrames=1`, receives `subscriber_state` `{ effectiveTransport: "hw_h264", captureMode: "hw_h264" }` and binary `ArrayBuffer` `GSUF` frame -> displays `硬件编码 H.264` transport badge and zero native `<select>` elements; changing transport via `StudioSelect` (`testId="unity-live-transport-select"`) sends `{ type: "set_transport", transport: "mjpeg_binary" }` over WS.
2. **Plain-HTTP LAN MSE `<video>` mode (Review Focus #3)**: When `VideoDecoder` is `undefined` and `MediaSource` is supported -> renders `<video data-testid="unity-live-mse-video">` + transparent input overlay (`data-testid="unity-live-input-overlay"`) forwarding mouse/keyboard events over WS.
3. **Local Tauri `native_surface` attach + modal auto-hide (Review Focus #4)**: With mocked `__TAURI_INTERNALS__.invoke` returning `{ supported: true, platform: "macos", backend: "iosurface" }`, receiving `subscriber_state` `{ effectiveTransport: "native_surface" }` + `liveStatus.nativeSurface` invokes `unity_native_surface_attach`; mounting a `<div role="dialog" />` into `document.body` triggers `unity_native_surface_update_rect` with `visible: false`, removing the dialog restores `visible: true`, and unmounting invokes `unity_native_surface_detach`.

- [ ] **Step 2: Run UI tests to verify RED**

Run: `TMPDIR=/Volumes/FData/MacStorage/Temporary/gamestudio npx vitest run apps/web/tests/unity-live-preview-ui.test.tsx`
Expected: FAIL (new transport selector, binary WS handling, MSE video slot, and Tauri native surface hook not wired yet).

- [ ] **Step 3: Implement `runtime.ts` helpers, `useUnityNativeSurface.ts`, `UnityLiveStreamStage.tsx`, and update architecture doc**

- Add typed Tauri IPC wrappers in `runtime.ts` (clean no-ops outside Tauri).
- Implement `useUnityNativeSurface.ts` with rAF-throttled rect sync, `MutationObserver` overlay guard, and unmount detach guarantee.
- Upgrade `UnityLiveStreamStage.tsx`:
  - Set `ws.binaryType = "arraybuffer"` and send `subscribe` with `{ projectId, clientKind, preferredTransport, supportsWebCodecs, supportsMseH264, binaryFrames: true }`;
  - Route `event.data instanceof ArrayBuffer` directly to active decoder (`UnityWebCodecsDecoder` / `UnityMseH264Decoder` / `UnityBinaryJpegDecoder`) while keeping legacy JSON `frame` support;
  - Add compact `StudioSelect` (`testId="unity-live-transport-select"`) in stage header (`自动择优` / `本地原生 (0延迟)` / `硬件编码 H.264` / `兼容 JPEG`) + clear active transport pill;
  - Render transparent DOM slot (`data-testid="unity-native-surface-slot"`) in `native_surface` mode, `<video data-testid="unity-live-mse-video">` + input overlay in MSE H.264 mode, and `<canvas data-testid="unity-live-canvas">` in WebCodecs / Binary JPEG mode.
- Update `docs/tech/plugin-platform-and-game-preview-architecture.md` to v3.0 documenting Dual-Transport Native Surface + Hardware H.264 + Relay Binary Tunnel v2 + Plain-HTTP LAN MSE.

- [ ] **Step 4: Run full monorepo + desktop verification gate**

Run in worktree (all caches on `/Volumes/FData`):
1. `node scripts/check-migrations.mjs`
2. `node scripts/sync-versions.mjs --check`
3. `TMPDIR=/Volumes/FData/MacStorage/Temporary/gamestudio node scripts/build-unity-native-bridge.mjs`
4. `TMPDIR=/Volumes/FData/MacStorage/Temporary/gamestudio npm run build && TMPDIR=/Volumes/FData/MacStorage/Temporary/gamestudio npm run typecheck`
5. `TMPDIR=/Volumes/FData/MacStorage/Temporary/gamestudio npm test` (all 223+ suites 100% GREEN)
6. `CARGO_HOME=/Volumes/FData/MacStorage/Toolchains/cargo RUSTUP_HOME=/Volumes/FData/MacStorage/Toolchains/rustup CARGO_TARGET_DIR=/Volumes/FData/MacStorage/Caches/gamestudio-tauri-target PATH="/Volumes/FData/MacStorage/Toolchains/cargo/bin:$PATH" cargo test --manifest-path apps/desktop/src-tauri/Cargo.toml --lib`
7. `TMPDIR=/Volumes/FData/MacStorage/Temporary/gamestudio npm run verify:ui-real` (`consoleErrors=0, exceptions=0`)

Expected: ALL 7 gates PASS with zero errors.

- [ ] **Step 5: Commit Task 7 & Run Real-Machine macOS Verification**

```bash
git add apps/web/src/lib/runtime.ts apps/web/src/lib/plugins/builtin/useUnityNativeSurface.ts apps/web/src/lib/plugins/builtin/UnityLiveStreamStage.tsx apps/web/tests/unity-live-preview-ui.test.tsx docs/tech/plugin-platform-and-game-preview-architecture.md
git commit -m "feat(web): integrate dual-transport native surface sync, WebCodecs/MSE H.264 stage UI, and v3 docs"
```

After merging to `main`, rebuild local `GameStudio.app` (`npm run build:mac` with `/Volumes/FData` Cargo cache), restart local daemon (`node scripts/server-daemon.mjs restart`), and verify live on Apple Silicon macOS 15.5 against `3DBubbleShoter` / `ForestJam` (`Unity 6000.3.22f1`): hidden `LSUIElement` Standalone Player 60 FPS without stall, local `IOSurface` native surface rendering inside `GameStudio.app`, and remote H.264 decoding.
