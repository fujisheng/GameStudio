using System;
using System.Reflection;
using UnityEngine;
using UnityEngine.Rendering;

namespace GameStudio.Preview.Live
{
    /// <summary>
    /// SRP/URP/HDRP adapter subscribing to RenderPipelineManager.endCameraRendering
    /// and cleanly unsubscribing on Detach(). Preserves URP Camera Stacking when falling
    /// back to offscreen camera rendering by skipping Overlay cameras directly.
    /// </summary>
    public sealed class SrpRenderPipelineAdapter : IPreviewRenderPipelineAdapter
    {
        private Action<Camera> _onCameraRendered;
        private bool _attached;

        public string AdapterId => "srp_rp";
        public int Priority => 200;
        public bool IsActive => GraphicsSettings.currentRenderPipeline != null;

        public PreviewRenderPipelineKind PipelineKind
        {
            get
            {
#if GAMESTUDIO_HAS_URP
                var asset = GraphicsSettings.currentRenderPipeline;
                if (asset != null && asset.GetType().Name.IndexOf("Universal", StringComparison.OrdinalIgnoreCase) >= 0)
                {
                    return PreviewRenderPipelineKind.Urp;
                }
#endif
#if GAMESTUDIO_HAS_HDRP
                var hdrpAsset = GraphicsSettings.currentRenderPipeline;
                if (hdrpAsset != null && hdrpAsset.GetType().Name.IndexOf("HD", StringComparison.OrdinalIgnoreCase) >= 0)
                {
                    return PreviewRenderPipelineKind.Hdrp;
                }
#endif
                var rp = GraphicsSettings.currentRenderPipeline;
                if (rp != null)
                {
                    string typeName = rp.GetType().FullName ?? rp.GetType().Name;
                    if (typeName.IndexOf("Universal", StringComparison.OrdinalIgnoreCase) >= 0)
                    {
                        return PreviewRenderPipelineKind.Urp;
                    }
                    if (typeName.IndexOf("HighDefinition", StringComparison.OrdinalIgnoreCase) >= 0 || typeName.IndexOf("HDRenderPipeline", StringComparison.OrdinalIgnoreCase) >= 0)
                    {
                        return PreviewRenderPipelineKind.Hdrp;
                    }
                }
                return PreviewRenderPipelineKind.CustomSrp;
            }
        }

        public void Attach(Action<Camera> onCameraRendered)
        {
            _onCameraRendered = onCameraRendered;
            if (_attached) return;
            _attached = true;
            RenderPipelineManager.endCameraRendering += HandleEndCameraRendering;
        }

        public void Detach()
        {
            if (!_attached)
            {
                _onCameraRendered = null;
                return;
            }
            _attached = false;
            RenderPipelineManager.endCameraRendering -= HandleEndCameraRendering;
            _onCameraRendered = null;
        }

        private void HandleEndCameraRendering(ScriptableRenderContext context, Camera camera)
        {
            if (camera == null) return;
            _onCameraRendered?.Invoke(camera);
        }

        private static bool IsUrpOverlayCamera(Camera cam)
        {
            try
            {
                var additionalType = Type.GetType("UnityEngine.Rendering.Universal.UniversalAdditionalCameraData, Unity.RenderPipelines.Universal.Runtime");
                if (additionalType == null) return false;
                var comp = cam.GetComponent(additionalType);
                if (comp == null) return false;
                var renderTypeProp = additionalType.GetProperty("renderType", BindingFlags.Public | BindingFlags.Instance);
                if (renderTypeProp == null) return false;
                var val = renderTypeProp.GetValue(comp);
                return val != null && string.Equals(val.ToString(), "Overlay", StringComparison.OrdinalIgnoreCase);
            }
            catch
            {
                return false;
            }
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
            bool isUrp = PipelineKind == PreviewRenderPipelineKind.Urp;
            bool renderedAny = false;
            for (int i = 0; i < cams.Length; i++)
            {
                var cam = cams[i];
                if (cam == null || !cam.enabled || !cam.gameObject.activeInHierarchy) continue;
                // Skip URP Overlay cameras directly; Base cameras render their stacked overlays automatically.
                if (isUrp && IsUrpOverlayCamera(cam)) continue;
                var prevTarget = cam.targetTexture;
                cam.targetTexture = target;
                cam.Render();
                cam.targetTexture = prevTarget;
                renderedAny = true;
            }
            return renderedAny;
        }
    }
}
