#if UNITY_EDITOR
using System;
using System.IO;
using System.Linq;
using UnityEditor;
using UnityEditor.Build.Reporting;

namespace GameStudio.Preview
{
    public static class WebGLBuilder
    {
        public static void BuildForPreview()
        {
            var args = Environment.GetCommandLineArgs();
            string outputDir = "Builds/WebGL";
            bool devBuild = false;
            for (int i = 0; i < args.Length; i++)
            {
                if (args[i] == "-gsOutputPath" && i + 1 < args.Length)
                {
                    outputDir = args[i + 1];
                }
                else if (args[i] == "-gsDevelopmentBuild")
                {
                    devBuild = true;
                }
            }

            Directory.CreateDirectory(outputDir);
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

            var options = new BuildPlayerOptions
            {
                scenes = scenes,
                locationPathName = outputDir,
                target = BuildTarget.WebGL,
                options = devBuild ? BuildOptions.Development : BuildOptions.None
            };

            BuildReport report = BuildPipeline.BuildPlayer(options);
            if (report.summary.result != BuildResult.Succeeded)
            {
                throw new Exception("GameStudio WebGL preview build failed: " + report.summary.result);
            }
        }
    }
}
#endif
