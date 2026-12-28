using System;
using UnityEngine;

namespace GameStudio.Preview.Live
{
    public struct PreviewInputEvent
    {
        public string InputType;
        public float NormX;
        public float NormY;
        public Vector2 ScreenPos;
        public int Button;
        public ushort ButtonsMask;
        public int PointerId;
        public string PointerType;
        public int ClickCount;
        public float Pressure;
        public float DeltaX;
        public float DeltaY;
        public int DeltaMode;
        public int ModifiersMask;
        public string Code;
        public string Key;
        public bool Repeat;
        public string Text;
        public bool Focused;
    }

    public sealed class PreviewInputContext
    {
        public string Carrier;
        public bool BackgroundEditor;
        public bool NativePluginLoaded;
        public bool NativeInjected;
        public bool LegacyTouchInjected;
        public bool IsFocused;
        public bool ForceDirectUiDispatch;
    }

    public interface IPreviewInputAdapter
    {
        string AdapterId { get; }
        int Priority { get; }
        bool IsAvailable { get; }
        bool HandleEvent(in PreviewInputEvent ev, PreviewInputContext ctx);
        void TickFrame();
        void ResetState();
        void Dispose();
    }

    /// <summary>
    /// Optional specialization for UI-framework input adapters (UGUI, URUI, UI Toolkit, custom UI).
    /// </summary>
    public interface IPreviewUiAdapter : IPreviewInputAdapter
    {
        string UiFrameworkId { get; }
    }

    /// <summary>
    /// Optional lifecycle hook for input adapters that adjust global engine settings while attached
    /// and restore them cleanly in Dispose().
    /// </summary>
    public interface IPreviewInputAdapterLifecycle
    {
        void OnBridgeAttached(string carrier);
    }
}
