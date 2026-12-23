# `@gamestudio/desktop-electron`

Electron 45.8.2 desktop shell replacing `apps/desktop` (Tauri v2) progressively.
During Phase 1, `apps/desktop` remains untouched as rollback.

## Setup (npm 11 caveat)

npm 11 may skip Electron's `postinstall` script when install scripts are not approved.
Always run the explicit binary check after `npm install`:

```bash
TMPDIR=/Volumes/FData/MacStorage/Temporary/gamestudio npm run desktop:electron:install
```

This invokes `node scripts/ensure-electron-binary.mjs` which executes
`node node_modules/electron/install.js` if `dist/Electron.app` / `electron.exe` is missing.

## Build & Test

```bash
TMPDIR=/Volumes/FData/MacStorage/Temporary/gamestudio npm run desktop:electron:build
TMPDIR=/Volumes/FData/MacStorage/Temporary/gamestudio npm test -w @gamestudio/desktop-electron
```

## Isolated Local Dev Launch

Run against the repo server and `apps/web/dist` without touching live `:3900` or `GameStudioData`:

```bash
TMPDIR=/Volumes/FData/MacStorage/Temporary/gamestudio npm run dev -w @gamestudio/desktop-electron -- --isolated
```

## Server Runtime Resolution Precedence

- **Packaged builds (`app.isPackaged === true`)** always prefer the bundled `resources/server-runtime` and its paired `bin/node(.exe)` over `GAMESTUDIO_ROOT`, `GAMESTUDIO_NODE_BIN`, `cwd`, `exe_ancestor`, and `legacy` overrides—even if `GAMESTUDIO_ALLOW_ENV_SERVER=1` is set. Any ignored `GAMESTUDIO_ROOT` or out-of-runtime `GAMESTUDIO_NODE_BIN` is stripped from the spawned server environment and logged as a secret-free warning in `desktop-launch.log` and desktop diagnostics (`envOverrideWarnings`). Bundled `resources/web-dist` also takes precedence over `GAMESTUDIO_WEB_DIST_DIR`.
- **Unpackaged dev mode (`app.isPackaged === false`)** honors `GAMESTUDIO_ROOT`, `cwd` checkout ancestors, and `GAMESTUDIO_NODE_BIN` so local development workflows remain unchanged.
- **Shell-only packaged builds (no bundled `resources/server-runtime`)** require explicit `GAMESTUDIO_ALLOW_ENV_SERVER=1` to permit `GAMESTUDIO_ROOT` (and legacy root) overrides.

## Local macOS arm64 Packaging

Packages `artifacts/desktop-electron/GameStudio.app` (never modifies `/Applications/GameStudio.app`):

```bash
TMPDIR=/Volumes/FData/MacStorage/Temporary/gamestudio npm run package:mac -w @gamestudio/desktop-electron -- --tarball
```

Pass `--skip-server-runtime` for fast shell-only bundle checks.

## Native Unity Surface Addon

- **macOS (`darwin`)**: compiles unmodified `apps/desktop/src-tauri/native/macos_surface_host.mm`
  plus `native/gs_unity_surface_napi.mm` into `native/gs_unity_surface.node` (`N-API v8`, IOSurface).
- **Windows (`win32`)**: `native/gs_unity_surface_win_napi.cpp` wraps unmodified
  `apps/desktop/src-tauri/native/windows_surface_host.cpp` (MSVC `cl.exe` in Developer Command Prompt).
  **Status**: `UNVERIFIED-ON-HARDWARE` from macOS; requires Windows x64 DirectComposition / HiDPI validation.

## Updating (No Squirrel.Mac)

`src/updater.ts` implements pure-Node Minisign Ed25519 verification (`crypto.verify` + `blake2b512`)
supporting existing `latest.json`, dynamic `/api/updates/desktop/:target/:arch/:current_version`,
macOS `.app.tar.gz` atomic swap, Windows NSIS `-setup.exe /S`, LAN HTTP vs Strict HTTPS rules,
and zero Apple Developer ID / Squirrel.Mac dependency.

## Electron 45.8.2 Phase 2 Handoff Notes

1. **Seatbelt cookie sandbox**: `userData` is set to `$STUDIO_DATA_DIR/desktop-electron` before
   `app.whenReady()`, with `$userData/plugins/gs.browser/profiles` pre-created for Phase 2
   `session.fromPath()` persistence.
2. **Background AI Spaces**: Chromium flags (`disable-background-timer-throttling`,
   `disable-renderer-backgrounding`, `disable-features=CalculateNativeWinOcclusion`) are already set.
   Always pre-warm with `loadURL("about:blank")` before `debugger.attach("1.3")` + `Page.enable`,
   and park active background `WebContentsView`s in an invisible `opacity: 0, focusable: false, showInactive()` `BaseWindow`.
3. **Embedded DevTools**: track open state in main process rather than `isDevToolsOpened()`.
4. **Release CI (Phase 3)**: switch `.github/workflows/release.yml` to build Electron macOS/Windows
   artifacts (`.app.tar.gz` + `.sig`, `-setup.exe` + `.sig`) keeping `assemble-github-release.mjs`
   manifest format unchanged.
