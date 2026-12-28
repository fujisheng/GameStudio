using System;
using UnityEngine;

namespace GameStudio.Preview.Live
{
    internal sealed class UruiReflectionInputAdapter : IPreviewUiAdapter
    {
        public string UiFrameworkId => "urui";
        private static bool _uruiReflectionResolved;
        private static Type _uruiSurfaceType;
        private static System.Reflection.PropertyInfo _uruiHasLoadedDocsProp;
        private static System.Reflection.PropertyInfo _uruiWidthProp;
        private static System.Reflection.PropertyInfo _uruiHeightProp;
        private static System.Reflection.PropertyInfo _uruiInputProp;
        private static System.Reflection.MethodInfo _uruiSendPointerMethod;
        private static System.Reflection.MethodInfo _uruiSendKeyMethod;
        private static System.Reflection.MethodInfo _uruiSendTextMethod;
        private static Type _uruiPointerPhaseType;
        private static Type _uruiInputModifiersType;

        public string AdapterId => "urui_reflection";
        public int Priority => 200;
        public bool IsAvailable => ResolveUruiReflection();

        private static bool ResolveUruiReflection()
        {
            if (_uruiReflectionResolved) return _uruiSurfaceType != null && _uruiSendPointerMethod != null;
            _uruiReflectionResolved = true;
            try
            {
                foreach (var asm in AppDomain.CurrentDomain.GetAssemblies())
                {
                    if (_uruiSurfaceType == null)
                    {
                        _uruiSurfaceType = asm.GetType("URUI.Hosting.Surface", false);
                    }
                    if (_uruiPointerPhaseType == null)
                    {
                        _uruiPointerPhaseType = asm.GetType("URUI.Events.PointerPhase", false);
                    }
                    if (_uruiInputModifiersType == null)
                    {
                        _uruiInputModifiersType = asm.GetType("URUI.Events.InputModifiers", false);
                    }
                }
                if (_uruiSurfaceType != null && _uruiPointerPhaseType != null && _uruiInputModifiersType != null)
                {
                    const System.Reflection.BindingFlags anyInst =
                        System.Reflection.BindingFlags.Instance
                        | System.Reflection.BindingFlags.Public
                        | System.Reflection.BindingFlags.NonPublic;
                    _uruiHasLoadedDocsProp = _uruiSurfaceType.GetProperty("HasLoadedDocuments", anyInst);
                    _uruiWidthProp = _uruiSurfaceType.GetProperty("Width", anyInst);
                    _uruiHeightProp = _uruiSurfaceType.GetProperty("Height", anyInst);
                    _uruiInputProp = _uruiSurfaceType.GetProperty("Input", anyInst);
                    var inputType = _uruiInputProp?.PropertyType;
                    _uruiSendPointerMethod = inputType?.GetMethod("SendPointer", new[]
                    {
                        _uruiPointerPhaseType,
                        typeof(Vector2),
                        typeof(int),
                        typeof(bool),
                        typeof(int),
                        typeof(int),
                        typeof(Vector2),
                        _uruiInputModifiersType,
                    });
                    _uruiSendKeyMethod = inputType?.GetMethod("SendKey", anyInst);
                    _uruiSendTextMethod = inputType?.GetMethod("SendText", anyInst);
                }
            }
            catch
            {
                _uruiSurfaceType = null;
                _uruiSendPointerMethod = null;
                _uruiSendKeyMethod = null;
                _uruiSendTextMethod = null;
            }
            return _uruiSurfaceType != null && _uruiSendPointerMethod != null;
        }

        public bool HandleEvent(in PreviewInputEvent ev, PreviewInputContext ctx)
        {
            if (ev.InputType == "key_down" || ev.InputType == "key_up" || ev.InputType == "text_input")
            {
                if (!ctx.IsFocused || !ctx.NativeInjected)
                {
                    return DispatchUruiKeyOrText(ev);
                }
                return false;
            }
            // Optional URUI/FUI direct pointer dispatch: URUI only polls Unity Input when Application.isFocused == true.
            // Skip when focused and native/simulated-touch already fed Unity Input to avoid double-clicks.
            if (!ctx.IsFocused || (!ctx.NativeInjected && !ctx.LegacyTouchInjected))
            {
                return DispatchUruiPointerEvent(ev);
            }
            return false;
        }

        private bool DispatchUruiKeyOrText(in PreviewInputEvent ev)
        {
            if (!ResolveUruiReflection()) return false;
            try
            {
#if UNITY_2023_1_OR_NEWER
                var surfaces = UnityEngine.Object.FindObjectsByType(_uruiSurfaceType, FindObjectsSortMode.None);
#else
                var surfaces = UnityEngine.Object.FindObjectsOfType(_uruiSurfaceType);
#endif
                if (surfaces == null || surfaces.Length == 0) return false;
                object modsObj = Enum.ToObject(_uruiInputModifiersType, ev.ModifiersMask);
                bool dispatched = false;
                for (int i = 0; i < surfaces.Length; i++)
                {
                    var surf = surfaces[i];
                    if (surf == null) continue;
                    bool hasDocs = _uruiHasLoadedDocsProp != null && Convert.ToBoolean(_uruiHasLoadedDocsProp.GetValue(surf));
                    if (!hasDocs) continue;
                    var surfaceInput = _uruiInputProp?.GetValue(surf);
                    if (surfaceInput == null) continue;
                    if (ev.InputType == "text_input" && _uruiSendTextMethod != null && !string.IsNullOrEmpty(ev.Text))
                    {
                        var parms = _uruiSendTextMethod.GetParameters();
                        if (parms.Length == 1) _uruiSendTextMethod.Invoke(surfaceInput, new object[] { ev.Text });
                        else if (parms.Length == 2) _uruiSendTextMethod.Invoke(surfaceInput, new object[] { ev.Text, modsObj });
                        dispatched = true;
                    }
                    else if ((ev.InputType == "key_down" || ev.InputType == "key_up") && _uruiSendKeyMethod != null)
                    {
                        var parms = _uruiSendKeyMethod.GetParameters();
                        bool isDown = ev.InputType == "key_down";
                        if (parms.Length == 3) _uruiSendKeyMethod.Invoke(surfaceInput, new object[] { ev.Code, isDown, modsObj });
                        else if (parms.Length == 2) _uruiSendKeyMethod.Invoke(surfaceInput, new object[] { ev.Code, isDown });
                        dispatched = true;
                    }
                }
                return dispatched;
            }
            catch { return false; }
        }

        private bool DispatchUruiPointerEvent(in PreviewInputEvent ev)
        {
            if (!ResolveUruiReflection()) return false;
            int phaseVal = ev.InputType == "pointer_down" ? 0
                : ev.InputType == "pointer_move" || ev.InputType == "pointer_enter" || ev.InputType == "pointer_leave" ? 1
                : ev.InputType == "pointer_up" ? 2
                : ev.InputType == "pointer_cancel" ? 3
                : ev.InputType == "wheel" ? 4
                : -1;
            if (phaseVal < 0) return false;

            try
            {
#if UNITY_2023_1_OR_NEWER
                var surfaces = UnityEngine.Object.FindObjectsByType(_uruiSurfaceType, FindObjectsSortMode.None);
#else
                var surfaces = UnityEngine.Object.FindObjectsOfType(_uruiSurfaceType);
#endif
                if (surfaces == null || surfaces.Length == 0) return false;
                object phaseObj = Enum.ToObject(_uruiPointerPhaseType, phaseVal);
                object modsObj = Enum.ToObject(_uruiInputModifiersType, ev.ModifiersMask);
                bool isTouch = string.Equals(ev.PointerType, "touch", StringComparison.OrdinalIgnoreCase);
                var wheelDelta = ev.InputType == "wheel" ? new Vector2(ev.DeltaX, -ev.DeltaY) : Vector2.zero;

                for (int i = 0; i < surfaces.Length; i++)
                {
                    var surf = surfaces[i];
                    if (surf == null) continue;
                    bool hasDocs = _uruiHasLoadedDocsProp != null && Convert.ToBoolean(_uruiHasLoadedDocsProp.GetValue(surf));
                    if (!hasDocs) continue;
                    float sw = _uruiWidthProp != null ? Convert.ToSingle(_uruiWidthProp.GetValue(surf)) : Screen.width;
                    float sh = _uruiHeightProp != null ? Convert.ToSingle(_uruiHeightProp.GetValue(surf)) : Screen.height;
                    var surfaceInput = _uruiInputProp?.GetValue(surf);
                    if (surfaceInput == null || sw <= 0f || sh <= 0f) continue;

                    var docPos = new Vector2(ev.NormX * sw, ev.NormY * sh);
                    _uruiSendPointerMethod.Invoke(surfaceInput, new[]
                    {
                        phaseObj,
                        (object)docPos,
                        (object)ev.PointerId,
                        (object)isTouch,
                        (object)ev.Button,
                        (object)(int)ev.ButtonsMask,
                        (object)wheelDelta,
                        modsObj,
                    });
                }
                return true;
            }
            catch { return false; }
        }

        public void TickFrame() { }
        public void ResetState() { }
        public void Dispose() { }
    }
}
