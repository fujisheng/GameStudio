#pragma once

#include "IUnityInterface.h"

#if defined(_WIN32)
    #include <d3d11.h>
    #include <dxgi.h>
#endif

UNITY_DECLARE_INTERFACE(IUnityGraphicsD3D11)
{
    ID3D11Device*(UNITY_INTERFACE_API* GetDevice)(void);

    ID3D11Resource*(UNITY_INTERFACE_API* TextureFromRenderBuffer)(UnityRenderBuffer buffer);
    ID3D11Resource*(UNITY_INTERFACE_API* TextureFromNativeTexture)(UnityTextureID texture);

    ID3D11RenderTargetView*(UNITY_INTERFACE_API* RTVFromRenderBuffer)(UnityRenderBuffer surface);
    ID3D11ShaderResourceView*(UNITY_INTERFACE_API* SRVFromNativeTexture)(UnityTextureID texture);

    IDXGISwapChain*(UNITY_INTERFACE_API* GetSwapChain)(void);
    UINT32(UNITY_INTERFACE_API* GetSyncInterval)(void);
    UINT(UNITY_INTERFACE_API* GetPresentFlags)(void);
};
UNITY_REGISTER_INTERFACE_GUID(0xAAB37EF87A87D748ULL, 0xBF76967F07EFB177ULL, IUnityGraphicsD3D11)
