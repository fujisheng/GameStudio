#if UNITY_EDITOR
using System;
using System.IO;
using System.Linq;
using System.Runtime.InteropServices;
using System.Text.RegularExpressions;
using UnityEditor;
using UnityEditor.Build.Reporting;
using UnityEngine;

namespace GameStudio.Preview.Live
{
    public static class StandaloneBuilder
    {
        internal static bool IsPreviewBuildActive { get; private set; }
        public static void BuildStandaloneForPreview()
        {
            string outputPath = null;
            var args = Environment.GetCommandLineArgs();
            for (int i = 0; i < args.Length - 1; i++)
            {
                if (args[i] == "-gsOutputPath")
                {
                    outputPath = args[i + 1];
                }
            }
            if (string.IsNullOrWhiteSpace(outputPath))
            {
                throw new ArgumentException("Missing -gsOutputPath argument for Standalone preview build.");
            }

            var scenes = EditorBuildSettings.scenes
                .Where(s => s.enabled && !string.IsNullOrEmpty(s.path))
                .Select(s => s.path)
                .ToArray();
            if (scenes.Length == 0)
            {
                scenes = AssetDatabase.FindAssets("t:Scene")
                    .Select(AssetDatabase.GUIDToAssetPath)
                    .Where(p => p.StartsWith("Assets/", StringComparison.OrdinalIgnoreCase))
                    .ToArray();
            }
            if (scenes.Length == 0)
            {
                throw new InvalidOperationException("No Unity scenes found to build Standalone preview player.");
            }

            Directory.CreateDirectory(Path.GetDirectoryName(outputPath) ?? ".");

            BuildTarget target = Application.platform == RuntimePlatform.OSXEditor
                ? BuildTarget.StandaloneOSX
                : Application.platform == RuntimePlatform.WindowsEditor
                    ? BuildTarget.StandaloneWindows64
                    : BuildTarget.StandaloneLinux64;

            var options = new BuildPlayerOptions
            {
                scenes = scenes,
                locationPathName = outputPath,
                target = target,
                options = BuildOptions.Development | BuildOptions.AllowDebugging,
            };

            Action restoreMacArch = null;
            bool prevResizableWindow = PlayerSettings.resizableWindow;
            if (target == BuildTarget.StandaloneOSX)
            {
                restoreMacArch = ConfigureHostMacOsArchitecture();
            }

            Action restoreNativePlugins = null;
            BuildReport report;
            try
            {
                IsPreviewBuildActive = true;
                restoreNativePlugins = GameStudioNativePluginBuildProcessor.TemporarilyEnableHostPluginForPreviewBuild(target);
                PlayerSettings.resizableWindow = true;
                report = BuildPipeline.BuildPlayer(options);
            }
            finally
            {
                IsPreviewBuildActive = false;
                try { restoreNativePlugins?.Invoke(); } catch { }
                try { PlayerSettings.resizableWindow = prevResizableWindow; } catch { }
                try { restoreMacArch?.Invoke(); } catch { }
            }
            if (report.summary.result != BuildResult.Succeeded)
            {
                throw new Exception("Unity Standalone preview build failed: " + report.summary.result);
            }

            if (target == BuildTarget.StandaloneOSX)
            {
                PatchMacOsInfoPlistForHiddenPreview(outputPath);
            }

            Debug.Log("[GameStudioPreview] Standalone preview build succeeded -> " + outputPath);
        }

        // Match the local macOS host CPU (ARM64 on Apple Silicon, x64 on Intel) so Unity
        // bundles host-arch native plugins (e.g. CPU: ARM64 .dylibs) and builds ~2x faster.
        private static Action ConfigureHostMacOsArchitecture()
        {
            string archName = RuntimeInformation.ProcessArchitecture == Architecture.Arm64 ? "ARM64" : "x64";
            try
            {
                var ubsType = Type.GetType("UnityEditor.OSXStandalone.UserBuildSettings, UnityEditor.OSXStandalone.Extensions")
                    ?? AppDomain.CurrentDomain.GetAssemblies()
                        .Select(a => a.GetType("UnityEditor.OSXStandalone.UserBuildSettings", false))
                        .FirstOrDefault(t => t != null);
                var archProp = ubsType?.GetProperty("architecture");
                if (archProp != null && archProp.CanRead && archProp.CanWrite)
                {
                    object prev = archProp.GetValue(null);
                    object next = Enum.Parse(archProp.PropertyType, archName, true);
                    archProp.SetValue(null, next);
                    return () => archProp.SetValue(null, prev);
                }
            }
            catch { }

            try
            {
                string prevStr = EditorUserBuildSettings.GetPlatformSettings("OSXUniversal", "Architecture");
                EditorUserBuildSettings.SetPlatformSettings("OSXUniversal", "Architecture", archName);
                return () =>
                {
                    if (!string.IsNullOrEmpty(prevStr))
                    {
                        EditorUserBuildSettings.SetPlatformSettings("OSXUniversal", "Architecture", prevStr);
                    }
                };
            }
            catch { }

            return null;
        }

        private static void PatchMacOsInfoPlistForHiddenPreview(string appBundlePath)
        {
            string plistPath = Path.Combine(appBundlePath, "Contents", "Info.plist");
            if (!File.Exists(plistPath))
            {
                Debug.LogWarning("[GameStudioPreview] macOS Info.plist not found at " + plistPath);
                return;
            }
            string plist = File.ReadAllText(plistPath);
            if (plist.Contains("<key>LSUIElement</key>"))
            {
                plist = Regex.Replace(
                    plist,
                    @"<key>LSUIElement</key>\s*<(?:true|false)\s*/>",
                    "<key>LSUIElement</key>\n\t<true/>"
                );
                plist = Regex.Replace(
                    plist,
                    @"<key>LSUIElement</key>\s*<string>[^<]*</string>",
                    "<key>LSUIElement</key>\n\t<true/>"
                );
            }
            else
            {
                int dictClose = plist.LastIndexOf("</dict>", StringComparison.Ordinal);
                if (dictClose >= 0)
                {
                    plist = plist.Insert(dictClose, "\t<key>LSUIElement</key>\n\t<true/>\n");
                }
            }
            File.WriteAllText(plistPath, plist);
        }
    }
}
#endif
