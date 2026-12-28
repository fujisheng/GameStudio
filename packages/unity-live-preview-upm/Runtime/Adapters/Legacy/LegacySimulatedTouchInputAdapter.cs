#if ENABLE_LEGACY_INPUT_MANAGER
using System;
using System.Collections.Generic;
using UnityEngine;

namespace GameStudio.Preview.Live
{
    internal sealed class LegacySimulatedTouchInputAdapter : IPreviewInputAdapter
    {
        private static bool _legacySimTouchResolved;
        private static Action<UnityEngine.Touch> _legacySimulateTouch;
        private static System.Reflection.PropertyInfo _legacySimulateTouchEnabledProp;
        private static System.Reflection.PropertyInfo _legacySimulateMouseWithTouchesProp;

        private sealed class SimTouchState
        {
            public int FingerId;
            public Vector2 StartPos;
            public Vector2 Pos;
            public Vector2 FrameDelta;
            public float LastTime;
            public int LastFrame = -1;
        }

        private bool _simTouchActive;
        private bool _ownsSimulatedTouch;
        private bool _prevSimulateTouchEnabled;
        private bool _prevSimulateMouseWithTouches;
        private Vector2 _simTouchStartPos;
        private Vector2 _simTouchPos;
        private Vector2 _simTouchFrameDelta;
        private float _simTouchLastTime;
        private int _simTouchLastFrame = -1;
        private readonly Dictionary<int, SimTouchState> _simMultiTouches = new Dictionary<int, SimTouchState>();

        public string AdapterId => "legacy_simulated_touch";
        public int Priority => 400;
        public bool IsAvailable => ResolveLegacyTouchSimulation();

        private static bool ResolveLegacyTouchSimulation()
        {
            if (_legacySimTouchResolved) return _legacySimulateTouch != null;
            _legacySimTouchResolved = true;
            try
            {
                var inputType = Type.GetType("UnityEngine.Input, UnityEngine.InputLegacyModule") ?? typeof(Input);
                const System.Reflection.BindingFlags staticFlags =
                    System.Reflection.BindingFlags.Static
                    | System.Reflection.BindingFlags.Public
                    | System.Reflection.BindingFlags.NonPublic;
                var simMethod = inputType.GetMethod(
                    "SimulateTouch",
                    staticFlags,
                    null,
                    new[] { typeof(UnityEngine.Touch) },
                    null
                );
                if (simMethod == null)
                {
                    return false;
                }
                _legacySimulateTouchEnabledProp = inputType.GetProperty("simulateTouchEnabled", staticFlags);
                _legacySimulateMouseWithTouchesProp = inputType.GetProperty("simulateMouseWithTouches", staticFlags);
                _legacySimulateTouch = (Action<UnityEngine.Touch>)Delegate.CreateDelegate(typeof(Action<UnityEngine.Touch>), simMethod);
            }
            catch
            {
                _legacySimulateTouch = null;
                _legacySimulateTouchEnabledProp = null;
                _legacySimulateMouseWithTouchesProp = null;
            }
            return _legacySimulateTouch != null;
        }

        private void EnsureLegacySimulatedTouchEnabled()
        {
            if (!_ownsSimulatedTouch)
            {
                if (_legacySimulateTouchEnabledProp != null && _legacySimulateTouchEnabledProp.CanRead)
                {
                    _prevSimulateTouchEnabled = Convert.ToBoolean(_legacySimulateTouchEnabledProp.GetValue(null));
                }
                if (_legacySimulateMouseWithTouchesProp != null && _legacySimulateMouseWithTouchesProp.CanRead)
                {
                    _prevSimulateMouseWithTouches = Convert.ToBoolean(_legacySimulateMouseWithTouchesProp.GetValue(null));
                }
                _ownsSimulatedTouch = true;
            }
            if (_legacySimulateTouchEnabledProp != null && _legacySimulateTouchEnabledProp.CanWrite)
            {
                _legacySimulateTouchEnabledProp.SetValue(null, true);
            }
            if (_legacySimulateMouseWithTouchesProp != null && _legacySimulateMouseWithTouchesProp.CanWrite)
            {
                _legacySimulateMouseWithTouchesProp.SetValue(null, true);
            }
        }

        public bool HandleEvent(in PreviewInputEvent ev, PreviewInputContext ctx)
        {
            bool isTouch = string.Equals(ev.PointerType, "touch", StringComparison.OrdinalIgnoreCase);
            if (isTouch)
            {
                return TryDispatchMultiTouch(ev);
            }
#if UNITY_EDITOR
            if (ctx.Carrier == "editor_attach" && (ctx.BackgroundEditor || Application.isBatchMode || !ctx.IsFocused || _simTouchActive))
            {
                return TryDispatchLegacySimulatedTouch(ev.InputType, ev.ScreenPos, ev.Button, ev.ButtonsMask, ev.ClickCount);
            }
#endif
            return false;
        }

        private bool TryDispatchMultiTouch(in PreviewInputEvent ev)
        {
            if (!ResolveLegacyTouchSimulation()) return false;
            int fingerId = ev.PointerId > 0 ? ev.PointerId : 0;
            float now = Time.unscaledTime;
            int frame = Time.frameCount;
            try
            {
                if (ev.InputType == "pointer_down")
                {
                    EnsureLegacySimulatedTouchEnabled();
                    var st = new SimTouchState
                    {
                        FingerId = fingerId,
                        StartPos = ev.ScreenPos,
                        Pos = ev.ScreenPos,
                        FrameDelta = Vector2.zero,
                        LastTime = now,
                        LastFrame = frame,
                    };
                    _simMultiTouches[fingerId] = st;
                    _legacySimulateTouch(new UnityEngine.Touch
                    {
                        fingerId = fingerId,
                        position = ev.ScreenPos,
                        rawPosition = st.StartPos,
                        deltaPosition = Vector2.zero,
                        deltaTime = 0f,
                        tapCount = Mathf.Max(1, ev.ClickCount),
                        phase = UnityEngine.TouchPhase.Began,
                        type = TouchType.Direct,
                        pressure = ev.Pressure > 0f ? ev.Pressure : 1f,
                        maximumPossiblePressure = 1f,
                    });
                    return true;
                }
                if (ev.InputType == "pointer_move" && _simMultiTouches.TryGetValue(fingerId, out var active))
                {
                    Vector2 delta = ev.ScreenPos - active.Pos;
                    active.FrameDelta = active.LastFrame == frame ? (active.FrameDelta + delta) : delta;
                    float dt = Mathf.Max(0f, now - active.LastTime);
                    active.Pos = ev.ScreenPos;
                    active.LastTime = now;
                    active.LastFrame = frame;
                    _legacySimulateTouch(new UnityEngine.Touch
                    {
                        fingerId = fingerId,
                        position = ev.ScreenPos,
                        rawPosition = active.StartPos,
                        deltaPosition = active.FrameDelta,
                        deltaTime = dt,
                        tapCount = Mathf.Max(1, ev.ClickCount),
                        phase = active.FrameDelta.sqrMagnitude > 0.0001f ? UnityEngine.TouchPhase.Moved : UnityEngine.TouchPhase.Stationary,
                        type = TouchType.Direct,
                        pressure = ev.Pressure > 0f ? ev.Pressure : 1f,
                        maximumPossiblePressure = 1f,
                    });
                    return true;
                }
                if ((ev.InputType == "pointer_up" || ev.InputType == "pointer_cancel") && _simMultiTouches.TryGetValue(fingerId, out var ending))
                {
                    Vector2 delta = ev.ScreenPos - ending.Pos;
                    float dt = Mathf.Max(0f, now - ending.LastTime);
                    _simMultiTouches.Remove(fingerId);
                    _legacySimulateTouch(new UnityEngine.Touch
                    {
                        fingerId = fingerId,
                        position = ev.ScreenPos,
                        rawPosition = ending.StartPos,
                        deltaPosition = delta,
                        deltaTime = dt,
                        tapCount = 1,
                        phase = ev.InputType == "pointer_cancel" ? UnityEngine.TouchPhase.Canceled : UnityEngine.TouchPhase.Ended,
                        type = TouchType.Direct,
                        pressure = 0f,
                        maximumPossiblePressure = 1f,
                    });
                    return true;
                }
            }
            catch { }
            return false;
        }

        private bool TryDispatchLegacySimulatedTouch(string inputType, Vector2 screenPos, int btn, ushort buttonsMask, int clickCount)
        {
            if (!ResolveLegacyTouchSimulation()) return false;
            try
            {
                float now = Time.unscaledTime;
                int frame = Time.frameCount;
                if (inputType == "pointer_down")
                {
                    if (btn != 0) return false;
                    EnsureLegacySimulatedTouchEnabled();
                    _simTouchActive = true;
                    _simTouchStartPos = screenPos;
                    _simTouchPos = screenPos;
                    _simTouchFrameDelta = Vector2.zero;
                    _simTouchLastTime = now;
                    _simTouchLastFrame = frame;
                    _legacySimulateTouch(new UnityEngine.Touch
                    {
                        fingerId = 0,
                        position = screenPos,
                        rawPosition = _simTouchStartPos,
                        deltaPosition = Vector2.zero,
                        deltaTime = 0f,
                        tapCount = Mathf.Max(1, clickCount),
                        phase = UnityEngine.TouchPhase.Began,
                        type = TouchType.Direct,
                        pressure = 1f,
                        maximumPossiblePressure = 1f,
                    });
                    return true;
                }
                if (inputType == "pointer_move")
                {
                    if ((buttonsMask & 1) != 0)
                    {
                        EnsureLegacySimulatedTouchEnabled();
                        if (!_simTouchActive)
                        {
                            _simTouchActive = true;
                            _simTouchStartPos = screenPos;
                            _simTouchPos = screenPos;
                            _simTouchFrameDelta = Vector2.zero;
                            _simTouchLastTime = now;
                            _simTouchLastFrame = frame;
                            _legacySimulateTouch(new UnityEngine.Touch
                            {
                                fingerId = 0,
                                position = screenPos,
                                rawPosition = _simTouchStartPos,
                                deltaPosition = Vector2.zero,
                                deltaTime = 0f,
                                tapCount = 1,
                                phase = UnityEngine.TouchPhase.Began,
                                type = TouchType.Direct,
                                pressure = 1f,
                                maximumPossiblePressure = 1f,
                            });
                            return true;
                        }
                        Vector2 delta = screenPos - _simTouchPos;
                        _simTouchFrameDelta = _simTouchLastFrame == frame ? (_simTouchFrameDelta + delta) : delta;
                        float dt = Mathf.Max(0f, now - _simTouchLastTime);
                        _simTouchPos = screenPos;
                        _simTouchLastTime = now;
                        _simTouchLastFrame = frame;
                        UnityEngine.TouchPhase phase = _simTouchFrameDelta.sqrMagnitude > 0.0001f
                            ? UnityEngine.TouchPhase.Moved
                            : UnityEngine.TouchPhase.Stationary;
                        _legacySimulateTouch(new UnityEngine.Touch
                        {
                            fingerId = 0,
                            position = screenPos,
                            rawPosition = _simTouchStartPos,
                            deltaPosition = _simTouchFrameDelta,
                            deltaTime = dt,
                            tapCount = 1,
                            phase = phase,
                            type = TouchType.Direct,
                            pressure = 1f,
                            maximumPossiblePressure = 1f,
                        });
                        return true;
                    }
                    if (_simTouchActive)
                    {
                        Vector2 delta = screenPos - _simTouchPos;
                        float dt = Mathf.Max(0f, now - _simTouchLastTime);
                        _simTouchActive = false;
                        _simTouchPos = screenPos;
                        _simTouchFrameDelta = Vector2.zero;
                        _simTouchLastTime = now;
                        _simTouchLastFrame = frame;
                        _legacySimulateTouch(new UnityEngine.Touch
                        {
                            fingerId = 0,
                            position = screenPos,
                            rawPosition = _simTouchStartPos,
                            deltaPosition = delta,
                            deltaTime = dt,
                            tapCount = 1,
                            phase = UnityEngine.TouchPhase.Ended,
                            type = TouchType.Direct,
                            pressure = 0f,
                            maximumPossiblePressure = 1f,
                        });
                        return true;
                    }
                    return false;
                }
                if (inputType == "pointer_up" || inputType == "pointer_cancel")
                {
                    if (btn != 0 || !_simTouchActive) return false;
                    Vector2 delta = screenPos - _simTouchPos;
                    float dt = Mathf.Max(0f, now - _simTouchLastTime);
                    _simTouchActive = false;
                    _simTouchPos = screenPos;
                    _simTouchFrameDelta = Vector2.zero;
                    _simTouchLastTime = now;
                    _simTouchLastFrame = frame;
                    _legacySimulateTouch(new UnityEngine.Touch
                    {
                        fingerId = 0,
                        position = screenPos,
                        rawPosition = _simTouchStartPos,
                        deltaPosition = delta,
                        deltaTime = dt,
                        tapCount = 1,
                        phase = inputType == "pointer_cancel" ? UnityEngine.TouchPhase.Canceled : UnityEngine.TouchPhase.Ended,
                        type = TouchType.Direct,
                        pressure = 0f,
                        maximumPossiblePressure = 1f,
                    });
                    return true;
                }
                return false;
            }
            catch
            {
                _simTouchActive = false;
                return false;
            }
        }

        public void TickFrame()
        {
            UpdateSimulatedTouchStationary();
        }

        private void UpdateSimulatedTouchStationary()
        {
            if (_legacySimulateTouch == null) return;
            int frame = Time.frameCount;
            float now = Time.unscaledTime;
            if (_simTouchActive && _simTouchLastFrame != frame)
            {
                try
                {
                    _simTouchLastFrame = frame;
                    _simTouchFrameDelta = Vector2.zero;
                    _simTouchLastTime = now;
                    _legacySimulateTouch(new UnityEngine.Touch
                    {
                        fingerId = 0,
                        position = _simTouchPos,
                        rawPosition = _simTouchStartPos,
                        deltaPosition = Vector2.zero,
                        deltaTime = 0f,
                        tapCount = 1,
                        phase = UnityEngine.TouchPhase.Stationary,
                        type = TouchType.Direct,
                        pressure = 1f,
                        maximumPossiblePressure = 1f,
                    });
                }
                catch
                {
                    _simTouchActive = false;
                }
            }
            foreach (var kv in _simMultiTouches)
            {
                var st = kv.Value;
                if (st == null || st.LastFrame == frame) continue;
                try
                {
                    st.LastFrame = frame;
                    st.FrameDelta = Vector2.zero;
                    st.LastTime = now;
                    _legacySimulateTouch(new UnityEngine.Touch
                    {
                        fingerId = st.FingerId,
                        position = st.Pos,
                        rawPosition = st.StartPos,
                        deltaPosition = Vector2.zero,
                        deltaTime = 0f,
                        tapCount = 1,
                        phase = UnityEngine.TouchPhase.Stationary,
                        type = TouchType.Direct,
                        pressure = 1f,
                        maximumPossiblePressure = 1f,
                    });
                }
                catch { }
            }
        }

        public void ResetState()
        {
            if (_simTouchActive && _legacySimulateTouch != null)
            {
                try
                {
                    _legacySimulateTouch(new UnityEngine.Touch
                    {
                        fingerId = 0,
                        position = _simTouchPos,
                        rawPosition = _simTouchStartPos,
                        deltaPosition = Vector2.zero,
                        deltaTime = 0f,
                        tapCount = 1,
                        phase = UnityEngine.TouchPhase.Canceled,
                        type = TouchType.Direct,
                        pressure = 0f,
                        maximumPossiblePressure = 1f,
                    });
                }
                catch { }
                _simTouchActive = false;
            }
            if (_simMultiTouches.Count > 0 && _legacySimulateTouch != null)
            {
                foreach (var kv in _simMultiTouches)
                {
                    var st = kv.Value;
                    if (st == null) continue;
                    try
                    {
                        _legacySimulateTouch(new UnityEngine.Touch
                        {
                            fingerId = st.FingerId,
                            position = st.Pos,
                            rawPosition = st.StartPos,
                            deltaPosition = Vector2.zero,
                            deltaTime = 0f,
                            tapCount = 1,
                            phase = UnityEngine.TouchPhase.Canceled,
                            type = TouchType.Direct,
                            pressure = 0f,
                            maximumPossiblePressure = 1f,
                        });
                    }
                    catch { }
                }
                _simMultiTouches.Clear();
            }
        }

        public void Dispose()
        {
            CleanupLegacySimulatedTouch();
        }

        private void CleanupLegacySimulatedTouch()
        {
            ResetState();
            if (_ownsSimulatedTouch)
            {
                try
                {
                    if (_legacySimulateTouchEnabledProp != null && _legacySimulateTouchEnabledProp.CanWrite)
                    {
                        _legacySimulateTouchEnabledProp.SetValue(null, _prevSimulateTouchEnabled);
                    }
                    if (_legacySimulateMouseWithTouchesProp != null && _legacySimulateMouseWithTouchesProp.CanWrite)
                    {
                        _legacySimulateMouseWithTouchesProp.SetValue(null, _prevSimulateMouseWithTouches);
                    }
                }
                catch { }
                _ownsSimulatedTouch = false;
            }
        }
    }
}
#endif
