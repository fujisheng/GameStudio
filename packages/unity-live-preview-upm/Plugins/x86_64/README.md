# Windows x86_64 Native Bridge Plugin Slot

Do NOT commit `GameStudioUnityBridge.dll` into git.
GameStudio stages the compiled Windows native DLL into the managed offline UPM stage directory with an Editor-only `PluginImporter` `.meta`.
