using System;
using System.Collections.Concurrent;
using System.Collections.Generic;
using System.IO;
using System.Net.Sockets;
using System.Runtime.InteropServices;
using System.Text;
using System.Threading;
using UnityEngine;
using UnityEngine.Rendering;
using UnityEngine.SceneManagement;
#if UNITY_EDITOR
using UnityEditor;
#endif

namespace GameStudio.Preview.Live
{
    public sealed class GameStudioLiveBridge : MonoBehaviour
    {
        private const string NATIVE_PLUGIN_NAME = "GameStudioUnityBridge";
        private const byte CHANNEL_JSON = 1;
        private const byte CHANNEL_VIDEO = 2;
        private const uint FRAME_MAGIC = 0x47535546u; // "GSUF"
        private const byte CODEC_JPEG = 1;
        private const byte CODEC_H264 = 2;
        private const int MAX_CAPTURE_DIM = 5120;
        private const int H264_MAX_WIDTH = 3840;
        private const int H264_MAX_HEIGHT = 2160;
        private const int MJPEG_MAX_WIDTH = 1280;
        private const int MJPEG_MAX_HEIGHT = 720;
        private const int MJPEG_MAX_FPS = 24;
        private const float STALL_FALLBACK_SECONDS = 1.5f;

        private const int GS_MODE_OFF = 0;
        private const int GS_MODE_NATIVE_SURFACE = 1;
        private const int GS_MODE_HW_H264 = 2;
        private const int GS_MODE_MJPEG_BINARY = 3;
        private const int GS_MODE_NATIVE_AND_H264 = 4;
        private const int GS_MODE_NATIVE_AND_MJPEG = 5;

        [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Ansi)]
        private struct GsBridgeCapabilities
        {
            public int native_plugin_loaded;
            public int native_surface_capable;
            public int hw_encoder_available;
            [MarshalAs(UnmanagedType.ByValTStr, SizeConst = 64)]
            public string hw_encoder_name;
            [MarshalAs(UnmanagedType.ByValTStr, SizeConst = 32)]
            public string graphics_api;
        }

        [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Ansi)]
        private struct GsBridgeConfig
        {
            public int mode;
            public uint surface_width;
            public uint surface_height;
            public uint stream_width;
            public uint stream_height;
            public uint stream_fps;
            public uint bitrate_kbps;
            public int quality;
            [MarshalAs(UnmanagedType.ByValTStr, SizeConst = 128)]
            public string project_id;
        }

        [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Ansi)]
        private struct GsBridgeSurfaceInfo
        {
            public int kind;
            public uint surface_id;
            public uint secondary_surface_id;
            public int active_slot;
            public uint width;
            public uint height;
            public int pixel_format;
            public int flipped_y;
            public uint generation;
            public uint pid;
            [MarshalAs(UnmanagedType.ByValTStr, SizeConst = 192)]
            public string shared_name;
        }

        [DllImport("GameStudioUnityBridge")]
        private static extern IntPtr gs_bridge_get_render_event_func();

        [DllImport("GameStudioUnityBridge")]
        private static extern int gs_bridge_get_capabilities(out GsBridgeCapabilities outCaps);

        [DllImport("GameStudioUnityBridge")]
        private static extern int gs_bridge_configure(ref GsBridgeConfig cfg);

        [DllImport("GameStudioUnityBridge")]
        private static extern int gs_bridge_submit_texture(IntPtr nativeTexturePtr, uint width, uint height, int flipY);

        [DllImport("GameStudioUnityBridge")]
        private static extern int gs_bridge_get_surface_info(out GsBridgeSurfaceInfo outInfo);

        [DllImport("GameStudioUnityBridge")]
        private static extern int gs_bridge_poll_packet(
            byte[] outBuf,
            int outCapacity,
            out int outCodec,
            out ushort outWidth,
            out ushort outHeight,
            out ushort outFlags
        );

        [DllImport("GameStudioUnityBridge")]
        private static extern void gs_bridge_request_keyframe();

        [DllImport("GameStudioUnityBridge")]
        private static extern int gs_bridge_configure_background_window(int cloakEnabled);

        [DllImport("GameStudioUnityBridge")]
        private static extern int gs_bridge_inject_pointer(
            int eventType,
            float normX,
            float normY,
            int button,
            int buttonsMask,
            float deltaX,
            float deltaY
        );

        [DllImport("GameStudioUnityBridge")]
        private static extern int gs_bridge_inject_editor_pointer(
            int eventType,
            float screenX,
            float screenY,
            int button,
            int buttonsMask,
            float deltaX,
            float deltaY
        );

        [DllImport("GameStudioUnityBridge", CharSet = CharSet.Ansi)]
        private static extern int gs_bridge_inject_key(
            int eventType,
            int keyCode,
            int modifiersMask,
            int repeat,
            string textUtf8
        );

        public static Rect SimulatedSafeArea { get; private set; }
        public static Vector4 SimulatedSafeAreaInsets { get; private set; }
        public static string SimulatedCutoutType { get; private set; } = "none";
        public static string SimulatedDeviceProfileId { get; private set; } = "responsive";
        public static event Action<Rect, string> OnSimulatedSafeAreaChanged;

        [DllImport("GameStudioUnityBridge")]
        private static extern void gs_bridge_shutdown();

        private static GameStudioLiveBridge _instance;

        private string _host = "127.0.0.1";
        private int _port;
        private string _token = "";
        private string _projectId = "";
        private string _carrier = "standalone_player";
        private bool _backgroundEditor;
        private int _targetFps = 24;
        private int _streamFps = 24;
        private int _jpegQuality = 75;
        private int _captureWidth = 1280;
        private int _captureHeight = 720;
        private int _streamWidth = 1280;
        private int _streamHeight = 720;
        private int _bitrateKbps = 4500;
        private string _captureMode = "mjpeg_binary";

        private bool _nativePluginLoaded;
        private bool _nativeSurfaceCapable;
        private bool _hwEncoderAvailable;
        private string _hwEncoderName = "";
        private string _graphicsApi = "";
        private IntPtr _renderEventFunc = IntPtr.Zero;
        private uint _lastReportedSurfaceGen;
        private int _lastReportedActiveSlot = -1;
        private uint _lastObservedSurfaceGen;
        private int _lastObservedActiveSlot = -1;
        private float _nextCapabilityPollTime;
        private byte[] _pollBuffer = new byte[2 * 1024 * 1024];

        private TcpClient _client;
        private NetworkStream _stream;
        private Thread _readerThread;
        private volatile bool _running;
        private volatile bool _helloSent;
        private volatile bool _streamingActive = true;
        private bool _capturePending;
        private float _capturePendingSince;
        private float _nextCaptureTime;
        private RenderTexture _captureRt;
        private RenderTexture _mjpegRt;
        private bool _isPaused;
        private ushort _mouseButtonsMask;
        private volatile bool _inputResetPending;
        private static readonly List<IPreviewInputAdapter> _customInputAdapters = new List<IPreviewInputAdapter>();
        private static readonly Dictionary<string, Func<IPreviewInputAdapter>> _defaultAdapterFactories = new Dictionary<string, Func<IPreviewInputAdapter>>(StringComparer.Ordinal);
        private static readonly List<IPreviewRenderPipelineAdapter> _renderPipelineAdapters = new List<IPreviewRenderPipelineAdapter>();
        private static readonly object _rpAdapterLock = new object();
        private IPreviewRenderPipelineAdapter _activeRenderPipelineAdapter;
        private static readonly object _inputAdapterLock = new object();
        private readonly List<IPreviewInputAdapter> _inputAdapters = new List<IPreviewInputAdapter>();
        private bool _defaultInputAdaptersRegistered;
        private int _lastAdapterRegistryVersion = -1;
        private static int _adapterRegistryVersion;
        private readonly List<IPreviewInputAdapter> _sortedAdapters = new List<IPreviewInputAdapter>();
        private bool _useOffscreenCameraCapture;
        private float _lastCaptureProgressTime;
        private float _lastCaptureAttemptTime;
        private int _consecutiveCaptureErrors;
        private int _pendingResolutionVerifyFrames;
        private int _lastAppliedWindowWidth;
        private int _lastAppliedWindowHeight;
        private bool _hasSimulatedSafeArea;
        private float _simSafeTopNorm;
        private float _simSafeBottomNorm;
        private float _simSafeLeftNorm;
        private float _simSafeRightNorm;

        private readonly object _sendLock = new object();
        private readonly ConcurrentQueue<string> _incomingJson = new ConcurrentQueue<string>();
        private readonly ConcurrentQueue<IncomingCmd> _incomingInputs = new ConcurrentQueue<IncomingCmd>();
        private readonly ConcurrentQueue<string> _pendingSnapshots = new ConcurrentQueue<string>();

        [RuntimeInitializeOnLoadMethod(RuntimeInitializeLoadType.BeforeSplashScreen)]
        private static void EarlySilentPlayerBootstrap()
        {
#if !UNITY_EDITOR
            try
            {
                bool silent = string.Equals(
                    Environment.GetEnvironmentVariable("GAMESTUDIO_SILENT_PLAYER"),
                    "1",
                    StringComparison.Ordinal
                );
                if (!silent)
                {
                    var args = Environment.GetCommandLineArgs();
                    for (int i = 0; i < args.Length; i++)
                    {
                        if (args[i] == "-gsSilentPlayer" || args[i] == "-gsBridgePort")
                        {
                            silent = true;
                            break;
                        }
                    }
                }
                if (silent)
                {
                    gs_bridge_configure_background_window(1);
                }
            }
            catch { }
#endif
        }

        [RuntimeInitializeOnLoadMethod(RuntimeInitializeLoadType.AfterSceneLoad)]
        private static void AutoBootstrap()
        {
            if (_instance != null) return;
            if (!TryResolveLaunchConfig(out var cfg)) return;
            var go = new GameObject("[GameStudioLiveBridge]");
            DontDestroyOnLoad(go);
            _instance = go.AddComponent<GameStudioLiveBridge>();
            _instance.Initialize(cfg);
        }

        private sealed class BridgeLaunchConfig
        {
            public string host = "127.0.0.1";
            public int port;
            public string token = "";
            public string projectId = "";
            public string carrier = "standalone_player";
            public int fps = 24;
            public int quality = 75;
            public int width = 1280;
            public int height = 720;
            public bool hasSafeArea;
            public float safeTop;
            public float safeBottom;
            public float safeLeft;
            public float safeRight;
            public string cutoutType = "none";
            public string profileId = "responsive";
            public bool backgroundEditor;
        }

        [Serializable]
        private sealed class AttachFilePayload
        {
            public string host;
            public int port;
            public string token;
            public string projectId;
            public int targetFps;
            public int quality;
            public int width;
            public int height;
            public bool autoEnterPlay;
            public bool backgroundEditor;
            public string sceneName;
            public int bridgeVersion;
            public bool hasSafeArea;
            public float safeTop;
            public float safeBottom;
            public float safeLeft;
            public float safeRight;
            public string cutoutType;
            public string profileId;
        }

        private static bool ResolveIsBackgroundEditor(bool attachFlag)
        {
#if UNITY_EDITOR
            return attachFlag
                || Application.isBatchMode
                || string.Equals(Environment.GetEnvironmentVariable("GAMESTUDIO_BACKGROUND_EDITOR"), "1", StringComparison.Ordinal);
#else
            return false;
#endif
        }

        private static bool TryResolveLaunchConfig(out BridgeLaunchConfig cfg)
        {
            cfg = new BridgeLaunchConfig();
            var args = Environment.GetCommandLineArgs();
            for (int i = 0; i < args.Length; i++)
            {
                string a = args[i];
                string next = i + 1 < args.Length ? args[i + 1] : null;
                if (a == "-gsBridgeHost" && !string.IsNullOrEmpty(next)) cfg.host = next;
                else if (a == "-gsBridgePort" && int.TryParse(next, out int p)) cfg.port = p;
                else if (a == "-gsBridgeToken" && !string.IsNullOrEmpty(next)) cfg.token = next;
                else if (a == "-gsProjectId" && !string.IsNullOrEmpty(next)) cfg.projectId = next;
                else if (a == "-gsFps" && int.TryParse(next, out int f)) cfg.fps = Mathf.Clamp(f, 5, 120);
                else if (a == "-gsQuality" && int.TryParse(next, out int q)) cfg.quality = Mathf.Clamp(q, 30, 95);
                else if (a == "-gsWidth" && int.TryParse(next, out int w)) cfg.width = Mathf.Clamp(w, 320, MAX_CAPTURE_DIM);
                else if (a == "-gsHeight" && int.TryParse(next, out int h)) cfg.height = Mathf.Clamp(h, 240, MAX_CAPTURE_DIM);
            }
            if (cfg.port > 0 && !string.IsNullOrEmpty(cfg.token))
            {
                cfg.carrier = "standalone_player";
                return true;
            }

            // Editor attach mode: check GAMESTUDIO_LIVE_ATTACH_FILE env first, then direct live-attach.json,
            // then immediate non-.app subdirectories (never recurse into standalone-player/*.app bundles).
            var attachFiles = new List<string>();
            var envAttachPath = Environment.GetEnvironmentVariable("GAMESTUDIO_LIVE_ATTACH_FILE");
            if (!string.IsNullOrEmpty(envAttachPath) && File.Exists(envAttachPath))
            {
                attachFiles.Add(envAttachPath);
            }
            var projectDir = Directory.GetParent(Application.dataPath)?.FullName;
            var candidates = new List<string>();
            if (!string.IsNullOrEmpty(projectDir))
            {
                candidates.Add(Path.Combine(projectDir, ".gamestudio", "unity-previews"));
                var parentDir = Directory.GetParent(projectDir)?.FullName;
                if (!string.IsNullOrEmpty(parentDir))
                {
                    candidates.Add(Path.Combine(parentDir, ".gamestudio", "unity-previews"));
                }
            }
            foreach (var root in candidates)
            {
                try
                {
                    if (!Directory.Exists(root)) continue;
                    var directFile = Path.Combine(root, "live-attach.json");
                    if (File.Exists(directFile) && !attachFiles.Contains(directFile))
                    {
                        attachFiles.Add(directFile);
                    }
                    foreach (var subDir in Directory.GetDirectories(root))
                    {
                        var dirName = Path.GetFileName(subDir);
                        if (string.Equals(dirName, "standalone-player", StringComparison.OrdinalIgnoreCase)) continue;
                        if (dirName.EndsWith(".app", StringComparison.OrdinalIgnoreCase)) continue;
                        var subFile = Path.Combine(subDir, "live-attach.json");
                        if (File.Exists(subFile) && !attachFiles.Contains(subFile))
                        {
                            attachFiles.Add(subFile);
                        }
                    }
                }
                catch { }
            }
            attachFiles.Sort((a, b) => File.GetLastWriteTimeUtc(b).CompareTo(File.GetLastWriteTimeUtc(a)));
            foreach (var file in attachFiles)
            {
                try
                {
                    var parsed = JsonUtility.FromJson<AttachFilePayload>(File.ReadAllText(file, Encoding.UTF8));
                    if (parsed != null && parsed.port > 0 && !string.IsNullOrEmpty(parsed.token))
                    {
                        cfg.host = string.IsNullOrEmpty(parsed.host) ? "127.0.0.1" : parsed.host;
                        cfg.port = parsed.port;
                        cfg.token = parsed.token;
                        cfg.projectId = parsed.projectId ?? "";
                        cfg.carrier = "editor_attach";
                        cfg.fps = parsed.targetFps > 0 ? Mathf.Clamp(parsed.targetFps, 5, 120) : 24;
                        cfg.quality = parsed.quality > 0 ? Mathf.Clamp(parsed.quality, 30, 95) : 75;
                        cfg.width = parsed.width > 0 ? Mathf.Clamp(parsed.width, 160, MAX_CAPTURE_DIM) : 1280;
                        cfg.height = parsed.height > 0 ? Mathf.Clamp(parsed.height, 120, MAX_CAPTURE_DIM) : 720;
                        cfg.hasSafeArea = parsed.hasSafeArea;
                        cfg.safeTop = parsed.safeTop;
                        cfg.safeBottom = parsed.safeBottom;
                        cfg.safeLeft = parsed.safeLeft;
                        cfg.safeRight = parsed.safeRight;
                        cfg.cutoutType = string.IsNullOrEmpty(parsed.cutoutType) ? "none" : parsed.cutoutType;
                        cfg.profileId = string.IsNullOrEmpty(parsed.profileId) ? "responsive" : parsed.profileId;
                        cfg.backgroundEditor = ResolveIsBackgroundEditor(parsed.backgroundEditor);
                        return true;
                    }
                }
                catch { }
            }
            return false;
        }

        public static void FitWithinBoxPreservingAspect(int w, int h, int maxW, int maxH, out int outW, out int outH)
        {
            int safeMaxW = Mathf.Max(160, (maxW / 2) * 2);
            int safeMaxH = Mathf.Max(120, (maxH / 2) * 2);
            if (w <= 0 || h <= 0)
            {
                outW = Mathf.Min(1280, safeMaxW);
                outH = Mathf.Min(720, safeMaxH);
                return;
            }
            float scale = Mathf.Min(1f, Mathf.Min((float)safeMaxW / w, (float)safeMaxH / h));
            int sw = Mathf.RoundToInt((w * scale) / 2f) * 2;
            int sh = Mathf.RoundToInt((h * scale) / 2f) * 2;
            outW = Mathf.Clamp(sw, 160, safeMaxW);
            outH = Mathf.Clamp(sh, 120, safeMaxH);
        }

        public static void FitStreamResolution(int w, int h, string mode, out int outW, out int outH)
        {
            if (mode == "mjpeg_binary" || mode == "native_and_mjpeg")
            {
                FitWithinBoxPreservingAspect(w, h, MJPEG_MAX_WIDTH, MJPEG_MAX_HEIGHT, out outW, out outH);
            }
            else if (mode == "hw_h264" || mode == "native_and_h264")
            {
                FitWithinBoxPreservingAspect(w, h, H264_MAX_WIDTH, H264_MAX_HEIGHT, out outW, out outH);
            }
            else
            {
                FitWithinBoxPreservingAspect(w, h, MAX_CAPTURE_DIM, MAX_CAPTURE_DIM, out outW, out outH);
            }
        }

        private void GetDisplaySafeWindowBounds(out int maxW, out int maxH)
        {
            int dispW = 0;
            int dispH = 0;
            try
            {
                if (Display.main != null && Display.main.systemWidth > 0 && Display.main.systemHeight > 0)
                {
                    dispW = Display.main.systemWidth;
                    dispH = Display.main.systemHeight;
                }
            }
            catch { }
            if (dispW <= 0 || dispH <= 0)
            {
                try
                {
                    dispW = Screen.currentResolution.width;
                    dispH = Screen.currentResolution.height;
                }
                catch { }
            }
            if (dispW < 640 || dispH < 480)
            {
                dispW = 1920;
                dispH = 1080;
            }
            maxW = Mathf.Clamp(dispW - 64, 320, MAX_CAPTURE_DIM);
            maxH = Mathf.Clamp(dispH - 120, 240, MAX_CAPTURE_DIM);
        }

        private void RecloakBackgroundWindowIfNeeded()
        {
            if (_nativePluginLoaded && _carrier == "standalone_player")
            {
                try { gs_bridge_configure_background_window(1); }
                catch (DllNotFoundException) { DisableNativePluginFallback(); }
                catch (EntryPointNotFoundException) { DisableNativePluginFallback(); }
                catch { }
            }
        }

        private void ApplySimulatedSafeArea(float topNorm, float bottomNorm, float leftNorm, float rightNorm, string cutoutType, string profileId)
        {
            _hasSimulatedSafeArea = true;
            _simSafeTopNorm = Mathf.Clamp(topNorm, 0f, 0.5f);
            _simSafeBottomNorm = Mathf.Clamp(bottomNorm, 0f, 0.5f);
            _simSafeLeftNorm = Mathf.Clamp(leftNorm, 0f, 0.5f);
            _simSafeRightNorm = Mathf.Clamp(rightNorm, 0f, 0.5f);
            SimulatedCutoutType = string.IsNullOrEmpty(cutoutType) ? "none" : cutoutType;
            SimulatedDeviceProfileId = string.IsNullOrEmpty(profileId) ? "responsive" : profileId;
            UpdateSimulatedSafeAreaRect();
        }

        private void UpdateSimulatedSafeAreaRect()
        {
            float w = Mathf.Max(1, _captureWidth);
            float h = Mathf.Max(1, _captureHeight);
            if (!_hasSimulatedSafeArea)
            {
                SimulatedSafeArea = new Rect(0f, 0f, w, h);
                SimulatedSafeAreaInsets = Vector4.zero;
                return;
            }
            float topPx = _simSafeTopNorm * h;
            float bottomPx = _simSafeBottomNorm * h;
            float leftPx = _simSafeLeftNorm * w;
            float rightPx = _simSafeRightNorm * w;
            float safeW = Mathf.Max(1f, w - leftPx - rightPx);
            float safeH = Mathf.Max(1f, h - topPx - bottomPx);
            // Unity Screen.safeArea uses bottom-left origin
            SimulatedSafeArea = new Rect(leftPx, bottomPx, safeW, safeH);
            SimulatedSafeAreaInsets = new Vector4(topPx, rightPx, bottomPx, leftPx);
            try { OnSimulatedSafeAreaChanged?.Invoke(SimulatedSafeArea, SimulatedCutoutType); } catch { }
        }

#if UNITY_EDITOR
        public static bool ApplyEditorGameViewSize(int width, int height)
        {
            try
            {
                int w = Mathf.Clamp((width / 2) * 2, 160, MAX_CAPTURE_DIM);
                int h = Mathf.Clamp((height / 2) * 2, 120, MAX_CAPTURE_DIM);
                const string label = "GameStudio Preview";
                var editorAsm = typeof(Editor).Assembly;
                var gameViewType = editorAsm.GetType("UnityEditor.GameView");
                var sizesType = editorAsm.GetType("UnityEditor.GameViewSizes");
                var sizeType = editorAsm.GetType("UnityEditor.GameViewSize");
                var sizeEnumType = editorAsm.GetType("UnityEditor.GameViewSizeType");
                if (gameViewType == null || sizesType == null || sizeType == null || sizeEnumType == null)
                {
                    return false;
                }
                var instProp = sizesType.GetProperty("instance", System.Reflection.BindingFlags.Public | System.Reflection.BindingFlags.Static | System.Reflection.BindingFlags.FlattenHierarchy);
                var sizesInst = instProp?.GetValue(null);
                var curGroupProp = sizesType.GetProperty("currentGroup", System.Reflection.BindingFlags.Public | System.Reflection.BindingFlags.Instance);
                var group = curGroupProp?.GetValue(sizesInst);
                if (group == null) return false;

                var gType = group.GetType();
                var getBuiltin = gType.GetMethod("GetBuiltinCount");
                var getTotal = gType.GetMethod("GetTotalCount");
                var getSize = gType.GetMethod("GetGameViewSize");
                var addCustom = gType.GetMethod("AddCustomSize");
                var removeCustom = gType.GetMethod("RemoveCustomSize");
                if (getBuiltin == null || getTotal == null || getSize == null || addCustom == null || removeCustom == null)
                {
                    return false;
                }
                int builtinCount = (int)getBuiltin.Invoke(group, null);
                int totalCount = (int)getTotal.Invoke(group, null);
                var textProp = sizeType.GetProperty("baseText");
                var widthProp = sizeType.GetProperty("width");
                var heightProp = sizeType.GetProperty("height");

                int targetIdx = -1;
                for (int i = builtinCount; i < totalCount; i++)
                {
                    var item = getSize.Invoke(group, new object[] { i });
                    if (item == null) continue;
                    string itemText = textProp?.GetValue(item) as string;
                    if (itemText == label)
                    {
                        int iw = widthProp != null ? (int)widthProp.GetValue(item) : 0;
                        int ih = heightProp != null ? (int)heightProp.GetValue(item) : 0;
                        if (iw == w && ih == h)
                        {
                            targetIdx = i;
                        }
                        else
                        {
                            removeCustom.Invoke(group, new object[] { i });
                            totalCount--;
                        }
                        break;
                    }
                }
                if (targetIdx < 0)
                {
                    var fixedEnum = Enum.ToObject(sizeEnumType, 1);
                    var newSize = Activator.CreateInstance(sizeType, new object[] { fixedEnum, w, h, label });
                    addCustom.Invoke(group, new object[] { newSize });
                    targetIdx = (int)getTotal.Invoke(group, null) - 1;
                }

                EditorWindow gv = null;
                var existing = Resources.FindObjectsOfTypeAll(gameViewType);
                if (existing != null && existing.Length > 0)
                {
                    gv = existing[0] as EditorWindow;
                }
                if (gv == null)
                {
                    gv = EditorWindow.GetWindow(gameViewType, false, "Game", false);
                }
                if (gv == null) return false;
                if (!ResolveIsBackgroundEditor(_instance != null && _instance._backgroundEditor))
                {
                    try { gv.Show(); } catch { }
                }

                var lowResProp = gameViewType.GetProperty("lowResolutionForAspectRatios", System.Reflection.BindingFlags.Public | System.Reflection.BindingFlags.NonPublic | System.Reflection.BindingFlags.Instance);
                if (lowResProp != null && lowResProp.CanWrite)
                {
                    try { lowResProp.SetValue(gv, false); } catch { }
                }

                var sizeCb = gameViewType.GetMethod("SizeSelectionCallback", System.Reflection.BindingFlags.Public | System.Reflection.BindingFlags.NonPublic | System.Reflection.BindingFlags.Instance);
                if (sizeCb != null)
                {
                    sizeCb.Invoke(gv, new object[] { targetIdx, null });
                }
                else
                {
                    var selProp = gameViewType.GetProperty("selectedSizeIndex", System.Reflection.BindingFlags.Public | System.Reflection.BindingFlags.NonPublic | System.Reflection.BindingFlags.Instance);
                    selProp?.SetValue(gv, targetIdx);
                }
                var updateZoom = gameViewType.GetMethod("UpdateZoomAreaAndParent", System.Reflection.BindingFlags.Public | System.Reflection.BindingFlags.NonPublic | System.Reflection.BindingFlags.Instance);
                try { updateZoom?.Invoke(gv, null); } catch { }
                gv.Repaint();
                EditorApplication.QueuePlayerLoopUpdate();
                return true;
            }
            catch
            {
                return false;
            }
        }

        private static bool TryGetEditorGameViewScreenRect(out Rect screenRect)
        {
            screenRect = default;
            try
            {
                var editorAsm = typeof(Editor).Assembly;
                var gameViewType = editorAsm.GetType("UnityEditor.GameView");
                if (gameViewType == null) return false;
                var existing = Resources.FindObjectsOfTypeAll(gameViewType);
                if (existing == null || existing.Length == 0) return false;
                var gv = existing[0] as EditorWindow;
                if (gv == null) return false;
                var pos = gv.position;
                Rect renderRect = new Rect(0f, 21f, pos.width, Mathf.Max(1f, pos.height - 21f));
                const System.Reflection.BindingFlags flags =
                    System.Reflection.BindingFlags.Instance |
                    System.Reflection.BindingFlags.Public |
                    System.Reflection.BindingFlags.NonPublic;
                var targetInViewProp = gameViewType.GetProperty("targetInView", flags);
                if (targetInViewProp != null)
                {
                    var val = (Rect)targetInViewProp.GetValue(gv);
                    if (val.width > 10f && val.height > 10f) renderRect = val;
                }
                else
                {
                    var renderRectProp = gameViewType.GetProperty("gameViewRenderRect", flags);
                    if (renderRectProp != null)
                    {
                        var val = (Rect)renderRectProp.GetValue(gv);
                        if (val.width > 10f && val.height > 10f) renderRect = val;
                    }
                }
                if (renderRect.width <= 10f || renderRect.height <= 10f) return false;
                screenRect = new Rect(pos.x + renderRect.x, pos.y + renderRect.y, renderRect.width, renderRect.height);
                return true;
            }
            catch
            {
                return false;
            }
        }
#endif

        private void ApplyPlayerResolution(int requestedW, int requestedH)
        {
            int reqW = requestedW > 0 ? Mathf.Clamp(requestedW, 160, MAX_CAPTURE_DIM) : _captureWidth;
            int reqH = requestedH > 0 ? Mathf.Clamp(requestedH, 120, MAX_CAPTURE_DIM) : _captureHeight;
            int targetW = (reqW / 2) * 2;
            int targetH = (reqH / 2) * 2;
            if (_carrier == "standalone_player")
            {
                GetDisplaySafeWindowBounds(out int maxWinW, out int maxWinH);
                FitWithinBoxPreservingAspect(targetW, targetH, maxWinW, maxWinH, out targetW, out targetH);
            }
            _captureWidth = Mathf.Clamp(targetW, 160, MAX_CAPTURE_DIM);
            _captureHeight = Mathf.Clamp(targetH, 120, MAX_CAPTURE_DIM);
            FitStreamResolution(_captureWidth, _captureHeight, _captureMode, out _streamWidth, out _streamHeight);
            if (_carrier == "standalone_player")
            {
                try
                {
                    Screen.SetResolution(_captureWidth, _captureHeight, FullScreenMode.Windowed);
                }
                catch { }
                _lastAppliedWindowWidth = _captureWidth;
                _lastAppliedWindowHeight = _captureHeight;
                _pendingResolutionVerifyFrames = 8;
                RecloakBackgroundWindowIfNeeded();
            }
#if UNITY_EDITOR
            else if (_carrier == "editor_attach")
            {
                ApplyEditorGameViewSize(_captureWidth, _captureHeight);
                _lastAppliedWindowWidth = _captureWidth;
                _lastAppliedWindowHeight = _captureHeight;
                _pendingResolutionVerifyFrames = 10;
            }
#endif
            UpdateSimulatedSafeAreaRect();
            ApplyNativeConfig();
        }

        private void SyncActualScreenResolutionIfDiverged(bool forceStateOnSync)
        {
            if (_useOffscreenCameraCapture) return;
#if UNITY_EDITOR
            if (_carrier != "standalone_player" && _carrier != "editor_attach") return;
#else
            if (_carrier != "standalone_player") return;
#endif
            int actualW = Screen.width;
            int actualH = Screen.height;
            if (actualW < 160 || actualH < 120) return;
            if (_pendingResolutionVerifyFrames > 0)
            {
                _pendingResolutionVerifyFrames--;
                if (actualW == _lastAppliedWindowWidth && actualH == _lastAppliedWindowHeight)
                {
                    _pendingResolutionVerifyFrames = 0;
                    return;
                }
                if (_pendingResolutionVerifyFrames > 0) return;
            }
            if (actualW == _captureWidth && actualH == _captureHeight) return;
            _captureWidth = actualW;
            _captureHeight = actualH;
            _lastAppliedWindowWidth = actualW;
            _lastAppliedWindowHeight = actualH;
            FitStreamResolution(_captureWidth, _captureHeight, _captureMode, out _streamWidth, out _streamHeight);
            RecloakBackgroundWindowIfNeeded();
            UpdateSimulatedSafeAreaRect();
            ApplyNativeConfig();
            if (forceStateOnSync && _running)
            {
                SendJson(BuildStateJson(true));
            }
        }

        private System.Collections.IEnumerator StepOneFrameCoroutine()
        {
            Time.timeScale = 1f;
            yield return null;
            Time.timeScale = 0f;
            _isPaused = true;
            SendJson(BuildStateJson(false));
        }

        private void Initialize(BridgeLaunchConfig cfg)
        {
            _host = cfg.host;
            _port = cfg.port;
            _token = cfg.token;
            _projectId = cfg.projectId;
            _carrier = cfg.carrier;
            _targetFps = cfg.fps;
            _streamFps = Mathf.Min(cfg.fps, MJPEG_MAX_FPS);
            _jpegQuality = cfg.quality;
            _captureWidth = cfg.width;
            _captureHeight = cfg.height;
            FitWithinBoxPreservingAspect(cfg.width, cfg.height, MJPEG_MAX_WIDTH, MJPEG_MAX_HEIGHT, out _streamWidth, out _streamHeight);
            _lastCaptureProgressTime = Time.unscaledTime;
            _graphicsApi = SystemInfo.graphicsDeviceType.ToString();

            Application.runInBackground = true;
            Application.logMessageReceived += HandleUnityLog;
            EnsureDefaultInputAdaptersRegistered();
            AttachInputAdapterLifecycles();
            AttachRenderPipelineAdapter();

            ProbeNativePlugin();
            if (cfg.hasSafeArea)
            {
                ApplySimulatedSafeArea(cfg.safeTop, cfg.safeBottom, cfg.safeLeft, cfg.safeRight, cfg.cutoutType, cfg.profileId);
            }
            else
            {
                UpdateSimulatedSafeAreaRect();
            }
            RecloakBackgroundWindowIfNeeded();
#if UNITY_EDITOR
            if (_carrier == "editor_attach")
            {
                _backgroundEditor = ResolveIsBackgroundEditor(cfg.backgroundEditor);
                if (Application.isBatchMode)
                {
                    QualitySettings.vSyncCount = 0;
                    Application.targetFrameRate = Mathf.Clamp(Mathf.Max(60, _streamFps), 30, 120);
                }
                if (_nativePluginLoaded)
                {
                    try
                    {
                        if (_backgroundEditor)
                        {
                            gs_bridge_configure_background_window(3);
                        }
                        else
                        {
                            gs_bridge_configure_background_window(2);
                        }
                    }
                    catch (DllNotFoundException) { DisableNativePluginFallback(); }
                    catch (EntryPointNotFoundException) { DisableNativePluginFallback(); }
                    catch { }
                }
                ApplyEditorGameViewSize(_captureWidth, _captureHeight);
                _lastAppliedWindowWidth = _captureWidth;
                _lastAppliedWindowHeight = _captureHeight;
                _pendingResolutionVerifyFrames = 10;
            }
#endif
            if (_carrier == "standalone_player" && (Screen.width != cfg.width || Screen.height != cfg.height))
            {
                ApplyPlayerResolution(cfg.width, cfg.height);
            }

            Debug.Log("[GameStudioLiveBridge] Initialize carrier=" + _carrier + " target=" + _host + ":" + _port + " size=" + _captureWidth + "x" + _captureHeight + " native=" + _nativePluginLoaded);
            ConnectBridge();
            StartCoroutine(CaptureLoop());
        }

#if UNITY_EDITOR
        public static void EnsureAttachedInEditorPlayMode(
            string host,
            int port,
            string token,
            string projectId,
            int fps,
            int quality,
            int width,
            int height
        )
        {
            EnsureAttachedInEditorPlayMode(host, port, token, projectId, fps, quality, width, height, false, 0f, 0f, 0f, 0f, "none", "responsive");
        }

        public static void EnsureAttachedInEditorPlayMode(
            string host,
            int port,
            string token,
            string projectId,
            int fps,
            int quality,
            int width,
            int height,
            bool hasSafeArea,
            float safeTop,
            float safeBottom,
            float safeLeft,
            float safeRight,
            string cutoutType,
            string profileId,
            bool backgroundEditor = false
        )
        {
            if (port <= 0 || string.IsNullOrEmpty(token)) return;
            string safeHost = string.IsNullOrEmpty(host) ? "127.0.0.1" : host;
            bool resolvedBg = ResolveIsBackgroundEditor(backgroundEditor);
            if (_instance != null)
            {
                _instance._backgroundEditor = resolvedBg;
                if (_instance._running && _instance._port == port && _instance._token == token)
                {
                    return;
                }
                _instance._host = safeHost;
                _instance._port = port;
                _instance._token = token;
                _instance._projectId = projectId ?? "";
                _instance._carrier = "editor_attach";
                _instance._targetFps = Mathf.Clamp(fps > 0 ? fps : 24, 5, 120);
                _instance._jpegQuality = Mathf.Clamp(quality > 0 ? quality : 75, 30, 95);
                if (hasSafeArea)
                {
                    _instance.ApplySimulatedSafeArea(safeTop, safeBottom, safeLeft, safeRight, cutoutType, profileId);
                }
                _instance.ApplyPlayerResolution(width > 0 ? width : 1280, height > 0 ? height : 720);
                _instance.ReconnectBridge();
                return;
            }
            var cfg = new BridgeLaunchConfig
            {
                host = safeHost,
                port = port,
                token = token,
                projectId = projectId ?? "",
                carrier = "editor_attach",
                backgroundEditor = resolvedBg,
                fps = Mathf.Clamp(fps > 0 ? fps : 24, 5, 120),
                quality = Mathf.Clamp(quality > 0 ? quality : 75, 30, 95),
                width = Mathf.Clamp(width > 0 ? width : 1280, 160, MAX_CAPTURE_DIM),
                height = Mathf.Clamp(height > 0 ? height : 720, 120, MAX_CAPTURE_DIM),
                hasSafeArea = hasSafeArea,
                safeTop = safeTop,
                safeBottom = safeBottom,
                safeLeft = safeLeft,
                safeRight = safeRight,
                cutoutType = string.IsNullOrEmpty(cutoutType) ? "none" : cutoutType,
                profileId = string.IsNullOrEmpty(profileId) ? "responsive" : profileId,
            };
            var go = new GameObject("[GameStudioLiveBridge]");
            DontDestroyOnLoad(go);
            _instance = go.AddComponent<GameStudioLiveBridge>();
            _instance.Initialize(cfg);
        }

        private void ReconnectBridge()
        {
            _running = false;
            _helloSent = false;
            try { _stream?.Close(); } catch { }
            try { _client?.Close(); } catch { }
            _stream = null;
            _client = null;
            ConnectBridge();
        }
#endif

        private void ProbeNativePlugin()
        {
            try
            {
                if (gs_bridge_get_capabilities(out var caps) == 0 && caps.native_plugin_loaded != 0)
                {
                    _nativePluginLoaded = true;
                    _nativeSurfaceCapable = caps.native_surface_capable != 0;
                    _hwEncoderAvailable = caps.hw_encoder_available != 0;
                    _hwEncoderName = caps.hw_encoder_name ?? "";
                    if (!string.IsNullOrEmpty(caps.graphics_api)) _graphicsApi = caps.graphics_api;
                    _renderEventFunc = gs_bridge_get_render_event_func();
                    ApplyNativeConfig();
                    return;
                }
            }
            catch (DllNotFoundException)
            {
                DisableNativePluginFallback();
                return;
            }
            catch (EntryPointNotFoundException)
            {
                DisableNativePluginFallback();
                return;
            }
            catch (Exception ex)
            {
                Debug.LogWarning("[GameStudioLiveBridge] Native plugin probe failed: " + ex.Message);
            }
            DisableNativePluginFallback();
        }

        private void DisableNativePluginFallback()
        {
            _nativePluginLoaded = false;
            _nativeSurfaceCapable = false;
            _hwEncoderAvailable = false;
            _hwEncoderName = "";
            _renderEventFunc = IntPtr.Zero;
            _captureMode = "mjpeg_binary";
            FitWithinBoxPreservingAspect(_streamWidth, _streamHeight, MJPEG_MAX_WIDTH, MJPEG_MAX_HEIGHT, out _streamWidth, out _streamHeight);
            _streamFps = Mathf.Min(_streamFps, MJPEG_MAX_FPS);
        }

        private static int ParseModeId(string mode)
        {
            switch (mode)
            {
                case "off": return GS_MODE_OFF;
                case "native_surface": return GS_MODE_NATIVE_SURFACE;
                case "hw_h264": return GS_MODE_HW_H264;
                case "mjpeg_binary": return GS_MODE_MJPEG_BINARY;
                case "native_and_h264": return GS_MODE_NATIVE_AND_H264;
                case "native_and_mjpeg": return GS_MODE_NATIVE_AND_MJPEG;
                default: return GS_MODE_OFF;
            }
        }

        private void ApplyNativeConfig()
        {
            if (!_nativePluginLoaded) return;
            try
            {
                var cfg = new GsBridgeConfig
                {
                    mode = ParseModeId(_captureMode),
                    surface_width = (uint)Mathf.Clamp(_captureWidth, 160, MAX_CAPTURE_DIM),
                    surface_height = (uint)Mathf.Clamp(_captureHeight, 120, MAX_CAPTURE_DIM),
                    stream_width = (uint)Mathf.Clamp(_streamWidth, 160, MAX_CAPTURE_DIM),
                    stream_height = (uint)Mathf.Clamp(_streamHeight, 120, MAX_CAPTURE_DIM),
                    stream_fps = (uint)Mathf.Clamp(_streamFps, 5, 120),
                    bitrate_kbps = (uint)Mathf.Clamp(_bitrateKbps, 500, 25000),
                    quality = Mathf.Clamp(_jpegQuality, 30, 95),
                    project_id = _projectId ?? "",
                };
                gs_bridge_configure(ref cfg);
            }
            catch (DllNotFoundException) { DisableNativePluginFallback(); }
            catch (EntryPointNotFoundException) { DisableNativePluginFallback(); }
            catch { }
        }

        private void ConnectBridge()
        {
            try
            {
                _client = new TcpClient();
                _client.NoDelay = true;
                _client.Connect(_host, _port);
                _stream = _client.GetStream();
                _helloSent = false;
                _running = true;

                // MUST send hello before any Debug.Log so HandleUnityLog never races ahead of auth.
                SendJson(BuildHelloJson());
                _helloSent = true;
                Debug.Log("[GameStudioLiveBridge] Connected to " + _host + ":" + _port + " carrier=" + _carrier);

                _readerThread = new Thread(ReadLoop) { IsBackground = true };
                _readerThread.Start();
            }
            catch (Exception ex)
            {
                Debug.LogWarning("[GameStudioLiveBridge] Bridge connect failed: " + ex.Message);
            }
        }

        private string BuildStateJson(bool syncStreamSize)
        {
            var sceneName = SceneManager.GetActiveScene().path;
            if (string.IsNullOrEmpty(sceneName)) sceneName = SceneManager.GetActiveScene().name;
            string encField = string.IsNullOrEmpty(_hwEncoderName)
                ? "null"
                : "\"" + EscapeJson(_hwEncoderName) + "\"";
            string apiField = string.IsNullOrEmpty(_graphicsApi)
                ? "null"
                : "\"" + EscapeJson(_graphicsApi) + "\"";
            return "{"
                + "\"type\":\"state\","
                + "\"carrier\":\"" + EscapeJson(_carrier) + "\","
                + "\"sceneName\":\"" + EscapeJson(sceneName) + "\","
                + "\"width\":" + _captureWidth + ","
                + "\"height\":" + _captureHeight + ","
                + (syncStreamSize ? "\"syncStreamSize\":true," : "")
                + "\"isPlaying\":true,"
                + "\"isPaused\":" + (_isPaused ? "true" : "false") + ","
                + "\"nativePluginLoaded\":" + (_nativePluginLoaded ? "true" : "false") + ","
                + "\"nativeSurfaceCapable\":" + (_nativeSurfaceCapable ? "true" : "false") + ","
                + "\"hwEncoderAvailable\":" + (_hwEncoderAvailable ? "true" : "false") + ","
                + "\"hwEncoderName\":" + encField + ","
                + "\"graphicsApi\":" + apiField
                + "}";
        }

        private string BuildHelloJson()
        {
            var sceneName = SceneManager.GetActiveScene().path;
            if (string.IsNullOrEmpty(sceneName)) sceneName = SceneManager.GetActiveScene().name;
            string encField = string.IsNullOrEmpty(_hwEncoderName)
                ? "null"
                : "\"" + EscapeJson(_hwEncoderName) + "\"";
            string apiField = string.IsNullOrEmpty(_graphicsApi)
                ? "null"
                : "\"" + EscapeJson(_graphicsApi) + "\"";
            return "{"
                + "\"type\":\"hello\","
                + "\"token\":\"" + EscapeJson(_token) + "\","
                + "\"projectId\":\"" + EscapeJson(_projectId) + "\","
                + "\"carrier\":\"" + EscapeJson(_carrier) + "\","
                + "\"sceneName\":\"" + EscapeJson(sceneName) + "\","
                + "\"width\":" + _captureWidth + ","
                + "\"height\":" + _captureHeight + ","
                + "\"isPlaying\":true,"
                + "\"isPaused\":" + (_isPaused ? "true" : "false") + ","
                + "\"nativePluginLoaded\":" + (_nativePluginLoaded ? "true" : "false") + ","
                + "\"nativeSurfaceCapable\":" + (_nativeSurfaceCapable ? "true" : "false") + ","
                + "\"hwEncoderAvailable\":" + (_hwEncoderAvailable ? "true" : "false") + ","
                + "\"hwEncoderName\":" + encField + ","
                + "\"graphicsApi\":" + apiField
                + "}";
        }

        private void HandleUnityLog(string condition, string stackTrace, LogType type)
        {
            if (!_running || !_helloSent) return;
            string level = type == LogType.Exception ? "exception"
                : type == LogType.Error || type == LogType.Assert ? "error"
                : type == LogType.Warning ? "warning"
                : "log";
            SendJson(
                "{\"type\":\"console\",\"level\":\"" + level
                + "\",\"message\":\"" + EscapeJson(condition)
                + "\",\"stackTrace\":\"" + EscapeJson(stackTrace ?? "") + "\"}"
            );
        }

        private void ReadLoop()
        {
            var header = new byte[5];
            while (_running && _stream != null)
            {
                try
                {
                    if (!ReadExact(_stream, header, 5)) break;
                    byte ch = header[0];
                    int len = (header[1] << 24) | (header[2] << 16) | (header[3] << 8) | header[4];
                    if (len <= 0 || len > 4 * 1024 * 1024) break;
                    var payload = new byte[len];
                    if (!ReadExact(_stream, payload, len)) break;
                    if (ch == CHANNEL_JSON)
                    {
                        _incomingJson.Enqueue(Encoding.UTF8.GetString(payload));
                    }
                }
                catch
                {
                    break;
                }
            }
            _running = false;
            _inputResetPending = true;
        }

        private static bool ReadExact(NetworkStream s, byte[] buf, int count)
        {
            int offset = 0;
            while (offset < count)
            {
                int n = s.Read(buf, offset, count - offset);
                if (n <= 0) return false;
                offset += n;
            }
            return true;
        }

        private void Update()
        {
            if (_inputResetPending)
            {
                _inputResetPending = false;
                ResetAllInputState();
            }
            while (_incomingJson.TryDequeue(out var json))
            {
                ProcessIncomingCommand(json);
            }
            // Isolate every discrete down/up/cancel transition onto its own Unity frame so fast taps,
            // press+move bursts, and rapid key presses never overwrite Began/Moved/Ended within one frame.
            bool handledAnyInput = false;
            while (_incomingInputs.TryPeek(out var inputCmd))
            {
                bool isTransition =
                    inputCmd.inputType == "pointer_down" ||
                    inputCmd.inputType == "pointer_up" ||
                    inputCmd.inputType == "pointer_cancel" ||
                    inputCmd.inputType == "key_down" ||
                    inputCmd.inputType == "key_up";
                if (isTransition && handledAnyInput)
                {
                    break;
                }
                if (!_incomingInputs.TryDequeue(out var dequeued))
                {
                    break;
                }
                HandleInputEvent(dequeued);
                handledAnyInput = true;
                if (isTransition)
                {
                    break;
                }
            }
            RefreshSortedAdaptersIfNeeded();
            for (int i = 0; i < _sortedAdapters.Count; i++)
            {
                try { _sortedAdapters[i].TickFrame(); } catch { }
            }
            if (_nativePluginLoaded && _running)
            {
                DrainNativePackets();
                if (Time.unscaledTime >= _nextCapabilityPollTime)
                {
                    _nextCapabilityPollTime = Time.unscaledTime + 0.5f;
                    PollNativeCapabilitiesIfChanged();
                }
            }
            if (_running)
            {
#if UNITY_EDITOR
                if (_carrier == "editor_attach" && ((_streamingActive && _captureMode != "off") || handledAnyInput || _incomingInputs.Count > 0 || _pendingSnapshots.Count > 0))
                {
                    EditorApplication.QueuePlayerLoopUpdate();
                }
#endif
                SyncActualScreenResolutionIfDiverged(true);
            }
        }

        [Serializable]
        private sealed class IncomingCmd
        {
            public string type;
            public bool active;
            public string mode;
            public string requestId;
            public string action;
            public string sceneName;
            public int fps;
            public int quality;
            public int width;
            public int height;
            public int surfaceWidth;
            public int surfaceHeight;
            public int streamWidth;
            public int streamHeight;
            public int streamFps;
            public int bitrateKbps;
            public string inputType;
            public float x;
            public float y;
            public int button;
            public int buttons = -1;
            public float deltaX;
            public float deltaY;
            public int deltaMode;
            public int modifiers;
            public bool shiftKey;
            public bool ctrlKey;
            public bool altKey;
            public bool metaKey;
            public int pointerId;
            public string pointerType;
            public int clickCount = 1;
            public float pressure = 1f;
            public bool repeat;
            public bool focused = true;
            public string code;
            public string key;
            public string text;
            public bool hasSafeArea;
            public float safeTop;
            public float safeBottom;
            public float safeLeft;
            public float safeRight;
            public string cutoutType;
            public string profileId;
        }

        private void ProcessIncomingCommand(string json)
        {
            IncomingCmd cmd;
            try { cmd = JsonUtility.FromJson<IncomingCmd>(json); }
            catch { return; }
            if (cmd == null) return;

            if (cmd.type == "set_stream_mode")
            {
                ApplyStreamModeCommand(cmd);
                return;
            }

            if (cmd.type == "set_streaming")
            {
                bool wasActive = _streamingActive && _captureMode != "off";
                _streamingActive = cmd.active;
                if (!cmd.active)
                {
                    _captureMode = "off";
                    ApplyNativeConfig();
                }
                else if (_captureMode == "off")
                {
                    _captureMode = "mjpeg_binary";
                    ApplyNativeConfig();
                }
                if (!wasActive && _streamingActive && _captureMode != "off")
                {
                    _lastCaptureAttemptTime = 0f;
                    _lastCaptureProgressTime = Time.unscaledTime;
                }
                return;
            }

            if (cmd.type == "request_keyframe")
            {
                if (_nativePluginLoaded)
                {
                    try { gs_bridge_request_keyframe(); }
                    catch (DllNotFoundException) { DisableNativePluginFallback(); }
                    catch { }
                }
                return;
            }

            if (cmd.type == "request_snapshot")
            {
                if (!string.IsNullOrEmpty(cmd.requestId))
                {
                    _pendingSnapshots.Enqueue(cmd.requestId);
                }
                return;
            }

            if (cmd.type == "control")
            {
                HandleControlCommand(cmd);
                return;
            }

            if (cmd.type == "input")
            {
                _incomingInputs.Enqueue(cmd);
            }
        }

        private void ApplyStreamModeCommand(IncomingCmd cmd)
        {
            string requested = string.IsNullOrEmpty(cmd.mode) ? "off" : cmd.mode;
            if (!_nativePluginLoaded && (requested == "native_surface" || requested == "hw_h264" || requested == "native_and_h264"))
            {
                requested = "mjpeg_binary";
            }
            else if (!_nativePluginLoaded && requested == "native_and_mjpeg")
            {
                requested = "mjpeg_binary";
            }

            bool wasActive = _streamingActive && _captureMode != "off";
            _captureMode = requested;
            _streamingActive = requested != "off";
            if (!wasActive && _streamingActive)
            {
                _lastCaptureAttemptTime = 0f;
                _lastCaptureProgressTime = Time.unscaledTime;
            }

            if (cmd.surfaceWidth > 0) _captureWidth = Mathf.Clamp(cmd.surfaceWidth, 160, MAX_CAPTURE_DIM);
            if (cmd.surfaceHeight > 0) _captureHeight = Mathf.Clamp(cmd.surfaceHeight, 120, MAX_CAPTURE_DIM);
            if (cmd.streamWidth > 0) _streamWidth = Mathf.Clamp(cmd.streamWidth, 160, MAX_CAPTURE_DIM);
            if (cmd.streamHeight > 0) _streamHeight = Mathf.Clamp(cmd.streamHeight, 120, MAX_CAPTURE_DIM);
            if (cmd.streamFps > 0) _streamFps = Mathf.Clamp(cmd.streamFps, 5, 120);
            if (cmd.bitrateKbps > 0) _bitrateKbps = Mathf.Clamp(cmd.bitrateKbps, 500, 25000);
            if (cmd.quality > 0) _jpegQuality = Mathf.Clamp(cmd.quality, 30, 95);

            FitStreamResolution(_streamWidth, _streamHeight, _captureMode, out _streamWidth, out _streamHeight);
            bool usesMjpeg = _captureMode == "mjpeg_binary" || _captureMode == "native_and_mjpeg";
            if (usesMjpeg)
            {
                _streamFps = Mathf.Min(_streamFps, MJPEG_MAX_FPS);
            }

            bool wantsNative = _captureMode == "native_surface" || _captureMode == "native_and_h264" || _captureMode == "native_and_mjpeg";
            if (wantsNative)
            {
                _lastReportedSurfaceGen = 0;
                _lastReportedActiveSlot = -1;
            }
            ApplyNativeConfig();
        }

        private void HandleControlCommand(IncomingCmd cmd)
        {
            switch (cmd.action)
            {
                case "pause":
                    _isPaused = true;
#if UNITY_EDITOR
                    EditorApplication.isPaused = true;
#else
                    Time.timeScale = 0f;
#endif
                    break;
                case "play":
                    _isPaused = false;
#if UNITY_EDITOR
                    EditorApplication.isPaused = false;
#else
                    Time.timeScale = 1f;
#endif
                    break;
                case "step":
                    _isPaused = true;
#if UNITY_EDITOR
                    EditorApplication.Step();
#else
                    StartCoroutine(StepOneFrameCoroutine());
                    return;
#endif
                    break;
                case "reload_scene":
                    SceneManager.LoadScene(SceneManager.GetActiveScene().buildIndex);
                    break;
                case "load_scene":
                    if (!string.IsNullOrEmpty(cmd.sceneName))
                    {
                        var sceneShort = Path.GetFileNameWithoutExtension(cmd.sceneName);
                        SceneManager.LoadScene(sceneShort);
                    }
                    break;
                case "set_quality":
                    if (cmd.fps > 0)
                    {
                        _targetFps = Mathf.Clamp(cmd.fps, 5, 120);
                        _streamFps = (_captureMode == "mjpeg_binary" || _captureMode == "native_and_mjpeg")
                            ? Mathf.Min(_targetFps, MJPEG_MAX_FPS)
                            : _targetFps;
                    }
                    if (cmd.quality > 0) _jpegQuality = Mathf.Clamp(cmd.quality, 30, 95);
                    ApplyNativeConfig();
                    break;
                case "exit_play":
                    ResetAllInputState();
#if UNITY_EDITOR
                    SessionState.SetBool("GameStudio.LivePreview.AutoEnteredPlay", false);
                    EditorApplication.isPlaying = false;
#endif
                    return;
                case "refresh_assets":
#if UNITY_EDITOR
                    AssetDatabase.Refresh();
#endif
                    return;
                case "set_resolution":
                    if (cmd.hasSafeArea)
                    {
                        ApplySimulatedSafeArea(cmd.safeTop, cmd.safeBottom, cmd.safeLeft, cmd.safeRight, cmd.cutoutType, cmd.profileId);
                    }
                    ApplyPlayerResolution(cmd.width, cmd.height);
                    SendJson(BuildStateJson(true));
                    return;
            }
            SendJson(BuildHelloJson());
        }

        internal bool IsNativePluginLoaded => _nativePluginLoaded;

        internal static int NativeInjectKey(int eventType, int keyCode, int modifiersMask, int repeat, string textUtf8)
        {
            return gs_bridge_inject_key(eventType, keyCode, modifiersMask, repeat, textUtf8);
        }

        internal static int NativeInjectPointer(int eventType, float normX, float normY, int button, int buttonsMask, float deltaX, float deltaY)
        {
            return gs_bridge_inject_pointer(eventType, normX, normY, button, buttonsMask, deltaX, deltaY);
        }

        internal static int NativeInjectEditorPointer(int eventType, float screenX, float screenY, int button, int buttonsMask, float deltaX, float deltaY)
        {
            return gs_bridge_inject_editor_pointer(eventType, screenX, screenY, button, buttonsMask, deltaX, deltaY);
        }

        public static void RegisterDefaultInputAdapterFactory(string adapterId, Func<IPreviewInputAdapter> factory)
        {
            if (string.IsNullOrEmpty(adapterId) || factory == null) return;
            lock (_inputAdapterLock)
            {
                _defaultAdapterFactories[adapterId] = factory;
                _adapterRegistryVersion++;
            }
        }

        public static void RegisterRenderPipelineAdapter(IPreviewRenderPipelineAdapter adapter)
        {
            if (adapter == null || string.IsNullOrEmpty(adapter.AdapterId)) return;
            lock (_rpAdapterLock)
            {
                _renderPipelineAdapters.RemoveAll(a => a == null || string.Equals(a.AdapterId, adapter.AdapterId, StringComparison.Ordinal));
                _renderPipelineAdapters.Add(adapter);
            }
        }

        public static void UnregisterRenderPipelineAdapter(string adapterId)
        {
            if (string.IsNullOrEmpty(adapterId)) return;
            lock (_rpAdapterLock)
            {
                _renderPipelineAdapters.RemoveAll(a => a == null || string.Equals(a.AdapterId, adapterId, StringComparison.Ordinal));
            }
        }

        private IPreviewRenderPipelineAdapter ResolveActiveRenderPipelineAdapter()
        {
            var candidates = new List<IPreviewRenderPipelineAdapter>();
            lock (_rpAdapterLock)
            {
                candidates.AddRange(_renderPipelineAdapters);
            }
            candidates.Add(new SrpRenderPipelineAdapter());
            candidates.Add(new BuiltInRenderPipelineAdapter());
            candidates.Sort((a, b) => b.Priority.CompareTo(a.Priority));
            for (int i = 0; i < candidates.Count; i++)
            {
                var c = candidates[i];
                if (c != null && c.IsActive) return c;
            }
            return new BuiltInRenderPipelineAdapter();
        }

        private void AttachRenderPipelineAdapter()
        {
            DetachRenderPipelineAdapter();
            _activeRenderPipelineAdapter = ResolveActiveRenderPipelineAdapter();
            try
            {
                _activeRenderPipelineAdapter.Attach(_ =>
                {
                    _lastCaptureProgressTime = Time.unscaledTime;
                });
            }
            catch { }
        }

        private void DetachRenderPipelineAdapter()
        {
            if (_activeRenderPipelineAdapter == null) return;
            try { _activeRenderPipelineAdapter.Detach(); } catch { }
            _activeRenderPipelineAdapter = null;
        }

        public static void RegisterInputAdapter(IPreviewInputAdapter adapter)
        {
            if (adapter == null || string.IsNullOrEmpty(adapter.AdapterId)) return;
            lock (_inputAdapterLock)
            {
                _customInputAdapters.RemoveAll(a => a == null || string.Equals(a.AdapterId, adapter.AdapterId, StringComparison.Ordinal));
                _customInputAdapters.Add(adapter);
                _adapterRegistryVersion++;
            }
        }

        public static void UnregisterInputAdapter(string adapterId)
        {
            if (string.IsNullOrEmpty(adapterId)) return;
            lock (_inputAdapterLock)
            {
                _customInputAdapters.RemoveAll(a => a == null || string.Equals(a.AdapterId, adapterId, StringComparison.Ordinal));
                _adapterRegistryVersion++;
            }
        }

        private IPreviewInputAdapter GetInputAdapter(string adapterId)
        {
            RefreshSortedAdaptersIfNeeded();
            for (int i = 0; i < _sortedAdapters.Count; i++)
            {
                if (string.Equals(_sortedAdapters[i].AdapterId, adapterId, StringComparison.Ordinal))
                {
                    return _sortedAdapters[i];
                }
            }
            return null;
        }

        private void EnsureDefaultInputAdaptersRegistered()
        {
            if (_defaultInputAdaptersRegistered) return;
            _defaultInputAdaptersRegistered = true;
#if ENABLE_LEGACY_INPUT_MANAGER
            _inputAdapters.Add(new LegacySimulatedTouchInputAdapter());
#endif
            _inputAdapters.Add(new NativeOsInputAdapter(this));
            _inputAdapters.Add(new UruiReflectionInputAdapter());
            lock (_inputAdapterLock)
            {
                foreach (var kv in _defaultAdapterFactories)
                {
                    if (kv.Value == null) continue;
                    try
                    {
                        var created = kv.Value();
                        if (created != null && !string.IsNullOrEmpty(created.AdapterId))
                        {
                            _inputAdapters.RemoveAll(a => a == null || string.Equals(a.AdapterId, created.AdapterId, StringComparison.Ordinal));
                            _inputAdapters.Add(created);
                        }
                    }
                    catch { }
                }
            }
            _lastAdapterRegistryVersion = -1;
            RefreshSortedAdaptersIfNeeded();
        }

        private void AttachInputAdapterLifecycles()
        {
            RefreshSortedAdaptersIfNeeded();
            for (int i = 0; i < _sortedAdapters.Count; i++)
            {
                if (_sortedAdapters[i] is IPreviewInputAdapterLifecycle lifecycle)
                {
                    try { lifecycle.OnBridgeAttached(_carrier); } catch { }
                }
            }
        }

        private void RefreshSortedAdaptersIfNeeded()
        {
            int curVersion;
            lock (_inputAdapterLock)
            {
                curVersion = _adapterRegistryVersion;
            }
            if (_lastAdapterRegistryVersion == curVersion && _sortedAdapters.Count > 0)
            {
                return;
            }
            _lastAdapterRegistryVersion = curVersion;
            _sortedAdapters.Clear();
            var byId = new Dictionary<string, IPreviewInputAdapter>(StringComparer.Ordinal);
            for (int i = 0; i < _inputAdapters.Count; i++)
            {
                var a = _inputAdapters[i];
                if (a != null && !string.IsNullOrEmpty(a.AdapterId)) byId[a.AdapterId] = a;
            }
            lock (_inputAdapterLock)
            {
                for (int i = 0; i < _customInputAdapters.Count; i++)
                {
                    var a = _customInputAdapters[i];
                    if (a != null && !string.IsNullOrEmpty(a.AdapterId)) byId[a.AdapterId] = a;
                }
            }
            _sortedAdapters.AddRange(byId.Values);
            _sortedAdapters.Sort((a, b) => b.Priority.CompareTo(a.Priority));
        }

        private static int ComputeModifiersMask(IncomingCmd cmd)
        {
            int mask = cmd.modifiers & 15;
            if (cmd.shiftKey) mask |= 1;
            if (cmd.ctrlKey) mask |= 2;
            if (cmd.altKey) mask |= 4;
            if (cmd.metaKey) mask |= 8;
            return mask;
        }

        public static int MapDomCodeToJsKeyCode(string code, string key)
        {
            if (!string.IsNullOrEmpty(code))
            {
                if (code.Length == 4 && code.StartsWith("Key", StringComparison.Ordinal))
                {
                    char c = char.ToUpperInvariant(code[3]);
                    if (c >= 'A' && c <= 'Z') return c;
                }
                if (code.Length == 6 && code.StartsWith("Digit", StringComparison.Ordinal))
                {
                    char d = code[5];
                    if (d >= '0' && d <= '9') return d;
                }
                switch (code)
                {
                    case "Space": return 32;
                    case "Enter":
                    case "NumpadEnter": return 13;
                    case "Escape": return 27;
                    case "Tab": return 9;
                    case "Backspace": return 8;
                    case "Delete": return 46;
                    case "Home": return 36;
                    case "End": return 35;
                    case "PageUp": return 33;
                    case "PageDown": return 34;
                    case "ArrowLeft": return 37;
                    case "ArrowUp": return 38;
                    case "ArrowRight": return 39;
                    case "ArrowDown": return 40;
                    case "ShiftLeft":
                    case "ShiftRight": return 16;
                    case "ControlLeft":
                    case "ControlRight": return 17;
                    case "AltLeft":
                    case "AltRight": return 18;
                    case "MetaLeft":
                    case "MetaRight": return 91;
                    case "CapsLock": return 20;
                    case "Minus": return 189;
                    case "Equal": return 187;
                    case "BracketLeft": return 219;
                    case "BracketRight": return 221;
                    case "Backslash": return 220;
                    case "Semicolon": return 186;
                    case "Quote": return 222;
                    case "Comma": return 188;
                    case "Period": return 190;
                    case "Slash": return 191;
                    case "Backquote": return 192;
                    case "F1": return 112;
                    case "F2": return 113;
                    case "F3": return 114;
                    case "F4": return 115;
                    case "F5": return 116;
                    case "F6": return 117;
                    case "F7": return 118;
                    case "F8": return 119;
                    case "F9": return 120;
                    case "F10": return 121;
                    case "F11": return 122;
                    case "F12": return 123;
                }
            }
            if (!string.IsNullOrEmpty(key) && key.Length == 1)
            {
                char ch = char.ToUpperInvariant(key[0]);
                if ((ch >= 'A' && ch <= 'Z') || (ch >= '0' && ch <= '9')) return ch;
                if (ch == ' ') return 32;
            }
            return 0;
        }

        private void ResetAllInputState()
        {
            _mouseButtonsMask = 0;
            EnsureDefaultInputAdaptersRegistered();
            RefreshSortedAdaptersIfNeeded();
            for (int i = 0; i < _sortedAdapters.Count; i++)
            {
                try { _sortedAdapters[i].ResetState(); } catch { }
            }
        }

        private void HandleInputEvent(IncomingCmd cmd)
        {
            EnsureDefaultInputAdaptersRegistered();
            if (cmd.inputType == "focus_change")
            {
                if (!cmd.focused)
                {
                    ResetAllInputState();
                }
                return;
            }

            float normX = Mathf.Clamp01(cmd.x);
            float normY = Mathf.Clamp01(cmd.y);
            float px = normX * Screen.width;
            float py = (1f - normY) * Screen.height;
            var screenPos = new Vector2(px, py);
            int btn = Mathf.Clamp(cmd.button, 0, 2);
            bool isTouch = string.Equals(cmd.pointerType, "touch", StringComparison.OrdinalIgnoreCase);

            if (!isTouch)
            {
                if (cmd.inputType == "pointer_down")
                {
                    _mouseButtonsMask |= (ushort)(1 << btn);
                }
                else if (cmd.inputType == "pointer_up" || cmd.inputType == "pointer_cancel")
                {
                    _mouseButtonsMask &= (ushort)~(1 << btn);
                }
                else if (cmd.inputType == "pointer_move" && cmd.buttons >= 0)
                {
                    _mouseButtonsMask = (ushort)(cmd.buttons & 7);
                }
            }

            bool forceDirectUiDispatch = false;
#if UNITY_EDITOR
            forceDirectUiDispatch = _backgroundEditor || Application.isBatchMode;
#endif
            var ev = new PreviewInputEvent
            {
                InputType = cmd.inputType ?? "",
                NormX = normX,
                NormY = normY,
                ScreenPos = screenPos,
                Button = btn,
                ButtonsMask = _mouseButtonsMask,
                PointerId = cmd.pointerId,
                PointerType = isTouch ? "touch" : (string.IsNullOrEmpty(cmd.pointerType) ? "mouse" : cmd.pointerType),
                ClickCount = Mathf.Clamp(cmd.clickCount <= 0 ? 1 : cmd.clickCount, 1, 4),
                Pressure = Mathf.Clamp01(cmd.pressure <= 0f && cmd.inputType == "pointer_down" ? 1f : cmd.pressure),
                DeltaX = cmd.deltaX,
                DeltaY = cmd.deltaY,
                DeltaMode = cmd.deltaMode,
                ModifiersMask = ComputeModifiersMask(cmd),
                Code = cmd.code ?? "",
                Key = cmd.key ?? "",
                Repeat = cmd.repeat,
                Text = cmd.text ?? "",
                Focused = cmd.focused,
            };

            var ctx = new PreviewInputContext
            {
                Carrier = _carrier,
                BackgroundEditor = _backgroundEditor,
                NativePluginLoaded = _nativePluginLoaded,
                IsFocused = Application.isFocused,
                ForceDirectUiDispatch = forceDirectUiDispatch,
            };

            bool legacyTouchInjected = false;
            RefreshSortedAdaptersIfNeeded();
            for (int i = 0; i < _sortedAdapters.Count; i++)
            {
                var adapter = _sortedAdapters[i];
                if (adapter == null || !adapter.IsAvailable) continue;
                try
                {
                    bool handled = adapter.HandleEvent(in ev, ctx);
                    if (handled && string.Equals(adapter.AdapterId, "legacy_simulated_touch", StringComparison.Ordinal))
                    {
                        legacyTouchInjected = true;
                        ctx.LegacyTouchInjected = true;
                    }
                }
                catch { }
            }
            if (legacyTouchInjected)
            {
                ctx.LegacyTouchInjected = true;
            }
        }


        private void EnsureRenderTarget(ref RenderTexture rt, int width, int height)
        {
            if (rt == null || rt.width != width || rt.height != height)
            {
                if (rt != null)
                {
                    rt.Release();
                    Destroy(rt);
                }
                rt = new RenderTexture(width, height, 24, RenderTextureFormat.BGRA32);
                rt.Create();
            }
        }

        // Dedicated RGBA/ARGB32 target for AsyncGPUReadback so Metal never logs
        // "'B8G8R8A8_SRGB' doesn't support ReadPixels usage on this platform."
        private void EnsureReadbackTarget(ref RenderTexture rt, int width, int height)
        {
            if (rt == null || rt.width != width || rt.height != height)
            {
                if (rt != null)
                {
                    rt.Release();
                    Destroy(rt);
                }
                rt = new RenderTexture(width, height, 0, RenderTextureFormat.ARGB32);
                rt.Create();
            }
        }

        private static bool _screenCaptureResolved;
        private static Action<RenderTexture> _captureScreenshotIntoRt;

        private static Action<RenderTexture> ResolveScreenCaptureDelegate()
        {
            if (_screenCaptureResolved) return _captureScreenshotIntoRt;
            _screenCaptureResolved = true;
            try
            {
                var scType = Type.GetType("UnityEngine.ScreenCapture, UnityEngine.ScreenCaptureModule");
                var method = scType?.GetMethod("CaptureScreenshotIntoRenderTexture", new[] { typeof(RenderTexture) });
                if (method != null)
                {
                    _captureScreenshotIntoRt = (Action<RenderTexture>)Delegate.CreateDelegate(typeof(Action<RenderTexture>), method);
                }
            }
            catch
            {
                _captureScreenshotIntoRt = null;
            }
            return _captureScreenshotIntoRt;
        }

        // Returns true if captured via offscreen Camera.Render() (bottom-up RT on Metal/D3D11),
        // or false if captured via ScreenCapture.CaptureScreenshotIntoRenderTexture (top-down backbuffer copy on Metal/D3D11).
        private bool CaptureFrameIntoTarget(RenderTexture target, bool trackProgress = true)
        {
            var adapter = _activeRenderPipelineAdapter ?? ResolveActiveRenderPipelineAdapter();
            bool allowScreenCapture = !_useOffscreenCameraCapture;
            bool usedOffscreenCamera = true;
            bool captured = adapter.TryCaptureFrame(
                target,
                allowScreenCapture,
                rt =>
                {
                    var captureFn = ResolveScreenCaptureDelegate();
                    if (captureFn == null)
                    {
                        // Project omits optional com.unity.modules.screencapture; switch to offscreen camera capture
                        _useOffscreenCameraCapture = true;
                        return false;
                    }
                    try
                    {
                        captureFn(rt);
                        return true;
                    }
                    catch
                    {
                        _consecutiveCaptureErrors++;
                        if (_consecutiveCaptureErrors >= 3)
                        {
                            _useOffscreenCameraCapture = true;
                        }
                        return false;
                    }
                },
                out usedOffscreenCamera
            );
            if (trackProgress && captured)
            {
                _lastCaptureAttemptTime = Time.unscaledTime;
                if (usedOffscreenCamera)
                {
                    _lastCaptureProgressTime = Time.unscaledTime;
                }
            }
            return usedOffscreenCamera;
        }

        private bool PollNativeCapabilitiesIfChanged()
        {
            if (!_nativePluginLoaded) return false;
            try
            {
                if (gs_bridge_get_capabilities(out var caps) == 0)
                {
                    bool newNativeCapable = caps.native_plugin_loaded != 0 && caps.native_surface_capable != 0;
                    bool newHwAvailable = caps.native_plugin_loaded != 0 && caps.hw_encoder_available != 0;
                    string newHwName = caps.hw_encoder_name ?? "";
                    string newApi = !string.IsNullOrEmpty(caps.graphics_api) ? caps.graphics_api : _graphicsApi;
                    if (newNativeCapable != _nativeSurfaceCapable ||
                        newHwAvailable != _hwEncoderAvailable ||
                        newHwName != _hwEncoderName ||
                        newApi != _graphicsApi)
                    {
                        _nativeSurfaceCapable = newNativeCapable;
                        _hwEncoderAvailable = newHwAvailable;
                        _hwEncoderName = newHwName;
                        _graphicsApi = newApi;
                        if (_running) SendJson(BuildHelloJson());
                        return true;
                    }
                }
            }
            catch (DllNotFoundException)
            {
                DisableNativePluginFallback();
                if (_running) SendJson(BuildHelloJson());
                return true;
            }
            catch (EntryPointNotFoundException)
            {
                DisableNativePluginFallback();
                if (_running) SendJson(BuildHelloJson());
                return true;
            }
            catch { }
            return false;
        }

        private void EmitSurfaceInfoIfUpdated()
        {
            if (!_nativePluginLoaded) return;
            try
            {
                if (gs_bridge_get_surface_info(out var info) == 0 && info.kind != 0)
                {
                    if (info.generation != _lastObservedSurfaceGen || info.active_slot != _lastObservedActiveSlot)
                    {
                        _lastObservedSurfaceGen = info.generation;
                        _lastObservedActiveSlot = info.active_slot;
                        _lastCaptureProgressTime = Time.unscaledTime;
                        _consecutiveCaptureErrors = 0;
                    }
                    bool shouldEmit = info.kind == 1
                        ? (info.generation != _lastReportedSurfaceGen || info.active_slot != _lastReportedActiveSlot)
                        : (info.generation != _lastReportedSurfaceGen);
                    if (!shouldEmit)
                    {
                        return;
                    }
                    _lastReportedSurfaceGen = info.generation;
                    _lastReportedActiveSlot = info.active_slot;
                    string kindStr = info.kind == 1 ? "macos_iosurface" : "windows_dxgi_named";
                    string idField = info.kind == 1 ? info.surface_id.ToString() : "null";
                    string secField = info.kind == 1 && info.secondary_surface_id > 0
                        ? ",\"secondarySurfaceId\":" + info.secondary_surface_id
                        : "";
                    string nameField = !string.IsNullOrEmpty(info.shared_name)
                        ? "\"" + EscapeJson(info.shared_name) + "\""
                        : "null";
                    SendJson(
                        "{\"type\":\"surface_ready\","
                        + "\"kind\":\"" + kindStr + "\","
                        + "\"surfaceId\":" + idField
                        + secField + ","
                        + "\"activeSlot\":" + (info.active_slot == 1 ? 1 : 0) + ","
                        + "\"sharedName\":" + nameField + ","
                        + "\"width\":" + info.width + ","
                        + "\"height\":" + info.height + ","
                        + "\"pixelFormat\":\"" + (info.pixel_format == 1 ? "rgba8" : "bgra8") + "\","
                        + "\"flippedY\":" + (info.flipped_y != 0 ? "true" : "false") + ","
                        + "\"generation\":" + info.generation + ","
                        + "\"pid\":" + info.pid
                        + "}"
                    );
                }
            }
            catch (DllNotFoundException) { DisableNativePluginFallback(); }
            catch { }
        }

        private int DrainNativePackets()
        {
            int drained = 0;
            for (int i = 0; i < 8; i++)
            {
                int n;
                int codec;
                ushort w;
                ushort h;
                ushort flags;
                try
                {
                    n = gs_bridge_poll_packet(_pollBuffer, _pollBuffer.Length, out codec, out w, out h, out flags);
                }
                catch (DllNotFoundException)
                {
                    DisableNativePluginFallback();
                    if (_running) SendJson(BuildHelloJson());
                    return drained;
                }
                catch
                {
                    return drained;
                }
                if (n == 0) return drained;
                if (n < 0)
                {
                    int needed = -n;
                    if (needed > _pollBuffer.Length && needed <= 16 * 1024 * 1024)
                    {
                        _pollBuffer = new byte[needed];
                        continue;
                    }
                    return drained;
                }
                var payload = new byte[n];
                Buffer.BlockCopy(_pollBuffer, 0, payload, 0, n);
                SendVideoFrame((byte)codec, w, h, flags, payload);
                drained++;
                _lastCaptureProgressTime = Time.unscaledTime;
                _consecutiveCaptureErrors = 0;
            }
            return drained;
        }

        private static void FlipRgbaRowsVertically(byte[] rgba, int width, int height)
        {
            if (rgba == null || width <= 0 || height <= 1) return;
            int rowBytes = width * 4;
            if (rgba.Length < rowBytes * height) return;
            var temp = new byte[rowBytes];
            int half = height / 2;
            for (int y = 0; y < half; y++)
            {
                int topOff = y * rowBytes;
                int botOff = (height - 1 - y) * rowBytes;
                Buffer.BlockCopy(rgba, topOff, temp, 0, rowBytes);
                Buffer.BlockCopy(rgba, botOff, rgba, topOff, rowBytes);
                Buffer.BlockCopy(temp, 0, rgba, botOff, rowBytes);
            }
        }

        private void ProcessPendingSnapshot(string requestId)
        {
            SyncActualScreenResolutionIfDiverged(false);
            int cw = Mathf.Clamp(_captureWidth, 160, MAX_CAPTURE_DIM);
            int ch = Mathf.Clamp(_captureHeight, 120, MAX_CAPTURE_DIM);
            FitWithinBoxPreservingAspect(cw, ch, MJPEG_MAX_WIDTH, MJPEG_MAX_HEIGHT, out int w, out int h);
            EnsureRenderTarget(ref _captureRt, cw, ch);
            bool usedOffscreenCamera = CaptureFrameIntoTarget(_captureRt, false);
            EnsureReadbackTarget(ref _mjpegRt, w, h);
            Graphics.Blit(_captureRt, _mjpegRt);
            // ScreenCapture on Metal/D3D11 fills top-down raw bytes, whereas EncodeArrayToJPG expects bottom-up rows.
            bool flipCpuRows = !usedOffscreenCamera && SystemInfo.graphicsUVStartsAtTop;
            AsyncGPUReadback.Request(_mjpegRt, 0, TextureFormat.RGBA32, req =>
            {
                if (!_running) return;
                if (req.hasError)
                {
                    SendJson("{\"type\":\"snapshot_result\",\"requestId\":\"" + EscapeJson(requestId) + "\",\"error\":\"AsyncGPUReadback failed\"}");
                    return;
                }
                try
                {
                    var bytes = req.GetData<byte>().ToArray();
                    if (flipCpuRows) FlipRgbaRowsVertically(bytes, w, h);
                    var jpg = ImageConversion.EncodeArrayToJPG(
                        bytes,
                        UnityEngine.Experimental.Rendering.GraphicsFormat.R8G8B8A8_SRGB,
                        (uint)w,
                        (uint)h,
                        0u,
                        _jpegQuality
                    );
                    string b64 = jpg != null ? Convert.ToBase64String(jpg) : "";
                    SendJson(
                        "{\"type\":\"snapshot_result\","
                        + "\"requestId\":\"" + EscapeJson(requestId) + "\","
                        + "\"width\":" + w + ","
                        + "\"height\":" + h + ","
                        + "\"dataBase64\":\"" + b64 + "\"}"
                    );
                }
                catch (Exception ex)
                {
                    SendJson("{\"type\":\"snapshot_result\",\"requestId\":\"" + EscapeJson(requestId) + "\",\"error\":\"" + EscapeJson(ex.Message) + "\"}");
                }
            });
        }

        private System.Collections.IEnumerator CaptureLoop()
        {
            var waitEndOfFrame = new WaitForEndOfFrame();
            while (true)
            {
                yield return waitEndOfFrame;
                if (!_running) continue;

                while (_pendingSnapshots.TryDequeue(out var snapReqId))
                {
                    ProcessPendingSnapshot(snapReqId);
                }

                if (!_streamingActive || _captureMode == "off") continue;

                float now = Time.unscaledTime;
                if (_capturePending && now - _capturePendingSince > STALL_FALLBACK_SECONDS)
                {
                    _capturePending = false;
                    _useOffscreenCameraCapture = true;
                }
                if (!_useOffscreenCameraCapture && _lastCaptureAttemptTime > 0f && now - _lastCaptureProgressTime > STALL_FALLBACK_SECONDS)
                {
                    _capturePending = false;
                    _useOffscreenCameraCapture = true;
                }

                bool wantsNative = _nativePluginLoaded && (_captureMode == "native_surface" || _captureMode == "native_and_h264" || _captureMode == "native_and_mjpeg");
                bool wantsH264 = _nativePluginLoaded && (_captureMode == "hw_h264" || _captureMode == "native_and_h264");
                bool wantsMjpeg = _captureMode == "mjpeg_binary" || _captureMode == "native_and_mjpeg";

                int intervalFps = (wantsNative || wantsH264)
                    ? Mathf.Clamp(_streamFps > 0 ? _streamFps : _targetFps, 5, 120)
                    : Mathf.Clamp(Mathf.Min(_streamFps, MJPEG_MAX_FPS), 5, MJPEG_MAX_FPS);
                if (now < _nextCaptureTime) continue;
                _nextCaptureTime = now + (1f / Mathf.Max(5, intervalFps));

                SyncActualScreenResolutionIfDiverged(true);
                int w = Mathf.Clamp(_captureWidth, 160, MAX_CAPTURE_DIM);
                int h = Mathf.Clamp(_captureHeight, 120, MAX_CAPTURE_DIM);
                EnsureRenderTarget(ref _captureRt, w, h);
                bool usedOffscreenCamera = CaptureFrameIntoTarget(_captureRt, true);

                if (wantsNative || wantsH264)
                {
                    try
                    {
                        // On Metal/D3D11 (graphicsUVStartsAtTop == true):
                        // - ScreenCapture copies the screen backbuffer top-down (flipY = 0 for IOSurface/VideoToolbox/DXGI/MF).
                        // - Offscreen Camera.Render uses Unity's inverted RT projection (bottom-up -> flipY = 1 in native GPU shader).
                        // On OpenGL (graphicsUVStartsAtTop == false), RTs are always bottom-up (flipY = 1).
                        int flipY = (usedOffscreenCamera || !SystemInfo.graphicsUVStartsAtTop) ? 1 : 0;
                        gs_bridge_submit_texture(_captureRt.GetNativeTexturePtr(), (uint)w, (uint)h, flipY);
                        if (_renderEventFunc != IntPtr.Zero)
                        {
                            GL.IssuePluginEvent(_renderEventFunc, 1);
                        }
                        if (wantsNative) EmitSurfaceInfoIfUpdated();
                        if (wantsH264) DrainNativePackets();
                    }
                    catch (DllNotFoundException)
                    {
                        DisableNativePluginFallback();
                        if (_running) SendJson(BuildHelloJson());
                    }
                    catch
                    {
                        _consecutiveCaptureErrors++;
                    }
                }

                if (wantsMjpeg && !_capturePending)
                {
                    FitWithinBoxPreservingAspect(_streamWidth, _streamHeight, MJPEG_MAX_WIDTH, MJPEG_MAX_HEIGHT, out int mw, out int mh);
                    EnsureReadbackTarget(ref _mjpegRt, mw, mh);
                    Graphics.Blit(_captureRt, _mjpegRt);
                    _capturePending = true;
                    _capturePendingSince = Time.unscaledTime;
                    int capturedW = _mjpegRt.width;
                    int capturedH = _mjpegRt.height;
                    bool flipCpuRows = !usedOffscreenCamera && SystemInfo.graphicsUVStartsAtTop;
                    AsyncGPUReadback.Request(_mjpegRt, 0, TextureFormat.RGBA32, req =>
                    {
                        _capturePending = false;
                        if (!_running) return;
                        if (req.hasError)
                        {
                            _consecutiveCaptureErrors++;
                            if (_consecutiveCaptureErrors >= 3) _useOffscreenCameraCapture = true;
                            return;
                        }
                        _lastCaptureProgressTime = Time.unscaledTime;
                        _consecutiveCaptureErrors = 0;
                        try
                        {
                            var bytes = req.GetData<byte>().ToArray();
                            if (flipCpuRows) FlipRgbaRowsVertically(bytes, capturedW, capturedH);
                            var jpg = ImageConversion.EncodeArrayToJPG(
                                bytes,
                                UnityEngine.Experimental.Rendering.GraphicsFormat.R8G8B8A8_SRGB,
                                (uint)capturedW,
                                (uint)capturedH,
                                0u,
                                _jpegQuality
                            );
                            if (jpg != null && jpg.Length > 0)
                            {
                                SendVideoFrame(CODEC_JPEG, (ushort)capturedW, (ushort)capturedH, 1, jpg);
                            }
                        }
                        catch { }
                    });
                }
            }
        }

        private void SendJson(string json)
        {
            if (!_running || _stream == null) return;
            var payload = Encoding.UTF8.GetBytes(json);
            var packet = new byte[5 + payload.Length];
            packet[0] = CHANNEL_JSON;
            WriteUInt32BE(packet, 1, (uint)payload.Length);
            Buffer.BlockCopy(payload, 0, packet, 5, payload.Length);
            SendRaw(packet);
        }

        private void SendVideoFrame(byte codec, ushort width, ushort height, ushort flags, byte[] payload)
        {
            if (!_running || _stream == null) return;
            int bodyLen = 16 + payload.Length;
            var packet = new byte[5 + bodyLen];
            packet[0] = CHANNEL_VIDEO;
            WriteUInt32BE(packet, 1, (uint)bodyLen);
            // 16-byte GSUF header
            WriteUInt32BE(packet, 5, FRAME_MAGIC);
            packet[9] = 1; // version
            packet[10] = codec;
            WriteUInt16BE(packet, 11, width);
            WriteUInt16BE(packet, 13, height);
            WriteUInt16BE(packet, 15, flags);
            WriteUInt32BE(packet, 17, (uint)payload.Length);
            Buffer.BlockCopy(payload, 0, packet, 21, payload.Length);
            SendRaw(packet);
        }

        private void SendRaw(byte[] packet)
        {
            lock (_sendLock)
            {
                if (!_running || _stream == null) return;
                try { _stream.Write(packet, 0, packet.Length); }
                catch { _running = false; }
            }
        }

        private static void WriteUInt16BE(byte[] b, int o, ushort v)
        {
            b[o] = (byte)((v >> 8) & 0xff);
            b[o + 1] = (byte)(v & 0xff);
        }

        private static void WriteUInt32BE(byte[] b, int o, uint v)
        {
            b[o] = (byte)((v >> 24) & 0xff);
            b[o + 1] = (byte)((v >> 16) & 0xff);
            b[o + 2] = (byte)((v >> 8) & 0xff);
            b[o + 3] = (byte)(v & 0xff);
        }

        private static string EscapeJson(string s)
        {
            if (string.IsNullOrEmpty(s)) return "";
            return s.Replace("\\", "\\\\").Replace("\"", "\\\"").Replace("\r", "\\r").Replace("\n", "\\n").Replace("\t", "\\t");
        }

        private void OnDestroy()
        {
            DetachRenderPipelineAdapter();
            ResetAllInputState();
            for (int i = 0; i < _sortedAdapters.Count; i++)
            {
                try { _sortedAdapters[i].Dispose(); } catch { }
            }
            _running = false;
            _helloSent = false;
            Application.logMessageReceived -= HandleUnityLog;
            if (_nativePluginLoaded)
            {
#if UNITY_EDITOR
                try
                {
                    _captureMode = "off";
                    ApplyNativeConfig();
                    if (_carrier != "editor_attach" || !_backgroundEditor)
                    {
                        gs_bridge_configure_background_window(0);
                    }
                }
                catch { }
#else
                try { gs_bridge_shutdown(); } catch { }
#endif
            }
            try { _stream?.Close(); } catch { }
            try { _client?.Close(); } catch { }
            if (_captureRt != null)
            {
                _captureRt.Release();
                Destroy(_captureRt);
            }
            if (_mjpegRt != null)
            {
                _mjpegRt.Release();
                Destroy(_mjpegRt);
            }
        }
    }
}

