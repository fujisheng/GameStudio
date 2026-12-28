#if GAMESTUDIO_HAS_INPUT_SYSTEM && ENABLE_INPUT_SYSTEM
using System;
using System.Collections.Generic;
using UnityEngine;
using UnityEngine.InputSystem;
using UnityEngine.InputSystem.LowLevel;

namespace GameStudio.Preview.Live
{
    public sealed class InputSystemInputAdapter : IPreviewInputAdapter, IPreviewInputAdapterLifecycle
    {
        private bool _hasSavedBackgroundBehavior;
        private InputSettings.BackgroundBehavior _previousBackgroundBehavior;

        [RuntimeInitializeOnLoadMethod(RuntimeInitializeLoadType.BeforeSceneLoad)]
        private static void RegisterWithBridge()
        {
            GameStudioLiveBridge.RegisterDefaultInputAdapterFactory("input_system", () => new InputSystemInputAdapter());
        }

        public void OnBridgeAttached(string carrier)
        {
            try
            {
                if (InputSystem.settings != null)
                {
                    if (!_hasSavedBackgroundBehavior)
                    {
                        _previousBackgroundBehavior = InputSystem.settings.backgroundBehavior;
                        _hasSavedBackgroundBehavior = true;
                    }
                    InputSystem.settings.backgroundBehavior = InputSettings.BackgroundBehavior.IgnoreFocus;
                }
                if (carrier == "standalone_player")
                {
                    EnsureVirtualMouse();
                }
            }
            catch { }
        }

        private sealed class TouchTrack
        {
            public int TouchId;
            public Vector2 StartPos;
            public Vector2 LastPos;
        }

        private Mouse _virtualMouse;
        private Keyboard _virtualKeyboard;
        private Touchscreen _virtualTouchscreen;
        private Vector2 _lastVirtualMousePos;
        private bool _hasLastVirtualMousePos;
        private readonly HashSet<Key> _pressedInputSystemKeys = new HashSet<Key>();
        private readonly Dictionary<int, TouchTrack> _activeInputSystemTouches = new Dictionary<int, TouchTrack>();
        private int _nextTouchSlotId = 1;

        public string AdapterId => "input_system";
        public int Priority => 300;
        public bool IsAvailable => true;

        public void EnsureVirtualMouse()
        {
            if (_virtualMouse == null || !_virtualMouse.added)
            {
                _virtualMouse = InputSystem.AddDevice<Mouse>("GameStudioVirtualMouse");
            }
            if (_virtualMouse != null && !_virtualMouse.enabled)
            {
                InputSystem.EnableDevice(_virtualMouse);
            }
            _virtualMouse?.MakeCurrent();
        }

        private void EnsureVirtualKeyboard()
        {
            if (_virtualKeyboard == null || !_virtualKeyboard.added)
            {
                _virtualKeyboard = InputSystem.AddDevice<Keyboard>("GameStudioVirtualKeyboard");
            }
            if (_virtualKeyboard != null && !_virtualKeyboard.enabled)
            {
                InputSystem.EnableDevice(_virtualKeyboard);
            }
            _virtualKeyboard?.MakeCurrent();
        }

        private void EnsureVirtualTouchscreen()
        {
            if (_virtualTouchscreen == null || !_virtualTouchscreen.added)
            {
                _virtualTouchscreen = InputSystem.AddDevice<Touchscreen>("GameStudioVirtualTouchscreen");
            }
            if (_virtualTouchscreen != null && !_virtualTouchscreen.enabled)
            {
                InputSystem.EnableDevice(_virtualTouchscreen);
            }
            _virtualTouchscreen?.MakeCurrent();
        }

        private static Key MapDomCodeToInputSystemKey(string code, string key)
        {
            if (!string.IsNullOrEmpty(code))
            {
                if (code.Length == 4 && code.StartsWith("Key", StringComparison.Ordinal))
                {
                    if (Enum.TryParse<Key>(code.Substring(3).ToUpperInvariant(), out var letterKey)) return letterKey;
                }
                if (code.Length == 6 && code.StartsWith("Digit", StringComparison.Ordinal))
                {
                    if (Enum.TryParse<Key>(code, out var digitKey)) return digitKey;
                }
                if (code.StartsWith("Numpad", StringComparison.Ordinal))
                {
                    if (code == "NumpadEnter") return Key.NumpadEnter;
                    if (Enum.TryParse<Key>(code, out var npKey)) return npKey;
                }
                switch (code)
                {
                    case "Space": return Key.Space;
                    case "Enter": return Key.Enter;
                    case "Escape": return Key.Escape;
                    case "Tab": return Key.Tab;
                    case "Backspace": return Key.Backspace;
                    case "Delete": return Key.Delete;
                    case "Insert": return Key.Insert;
                    case "Home": return Key.Home;
                    case "End": return Key.End;
                    case "PageUp": return Key.PageUp;
                    case "PageDown": return Key.PageDown;
                    case "ArrowUp": return Key.UpArrow;
                    case "ArrowDown": return Key.DownArrow;
                    case "ArrowLeft": return Key.LeftArrow;
                    case "ArrowRight": return Key.RightArrow;
                    case "ShiftLeft": return Key.LeftShift;
                    case "ShiftRight": return Key.RightShift;
                    case "ControlLeft": return Key.LeftCtrl;
                    case "ControlRight": return Key.RightCtrl;
                    case "AltLeft": return Key.LeftAlt;
                    case "AltRight": return Key.RightAlt;
                    case "MetaLeft": return Key.LeftMeta;
                    case "MetaRight": return Key.RightMeta;
                    case "CapsLock": return Key.CapsLock;
                    case "Minus": return Key.Minus;
                    case "Equal": return Key.Equals;
                    case "BracketLeft": return Key.LeftBracket;
                    case "BracketRight": return Key.RightBracket;
                    case "Backslash": return Key.Backslash;
                    case "Semicolon": return Key.Semicolon;
                    case "Quote": return Key.Quote;
                    case "Comma": return Key.Comma;
                    case "Period": return Key.Period;
                    case "Slash": return Key.Slash;
                    case "Backquote": return Key.Backquote;
                    case "F1": return Key.F1;
                    case "F2": return Key.F2;
                    case "F3": return Key.F3;
                    case "F4": return Key.F4;
                    case "F5": return Key.F5;
                    case "F6": return Key.F6;
                    case "F7": return Key.F7;
                    case "F8": return Key.F8;
                    case "F9": return Key.F9;
                    case "F10": return Key.F10;
                    case "F11": return Key.F11;
                    case "F12": return Key.F12;
                }
            }
            if (!string.IsNullOrEmpty(key) && key.Length == 1)
            {
                char c = char.ToUpperInvariant(key[0]);
                if (c >= 'A' && c <= 'Z' && Enum.TryParse<Key>(c.ToString(), out var lk)) return lk;
                if (c >= '0' && c <= '9' && Enum.TryParse<Key>("Digit" + c, out var dk)) return dk;
            }
            return Key.None;
        }

        public bool HandleEvent(in PreviewInputEvent ev, PreviewInputContext ctx)
        {
            try
            {
                if (ev.InputType == "key_down" || ev.InputType == "key_up" || ev.InputType == "text_input")
                {
                    EnsureVirtualKeyboard();
                    if (_virtualKeyboard == null) return false;
                    if (ev.InputType == "text_input")
                    {
                        if (!string.IsNullOrEmpty(ev.Text))
                        {
                            for (int i = 0; i < ev.Text.Length; i++)
                            {
                                InputSystem.QueueTextEvent(_virtualKeyboard, ev.Text[i]);
                            }
                        }
                        return true;
                    }
                    Key mapped = MapDomCodeToInputSystemKey(ev.Code, ev.Key);
                    if (mapped == Key.None) return false;
                    if (ev.InputType == "key_down")
                    {
                        _pressedInputSystemKeys.Add(mapped);
                    }
                    else
                    {
                        _pressedInputSystemKeys.Remove(mapped);
                    }
                    var keys = new Key[_pressedInputSystemKeys.Count];
                    _pressedInputSystemKeys.CopyTo(keys);
                    InputSystem.QueueStateEvent(_virtualKeyboard, new KeyboardState(keys));
                    return true;
                }

                bool isTouch = string.Equals(ev.PointerType, "touch", StringComparison.OrdinalIgnoreCase);
                if (isTouch)
                {
                    EnsureVirtualTouchscreen();
                    if (_virtualTouchscreen == null) return false;
                    if (!_activeInputSystemTouches.TryGetValue(ev.PointerId, out var track))
                    {
                        if (ev.InputType != "pointer_down") return false;
                        track = new TouchTrack
                        {
                            TouchId = _nextTouchSlotId++,
                            StartPos = ev.ScreenPos,
                            LastPos = ev.ScreenPos,
                        };
                        _activeInputSystemTouches[ev.PointerId] = track;
                    }
                    Vector2 tDelta = ev.ScreenPos - track.LastPos;
                    track.LastPos = ev.ScreenPos;
                    var phase = ev.InputType == "pointer_down" ? UnityEngine.InputSystem.TouchPhase.Began
                        : ev.InputType == "pointer_up" ? UnityEngine.InputSystem.TouchPhase.Ended
                        : ev.InputType == "pointer_cancel" ? UnityEngine.InputSystem.TouchPhase.Canceled
                        : UnityEngine.InputSystem.TouchPhase.Moved;
                    var ts = new TouchState
                    {
                        touchId = track.TouchId,
                        position = ev.ScreenPos,
                        startPosition = track.StartPos,
                        delta = tDelta,
                        pressure = ev.InputType == "pointer_up" || ev.InputType == "pointer_cancel" ? 0f : (ev.Pressure > 0f ? ev.Pressure : 1f),
                        tapCount = (byte)Mathf.Clamp(ev.ClickCount, 1, 4),
                        phase = phase,
                    };
                    InputSystem.QueueStateEvent(_virtualTouchscreen, ts);
                    if (ev.InputType == "pointer_up" || ev.InputType == "pointer_cancel")
                    {
                        _activeInputSystemTouches.Remove(ev.PointerId);
                    }
                    return true;
                }

                EnsureVirtualMouse();
                if (_virtualMouse != null && (ev.InputType == "pointer_move" || ev.InputType == "pointer_enter" || ev.InputType == "pointer_leave" || ev.InputType == "pointer_down" || ev.InputType == "pointer_up" || ev.InputType == "pointer_cancel" || ev.InputType == "wheel"))
                {
                    var delta = (ev.InputType == "pointer_leave" || !_hasLastVirtualMousePos)
                        ? Vector2.zero
                        : (ev.ScreenPos - _lastVirtualMousePos);
                    _lastVirtualMousePos = ev.ScreenPos;
                    _hasLastVirtualMousePos = true;
                    var state = new MouseState
                    {
                        position = ev.ScreenPos,
                        delta = delta,
                        clickCount = (ushort)Mathf.Clamp(ev.ClickCount, 1, 4),
                        scroll = ev.InputType == "wheel" ? new Vector2(ev.DeltaX, -ev.DeltaY) : Vector2.zero,
                    }
                        .WithButton(MouseButton.Left, (ev.ButtonsMask & 1) != 0)
                        .WithButton(MouseButton.Right, (ev.ButtonsMask & 2) != 0)
                        .WithButton(MouseButton.Middle, (ev.ButtonsMask & 4) != 0);
                    InputSystem.QueueStateEvent(_virtualMouse, state);
                    return true;
                }
            }
            catch { }
            return false;
        }

        public void TickFrame() { }

        public void ResetState()
        {
            try
            {
                if (_virtualMouse != null && _virtualMouse.added)
                {
                    InputSystem.QueueStateEvent(_virtualMouse, new MouseState { position = _lastVirtualMousePos, delta = Vector2.zero, scroll = Vector2.zero });
                }
                if (_virtualKeyboard != null && _virtualKeyboard.added && _pressedInputSystemKeys.Count > 0)
                {
                    InputSystem.QueueStateEvent(_virtualKeyboard, new KeyboardState());
                }
                _pressedInputSystemKeys.Clear();
                if (_virtualTouchscreen != null && _virtualTouchscreen.added && _activeInputSystemTouches.Count > 0)
                {
                    foreach (var kv in _activeInputSystemTouches)
                    {
                        var tr = kv.Value;
                        InputSystem.QueueStateEvent(_virtualTouchscreen, new TouchState
                        {
                            touchId = tr.TouchId,
                            position = tr.LastPos,
                            startPosition = tr.StartPos,
                            delta = Vector2.zero,
                            pressure = 0f,
                            phase = UnityEngine.InputSystem.TouchPhase.Canceled,
                        });
                    }
                }
                _activeInputSystemTouches.Clear();
            }
            catch { }
        }

        public void Dispose()
        {
            ResetState();
            if (_hasSavedBackgroundBehavior)
            {
                try
                {
                    if (InputSystem.settings != null)
                    {
                        InputSystem.settings.backgroundBehavior = _previousBackgroundBehavior;
                    }
                }
                catch { }
                _hasSavedBackgroundBehavior = false;
            }
            if (_virtualMouse != null && _virtualMouse.added)
            {
                try { InputSystem.RemoveDevice(_virtualMouse); } catch { }
                _virtualMouse = null;
            }
            if (_virtualKeyboard != null && _virtualKeyboard.added)
            {
                try { InputSystem.RemoveDevice(_virtualKeyboard); } catch { }
                _virtualKeyboard = null;
            }
            if (_virtualTouchscreen != null && _virtualTouchscreen.added)
            {
                try { InputSystem.RemoveDevice(_virtualTouchscreen); } catch { }
                _virtualTouchscreen = null;
            }
        }
    }
}
#endif
