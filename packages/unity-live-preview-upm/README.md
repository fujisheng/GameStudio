# GameStudio Unity Live Preview (UPM)

Standalone local Unity Package Manager (UPM) package (`com.gamestudio.live-preview`).

## Design Principles
- **Zero Assets/ Pollution**: Referenced purely via `Packages/manifest.json` `"file:<path>"`.
- **Zero Hardcoded Optional Dependencies**: Core runtime has zero hard references to UGUI, Input System, URP, or HDRP.
- **Native Unity `versionDefines`**: Uses Unity asmdef `versionDefines` + `defineConstraints` to compile optional adapters automatically:
  - `com.unity.ugui` -> `GAMESTUDIO_HAS_UGUI` (`Runtime/Adapters/UGUI/`)
  - `com.unity.inputsystem` -> `GAMESTUDIO_HAS_INPUT_SYSTEM` (`Runtime/Adapters/InputSystem/`)
  - `com.unity.render-pipelines.universal` -> `GAMESTUDIO_HAS_URP`
  - `com.unity.render-pipelines.high-definition` -> `GAMESTUDIO_HAS_HDRP`
- **Editor-Only Native Plugin Isolation**: Native `.bundle` / `.dll` binaries are excluded from non-preview player builds by `PluginImporter` defaults and `GameStudioNativePluginBuildProcessor`.
- **Extensible Adapter Registry**: Extend via `GameStudioLiveBridge.RegisterInputAdapter(...)`, `GameStudioLiveBridge.RegisterDefaultInputAdapterFactory(...)`, and `GameStudioLiveBridge.RegisterRenderPipelineAdapter(...)`.
