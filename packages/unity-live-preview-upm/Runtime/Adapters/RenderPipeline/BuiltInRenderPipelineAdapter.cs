using System;
using UnityEngine;
using UnityEngine.Rendering;

namespace GameStudio.Preview.Live
{
    public sealed class BuiltInRenderPipelineAdapter : IPreviewRenderPipelineAdapter
    {
        public string AdapterId => "builtin_rp";
        public PreviewRenderPipelineKind PipelineKind => PreviewRenderPipelineKind.BuiltIn;
        public int Priority => 100;
        public bool IsActive => GraphicsSettings.currentRenderPipeline == null;

        private Action<Camera> _onCameraRendered;

        public void Attach(Action<Camera> onCameraRendered)
        {
            _onCameraRendered = onCameraRendered;
        }

        public void Detach()
        {
            _onCameraRendered = null;
        }

        public bool TryCaptureFrame(
            RenderTexture target,
            bool allowScreenCapture,
            Func<RenderTexture, bool> screenCaptureFn,
            out bool usedOffscreenCamera
        )
        {
            if (allowScreenCapture && screenCaptureFn != null && screenCaptureFn(target))
            {
                usedOffscreenCamera = false;
                return true;
            }

            usedOffscreenCamera = true;
            var cams = Camera.allCameras;
            if (cams == null || cams.Length == 0) return false;
            Array.Sort(cams, (a, b) => a.depth.CompareTo(b.depth));
            bool renderedAny = false;
            for (int i = 0; i < cams.Length; i++)
            {
                var cam = cams[i];
                if (cam == null || !cam.enabled || !cam.gameObject.activeInHierarchy) continue;
                var prevTarget = cam.targetTexture;
                cam.targetTexture = target;
                cam.Render();
                cam.targetTexture = prevTarget;
                renderedAny = true;
                _onCameraRendered?.Invoke(cam);
            }
            return renderedAny;
        }
    }
}
