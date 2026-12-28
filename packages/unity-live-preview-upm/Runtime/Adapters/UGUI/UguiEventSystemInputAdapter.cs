#if GAMESTUDIO_HAS_UGUI
using System;
using System.Collections.Generic;
using UnityEngine;
using UnityEngine.EventSystems;

namespace GameStudio.Preview.Live
{
    public sealed class UguiEventSystemInputAdapter : IPreviewUiAdapter
    {
        [RuntimeInitializeOnLoadMethod(RuntimeInitializeLoadType.BeforeSceneLoad)]
        private static void RegisterWithBridge()
        {
            GameStudioLiveBridge.RegisterDefaultInputAdapterFactory("ugui_event_system", () => new UguiEventSystemInputAdapter());
        }

        public string UiFrameworkId => "ugui";

        private PointerEventData _uguiPointerData;
        private GameObject _uguiPointerEnter;
        private readonly Dictionary<int, GameObject> _uguiPressByButton = new Dictionary<int, GameObject>();
        private readonly Dictionary<int, GameObject> _uguiDragByButton = new Dictionary<int, GameObject>();
        private readonly Dictionary<int, bool> _uguiDraggingByButton = new Dictionary<int, bool>();
        private readonly Dictionary<int, Vector2> _uguiPressPosByButton = new Dictionary<int, Vector2>();

        public string AdapterId => "ugui_event_system";
        public int Priority => 100;
        public bool IsAvailable => EventSystem.current != null;

        private static PointerEventData.InputButton MapInputButton(int btn)
        {
            if (btn == 1) return PointerEventData.InputButton.Right;
            if (btn == 2) return PointerEventData.InputButton.Middle;
            return PointerEventData.InputButton.Left;
        }

        public bool HandleEvent(in PreviewInputEvent ev, PreviewInputContext ctx)
        {
            if (EventSystem.current == null) return false;
            // Fallback UGUI EventSystem dispatch when native/simulated-touch injection is inactive
            // or in background/batchmode Editor where non-active NSWindow drops synthetic NSEvents (skip when InputSystemUIInputModule consumes virtual devices).
            var inputModule = EventSystem.current.currentInputModule;
            bool isInputSystemUiModule = inputModule != null && inputModule.GetType().Name.Contains("InputSystem");
            bool allowUguiFallback = !ctx.NativeInjected && !ctx.LegacyTouchInjected && !isInputSystemUiModule;
            if (!allowUguiFallback && (ctx.ForceDirectUiDispatch || (ctx.Carrier == "editor_attach" && !ctx.IsFocused)))
            {
                allowUguiFallback = !isInputSystemUiModule;
            }
            if (!allowUguiFallback) return false;

            if (ev.InputType == "key_down" || ev.InputType == "text_input")
            {
                return HandleKeyboardOrText(ev);
            }
            if (ev.InputType == "key_up")
            {
                return false;
            }

            if (_uguiPointerData == null)
            {
                _uguiPointerData = new PointerEventData(EventSystem.current);
            }
            bool isTouch = string.Equals(ev.PointerType, "touch", StringComparison.OrdinalIgnoreCase);
            _uguiPointerData.pointerId = isTouch ? ev.PointerId : -(ev.Button + 1);
            _uguiPointerData.button = MapInputButton(ev.Button);
            _uguiPointerData.clickCount = Mathf.Max(1, ev.ClickCount);

            if (ev.InputType == "pointer_leave")
            {
                if (_uguiPointerEnter != null)
                {
                    ExecuteEvents.Execute(_uguiPointerEnter, _uguiPointerData, ExecuteEvents.pointerExitHandler);
                    _uguiPointerEnter = null;
                }
                return true;
            }

            if (ev.InputType == "wheel")
            {
                _uguiPointerData.position = ev.ScreenPos;
                _uguiPointerData.scrollDelta = new Vector2(ev.DeltaX, -ev.DeltaY) * 0.1f;
                var hits = new List<RaycastResult>();
                EventSystem.current.RaycastAll(_uguiPointerData, hits);
                if (hits.Count > 0)
                {
                    _uguiPointerData.pointerCurrentRaycast = hits[0];
                    ExecuteEvents.ExecuteHierarchy(hits[0].gameObject, _uguiPointerData, ExecuteEvents.scrollHandler);
                }
                return true;
            }

            if (ev.InputType == "pointer_enter" || ev.InputType == "pointer_move")
            {
                _uguiPointerData.delta = ev.InputType == "pointer_enter" ? Vector2.zero : (ev.ScreenPos - _uguiPointerData.position);
                _uguiPointerData.position = ev.ScreenPos;
                var hits = new List<RaycastResult>();
                EventSystem.current.RaycastAll(_uguiPointerData, hits);
                var hovered = hits.Count > 0 ? hits[0].gameObject : null;
                if (hits.Count > 0)
                {
                    _uguiPointerData.pointerCurrentRaycast = hits[0];
                }
                if (hovered != _uguiPointerEnter)
                {
                    if (_uguiPointerEnter != null)
                    {
                        ExecuteEvents.Execute(_uguiPointerEnter, _uguiPointerData, ExecuteEvents.pointerExitHandler);
                    }
                    _uguiPointerEnter = hovered;
                    if (_uguiPointerEnter != null)
                    {
                        ExecuteEvents.Execute(_uguiPointerEnter, _uguiPointerData, ExecuteEvents.pointerEnterHandler);
                    }
                }
                if (ev.InputType == "pointer_move")
                {
                    float threshold = EventSystem.current.pixelDragThreshold;
                    foreach (int b in new[] { 0, 1, 2 })
                    {
                        if ((ev.ButtonsMask & (1 << b)) == 0) continue;
                        if (!_uguiDragByButton.TryGetValue(b, out var dragTarget) || dragTarget == null) continue;
                        _uguiPointerData.button = MapInputButton(b);
                        _uguiPointerData.pressPosition = _uguiPressPosByButton.TryGetValue(b, out var pp) ? pp : ev.ScreenPos;
                        bool dragging = _uguiDraggingByButton.TryGetValue(b, out var d) && d;
                        if (!dragging && (ev.ScreenPos - _uguiPointerData.pressPosition).sqrMagnitude >= threshold * threshold)
                        {
                            _uguiDraggingByButton[b] = true;
                            dragging = true;
                            ExecuteEvents.Execute(dragTarget, _uguiPointerData, ExecuteEvents.beginDragHandler);
                        }
                        if (dragging)
                        {
                            ExecuteEvents.Execute(dragTarget, _uguiPointerData, ExecuteEvents.dragHandler);
                        }
                    }
                }
                return true;
            }

            if (ev.InputType == "pointer_down")
            {
                _uguiPointerData.position = ev.ScreenPos;
                _uguiPointerData.pressPosition = ev.ScreenPos;
                _uguiPointerData.delta = Vector2.zero;
                var hits = new List<RaycastResult>();
                EventSystem.current.RaycastAll(_uguiPointerData, hits);
                if (hits.Count > 0)
                {
                    var target = hits[0].gameObject;
                    _uguiPointerData.pointerCurrentRaycast = hits[0];
                    _uguiPointerData.pointerPressRaycast = hits[0];
                    var selectable = ExecuteEvents.GetEventHandler<ISelectHandler>(target);
                    if (selectable != null)
                    {
                        EventSystem.current.SetSelectedGameObject(selectable, _uguiPointerData);
                    }
                    var pressObj = ExecuteEvents.ExecuteHierarchy(target, _uguiPointerData, ExecuteEvents.pointerDownHandler);
                    var dragObj = ExecuteEvents.GetEventHandler<IDragHandler>(target);
                    if (dragObj != null)
                    {
                        ExecuteEvents.Execute(dragObj, _uguiPointerData, ExecuteEvents.initializePotentialDrag);
                    }
                    _uguiPressByButton[ev.Button] = pressObj;
                    _uguiDragByButton[ev.Button] = dragObj;
                    _uguiDraggingByButton[ev.Button] = false;
                    _uguiPressPosByButton[ev.Button] = ev.ScreenPos;
                }
                return true;
            }

            if (ev.InputType == "pointer_up" || ev.InputType == "pointer_cancel")
            {
                _uguiPointerData.delta = ev.ScreenPos - _uguiPointerData.position;
                _uguiPointerData.position = ev.ScreenPos;
                var hits = new List<RaycastResult>();
                EventSystem.current.RaycastAll(_uguiPointerData, hits);
                var releaseTarget = hits.Count > 0 ? hits[0].gameObject : null;
                _uguiPressByButton.TryGetValue(ev.Button, out var pressObj);
                _uguiDragByButton.TryGetValue(ev.Button, out var dragObj);
                bool dragging = _uguiDraggingByButton.TryGetValue(ev.Button, out var dg) && dg;
                if (pressObj != null)
                {
                    ExecuteEvents.Execute(pressObj, _uguiPointerData, ExecuteEvents.pointerUpHandler);
                    if (ev.InputType == "pointer_up" && !dragging && releaseTarget != null && ExecuteEvents.GetEventHandler<IPointerClickHandler>(releaseTarget) == ExecuteEvents.GetEventHandler<IPointerClickHandler>(pressObj))
                    {
                        ExecuteEvents.Execute(pressObj, _uguiPointerData, ExecuteEvents.pointerClickHandler);
                    }
                }
                if (dragging && dragObj != null)
                {
                    if (ev.InputType == "pointer_up" && releaseTarget != null)
                    {
                        ExecuteEvents.ExecuteHierarchy(releaseTarget, _uguiPointerData, ExecuteEvents.dropHandler);
                    }
                    ExecuteEvents.Execute(dragObj, _uguiPointerData, ExecuteEvents.endDragHandler);
                }
                _uguiPressByButton.Remove(ev.Button);
                _uguiDragByButton.Remove(ev.Button);
                _uguiDraggingByButton.Remove(ev.Button);
                _uguiPressPosByButton.Remove(ev.Button);
                return true;
            }

            return false;
        }

        private bool HandleKeyboardOrText(in PreviewInputEvent ev)
        {
            var selected = EventSystem.current.currentSelectedGameObject;
            if (selected == null) return false;
            var baseEv = new BaseEventData(EventSystem.current);
            if (ev.InputType == "text_input")
            {
                if (string.IsNullOrEmpty(ev.Text)) return false;
                return DispatchTextToInputField(selected, ev.Text);
            }
            switch (ev.Code)
            {
                case "Enter":
                case "NumpadEnter":
                    ExecuteEvents.Execute(selected, baseEv, ExecuteEvents.submitHandler);
                    return true;
                case "Escape":
                    ExecuteEvents.Execute(selected, baseEv, ExecuteEvents.cancelHandler);
                    return true;
                case "ArrowUp":
                case "ArrowDown":
                case "ArrowLeft":
                case "ArrowRight":
                {
                    var axis = new AxisEventData(EventSystem.current)
                    {
                        moveDir = ev.Code == "ArrowUp" ? MoveDirection.Up
                            : ev.Code == "ArrowDown" ? MoveDirection.Down
                            : ev.Code == "ArrowLeft" ? MoveDirection.Left
                            : MoveDirection.Right,
                    };
                    ExecuteEvents.Execute(selected, axis, ExecuteEvents.moveHandler);
                    return true;
                }
                case "Backspace":
                case "Delete":
                    return DispatchKeyEventToInputField(selected, ev.Code == "Backspace" ? KeyCode.Backspace : KeyCode.Delete);
            }
            return false;
        }

        private static bool DispatchKeyEventToInputField(GameObject selected, KeyCode keyCode)
        {
            var comps = selected.GetComponents<Component>();
            for (int i = 0; i < comps.Length; i++)
            {
                var comp = comps[i];
                if (comp == null) continue;
                string tName = comp.GetType().Name;
                if (tName != "InputField" && tName != "TMP_InputField") continue;
                var proc = comp.GetType().GetMethod("ProcessEvent", new[] { typeof(Event) });
                if (proc == null) continue;
                try
                {
                    proc.Invoke(comp, new object[] { new Event { type = EventType.KeyDown, keyCode = keyCode } });
                    return true;
                }
                catch { }
            }
            return false;
        }

        private static bool DispatchTextToInputField(GameObject selected, string text)
        {
            var comps = selected.GetComponents<Component>();
            for (int i = 0; i < comps.Length; i++)
            {
                var comp = comps[i];
                if (comp == null) continue;
                string tName = comp.GetType().Name;
                if (tName != "InputField" && tName != "TMP_InputField") continue;
                var proc = comp.GetType().GetMethod("ProcessEvent", new[] { typeof(Event) });
                if (proc != null)
                {
                    try
                    {
                        for (int c = 0; c < text.Length; c++)
                        {
                            proc.Invoke(comp, new object[] { new Event { type = EventType.KeyDown, character = text[c] } });
                        }
                        return true;
                    }
                    catch { }
                }
                var textProp = comp.GetType().GetProperty("text");
                if (textProp != null && textProp.CanRead && textProp.CanWrite)
                {
                    try
                    {
                        var cur = textProp.GetValue(comp) as string ?? "";
                        textProp.SetValue(comp, cur + text);
                        return true;
                    }
                    catch { }
                }
            }
            return false;
        }

        public void TickFrame() { }

        public void ResetState()
        {
            if (EventSystem.current != null && _uguiPointerData != null)
            {
                if (_uguiPointerEnter != null)
                {
                    try { ExecuteEvents.Execute(_uguiPointerEnter, _uguiPointerData, ExecuteEvents.pointerExitHandler); } catch { }
                    _uguiPointerEnter = null;
                }
                foreach (var kv in _uguiPressByButton)
                {
                    if (kv.Value != null)
                    {
                        try
                        {
                            _uguiPointerData.button = MapInputButton(kv.Key);
                            ExecuteEvents.Execute(kv.Value, _uguiPointerData, ExecuteEvents.pointerUpHandler);
                        }
                        catch { }
                    }
                }
                foreach (var kv in _uguiDragByButton)
                {
                    if (kv.Value != null && _uguiDraggingByButton.TryGetValue(kv.Key, out var dg) && dg)
                    {
                        try
                        {
                            _uguiPointerData.button = MapInputButton(kv.Key);
                            ExecuteEvents.Execute(kv.Value, _uguiPointerData, ExecuteEvents.endDragHandler);
                        }
                        catch { }
                    }
                }
            }
            _uguiPressByButton.Clear();
            _uguiDragByButton.Clear();
            _uguiDraggingByButton.Clear();
            _uguiPressPosByButton.Clear();
        }

        public void Dispose()
        {
            ResetState();
        }
    }
}
#endif
