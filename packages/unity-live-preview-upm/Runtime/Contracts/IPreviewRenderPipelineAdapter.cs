using System;
using UnityEngine;

namespace GameStudio.Preview.Live
{
    public enum PreviewRenderPipelineKind
    {
        BuiltIn,
        Urp,
        Hdrp,
        CustomSrp
    }

    /// <summary>
    /// Extensible abstraction for Built-in, URP, HDRP, and custom Scriptable Render Pipelines.
    /// </summary>
    public interface IPreviewRenderPipelineAdapter
    {
        string AdapterId { get; }
        PreviewRenderPipelineKind PipelineKind { get; }
        int Priority { get; }
        bool IsActive { get; }
        void Attach(Action<Camera> onCameraRendered);
        void Detach();
        bool TryCaptureFrame(
            RenderTexture target,
            bool allowScreenCapture,
            Func<RenderTexture, bool> screenCaptureFn,
            out bool usedOffscreenCamera
        );
    }
}
