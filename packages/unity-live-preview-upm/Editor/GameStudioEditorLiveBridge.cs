#if UNITY_EDITOR
using System;
using System.Collections.Concurrent;
using System.Collections.Generic;
using System.IO;
using System.Net.Sockets;
using System.Runtime.InteropServices;
using System.Text;
using System.Threading;
using UnityEditor;
using UnityEditor.SceneManagement;
using UnityEngine;
using UnityEngine.Rendering;
using UnityEngine.SceneManagement;

namespace GameStudio.Preview.Live
{
    [InitializeOnLoad]
    public static class GameStudioEditorLiveBridge
    {
        private const byte CHANNEL_JSON = 1;
        private const byte CHANNEL_VIDEO = 2;
        private const uint FRAME_MAGIC = 0x47535546u; // "GSUF"
        private const byte CODEC_JPEG = 1;
        private const int MAX_CAPTURE_DIM = 5120;
        private const int H264_MAX_WIDTH = 3840;
        private const int H264_MAX_HEIGHT = 2160;
        private const int MJPEG_MAX_WIDTH = 1280;
        private const int MJPEG_MAX_HEIGHT = 720;
        private const int MJPEG_MAX_FPS = 24;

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
            public bool hasSafeArea;
            public float safeTop;
            public float safeBottom;
            public float safeLeft;
            public float safeRight;
            public string cutoutType;
            public string profileId;
        }

        private static readonly object _sendLock = new object();
        private static readonly ConcurrentQueue<string> _incomingJson = new ConcurrentQueue<string>();
        private static readonly ConcurrentQueue<string> _pendingSnapshots = new ConcurrentQueue<string>();

        private const string AUTO_PLAY_SESSION_KEY = "GameStudio.LivePreview.AutoEnteredPlay";
        private const string AUTO_PLAY_TOKEN_KEY = "GameStudio.LivePreview.AutoPlayToken";
        private const int COMPILED_BRIDGE_VERSION = 5;

        private static double _nextPollTime;
        private static double _nextCaptureTime;
        private static double _nextAutoPlayAttemptTime;
        private static bool _refreshTriggeredForVersion;
        private static int _appliedBackgroundWindowMode = -1;
        private static bool _inputModalSuppressed;
        private static bool _loggedFirstUpdate;
        private static string _lastLoggedAttachKey = "";
        private static string _reportedCompileErrorToken = "";
        private static bool _nativePluginLoaded;
        private static bool _nativeSurfaceCapable;
        private static bool _hwEncoderAvailable;
        private static string _hwEncoderName = "";
        private static string _graphicsApi = "";
        private static IntPtr _renderEventFunc = IntPtr.Zero;

        private static string _connectedHost = "";
        private static int _connectedPort;
        private static string _connectedToken = "";
        private static string _projectId = "";
        private static int _targetFps = 20;
        private static int _streamFps = 20;
        private static int _jpegQuality = 75;
        private static int _captureWidth = 1280;
        private static int _captureHeight = 720;
        private static int _streamWidth = 1280;
        private static int _streamHeight = 720;
        private static int _bitrateKbps = 4500;
        private static string _captureMode = "mjpeg_binary";
        private static bool _streamingActive = true;
        private static bool _readbackPending;
        private static uint _lastReportedSurfaceGen;
        private static int _lastReportedActiveSlot = -1;
        private static byte[] _pollBuffer = new byte[2 * 1024 * 1024];

        private static TcpClient _client;
        private static NetworkStream _stream;
        private static Thread _readerThread;
        private static volatile bool _running;
        private static RenderTexture _captureRt;
        private static RenderTexture _mjpegRt;

        private static bool ResolveIsBackgroundEditor(AttachFilePayload attach)
        {
            return (attach != null && attach.backgroundEditor)
                || Application.isBatchMode
                || string.Equals(Environment.GetEnvironmentVariable("GAMESTUDIO_BACKGROUND_EDITOR"), "1", StringComparison.Ordinal);
        }

        private static void ApplyEditorBackgroundWindowModeIfNeeded(AttachFilePayload attach)
        {
            int desiredMode = ResolveIsBackgroundEditor(attach) ? 3 : 2;
            if (_appliedBackgroundWindowMode == desiredMode) return;
            _appliedBackgroundWindowMode = desiredMode;
            try
            {
                if (desiredMode == 3)
                {
                    gs_bridge_configure_background_window(3);
                }
                else
                {
                    gs_bridge_configure_background_window(2);
                }
            }
            catch (DllNotFoundException) { }
            catch (EntryPointNotFoundException) { }
            catch { }
        }

        static GameStudioEditorLiveBridge()
        {
            Debug.Log("[GameStudioEditorLiveBridge] Initialized (dataPath=" + Application.dataPath + ", compiledBridgeVersion=" + COMPILED_BRIDGE_VERSION + ")");
            var initialAttach = FindLatestAttachFile();
            if (initialAttach != null || ResolveIsBackgroundEditor(null))
            {
                ApplyEditorBackgroundWindowModeIfNeeded(initialAttach);
            }
            if (initialAttach != null && initialAttach.autoEnterPlay)
            {
                SuppressInputSystemRestartModalIfAutoPlay();
            }
            EditorApplication.update += OnEditorUpdate;
            EditorApplication.playModeStateChanged += OnPlayModeChanged;
            AssemblyReloadEvents.beforeAssemblyReload += DisconnectEditMode;
            EditorApplication.quitting += DisconnectEditMode;
        }

        private static void SuppressInputSystemRestartModalIfAutoPlay()
        {
            try
            {
                Type stateMgrType = null;
                Type legacyObjType = null;
                Type initType = null;
                foreach (var asm in AppDomain.CurrentDomain.GetAssemblies())
                {
                    if (stateMgrType == null)
                    {
                        stateMgrType = asm.GetType("UnityEngine.InputSystem.Editor.InputSystemStateManager", false);
                    }
                    if (legacyObjType == null)
                    {
                        legacyObjType = asm.GetType("UnityEngine.InputSystem.Editor.InputSystemObject", false);
                    }
                    if (initType == null)
                    {
                        initType = asm.GetType("UnityEngine.InputSystem.Editor.InputSystemEditorInitializer", false);
                    }
                }
                const System.Reflection.BindingFlags instFlags =
                    System.Reflection.BindingFlags.Instance |
                    System.Reflection.BindingFlags.Public |
                    System.Reflection.BindingFlags.NonPublic;
                bool flippedAny = false;
                bool foundManager = false;

                void MarkObjects(Type t)
                {
                    if (t == null) return;
                    var objs = Resources.FindObjectsOfTypeAll(t);
                    if (objs == null) return;
                    var fld = t.GetField("newInputBackendsCheckedAsEnabled", instFlags);
                    if (fld == null) return;
                    for (int i = 0; i < objs.Length; i++)
                    {
                        var o = objs[i];
                        if (o == null) continue;
                        foundManager = true;
                        if (!(bool)fld.GetValue(o))
                        {
                            fld.SetValue(o, true);
                            flippedAny = true;
                        }
                    }
                }

                MarkObjects(stateMgrType);
                MarkObjects(legacyObjType);

                if (initType != null)
                {
                    var domFld = initType.GetField(
                        "s_DomainStateManager",
                        System.Reflection.BindingFlags.Static | System.Reflection.BindingFlags.NonPublic | System.Reflection.BindingFlags.Public
                    );
                    var domObj = domFld?.GetValue(null);
                    if (domObj != null)
                    {
                        foundManager = true;
                        var flagFld = domObj.GetType().GetField("newInputBackendsCheckedAsEnabled", instFlags);
                        if (flagFld != null && !(bool)flagFld.GetValue(domObj))
                        {
                            flagFld.SetValue(domObj, true);
                            flippedAny = true;
                        }
                    }
                }

                if (flippedAny)
                {
                    Debug.Log("[GameStudioEditorLiveBridge] Suppressed InputSystem restart modal for auto-Play session (non-destructive, equivalent to Don't Enable)");
                }
                if (foundManager || (stateMgrType == null && legacyObjType == null && initType == null))
                {
                    _inputModalSuppressed = true;
                }
            }
            catch { }
        }

        private static void OnPlayModeChanged(PlayModeStateChange state)
        {
            Debug.Log("[GameStudioEditorLiveBridge] PlayModeChanged: " + state);
            if (state == PlayModeStateChange.ExitingEditMode || state == PlayModeStateChange.EnteredPlayMode)
            {
                DisconnectEditMode();
            }
        }

        private static AttachFilePayload FindLatestAttachFile()
        {
            try
            {
                string bestPath = null;
                DateTime bestTime = DateTime.MinValue;
                void ConsiderFile(string file)
                {
                    if (string.IsNullOrEmpty(file) || !File.Exists(file)) return;
                    var wt = File.GetLastWriteTimeUtc(file);
                    if (bestPath == null || wt > bestTime)
                    {
                        bestTime = wt;
                        bestPath = file;
                    }
                }

                var envAttachPath = Environment.GetEnvironmentVariable("GAMESTUDIO_LIVE_ATTACH_FILE");
                if (!string.IsNullOrEmpty(envAttachPath) && File.Exists(envAttachPath))
                {
                    bestPath = envAttachPath;
                }
                else
                {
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
                        if (!Directory.Exists(root)) continue;
                        ConsiderFile(Path.Combine(root, "live-attach.json"));
                        foreach (var subDir in Directory.GetDirectories(root))
                        {
                            var dirName = Path.GetFileName(subDir);
                            if (string.Equals(dirName, "standalone-player", StringComparison.OrdinalIgnoreCase)) continue;
                            if (dirName.EndsWith(".app", StringComparison.OrdinalIgnoreCase)) continue;
                            ConsiderFile(Path.Combine(subDir, "live-attach.json"));
                        }
                    }
                }

                if (bestPath == null) return null;
                var parsed = JsonUtility.FromJson<AttachFilePayload>(File.ReadAllText(bestPath, Encoding.UTF8));
                if (parsed == null || parsed.port <= 0 || string.IsNullOrEmpty(parsed.token)) return null;
                if (string.IsNullOrEmpty(parsed.host)) parsed.host = "127.0.0.1";
                var key = bestPath + "|" + parsed.port + "|" + parsed.token + "|" + parsed.autoEnterPlay + "|" + parsed.width + "x" + parsed.height + "|" + parsed.bridgeVersion;
                if (key != _lastLoggedAttachKey)
                {
                    _lastLoggedAttachKey = key;
                    Debug.Log("[GameStudioEditorLiveBridge] Found attach file: " + bestPath + " port=" + parsed.port + " autoEnterPlay=" + parsed.autoEnterPlay + " size=" + parsed.width + "x" + parsed.height + " bridgeVersion=" + parsed.bridgeVersion);
                }
                return parsed;
            }
            catch (Exception ex)
            {
                Debug.LogWarning("[GameStudioEditorLiveBridge] FindLatestAttachFile failed: " + ex.Message);
                return null;
            }
        }

        private static void OnEditorUpdate()
        {
            if (!_loggedFirstUpdate)
            {
                _loggedFirstUpdate = true;
                Debug.Log("[GameStudioEditorLiveBridge] First OnEditorUpdate tick (isPlaying=" + EditorApplication.isPlaying + ", isCompiling=" + EditorApplication.isCompiling + ", isUpdating=" + EditorApplication.isUpdating + ")");
            }
            double now = EditorApplication.timeSinceStartup;
            if (now >= _nextPollTime)
            {
                _nextPollTime = now + 0.4;
                var attach = FindLatestAttachFile();
                if (attach == null)
                {
                    if (_running) DisconnectEditMode();
                    if (SessionState.GetBool(AUTO_PLAY_SESSION_KEY, false))
                    {
                        SessionState.SetBool(AUTO_PLAY_SESSION_KEY, false);
                        if (EditorApplication.isPlaying)
                        {
                            EditorApplication.isPlaying = false;
                        }
                    }
                    return;
                }
                ApplyEditorBackgroundWindowModeIfNeeded(attach);
                if (attach.autoEnterPlay && !_inputModalSuppressed)
                {
                    SuppressInputSystemRestartModalIfAutoPlay();
                }
                if (EditorApplication.isCompiling || EditorApplication.isUpdating)
                {
                    return;
                }
                if (attach.bridgeVersion > COMPILED_BRIDGE_VERSION && !_refreshTriggeredForVersion)
                {
                    _refreshTriggeredForVersion = true;
                    AssetDatabase.Refresh();
                    return;
                }
                if (EditorApplication.isPlaying)
                {
                    if (_running) DisconnectEditMode();
                    GameStudioLiveBridge.EnsureAttachedInEditorPlayMode(
                        attach.host,
                        attach.port,
                        attach.token,
                        attach.projectId,
                        attach.targetFps,
                        attach.quality,
                        attach.width,
                        attach.height,
                        attach.hasSafeArea,
                        attach.safeTop,
                        attach.safeBottom,
                        attach.safeLeft,
                        attach.safeRight,
                        attach.cutoutType,
                        attach.profileId,
                        attach.backgroundEditor
                    );
                    EditorApplication.QueuePlayerLoopUpdate();
                }
                else if (!EditorApplication.isPlayingOrWillChangePlaymode)
                {
                    if (attach.autoEnterPlay)
                    {
                        if (EditorUtility.scriptCompilationFailed)
                        {
                            if (!_running || _connectedPort != attach.port || _connectedToken != attach.token)
                            {
                                ConnectEditMode(attach);
                            }
                            if (_reportedCompileErrorToken != attach.token)
                            {
                                _reportedCompileErrorToken = attach.token;
                                SendJson("{\"type\":\"bridge_error\",\"message\":\"Unity 工程存在脚本编译错误，无法自动进入 Play 模式，请修复脚本错误后将自动重连。\"}");
                            }
                        }
                        else if (now >= _nextAutoPlayAttemptTime)
                        {
                            _nextAutoPlayAttemptTime = now + 1.5;
                            var activeScene = SceneManager.GetActiveScene();
                            if (!activeScene.isDirty)
                            {
                                if (!string.IsNullOrEmpty(attach.sceneName))
                                {
                                    var targetName = Path.GetFileNameWithoutExtension(attach.sceneName);
                                    if (!string.Equals(Path.GetFileNameWithoutExtension(activeScene.path), targetName, StringComparison.OrdinalIgnoreCase))
                                    {
                                        foreach (var guid in AssetDatabase.FindAssets("t:Scene " + targetName))
                                        {
                                            var scenePath = AssetDatabase.GUIDToAssetPath(guid);
                                            if (string.Equals(Path.GetFileNameWithoutExtension(scenePath), targetName, StringComparison.OrdinalIgnoreCase))
                                            {
                                                EditorSceneManager.OpenScene(scenePath, OpenSceneMode.Single);
                                                break;
                                            }
                                        }
                                    }
                                }
                                else if (string.IsNullOrEmpty(activeScene.path))
                                {
                                    foreach (var buildScene in EditorBuildSettings.scenes)
                                    {
                                        if (buildScene != null && buildScene.enabled && !string.IsNullOrEmpty(buildScene.path) && File.Exists(buildScene.path))
                                        {
                                            EditorSceneManager.OpenScene(buildScene.path, OpenSceneMode.Single);
                                            break;
                                        }
                                    }
                                }
                            }
                            bool gvResized = GameStudioLiveBridge.ApplyEditorGameViewSize(
                                attach.width > 0 ? attach.width : 1280,
                                attach.height > 0 ? attach.height : 720
                            );
                            Debug.Log("[GameStudioEditorLiveBridge] Entering Play mode (gvResized=" + gvResized + ", target=" + (attach.width > 0 ? attach.width : 1280) + "x" + (attach.height > 0 ? attach.height : 720) + ", scene=" + SceneManager.GetActiveScene().path + ")");
                            SessionState.SetBool(AUTO_PLAY_SESSION_KEY, true);
                            SessionState.SetString(AUTO_PLAY_TOKEN_KEY, attach.token ?? "");
                            if (_running) DisconnectEditMode();
                            EditorApplication.isPlaying = true;
                        }
                    }
                    else if (!_running || _connectedPort != attach.port || _connectedToken != attach.token)
                    {
                        ConnectEditMode(attach);
                    }
                }
            }

            if (!_running || EditorApplication.isPlaying || EditorApplication.isPlayingOrWillChangePlaymode)
            {
                return;
            }

            while (_incomingJson.TryDequeue(out var json))
            {
                ProcessIncomingCommand(json);
            }

            while (_pendingSnapshots.TryDequeue(out var reqId))
            {
                CaptureAndSendSnapshot(reqId);
            }

            if (_nativePluginLoaded)
            {
                DrainNativePackets();
            }

            if (!_streamingActive || _captureMode == "off") return;

            bool wantsNative = _nativePluginLoaded && (_captureMode == "native_surface" || _captureMode == "native_and_h264" || _captureMode == "native_and_mjpeg");
            bool wantsH264 = _nativePluginLoaded && (_captureMode == "hw_h264" || _captureMode == "native_and_h264");
            bool wantsMjpeg = _captureMode == "mjpeg_binary" || _captureMode == "native_and_mjpeg";
            int capFps = (wantsNative || wantsH264)
                ? Mathf.Clamp(_streamFps > 0 ? _streamFps : _targetFps, 5, MJPEG_MAX_FPS)
                : Mathf.Clamp(Mathf.Min(_streamFps, MJPEG_MAX_FPS), 5, MJPEG_MAX_FPS);
            if (now < _nextCaptureTime) return;
            _nextCaptureTime = now + (1.0 / Math.Max(5, capFps));

            CaptureEditModeFrame(wantsNative, wantsH264, wantsMjpeg);
        }

        private static void ProbeNativePlugin()
        {
            try
            {
                if (gs_bridge_get_capabilities(out var caps) == 0 && caps.native_plugin_loaded != 0)
                {
                    _nativePluginLoaded = true;
                    _nativeSurfaceCapable = caps.native_surface_capable != 0;
                    _hwEncoderAvailable = caps.hw_encoder_available != 0;
                    _hwEncoderName = caps.hw_encoder_name ?? "";
                    _graphicsApi = !string.IsNullOrEmpty(caps.graphics_api) ? caps.graphics_api : SystemInfo.graphicsDeviceType.ToString();
                    _renderEventFunc = gs_bridge_get_render_event_func();
                    ApplyNativeConfig();
                    return;
                }
            }
            catch (DllNotFoundException) { }
            catch (EntryPointNotFoundException) { }
            catch { }
            _nativePluginLoaded = false;
            _nativeSurfaceCapable = false;
            _hwEncoderAvailable = false;
            _hwEncoderName = "";
            _renderEventFunc = IntPtr.Zero;
            _captureMode = "mjpeg_binary";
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

        private static void ApplyNativeConfig()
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
            catch (DllNotFoundException) { _nativePluginLoaded = false; }
            catch (EntryPointNotFoundException) { _nativePluginLoaded = false; }
            catch { }
        }

        private static void ConnectEditMode(AttachFilePayload attach)
        {
            DisconnectEditMode();
            _connectedHost = attach.host;
            _connectedPort = attach.port;
            _connectedToken = attach.token;
            _projectId = attach.projectId ?? "";
            _targetFps = attach.targetFps > 0 ? Mathf.Clamp(attach.targetFps, 5, MJPEG_MAX_FPS) : 20;
            _streamFps = _targetFps;
            _jpegQuality = attach.quality > 0 ? Mathf.Clamp(attach.quality, 30, 95) : 75;
            _captureWidth = attach.width > 0 ? Mathf.Clamp(attach.width, 320, MAX_CAPTURE_DIM) : 1280;
            _captureHeight = attach.height > 0 ? Mathf.Clamp(attach.height, 240, MAX_CAPTURE_DIM) : 720;
            GameStudioLiveBridge.FitStreamResolution(_captureWidth, _captureHeight, _captureMode, out _streamWidth, out _streamHeight);
            _graphicsApi = SystemInfo.graphicsDeviceType.ToString();
            _lastReportedSurfaceGen = 0;
            _lastReportedActiveSlot = -1;

            ProbeNativePlugin();

            try
            {
                _client = new TcpClient { NoDelay = true };
                _client.Connect(_connectedHost, _connectedPort);
                _stream = _client.GetStream();
                _running = true;
                SendJson(BuildHelloJson());
                _readerThread = new Thread(ReadLoop) { IsBackground = true };
                _readerThread.Start();
            }
            catch
            {
                DisconnectEditMode();
            }
        }

        private static void DisconnectEditMode()
        {
            _running = false;
            if (_nativePluginLoaded)
            {
                try
                {
                    _captureMode = "off";
                    ApplyNativeConfig();
                }
                catch { }
            }
            try { _stream?.Close(); } catch { }
            try { _client?.Close(); } catch { }
            _stream = null;
            _client = null;
            _readbackPending = false;
            ReleaseRt(ref _captureRt);
            ReleaseRt(ref _mjpegRt);
        }

        private static void ReleaseRt(ref RenderTexture rt)
        {
            if (rt != null)
            {
                try { rt.Release(); } catch { }
                try { UnityEngine.Object.DestroyImmediate(rt); } catch { }
                rt = null;
            }
        }

        private static void EnsureRt(ref RenderTexture rt, int width, int height, int depth, RenderTextureFormat fmt)
        {
            if (rt == null || rt.width != width || rt.height != height)
            {
                ReleaseRt(ref rt);
                rt = new RenderTexture(width, height, depth, fmt)
                {
                    hideFlags = HideFlags.HideAndDontSave,
                };
                rt.Create();
            }
        }

        private static string BuildHelloJson()
        {
            var scene = SceneManager.GetActiveScene();
            string sceneName = !string.IsNullOrEmpty(scene.path) ? scene.path : scene.name;
            string encField = string.IsNullOrEmpty(_hwEncoderName) ? "null" : "\"" + EscapeJson(_hwEncoderName) + "\"";
            string apiField = string.IsNullOrEmpty(_graphicsApi) ? "null" : "\"" + EscapeJson(_graphicsApi) + "\"";
            return "{"
                + "\"type\":\"hello\","
                + "\"token\":\"" + EscapeJson(_connectedToken) + "\","
                + "\"projectId\":\"" + EscapeJson(_projectId) + "\","
                + "\"carrier\":\"editor_attach\","
                + "\"sceneName\":\"" + EscapeJson(sceneName ?? "") + "\","
                + "\"width\":" + _captureWidth + ","
                + "\"height\":" + _captureHeight + ","
                + "\"isPlaying\":false,"
                + "\"isPaused\":false,"
                + "\"nativePluginLoaded\":" + (_nativePluginLoaded ? "true" : "false") + ","
                + "\"nativeSurfaceCapable\":" + (_nativeSurfaceCapable ? "true" : "false") + ","
                + "\"hwEncoderAvailable\":" + (_hwEncoderAvailable ? "true" : "false") + ","
                + "\"hwEncoderName\":" + encField + ","
                + "\"graphicsApi\":" + apiField
                + "}";
        }

        private static void ReadLoop()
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
                catch { break; }
            }
            _running = false;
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

        private static void ProcessIncomingCommand(string json)
        {
            IncomingCmd cmd;
            try { cmd = JsonUtility.FromJson<IncomingCmd>(json); }
            catch { return; }
            if (cmd == null) return;

            if (cmd.type == "set_stream_mode")
            {
                string requested = string.IsNullOrEmpty(cmd.mode) ? "off" : cmd.mode;
                if (!_nativePluginLoaded && requested != "off") requested = "mjpeg_binary";
                _captureMode = requested;
                _streamingActive = requested != "off";
                if (cmd.surfaceWidth > 0) _captureWidth = Mathf.Clamp(cmd.surfaceWidth, 160, MAX_CAPTURE_DIM);
                if (cmd.surfaceHeight > 0) _captureHeight = Mathf.Clamp(cmd.surfaceHeight, 120, MAX_CAPTURE_DIM);
                if (cmd.streamWidth > 0) _streamWidth = Mathf.Clamp(cmd.streamWidth, 160, MAX_CAPTURE_DIM);
                if (cmd.streamHeight > 0) _streamHeight = Mathf.Clamp(cmd.streamHeight, 120, MAX_CAPTURE_DIM);
                if (cmd.streamFps > 0) _streamFps = Mathf.Clamp(cmd.streamFps, 5, MJPEG_MAX_FPS);
                if (cmd.bitrateKbps > 0) _bitrateKbps = Mathf.Clamp(cmd.bitrateKbps, 500, 25000);
                if (cmd.quality > 0) _jpegQuality = Mathf.Clamp(cmd.quality, 30, 95);
                GameStudioLiveBridge.FitStreamResolution(_streamWidth, _streamHeight, _captureMode, out _streamWidth, out _streamHeight);
                if (_captureMode == "native_surface" || _captureMode == "native_and_h264" || _captureMode == "native_and_mjpeg")
                {
                    _lastReportedSurfaceGen = 0;
                    _lastReportedActiveSlot = -1;
                }
                ApplyNativeConfig();
                return;
            }

            if (cmd.type == "set_streaming")
            {
                _streamingActive = cmd.active;
                if (!cmd.active) _captureMode = "off";
                else if (_captureMode == "off") _captureMode = "mjpeg_binary";
                ApplyNativeConfig();
                return;
            }

            if (cmd.type == "request_keyframe")
            {
                if (_nativePluginLoaded)
                {
                    try { gs_bridge_request_keyframe(); } catch { }
                }
                return;
            }

            if (cmd.type == "request_snapshot" && !string.IsNullOrEmpty(cmd.requestId))
            {
                _pendingSnapshots.Enqueue(cmd.requestId);
                return;
            }

            if (cmd.type == "control")
            {
                if (cmd.action == "play")
                {
                    EditorApplication.isPlaying = true;
                }
                else if (cmd.action == "exit_play")
                {
                    SessionState.SetBool(AUTO_PLAY_SESSION_KEY, false);
                    if (EditorApplication.isPlaying) EditorApplication.isPlaying = false;
                }
                else if (cmd.action == "refresh_assets")
                {
                    AssetDatabase.Refresh();
                }
                else if (cmd.action == "reload_scene")
                {
                    var active = SceneManager.GetActiveScene();
                    if (!active.isDirty && !string.IsNullOrEmpty(active.path))
                    {
                        EditorSceneManager.OpenScene(active.path, OpenSceneMode.Single);
                    }
                    SendJson(BuildHelloJson());
                }
                else if (cmd.action == "set_resolution")
                {
                    if (cmd.width > 0 && cmd.height > 0)
                    {
                        GameStudioLiveBridge.FitWithinBoxPreservingAspect(cmd.width, cmd.height, MAX_CAPTURE_DIM, MAX_CAPTURE_DIM, out _captureWidth, out _captureHeight);
                    }
                    else
                    {
                        if (cmd.width > 0) _captureWidth = Mathf.Clamp((cmd.width / 2) * 2, 160, MAX_CAPTURE_DIM);
                        if (cmd.height > 0) _captureHeight = Mathf.Clamp((cmd.height / 2) * 2, 120, MAX_CAPTURE_DIM);
                    }
                    GameStudioLiveBridge.ApplyEditorGameViewSize(_captureWidth, _captureHeight);
                    GameStudioLiveBridge.FitStreamResolution(_captureWidth, _captureHeight, _captureMode, out _streamWidth, out _streamHeight);
                    ApplyNativeConfig();
                    SendJson(BuildHelloJson());
                }
                else if (cmd.action == "load_scene" && !string.IsNullOrEmpty(cmd.sceneName))
                {
                    var active = SceneManager.GetActiveScene();
                    if (!active.isDirty)
                    {
                        var targetName = Path.GetFileNameWithoutExtension(cmd.sceneName);
                        foreach (var guid in AssetDatabase.FindAssets("t:Scene " + targetName))
                        {
                            var scenePath = AssetDatabase.GUIDToAssetPath(guid);
                            if (string.Equals(Path.GetFileNameWithoutExtension(scenePath), targetName, StringComparison.OrdinalIgnoreCase))
                            {
                                EditorSceneManager.OpenScene(scenePath, OpenSceneMode.Single);
                                break;
                            }
                        }
                    }
                    SendJson(BuildHelloJson());
                }
            }
        }

        private static bool RenderEditorCamerasInto(RenderTexture target)
        {
            var cams = Camera.allCameras;
            if (cams != null && cams.Length > 0)
            {
                Array.Sort(cams, (a, b) => a.depth.CompareTo(b.depth));
                bool renderedAny = false;
                for (int i = 0; i < cams.Length; i++)
                {
                    var cam = cams[i];
                    if (cam == null || !cam.enabled || !cam.gameObject.activeInHierarchy) continue;
                    var prev = cam.targetTexture;
                    cam.targetTexture = target;
                    cam.Render();
                    cam.targetTexture = prev;
                    renderedAny = true;
                }
                if (renderedAny) return true;
            }
            var svCam = SceneView.lastActiveSceneView != null ? SceneView.lastActiveSceneView.camera : null;
            if (svCam != null)
            {
                var prev = svCam.targetTexture;
                svCam.targetTexture = target;
                svCam.Render();
                svCam.targetTexture = prev;
                return true;
            }
            return false;
        }

        private static void CaptureEditModeFrame(bool wantsNative, bool wantsH264, bool wantsMjpeg)
        {
            int w = Mathf.Clamp(_captureWidth, 160, MAX_CAPTURE_DIM);
            int h = Mathf.Clamp(_captureHeight, 120, MAX_CAPTURE_DIM);
            EnsureRt(ref _captureRt, w, h, 24, RenderTextureFormat.BGRA32);
            if (!RenderEditorCamerasInto(_captureRt)) return;

            if (wantsNative || wantsH264)
            {
                try
                {
                    // Offscreen Camera.Render() uses bottom-up RT coordinates on Metal/D3D11/OpenGL -> flipY = 1
                    gs_bridge_submit_texture(_captureRt.GetNativeTexturePtr(), (uint)w, (uint)h, 1);
                    if (_renderEventFunc != IntPtr.Zero)
                    {
                        GL.IssuePluginEvent(_renderEventFunc, 1);
                    }
                    if (wantsNative) EmitSurfaceInfoIfUpdated();
                    if (wantsH264) DrainNativePackets();
                }
                catch (DllNotFoundException) { _nativePluginLoaded = false; }
                catch { }
            }

            if (wantsMjpeg && !_readbackPending)
            {
                GameStudioLiveBridge.FitWithinBoxPreservingAspect(_streamWidth, _streamHeight, MJPEG_MAX_WIDTH, MJPEG_MAX_HEIGHT, out int mw, out int mh);
                EnsureRt(ref _mjpegRt, mw, mh, 0, RenderTextureFormat.ARGB32);
                Graphics.Blit(_captureRt, _mjpegRt);
                _readbackPending = true;
                AsyncGPUReadback.Request(_mjpegRt, 0, TextureFormat.RGBA32, req =>
                {
                    _readbackPending = false;
                    if (!_running || req.hasError) return;
                    try
                    {
                        var bytes = req.GetData<byte>().ToArray();
                        var jpg = ImageConversion.EncodeArrayToJPG(
                            bytes,
                            UnityEngine.Experimental.Rendering.GraphicsFormat.R8G8B8A8_SRGB,
                            (uint)mw,
                            (uint)mh,
                            0u,
                            _jpegQuality
                        );
                        if (jpg != null && jpg.Length > 0)
                        {
                            SendVideoFrame(CODEC_JPEG, (ushort)mw, (ushort)mh, 1, jpg);
                        }
                    }
                    catch { }
                });
            }
        }

        private static void CaptureAndSendSnapshot(string requestId)
        {
            int cw = Mathf.Clamp(_captureWidth, 160, MAX_CAPTURE_DIM);
            int ch = Mathf.Clamp(_captureHeight, 120, MAX_CAPTURE_DIM);
            GameStudioLiveBridge.FitWithinBoxPreservingAspect(_streamWidth > 0 ? _streamWidth : cw, _streamHeight > 0 ? _streamHeight : ch, MJPEG_MAX_WIDTH, MJPEG_MAX_HEIGHT, out int w, out int h);
            EnsureRt(ref _captureRt, cw, ch, 24, RenderTextureFormat.BGRA32);
            if (!RenderEditorCamerasInto(_captureRt))
            {
                SendJson("{\"type\":\"snapshot_result\",\"requestId\":\"" + EscapeJson(requestId) + "\",\"error\":\"No active camera in Edit Mode\"}");
                return;
            }
            EnsureRt(ref _mjpegRt, w, h, 0, RenderTextureFormat.ARGB32);
            Graphics.Blit(_captureRt, _mjpegRt);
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

        private static void EmitSurfaceInfoIfUpdated()
        {
            if (!_nativePluginLoaded) return;
            try
            {
                if (gs_bridge_get_surface_info(out var info) == 0 && info.kind != 0)
                {
                    bool shouldEmit = info.kind == 1
                        ? (info.generation != _lastReportedSurfaceGen || info.active_slot != _lastReportedActiveSlot)
                        : (info.generation != _lastReportedSurfaceGen);
                    if (!shouldEmit) return;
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
            catch { }
        }

        private static void DrainNativePackets()
        {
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
                catch { return; }
                if (n == 0) return;
                if (n < 0)
                {
                    int needed = -n;
                    if (needed > _pollBuffer.Length && needed <= 16 * 1024 * 1024)
                    {
                        _pollBuffer = new byte[needed];
                        continue;
                    }
                    return;
                }
                var payload = new byte[n];
                Buffer.BlockCopy(_pollBuffer, 0, payload, 0, n);
                SendVideoFrame((byte)codec, w, h, flags, payload);
            }
        }

        private static void SendJson(string json)
        {
            if (!_running || _stream == null) return;
            var payload = Encoding.UTF8.GetBytes(json);
            var packet = new byte[5 + payload.Length];
            packet[0] = CHANNEL_JSON;
            WriteUInt32BE(packet, 1, (uint)payload.Length);
            Buffer.BlockCopy(payload, 0, packet, 5, payload.Length);
            SendRaw(packet);
        }

        private static void SendVideoFrame(byte codec, ushort width, ushort height, ushort flags, byte[] payload)
        {
            if (!_running || _stream == null) return;
            int bodyLen = 16 + payload.Length;
            var packet = new byte[5 + bodyLen];
            packet[0] = CHANNEL_VIDEO;
            WriteUInt32BE(packet, 1, (uint)bodyLen);
            WriteUInt32BE(packet, 5, FRAME_MAGIC);
            packet[9] = 1;
            packet[10] = codec;
            WriteUInt16BE(packet, 11, width);
            WriteUInt16BE(packet, 13, height);
            WriteUInt16BE(packet, 15, flags);
            WriteUInt32BE(packet, 17, (uint)payload.Length);
            Buffer.BlockCopy(payload, 0, packet, 21, payload.Length);
            SendRaw(packet);
        }

        private static void SendRaw(byte[] packet)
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
    }
}
#endif
