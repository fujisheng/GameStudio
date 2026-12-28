using System;
using UnityEngine;

namespace GameStudio.Preview.Live
{
    internal sealed class NativeOsInputAdapter : IPreviewInputAdapter
    {
        private readonly GameStudioLiveBridge _owner;
        public string AdapterId => "native_os";
        public int Priority => 350;
        public bool IsAvailable => _owner != null && _owner.IsNativePluginLoaded;

        public NativeOsInputAdapter(GameStudioLiveBridge owner)
        {
            _owner = owner;
        }

        public bool HandleEvent(in PreviewInputEvent ev, PreviewInputContext ctx)
        {
            if (!ctx.NativePluginLoaded) return false;
            if (ev.InputType == "key_down" || ev.InputType == "key_up" || ev.InputType == "text_input")
            {
                int keyEvType = ev.InputType == "key_down" ? 0 : ev.InputType == "key_up" ? 1 : 2;
                int jsCode = GameStudioLiveBridge.MapDomCodeToJsKeyCode(ev.Code, ev.Key);
                string textPayload = ev.InputType == "text_input" ? ev.Text : (ev.Key != null && ev.Key.Length == 1 ? ev.Key : "");
                bool allowKey = ctx.Carrier == "standalone_player";
#if UNITY_EDITOR
                allowKey = allowKey || (ctx.Carrier == "editor_attach" && !ctx.BackgroundEditor && !Application.isBatchMode && ctx.IsFocused);
#endif
                if (!allowKey) return false;
                try
                {
                    if (GameStudioLiveBridge.NativeInjectKey(keyEvType, jsCode, ev.ModifiersMask, ev.Repeat ? 1 : 0, textPayload) == 0)
                    {
                        ctx.NativeInjected = true;
                        return true;
                    }
                }
                catch (EntryPointNotFoundException) { }
                catch (DllNotFoundException) { }
                catch { }
                return false;
            }

            if (string.Equals(ev.PointerType, "touch", StringComparison.OrdinalIgnoreCase)) return false;

            int nativeType = ev.InputType == "pointer_move" || ev.InputType == "pointer_enter" || ev.InputType == "pointer_leave" ? 0
                : ev.InputType == "pointer_down" ? 1
                : ev.InputType == "pointer_up" || ev.InputType == "pointer_cancel" ? 2
                : ev.InputType == "wheel" ? 3
                : -1;
            if (nativeType < 0) return false;

            bool nativeInjected = false;
            if (ctx.Carrier == "standalone_player")
            {
                try
                {
                    nativeInjected = GameStudioLiveBridge.NativeInjectPointer(nativeType, ev.NormX, ev.NormY, ev.Button, ev.ButtonsMask, ev.DeltaX, ev.DeltaY) == 0;
                }
                catch (EntryPointNotFoundException) { }
                catch (DllNotFoundException) { }
                catch { }
            }
#if UNITY_EDITOR
            else if (ctx.Carrier == "editor_attach" && !ctx.BackgroundEditor && !Application.isBatchMode && !ctx.LegacyTouchInjected && GameStudioLiveBridge.TryGetEditorGameViewScreenRect(out var gvRect))
            {
                try
                {
                    float screenX = gvRect.x + ev.NormX * gvRect.width;
                    float screenY = gvRect.y + ev.NormY * gvRect.height;
                    nativeInjected = GameStudioLiveBridge.NativeInjectEditorPointer(nativeType, screenX, screenY, ev.Button, ev.ButtonsMask, ev.DeltaX, ev.DeltaY) == 0;
                }
                catch (EntryPointNotFoundException) { }
                catch (DllNotFoundException) { }
                catch { }
            }
#endif
            if (nativeInjected)
            {
                ctx.NativeInjected = true;
            }
            return nativeInjected;
        }

        public void TickFrame() { }
        public void ResetState() { }
        public void Dispose() { }
    }
}
