#if UNITY_EDITOR
using System;
using System.Collections.Generic;
using UnityEditor;
using UnityEditor.Build;
using UnityEditor.Build.Reporting;

namespace GameStudio.Preview.Live
{
    /// <summary>
    /// Ensures GameStudio native bridge binaries (.bundle / .dll) are strictly Editor-only
    /// during normal player builds, and only temporarily enabled for GameStudio preview builds.
    /// </summary>
    public sealed class GameStudioNativePluginBuildProcessor : IPreprocessBuildWithReport
    {
        private const string UpmPluginPrefix = "Packages/com.gamestudio.live-preview/Plugins/";

        private static readonly BuildTarget[] PlayerTargets = new[]
        {
            BuildTarget.StandaloneOSX,
            BuildTarget.StandaloneWindows64,
            BuildTarget.StandaloneLinux64,
            BuildTarget.WebGL,
            BuildTarget.iOS,
            BuildTarget.Android
        };

        public int callbackOrder => 0;

        public void OnPreprocessBuild(BuildReport report)
        {
            if (StandaloneBuilder.IsPreviewBuildActive)
            {
                return;
            }
            EnforceEditorOnlyForPackagePlugins();
        }

        internal static void EnforceEditorOnlyForPackagePlugins()
        {
            foreach (var guid in AssetDatabase.FindAssets("t:PluginImporter"))
            {
                string assetPath = AssetDatabase.GUIDToAssetPath(guid);
                if (string.IsNullOrEmpty(assetPath) || !assetPath.StartsWith(UpmPluginPrefix, StringComparison.OrdinalIgnoreCase))
                {
                    continue;
                }
                var importer = AssetImporter.GetAtPath(assetPath) as PluginImporter;
                if (importer == null) continue;
                bool changed = false;
                if (importer.GetCompatibleWithAnyPlatform())
                {
                    importer.SetCompatibleWithAnyPlatform(false);
                    changed = true;
                }
                for (int i = 0; i < PlayerTargets.Length; i++)
                {
                    if (importer.GetCompatibleWithPlatform(PlayerTargets[i]))
                    {
                        importer.SetCompatibleWithPlatform(PlayerTargets[i], false);
                        changed = true;
                    }
                }
                if (changed)
                {
                    importer.SaveAndReimport();
                }
            }
        }

        internal static Action TemporarilyEnableHostPluginForPreviewBuild(BuildTarget target)
        {
            var restoreActions = new List<Action>();
            foreach (var guid in AssetDatabase.FindAssets("t:PluginImporter"))
            {
                string assetPath = AssetDatabase.GUIDToAssetPath(guid);
                if (string.IsNullOrEmpty(assetPath) || !assetPath.StartsWith(UpmPluginPrefix, StringComparison.OrdinalIgnoreCase))
                {
                    continue;
                }
                bool matchesTarget =
                    (target == BuildTarget.StandaloneOSX && assetPath.EndsWith("GameStudioUnityBridge.bundle", StringComparison.OrdinalIgnoreCase)) ||
                    (target == BuildTarget.StandaloneWindows64 && assetPath.EndsWith("GameStudioUnityBridge.dll", StringComparison.OrdinalIgnoreCase));
                if (!matchesTarget) continue;
                var importer = AssetImporter.GetAtPath(assetPath) as PluginImporter;
                if (importer == null) continue;
                bool prevEnabled = importer.GetCompatibleWithPlatform(target);
                if (!prevEnabled)
                {
                    importer.SetCompatibleWithPlatform(target, true);
                    importer.SaveAndReimport();
                    restoreActions.Add(() =>
                    {
                        var cur = AssetImporter.GetAtPath(assetPath) as PluginImporter;
                        if (cur != null)
                        {
                            cur.SetCompatibleWithPlatform(target, false);
                            cur.SaveAndReimport();
                        }
                    });
                }
            }
            return () =>
            {
                for (int i = restoreActions.Count - 1; i >= 0; i--)
                {
                    restoreActions[i]();
                }
            };
        }
    }
}
#endif
