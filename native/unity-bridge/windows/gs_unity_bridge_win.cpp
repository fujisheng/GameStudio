#if defined(_WIN32)

#ifndef WIN32_LEAN_AND_MEAN
#define WIN32_LEAN_AND_MEAN
#endif
#ifndef NOMINMAX
#define NOMINMAX
#endif

#include <windows.h>
#include <objbase.h>
#include <oleauto.h>
#include <d3d11_1.h>
#include <dxgi1_2.h>
#include <codecapi.h>
#include <icodecapi.h>
#include <mfapi.h>
#include <mferror.h>
#include <mfidl.h>
#include <mftransform.h>
#include <wrl/client.h>

#include <algorithm>
#include <atomic>
#include <cmath>
#include <cstdint>
#include <cstdio>
#include <cstdlib>
#include <cstring>
#include <cwchar>
#include <mutex>
#include <string>
#include <vector>

#include "../common/packet_ring.hpp"
#include "../include/IUnityGraphics.h"
#include "../include/IUnityGraphicsD3D11.h"
#include "../include/gs_unity_bridge.h"

#pragma comment(lib, "d3d11.lib")
#pragma comment(lib, "dxgi.lib")
#pragma comment(lib, "mfplat.lib")
#pragma comment(lib, "mfuuid.lib")
#pragma comment(lib, "wmcodecdspuuid.lib")
#pragma comment(lib, "ole32.lib")
#pragma comment(lib, "oleaut32.lib")
#pragma comment(lib, "uuid.lib")
#pragma comment(lib, "user32.lib")

namespace {

using Microsoft::WRL::ComPtr;
using gamestudio::bridge::BoundedPacketRing;

constexpr uint8_t kAnnexBStartCode[4] = {0x00, 0x00, 0x00, 0x01};

constexpr const char* kFlipComputeShaderHlsl = R"(
Texture2D<float4> srcTex : register(t0);
RWTexture2D<float4> dstTex : register(u0);
[numthreads(8, 8, 1)]
void main(uint3 tid : SV_DispatchThreadID) {
    uint w, h;
    dstTex.GetDimensions(w, h);
    if (tid.x < w && tid.y < h) {
        dstTex[tid.xy] = srcTex.Load(int3(tid.x, h - 1 - tid.y, 0));
    }
}
)";

using PFN_D3DCompile = HRESULT(WINAPI*)(
    LPCVOID pSrcData,
    SIZE_T SrcDataSize,
    LPCSTR pSourceName,
    const D3D_SHADER_MACRO* pDefines,
    ID3DInclude* pInclude,
    LPCSTR pEntrypoint,
    LPCSTR pTarget,
    UINT Flags1,
    UINT Flags2,
    ID3DBlob** ppCode,
    ID3DBlob** ppErrorMsgs);

inline uint32_t AlignUp(uint32_t v, uint32_t a) {
    return (v + a - 1u) & ~(a - 1u);
}

inline bool IsBgraCompatibleSource(const D3D11_TEXTURE2D_DESC& desc) {
    // D3D11 ResolveSubresource between typed textures requires exact format equality,
    // so MSAA sources are only accepted as DXGI_FORMAT_B8G8R8A8_UNORM (reject MSAA _SRGB).
    if (desc.SampleDesc.Count > 1) {
        return desc.Format == DXGI_FORMAT_B8G8R8A8_UNORM;
    }
    return desc.Format == DXGI_FORMAT_B8G8R8A8_UNORM ||
           desc.Format == DXGI_FORMAT_B8G8R8A8_UNORM_SRGB;
}

void EnsureComInitializedForCurrentThread() {
    thread_local bool t_com_initialized = false;
    if (t_com_initialized) return;
    HRESULT hr = CoInitializeEx(nullptr, COINIT_MULTITHREADED);
    if (hr == S_OK || hr == S_FALSE || hr == RPC_E_CHANGED_MODE) {
        t_com_initialized = true;
    }
}

std::string SanitizeProjectId(const std::string& raw) {
    std::string out;
    out.reserve(raw.size());
    for (char c : raw) {
        if ((c >= 'a' && c <= 'z') || (c >= 'A' && c <= 'Z') ||
            (c >= '0' && c <= '9') || c == '-' || c == '_') {
            out.push_back(c);
        } else {
            out.push_back('_');
        }
    }
    return out.empty() ? "default" : out;
}

std::wstring Utf8ToWide(const std::string& s) {
    if (s.empty()) return L"";
    int n = MultiByteToWideChar(CP_UTF8, 0, s.c_str(), static_cast<int>(s.size()), nullptr, 0);
    if (n <= 0) return L"";
    std::wstring out(static_cast<size_t>(n), L'\0');
    MultiByteToWideChar(CP_UTF8, 0, s.c_str(), static_cast<int>(s.size()), out.data(), n);
    return out;
}

void ExtractSpsPpsFromAnnexB(
    const uint8_t* data,
    size_t len,
    std::vector<uint8_t>& out_sps,
    std::vector<uint8_t>& out_pps
) {
    auto find_start = [&](size_t from, size_t& sc_len) -> size_t {
        for (size_t i = from; i + 3 < len; ++i) {
            if (data[i] == 0 && data[i + 1] == 0 && data[i + 2] == 1) {
                sc_len = 3;
                return i;
            }
            if (i + 4 <= len && data[i] == 0 && data[i + 1] == 0 && data[i + 2] == 0 && data[i + 3] == 1) {
                sc_len = 4;
                return i;
            }
        }
        sc_len = 0;
        return len;
    };

    size_t sc_len = 0;
    size_t pos = find_start(0, sc_len);
    while (pos < len) {
        size_t nal_start = pos + sc_len;
        size_t next_sc_len = 0;
        size_t next_pos = find_start(nal_start, next_sc_len);
        if (nal_start < next_pos) {
            uint8_t nal_type = data[nal_start] & 0x1F;
            if (nal_type == 7) {
                out_sps.assign(data + nal_start, data + next_pos);
            } else if (nal_type == 8) {
                out_pps.assign(data + nal_start, data + next_pos);
            }
        }
        pos = next_pos;
        sc_len = next_sc_len;
    }
}

bool HasAnnexBSps(const uint8_t* data, size_t len) {
    for (size_t i = 0; i + 4 < len; ++i) {
        if (data[i] == 0 && data[i + 1] == 0 &&
            ((data[i + 2] == 1 && (data[i + 3] & 0x1F) == 7) ||
             (data[i + 2] == 0 && data[i + 3] == 1 && (data[i + 4] & 0x1F) == 7))) {
            return true;
        }
    }
    return false;
}

struct WinBridgeState {
    std::mutex mutex;
    IUnityInterfaces* unity_interfaces = nullptr;
    IUnityGraphics* unity_graphics = nullptr;
    IUnityGraphicsD3D11* unity_d3d11 = nullptr;
    UnityGfxRenderer renderer = kUnityGfxRendererNull;

    ComPtr<ID3D11Device> device;
    ComPtr<ID3D11DeviceContext> context;

    // GPU vertical-flip compute shader resources (normalizes Unity RenderTextures to top-down BGRA8)
    bool flip_cs_init_attempted = false;
    ComPtr<ID3D11ComputeShader> flip_cs;
    ComPtr<ID3D11Texture2D> flip_src_tex;
    ComPtr<ID3D11ShaderResourceView> flip_src_srv;
    ComPtr<ID3D11Texture2D> flip_dst_tex;
    ComPtr<ID3D11UnorderedAccessView> flip_dst_uav;
    uint32_t flip_w = 0;
    uint32_t flip_h = 0;

    // Shared NT-handle DXGI texture (BGRA8)
    ComPtr<ID3D11Texture2D> shared_tex;
    HANDLE shared_handle = nullptr;
    std::string shared_name_utf8;
    uint32_t shared_w = 0;
    uint32_t shared_h = 0;
    int32_t active_slot = 0;
    uint32_t generation = 0;
    int32_t last_flipped_y = 0;
    bool native_surface_compatible = true;

    // Pending texture from main thread
    void* pending_texture_ptr = nullptr;
    uint32_t pending_tex_w = 0;
    uint32_t pending_tex_h = 0;
    int32_t pending_flip_y = 0;

    // Config
    int32_t mode = GS_MODE_OFF;
    uint32_t surface_width = 1280;
    uint32_t surface_height = 720;
    uint32_t stream_width = 1280;
    uint32_t stream_height = 720;
    uint32_t stream_fps = 60;
    uint32_t bitrate_kbps = 4500;
    int32_t quality = 75;
    std::string project_id = "default";

    // Media Foundation HW H.264 encoder pipeline
    bool mf_started = false;
    bool hw_probed = false;
    bool hw_available = false;
    std::string hw_encoder_name;
    UINT reset_token = 0;
    ComPtr<IMFDXGIDeviceManager> dxgi_manager;
    ComPtr<IMFTransform> video_processor;
    ComPtr<IMFTransform> h264_encoder;
    ComPtr<IMFMediaEventGenerator> enc_event_gen;
    ComPtr<ICodecAPI> codec_api;
    ComPtr<ID3D11Texture2D> vp_input_tex;
    bool enc_is_async = false;
    uint32_t async_need_input_count = 0;
    uint32_t vp_src_w = 0;
    uint32_t vp_src_h = 0;
    uint32_t enc_w = 0;
    uint32_t enc_h = 0;
    uint32_t enc_fps = 0;
    uint32_t enc_bitrate_kbps = 0;
    int64_t frame_pts = 0;
    std::atomic<bool> force_keyframe{true};
    std::vector<uint8_t> cached_sps;
    std::vector<uint8_t> cached_pps;

    std::atomic<bool> silent_player_enabled{false};
    HWINEVENTHOOK silent_win_event_hook = nullptr;
    BoundedPacketRing packet_ring;
};

WinBridgeState g_state;

void ReleaseFlipResourcesLocked() {
    g_state.flip_dst_uav.Reset();
    g_state.flip_dst_tex.Reset();
    g_state.flip_src_srv.Reset();
    g_state.flip_src_tex.Reset();
    g_state.flip_cs.Reset();
    g_state.flip_cs_init_attempted = false;
    g_state.flip_w = 0;
    g_state.flip_h = 0;
}

bool EnsureFlipShaderLocked() {
    if (g_state.flip_cs) return true;
    if (g_state.flip_cs_init_attempted || !g_state.device) return false;
    g_state.flip_cs_init_attempted = true;
    if (g_state.device->GetFeatureLevel() < D3D_FEATURE_LEVEL_11_0) return false;

    HMODULE compiler_mod = LoadLibraryW(L"d3dcompiler_47.dll");
    if (!compiler_mod) return false;
    auto pfn_compile = reinterpret_cast<PFN_D3DCompile>(GetProcAddress(compiler_mod, "D3DCompile"));
    if (!pfn_compile) {
        FreeLibrary(compiler_mod);
        return false;
    }

    ComPtr<ID3DBlob> code;
    ComPtr<ID3DBlob> errors;
    HRESULT hr = pfn_compile(
        kFlipComputeShaderHlsl,
        std::strlen(kFlipComputeShaderHlsl),
        "gs_flip_y.hlsl",
        nullptr,
        nullptr,
        "main",
        "cs_5_0",
        0,
        0,
        &code,
        &errors);
    if (SUCCEEDED(hr) && code) {
        g_state.device->CreateComputeShader(
            code->GetBufferPointer(),
            code->GetBufferSize(),
            nullptr,
            &g_state.flip_cs);
    }
    code.Reset();
    errors.Reset();
    FreeLibrary(compiler_mod);
    return g_state.flip_cs != nullptr;
}

bool EnsureFlipTexturesLocked(uint32_t width, uint32_t height) {
    if (!g_state.device || width == 0 || height == 0) return false;
    if (g_state.flip_src_tex && g_state.flip_src_srv &&
        g_state.flip_dst_tex && g_state.flip_dst_uav &&
        g_state.flip_w == width && g_state.flip_h == height) {
        return true;
    }
    g_state.flip_dst_uav.Reset();
    g_state.flip_dst_tex.Reset();
    g_state.flip_src_srv.Reset();
    g_state.flip_src_tex.Reset();
    g_state.flip_w = 0;
    g_state.flip_h = 0;

    D3D11_TEXTURE2D_DESC src_desc = {};
    src_desc.Width = width;
    src_desc.Height = height;
    src_desc.MipLevels = 1;
    src_desc.ArraySize = 1;
    src_desc.Format = DXGI_FORMAT_B8G8R8A8_UNORM;
    src_desc.SampleDesc.Count = 1;
    src_desc.Usage = D3D11_USAGE_DEFAULT;
    src_desc.BindFlags = D3D11_BIND_SHADER_RESOURCE;
    if (FAILED(g_state.device->CreateTexture2D(&src_desc, nullptr, &g_state.flip_src_tex))) {
        return false;
    }
    if (FAILED(g_state.device->CreateShaderResourceView(g_state.flip_src_tex.Get(), nullptr, &g_state.flip_src_srv))) {
        g_state.flip_src_tex.Reset();
        return false;
    }

    D3D11_TEXTURE2D_DESC dst_desc = src_desc;
    dst_desc.BindFlags = D3D11_BIND_UNORDERED_ACCESS | D3D11_BIND_SHADER_RESOURCE;
    if (FAILED(g_state.device->CreateTexture2D(&dst_desc, nullptr, &g_state.flip_dst_tex))) {
        g_state.flip_src_srv.Reset();
        g_state.flip_src_tex.Reset();
        return false;
    }
    if (FAILED(g_state.device->CreateUnorderedAccessView(g_state.flip_dst_tex.Get(), nullptr, &g_state.flip_dst_uav))) {
        g_state.flip_dst_tex.Reset();
        g_state.flip_src_srv.Reset();
        g_state.flip_src_tex.Reset();
        return false;
    }
    g_state.flip_w = width;
    g_state.flip_h = height;
    return true;
}

ID3D11Texture2D* FlipTextureOnGpuLocked(
    ID3D11Texture2D* src_tex,
    const D3D11_TEXTURE2D_DESC& src_desc,
    D3D11_TEXTURE2D_DESC& out_desc
) {
    if (!src_tex || !g_state.context || !EnsureFlipShaderLocked() ||
        !EnsureFlipTexturesLocked(src_desc.Width, src_desc.Height)) {
        return nullptr;
    }

    if (src_desc.SampleDesc.Count > 1) {
        g_state.context->ResolveSubresource(
            g_state.flip_src_tex.Get(), 0, src_tex, 0, DXGI_FORMAT_B8G8R8A8_UNORM);
    } else if (src_desc.MipLevels == 1 && src_desc.ArraySize == 1) {
        g_state.context->CopyResource(g_state.flip_src_tex.Get(), src_tex);
    } else {
        g_state.context->CopySubresourceRegion(
            g_state.flip_src_tex.Get(), 0, 0, 0, 0, src_tex, 0, nullptr);
    }

    ComPtr<ID3D11ComputeShader> prev_cs;
    g_state.context->CSGetShader(&prev_cs, nullptr, nullptr);
    ComPtr<ID3D11ShaderResourceView> prev_srv;
    g_state.context->CSGetShaderResources(0, 1, &prev_srv);
    ComPtr<ID3D11UnorderedAccessView> prev_uav;
    g_state.context->CSGetUnorderedAccessViews(0, 1, &prev_uav);

    ID3D11ShaderResourceView* srvs[1] = {g_state.flip_src_srv.Get()};
    ID3D11UnorderedAccessView* uavs[1] = {g_state.flip_dst_uav.Get()};
    g_state.context->CSSetShader(g_state.flip_cs.Get(), nullptr, 0);
    g_state.context->CSSetShaderResources(0, 1, srvs);
    g_state.context->CSSetUnorderedAccessViews(0, 1, uavs, nullptr);
    g_state.context->Dispatch((src_desc.Width + 7u) / 8u, (src_desc.Height + 7u) / 8u, 1u);

    ID3D11UnorderedAccessView* restore_uav[1] = {prev_uav.Get()};
    ID3D11ShaderResourceView* restore_srv[1] = {prev_srv.Get()};
    g_state.context->CSSetUnorderedAccessViews(0, 1, restore_uav, nullptr);
    g_state.context->CSSetShaderResources(0, 1, restore_srv);
    g_state.context->CSSetShader(prev_cs.Get(), nullptr, 0);

    g_state.flip_dst_tex->GetDesc(&out_desc);
    return g_state.flip_dst_tex.Get();
}

void ReleaseSharedSurfaceLocked() {
    if (g_state.shared_handle) {
        CloseHandle(g_state.shared_handle);
        g_state.shared_handle = nullptr;
    }
    g_state.shared_tex.Reset();
    g_state.shared_name_utf8.clear();
    g_state.shared_w = 0;
    g_state.shared_h = 0;
    g_state.active_slot = 0;
}

void ReleaseEncoderLocked() {
    if (g_state.h264_encoder) {
        g_state.h264_encoder->ProcessMessage(MFT_MESSAGE_COMMAND_FLUSH, 0);
        g_state.h264_encoder->ProcessMessage(MFT_MESSAGE_NOTIFY_END_OF_STREAM, 0);
    }
    g_state.codec_api.Reset();
    g_state.enc_event_gen.Reset();
    g_state.h264_encoder.Reset();
    g_state.video_processor.Reset();
    g_state.vp_input_tex.Reset();
    g_state.enc_is_async = false;
    g_state.async_need_input_count = 0;
    g_state.vp_src_w = 0;
    g_state.vp_src_h = 0;
    g_state.dxgi_manager.Reset();
    g_state.enc_w = 0;
    g_state.enc_h = 0;
    g_state.enc_fps = 0;
    g_state.enc_bitrate_kbps = 0;
    g_state.frame_pts = 0;
    g_state.cached_sps.clear();
    g_state.cached_pps.clear();
}

void EnsureMfStartedLocked() {
    EnsureComInitializedForCurrentThread();
    if (!g_state.mf_started) {
        if (SUCCEEDED(MFStartup(MF_VERSION, MFSTARTUP_FULL))) {
            g_state.mf_started = true;
        }
    }
}

void EnsureD3D11DeviceLocked() {
    if (!g_state.device && g_state.unity_d3d11 && g_state.unity_d3d11->GetDevice) {
        ID3D11Device* raw_dev = g_state.unity_d3d11->GetDevice();
        if (raw_dev) {
            g_state.device = raw_dev;
            raw_dev->GetImmediateContext(&g_state.context);
        }
    }
}

void ProbeHardwareEncoderLocked() {
    if (g_state.hw_probed) return;
    g_state.hw_probed = true;
    g_state.hw_available = false;
    g_state.hw_encoder_name.clear();

    EnsureMfStartedLocked();
    if (!g_state.mf_started) return;

    MFT_REGISTER_TYPE_INFO in_type = {MFMediaType_Video, MFVideoFormat_NV12};
    MFT_REGISTER_TYPE_INFO out_type = {MFMediaType_Video, MFVideoFormat_H264};
    IMFActivate** activates = nullptr;
    UINT32 count = 0;
    HRESULT hr = MFTEnumEx(
        MFT_CATEGORY_VIDEO_ENCODER,
        MFT_ENUM_FLAG_HARDWARE | MFT_ENUM_FLAG_SORTANDFILTER,
        &in_type,
        &out_type,
        &activates,
        &count);
    if (SUCCEEDED(hr) && count > 0 && activates) {
        g_state.hw_available = true;
        WCHAR* friendly = nullptr;
        UINT32 friendly_len = 0;
        if (SUCCEEDED(activates[0]->GetAllocatedString(
                MFT_FRIENDLY_NAME_Attribute, &friendly, &friendly_len)) &&
            friendly) {
            int n = WideCharToMultiByte(CP_UTF8, 0, friendly, -1, nullptr, 0, nullptr, nullptr);
            if (n > 1) {
                std::string name(static_cast<size_t>(n - 1), '\0');
                WideCharToMultiByte(CP_UTF8, 0, friendly, -1, name.data(), n, nullptr, nullptr);
                g_state.hw_encoder_name = std::move(name);
            }
            CoTaskMemFree(friendly);
        }
        if (g_state.hw_encoder_name.empty()) {
            g_state.hw_encoder_name = "Media Foundation H.264 (HW)";
        }
    }
    if (activates) {
        for (UINT32 i = 0; i < count; ++i) {
            if (activates[i]) activates[i]->Release();
        }
        CoTaskMemFree(activates);
    }
}

void CacheSequenceHeaderLocked() {
    if (!g_state.h264_encoder) return;
    ComPtr<IMFMediaType> current_out;
    if (SUCCEEDED(g_state.h264_encoder->GetOutputCurrentType(0, &current_out)) && current_out) {
        UINT32 seq_len = 0;
        if (SUCCEEDED(current_out->GetBlobSize(MF_MT_MPEG_SEQUENCE_HEADER, &seq_len)) && seq_len > 0) {
            std::vector<uint8_t> seq(seq_len);
            if (SUCCEEDED(current_out->GetBlob(MF_MT_MPEG_SEQUENCE_HEADER, seq.data(), seq_len, &seq_len))) {
                ExtractSpsPpsFromAnnexB(seq.data(), seq_len, g_state.cached_sps, g_state.cached_pps);
            }
        }
    }
}

bool DrainEncoderOutputLocked(bool single_sample) {
    if (!g_state.h264_encoder) return false;
    MFT_OUTPUT_STREAM_INFO info = {};
    if (FAILED(g_state.h264_encoder->GetOutputStreamInfo(0, &info))) return false;
    bool provides_samples = (info.dwFlags & MFT_OUTPUT_STREAM_PROVIDES_SAMPLES) != 0;

    for (;;) {
        MFT_OUTPUT_DATA_BUFFER out_buf = {};
        ComPtr<IMFSample> sample;
        ComPtr<IMFMediaBuffer> buffer;
        if (!provides_samples) {
            if (FAILED(MFCreateSample(&sample))) return false;
            if (FAILED(MFCreateMemoryBuffer(std::max<DWORD>(info.cbSize, 512 * 1024), &buffer))) return false;
            sample->AddBuffer(buffer.Get());
            out_buf.pSample = sample.Get();
        }
        DWORD status = 0;
        HRESULT hr = g_state.h264_encoder->ProcessOutput(0, 1, &out_buf, &status);
        if (hr == MF_E_TRANSFORM_STREAM_CHANGE) {
            if (provides_samples && out_buf.pSample) out_buf.pSample->Release();
            if (out_buf.pEvents) out_buf.pEvents->Release();
            bool output_type_updated = false;
            for (DWORD idx = 0; ; ++idx) {
                ComPtr<IMFMediaType> new_out;
                HRESULT enum_hr = g_state.h264_encoder->GetOutputAvailableType(0, idx, &new_out);
                if (FAILED(enum_hr) || !new_out) {
                    break;
                }
                GUID subtype = GUID_NULL;
                if (SUCCEEDED(new_out->GetGUID(MF_MT_SUBTYPE, &subtype)) &&
                    subtype == MFVideoFormat_H264) {
                    if (SUCCEEDED(g_state.h264_encoder->SetOutputType(0, new_out.Get(), 0))) {
                        CacheSequenceHeaderLocked();
                        output_type_updated = true;
                    }
                    break;
                }
            }
            if (!output_type_updated || FAILED(g_state.h264_encoder->GetOutputStreamInfo(0, &info))) {
                return false;
            }
            provides_samples = (info.dwFlags & MFT_OUTPUT_STREAM_PROVIDES_SAMPLES) != 0;
            if (single_sample) return true;
            continue;
        }
        if (hr == MF_E_TRANSFORM_NEED_MORE_INPUT || FAILED(hr)) {
            if (provides_samples && out_buf.pSample) out_buf.pSample->Release();
            if (out_buf.pEvents) out_buf.pEvents->Release();
            return false;
        }
        IMFSample* ready = out_buf.pSample;
        if (ready) {
            ComPtr<IMFMediaBuffer> contiguous;
            if (SUCCEEDED(ready->ConvertToContiguousBuffer(&contiguous)) && contiguous) {
                BYTE* ptr = nullptr;
                DWORD cur_len = 0;
                if (SUCCEEDED(contiguous->Lock(&ptr, nullptr, &cur_len)) && ptr && cur_len > 0) {
                    UINT32 clean_point = 0;
                    const bool is_key = SUCCEEDED(ready->GetUINT32(MFSampleExtension_CleanPoint, &clean_point)) &&
                                        clean_point != 0;
                    if (is_key) {
                        ExtractSpsPpsFromAnnexB(ptr, cur_len, g_state.cached_sps, g_state.cached_pps);
                    }
                    std::vector<uint8_t> packet;
                    uint16_t flags = 0;
                    if (is_key) {
                        bool has_sps_pps = HasAnnexBSps(ptr, cur_len);
                        if (!has_sps_pps && !g_state.cached_sps.empty() && !g_state.cached_pps.empty()) {
                            packet.insert(packet.end(), kAnnexBStartCode, kAnnexBStartCode + 4);
                            packet.insert(packet.end(), g_state.cached_sps.begin(), g_state.cached_sps.end());
                            packet.insert(packet.end(), kAnnexBStartCode, kAnnexBStartCode + 4);
                            packet.insert(packet.end(), g_state.cached_pps.begin(), g_state.cached_pps.end());
                            has_sps_pps = true;
                        }
                        flags = static_cast<uint16_t>(GS_FLAG_KEYFRAME | (has_sps_pps ? GS_FLAG_SPS_PPS : 0));
                    }
                    packet.insert(packet.end(), ptr, ptr + cur_len);
                    g_state.packet_ring.push(
                        GS_CODEC_H264_ANNEX_B,
                        static_cast<uint16_t>(g_state.enc_w),
                        static_cast<uint16_t>(g_state.enc_h),
                        flags,
                        std::move(packet));
                    contiguous->Unlock();
                }
            }
        }
        if (provides_samples && out_buf.pSample) out_buf.pSample->Release();
        if (out_buf.pEvents) out_buf.pEvents->Release();
        if (single_sample) return true;
    }
}

// Drives asynchronous hardware MFTs (NVENC / QSV / AMF) without blocking the Unity render thread.
void PumpAsyncEncoderEventsLocked() {
    if (!g_state.enc_is_async || !g_state.enc_event_gen) return;
    for (int i = 0; i < 32; ++i) {
        ComPtr<IMFMediaEvent> ev;
        HRESULT hr = g_state.enc_event_gen->GetEvent(MF_EVENT_FLAG_NO_WAIT, &ev);
        if (hr == MF_E_NO_EVENTS_AVAILABLE || FAILED(hr) || !ev) {
            break;
        }
        MediaEventType ev_type = MEUnknown;
        if (FAILED(ev->GetType(&ev_type))) {
            continue;
        }
        if (ev_type == METransformNeedInput) {
            g_state.async_need_input_count += 1;
        } else if (ev_type == METransformHaveOutput) {
            DrainEncoderOutputLocked(true);
        } else if (ev_type == MEError) {
            g_state.hw_available = false;
            g_state.hw_encoder_name.clear();
            ReleaseEncoderLocked();
            return;
        }
    }
}

bool EnsureSharedSurfaceLocked(uint32_t width, uint32_t height) {
    EnsureD3D11DeviceLocked();
    if (!g_state.device || width == 0 || height == 0) return false;
    if (g_state.shared_tex && g_state.shared_handle &&
        g_state.shared_w == width && g_state.shared_h == height) {
        return true;
    }
    ReleaseSharedSurfaceLocked();

    D3D11_TEXTURE2D_DESC desc = {};
    desc.Width = width;
    desc.Height = height;
    desc.MipLevels = 1;
    desc.ArraySize = 1;
    desc.Format = DXGI_FORMAT_B8G8R8A8_UNORM;
    desc.SampleDesc.Count = 1;
    desc.Usage = D3D11_USAGE_DEFAULT;
    desc.BindFlags = D3D11_BIND_RENDER_TARGET | D3D11_BIND_SHADER_RESOURCE;
    desc.MiscFlags = D3D11_RESOURCE_MISC_SHARED_NTHANDLE | D3D11_RESOURCE_MISC_SHARED_KEYEDMUTEX;

    ComPtr<ID3D11Texture2D> tex;
    HRESULT hr = g_state.device->CreateTexture2D(&desc, nullptr, &tex);
    if (FAILED(hr) || !tex) return false;

    ComPtr<IDXGIResource1> dxgi_res;
    hr = tex.As(&dxgi_res);
    if (FAILED(hr) || !dxgi_res) return false;

    const uint32_t next_gen = g_state.generation + 1;
    const std::string name_utf8 =
        "Local\\GameStudioUnitySurface_" + SanitizeProjectId(g_state.project_id) + "_" +
        std::to_string(GetCurrentProcessId()) + "_" +
        std::to_string(next_gen);
    const std::wstring name_wide = Utf8ToWide(name_utf8);

    HANDLE handle = nullptr;
    hr = dxgi_res->CreateSharedHandle(nullptr, DXGI_SHARED_RESOURCE_READ, name_wide.c_str(), &handle);
    if (FAILED(hr) || !handle) return false;

    g_state.shared_tex = tex;
    g_state.shared_handle = handle;
    g_state.shared_name_utf8 = name_utf8;
    g_state.shared_w = width;
    g_state.shared_h = height;
    g_state.active_slot = 0;
    g_state.generation = next_gen;
    return true;
}

bool EnsureEncoderLocked(uint32_t src_w, uint32_t src_h, uint32_t enc_w, uint32_t enc_h, uint32_t fps, uint32_t bitrate_kbps) {
    EnsureComInitializedForCurrentThread();
    ProbeHardwareEncoderLocked();
    if (!g_state.hw_available || !g_state.device) return false;

    enc_w = AlignUp(std::max<uint32_t>(enc_w, 64), 2);
    enc_h = AlignUp(std::max<uint32_t>(enc_h, 64), 2);
    fps = std::clamp<uint32_t>(fps, 5, 120);
    bitrate_kbps = std::clamp<uint32_t>(bitrate_kbps, 500, 25000);

    if (g_state.h264_encoder && g_state.video_processor &&
        g_state.vp_src_w == src_w && g_state.vp_src_h == src_h &&
        g_state.enc_w == enc_w && g_state.enc_h == enc_h &&
        g_state.enc_fps == fps && g_state.enc_bitrate_kbps == bitrate_kbps) {
        return true;
    }

    ReleaseEncoderLocked();

    HRESULT hr = MFCreateDXGIDeviceManager(&g_state.reset_token, &g_state.dxgi_manager);
    if (FAILED(hr) || !g_state.dxgi_manager) return false;
    hr = g_state.dxgi_manager->ResetDevice(g_state.device.Get(), g_state.reset_token);
    if (FAILED(hr)) return false;

    // 1. Hardware H.264 MFT
    MFT_REGISTER_TYPE_INFO in_type = {MFMediaType_Video, MFVideoFormat_NV12};
    MFT_REGISTER_TYPE_INFO out_type = {MFMediaType_Video, MFVideoFormat_H264};
    IMFActivate** activates = nullptr;
    UINT32 count = 0;
    hr = MFTEnumEx(
        MFT_CATEGORY_VIDEO_ENCODER,
        MFT_ENUM_FLAG_HARDWARE | MFT_ENUM_FLAG_SORTANDFILTER,
        &in_type,
        &out_type,
        &activates,
        &count);
    if (FAILED(hr) || count == 0 || !activates) {
        g_state.hw_available = false;
        g_state.hw_encoder_name.clear();
        return false;
    }

    ComPtr<IMFTransform> encoder;
    hr = activates[0]->ActivateObject(IID_PPV_ARGS(&encoder));
    for (UINT32 i = 0; i < count; ++i) {
        if (activates[i]) activates[i]->Release();
    }
    CoTaskMemFree(activates);
    if (FAILED(hr) || !encoder) {
        g_state.hw_available = false;
        g_state.hw_encoder_name.clear();
        return false;
    }

    // Unlock async hardware MFT (NVENC / Intel QSV / AMD AMF) and bind IMFMediaEventGenerator
    bool is_async = false;
    ComPtr<IMFMediaEventGenerator> event_gen;
    ComPtr<IMFAttributes> enc_attrs;
    if (SUCCEEDED(encoder->GetAttributes(&enc_attrs)) && enc_attrs) {
        UINT32 async_flag = 0;
        if (SUCCEEDED(enc_attrs->GetUINT32(MF_TRANSFORM_ASYNC, &async_flag)) && async_flag) {
            is_async = true;
            if (FAILED(enc_attrs->SetUINT32(MF_TRANSFORM_ASYNC_UNLOCK, TRUE))) {
                g_state.hw_available = false;
                g_state.hw_encoder_name.clear();
                return false;
            }
            if (FAILED(encoder.As(&event_gen)) || !event_gen) {
                g_state.hw_available = false;
                g_state.hw_encoder_name.clear();
                return false;
            }
        }
    }

    encoder->ProcessMessage(MFT_MESSAGE_SET_D3D_MANAGER, reinterpret_cast<ULONG_PTR>(g_state.dxgi_manager.Get()));

    ComPtr<ICodecAPI> codec_api;
    if (SUCCEEDED(encoder.As(&codec_api)) && codec_api) {
        VARIANT v = {};
        VariantInit(&v);
        v.vt = VT_BOOL;
        v.boolVal = VARIANT_TRUE;
        codec_api->SetValue(&CODECAPI_AVLowLatencyMode, &v);

        v.vt = VT_UI4;
        v.ulVal = 0;
        codec_api->SetValue(&CODECAPI_AVEncMPVDefaultBPictureCount, &v);

        v.ulVal = eAVEncCommonRateControlMode_CBR;
        codec_api->SetValue(&CODECAPI_AVEncCommonRateControlMode, &v);

        v.ulVal = bitrate_kbps * 1000u;
        codec_api->SetValue(&CODECAPI_AVEncCommonMeanBitRate, &v);

        v.ulVal = fps * 2u;
        codec_api->SetValue(&CODECAPI_AVEncMPVGOPSize, &v);
    }

    ComPtr<IMFMediaType> enc_out_type;
    MFCreateMediaType(&enc_out_type);
    enc_out_type->SetGUID(MF_MT_MAJOR_TYPE, MFMediaType_Video);
    enc_out_type->SetGUID(MF_MT_SUBTYPE, MFVideoFormat_H264);
    enc_out_type->SetUINT32(MF_MT_AVG_BITRATE, bitrate_kbps * 1000u);
    enc_out_type->SetUINT32(MF_MT_INTERLACE_MODE, MFVideoInterlace_Progressive);
    enc_out_type->SetUINT32(MF_MT_MPEG2_PROFILE, eAVEncH264VProfile_Base);
    MFSetAttributeSize(enc_out_type.Get(), MF_MT_FRAME_SIZE, enc_w, enc_h);
    MFSetAttributeRatio(enc_out_type.Get(), MF_MT_FRAME_RATE, fps, 1);
    MFSetAttributeRatio(enc_out_type.Get(), MF_MT_PIXEL_ASPECT_RATIO, 1, 1);
    hr = encoder->SetOutputType(0, enc_out_type.Get(), 0);
    if (FAILED(hr)) {
        g_state.hw_available = false;
        g_state.hw_encoder_name.clear();
        ReleaseEncoderLocked();
        return false;
    }

    ComPtr<IMFMediaType> enc_in_type;
    MFCreateMediaType(&enc_in_type);
    enc_in_type->SetGUID(MF_MT_MAJOR_TYPE, MFMediaType_Video);
    enc_in_type->SetGUID(MF_MT_SUBTYPE, MFVideoFormat_NV12);
    enc_in_type->SetUINT32(MF_MT_INTERLACE_MODE, MFVideoInterlace_Progressive);
    MFSetAttributeSize(enc_in_type.Get(), MF_MT_FRAME_SIZE, enc_w, enc_h);
    MFSetAttributeRatio(enc_in_type.Get(), MF_MT_FRAME_RATE, fps, 1);
    MFSetAttributeRatio(enc_in_type.Get(), MF_MT_PIXEL_ASPECT_RATIO, 1, 1);
    hr = encoder->SetInputType(0, enc_in_type.Get(), 0);
    if (FAILED(hr)) {
        g_state.hw_available = false;
        g_state.hw_encoder_name.clear();
        ReleaseEncoderLocked();
        return false;
    }

    // 2. GPU VideoProcessor MFT (BGRA -> NV12 + GPU scale)
    EnsureComInitializedForCurrentThread();
    ComPtr<IMFTransform> vp;
    hr = CoCreateInstance(CLSID_VideoProcessorMFT, nullptr, CLSCTX_INPROC_SERVER, IID_PPV_ARGS(&vp));
    if (FAILED(hr) || !vp) {
        g_state.hw_available = false;
        g_state.hw_encoder_name.clear();
        ReleaseEncoderLocked();
        return false;
    }
    vp->ProcessMessage(MFT_MESSAGE_SET_D3D_MANAGER, reinterpret_cast<ULONG_PTR>(g_state.dxgi_manager.Get()));

    ComPtr<IMFMediaType> vp_in_type;
    MFCreateMediaType(&vp_in_type);
    vp_in_type->SetGUID(MF_MT_MAJOR_TYPE, MFMediaType_Video);
    vp_in_type->SetGUID(MF_MT_SUBTYPE, MFVideoFormat_ARGB32);
    vp_in_type->SetUINT32(MF_MT_INTERLACE_MODE, MFVideoInterlace_Progressive);
    MFSetAttributeSize(vp_in_type.Get(), MF_MT_FRAME_SIZE, src_w, src_h);
    MFSetAttributeRatio(vp_in_type.Get(), MF_MT_FRAME_RATE, fps, 1);
    MFSetAttributeRatio(vp_in_type.Get(), MF_MT_PIXEL_ASPECT_RATIO, 1, 1);
    hr = vp->SetInputType(0, vp_in_type.Get(), 0);
    if (FAILED(hr)) {
        g_state.hw_available = false;
        g_state.hw_encoder_name.clear();
        ReleaseEncoderLocked();
        return false;
    }
    hr = vp->SetOutputType(0, enc_in_type.Get(), 0);
    if (FAILED(hr)) {
        g_state.hw_available = false;
        g_state.hw_encoder_name.clear();
        ReleaseEncoderLocked();
        return false;
    }

    D3D11_TEXTURE2D_DESC vp_desc = {};
    vp_desc.Width = src_w;
    vp_desc.Height = src_h;
    vp_desc.MipLevels = 1;
    vp_desc.ArraySize = 1;
    vp_desc.Format = DXGI_FORMAT_B8G8R8A8_UNORM;
    vp_desc.SampleDesc.Count = 1;
    vp_desc.Usage = D3D11_USAGE_DEFAULT;
    vp_desc.BindFlags = D3D11_BIND_RENDER_TARGET | D3D11_BIND_SHADER_RESOURCE;
    if (FAILED(g_state.device->CreateTexture2D(&vp_desc, nullptr, &g_state.vp_input_tex))) {
        g_state.hw_available = false;
        g_state.hw_encoder_name.clear();
        ReleaseEncoderLocked();
        return false;
    }

    vp->ProcessMessage(MFT_MESSAGE_NOTIFY_BEGIN_STREAMING, 0);
    vp->ProcessMessage(MFT_MESSAGE_NOTIFY_START_OF_STREAM, 0);
    encoder->ProcessMessage(MFT_MESSAGE_NOTIFY_BEGIN_STREAMING, 0);
    encoder->ProcessMessage(MFT_MESSAGE_NOTIFY_START_OF_STREAM, 0);

    g_state.video_processor = vp;
    g_state.h264_encoder = encoder;
    g_state.enc_event_gen = event_gen;
    g_state.enc_is_async = is_async;
    g_state.async_need_input_count = 0;
    g_state.codec_api = codec_api;
    g_state.vp_src_w = src_w;
    g_state.vp_src_h = src_h;
    g_state.enc_w = enc_w;
    g_state.enc_h = enc_h;
    g_state.enc_fps = fps;
    g_state.enc_bitrate_kbps = bitrate_kbps;
    g_state.force_keyframe.store(true);

    CacheSequenceHeaderLocked();
    if (is_async) {
        PumpAsyncEncoderEventsLocked();
    }
    return true;
}

void EncodeFrameFromTextureLocked(ID3D11Texture2D* src_tex, const D3D11_TEXTURE2D_DESC& src_desc) {
    if (!src_tex || !g_state.context || !g_state.video_processor || !g_state.h264_encoder || !g_state.vp_input_tex) {
        return;
    }

    if (g_state.enc_is_async) {
        PumpAsyncEncoderEventsLocked();
        if (!g_state.h264_encoder || g_state.async_need_input_count == 0) {
            return;
        }
    }

    if (src_desc.SampleDesc.Count > 1) {
        g_state.context->ResolveSubresource(
            g_state.vp_input_tex.Get(), 0, src_tex, 0, DXGI_FORMAT_B8G8R8A8_UNORM);
    } else if (src_desc.MipLevels == 1 && src_desc.ArraySize == 1) {
        g_state.context->CopyResource(g_state.vp_input_tex.Get(), src_tex);
    } else {
        g_state.context->CopySubresourceRegion(
            g_state.vp_input_tex.Get(), 0, 0, 0, 0, src_tex, 0, nullptr);
    }

    ComPtr<IMFMediaBuffer> in_buf;
    if (FAILED(MFCreateDXGISurfaceBuffer(__uuidof(ID3D11Texture2D), g_state.vp_input_tex.Get(), 0, FALSE, &in_buf))) {
        return;
    }
    ComPtr<IMFSample> in_sample;
    if (FAILED(MFCreateSample(&in_sample))) return;
    in_sample->AddBuffer(in_buf.Get());

    const LONGLONG dur = 10000000LL / static_cast<LONGLONG>(std::max<uint32_t>(1, g_state.enc_fps));
    const LONGLONG pts = g_state.frame_pts++ * dur;
    in_sample->SetSampleTime(pts);
    in_sample->SetSampleDuration(dur);

    if (FAILED(g_state.video_processor->ProcessInput(0, in_sample.Get(), 0))) return;

    MFT_OUTPUT_STREAM_INFO vp_info = {};
    if (FAILED(g_state.video_processor->GetOutputStreamInfo(0, &vp_info))) return;
    MFT_OUTPUT_DATA_BUFFER vp_out = {};
    ComPtr<IMFSample> nv12_sample;
    ComPtr<ID3D11Texture2D> nv12_tex;
    ComPtr<IMFMediaBuffer> nv12_buf;
    const bool vp_provides =
        (vp_info.dwFlags & MFT_OUTPUT_STREAM_PROVIDES_SAMPLES) != 0 ||
        (vp_info.dwFlags & MFT_OUTPUT_STREAM_CAN_PROVIDE_SAMPLES) != 0;
    if (!vp_provides) {
        D3D11_TEXTURE2D_DESC nv12_desc = {};
        nv12_desc.Width = g_state.enc_w;
        nv12_desc.Height = g_state.enc_h;
        nv12_desc.MipLevels = 1;
        nv12_desc.ArraySize = 1;
        nv12_desc.Format = DXGI_FORMAT_NV12;
        nv12_desc.SampleDesc.Count = 1;
        nv12_desc.Usage = D3D11_USAGE_DEFAULT;
        nv12_desc.BindFlags = D3D11_BIND_RENDER_TARGET | D3D11_BIND_SHADER_RESOURCE;
        if (FAILED(g_state.device->CreateTexture2D(&nv12_desc, nullptr, &nv12_tex))) return;
        if (FAILED(MFCreateDXGISurfaceBuffer(__uuidof(ID3D11Texture2D), nv12_tex.Get(), 0, FALSE, &nv12_buf))) return;
        if (FAILED(MFCreateSample(&nv12_sample))) return;
        nv12_sample->AddBuffer(nv12_buf.Get());
        vp_out.pSample = nv12_sample.Get();
    }
    DWORD vp_status = 0;
    HRESULT hr = g_state.video_processor->ProcessOutput(0, 1, &vp_out, &vp_status);
    if (SUCCEEDED(hr) && vp_out.pSample) {
        vp_out.pSample->SetSampleTime(pts);
        vp_out.pSample->SetSampleDuration(dur);
        if (g_state.force_keyframe.exchange(false) && g_state.codec_api) {
            VARIANT v = {};
            VariantInit(&v);
            v.vt = VT_UI4;
            v.ulVal = 1;
            g_state.codec_api->SetValue(&CODECAPI_AVEncVideoForceKeyFrame, &v);
        }
        HRESULT pi_hr = g_state.h264_encoder->ProcessInput(0, vp_out.pSample, 0);
        if (SUCCEEDED(pi_hr)) {
            if (g_state.enc_is_async) {
                if (g_state.async_need_input_count > 0) {
                    g_state.async_need_input_count -= 1;
                }
                PumpAsyncEncoderEventsLocked();
            } else {
                DrainEncoderOutputLocked(false);
            }
        } else if (pi_hr != MF_E_NOTACCEPTING) {
            g_state.hw_available = false;
            g_state.hw_encoder_name.clear();
            ReleaseEncoderLocked();
        }
    }
    if (vp_provides && vp_out.pSample) vp_out.pSample->Release();
    if (vp_out.pEvents) vp_out.pEvents->Release();
}

void UNITY_INTERFACE_API OnGraphicsDeviceEvent(UnityGfxDeviceEventType event_type) {
    std::lock_guard<std::mutex> lock(g_state.mutex);
    if (event_type == kUnityGfxDeviceEventInitialize) {
        if (g_state.unity_graphics) {
            g_state.renderer = g_state.unity_graphics->GetRenderer();
        }
        if (g_state.renderer == kUnityGfxRendererD3D11) {
            EnsureD3D11DeviceLocked();
            ProbeHardwareEncoderLocked();
        }
    } else if (event_type == kUnityGfxDeviceEventShutdown) {
        ReleaseEncoderLocked();
        ReleaseSharedSurfaceLocked();
        ReleaseFlipResourcesLocked();
        g_state.context.Reset();
        g_state.device.Reset();
    }
}

void UNITY_INTERFACE_API OnRenderEvent(int /*event_id*/) {
    std::lock_guard<std::mutex> lock(g_state.mutex);
    if (g_state.mode == GS_MODE_OFF || !g_state.pending_texture_ptr || g_state.renderer != kUnityGfxRendererD3D11) {
        return;
    }
    EnsureD3D11DeviceLocked();
    if (!g_state.device || !g_state.context) return;

    auto* src_tex = static_cast<ID3D11Texture2D*>(g_state.pending_texture_ptr);
    D3D11_TEXTURE2D_DESC src_desc = {};
    src_tex->GetDesc(&src_desc);

    if (!IsBgraCompatibleSource(src_desc)) {
        g_state.native_surface_compatible = false;
        g_state.hw_available = false;
        g_state.hw_encoder_name.clear();
        return;
    }
    g_state.native_surface_compatible = true;

    const bool wants_native = (g_state.mode == GS_MODE_NATIVE_SURFACE ||
                               g_state.mode == GS_MODE_NATIVE_AND_H264 ||
                               g_state.mode == GS_MODE_NATIVE_AND_MJPEG);
    const bool wants_h264 = (g_state.mode == GS_MODE_HW_H264 || g_state.mode == GS_MODE_NATIVE_AND_H264);

    ID3D11Texture2D* effective_tex = src_tex;
    D3D11_TEXTURE2D_DESC effective_desc = src_desc;
    if (g_state.pending_flip_y != 0 && (wants_native || wants_h264)) {
        D3D11_TEXTURE2D_DESC flipped_desc = {};
        if (ID3D11Texture2D* flipped = FlipTextureOnGpuLocked(src_tex, src_desc, flipped_desc)) {
            effective_tex = flipped;
            effective_desc = flipped_desc;
        }
    }

    if (wants_native && EnsureSharedSurfaceLocked(effective_desc.Width, effective_desc.Height)) {
        auto copy_into_shared = [&]() {
            if (effective_desc.SampleDesc.Count > 1) {
                g_state.context->ResolveSubresource(
                    g_state.shared_tex.Get(), 0, effective_tex, 0, DXGI_FORMAT_B8G8R8A8_UNORM);
            } else if (effective_desc.MipLevels == 1 && effective_desc.ArraySize == 1) {
                g_state.context->CopyResource(g_state.shared_tex.Get(), effective_tex);
            } else {
                g_state.context->CopySubresourceRegion(
                    g_state.shared_tex.Get(), 0, 0, 0, 0, effective_tex, 0, nullptr);
            }
            g_state.context->Flush();
            g_state.active_slot = (g_state.active_slot + 1) & 1;
            g_state.last_flipped_y = 0;
        };

        ComPtr<IDXGIKeyedMutex> km;
        if (SUCCEEDED(g_state.shared_tex.As(&km)) && km) {
            if (km->AcquireSync(0, 16) == S_OK) {
                copy_into_shared();
                km->ReleaseSync(0);
            }
        } else {
            copy_into_shared();
        }
    }

    if (wants_h264) {
        uint32_t sw = g_state.stream_width > 0 ? g_state.stream_width : effective_desc.Width;
        uint32_t sh = g_state.stream_height > 0 ? g_state.stream_height : effective_desc.Height;
        if (EnsureEncoderLocked(effective_desc.Width, effective_desc.Height, sw, sh, g_state.stream_fps, g_state.bitrate_kbps)) {
            EncodeFrameFromTextureLocked(effective_tex, effective_desc);
        }
    }
}

struct EnumWindowsCtx {
    DWORD pid;
    std::vector<HWND> unity_hwnds;
    std::vector<HWND> fallback_hwnds;
};

bool IsSkippedHelperWindowClass(const wchar_t* cls) {
    if (!cls || cls[0] == L'\0') return true;
    return wcscmp(cls, L"IME") == 0 ||
           wcscmp(cls, L"MSCTFIME UI") == 0 ||
           wcscmp(cls, L"CicLoaderWndClass") == 0 ||
           wcscmp(cls, L"tooltips_class32") == 0 ||
           wcscmp(cls, L"GDI+ Hook Window Class") == 0;
}

BOOL CALLBACK CollectProcessWindowsProc(HWND hwnd, LPARAM lparam) {
    auto* ctx = reinterpret_cast<EnumWindowsCtx*>(lparam);
    DWORD win_pid = 0;
    GetWindowThreadProcessId(hwnd, &win_pid);
    if (win_pid != ctx->pid) return TRUE;
    if (GetWindow(hwnd, GW_OWNER) != nullptr) return TRUE;
    if (!IsWindowVisible(hwnd)) return TRUE;

    wchar_t cls[128] = {};
    GetClassNameW(hwnd, cls, 128);
    if (IsSkippedHelperWindowClass(cls)) return TRUE;

    if (wcscmp(cls, L"UnityWndClass") == 0) {
        ctx->unity_hwnds.push_back(hwnd);
    } else {
        ctx->fallback_hwnds.push_back(hwnd);
    }
    return TRUE;
}

void ApplyWindowCloak(HWND hwnd, bool cloak) {
    LONG_PTR ex_style = GetWindowLongPtrW(hwnd, GWL_EXSTYLE);
    if (cloak) {
        ex_style = (ex_style | WS_EX_TOOLWINDOW | WS_EX_NOACTIVATE | WS_EX_LAYERED) & ~static_cast<LONG_PTR>(WS_EX_APPWINDOW);
        SetWindowLongPtrW(hwnd, GWL_EXSTYLE, ex_style);
        SetLayeredWindowAttributes(hwnd, 0, 0, LWA_ALPHA);
        SetWindowPos(hwnd, HWND_BOTTOM, -32000, -32000, 0, 0, SWP_NOSIZE | SWP_NOACTIVATE | SWP_FRAMECHANGED);
    } else {
        ex_style = (ex_style & ~static_cast<LONG_PTR>(WS_EX_TOOLWINDOW | WS_EX_NOACTIVATE)) | WS_EX_APPWINDOW;
        SetWindowLongPtrW(hwnd, GWL_EXSTYLE, ex_style);
        SetLayeredWindowAttributes(hwnd, 0, 255, LWA_ALPHA);
        SetWindowPos(hwnd, HWND_TOP, 0, 0, 0, 0, SWP_NOSIZE | SWP_NOMOVE | SWP_FRAMECHANGED);
    }
}

void CALLBACK GsSilentWinEventProc(
    HWINEVENTHOOK /*hook*/,
    DWORD event,
    HWND hwnd,
    LONG id_object,
    LONG /*id_child*/,
    DWORD /*event_thread*/,
    DWORD /*event_time*/
) {
    if (!hwnd || id_object != OBJID_WINDOW) return;
    if (!g_state.silent_player_enabled.load(std::memory_order_acquire)) return;
    if (event != EVENT_OBJECT_CREATE && event != EVENT_OBJECT_SHOW) return;
    DWORD pid = 0;
    GetWindowThreadProcessId(hwnd, &pid);
    if (pid != GetCurrentProcessId()) return;
    if (GetAncestor(hwnd, GA_ROOT) != hwnd) return;
    ApplyWindowCloak(hwnd, true);
}

void EnsureSilentWinEventHookLocked() {
    if (!g_state.silent_win_event_hook) {
        g_state.silent_win_event_hook = SetWinEventHook(
            EVENT_OBJECT_CREATE,
            EVENT_OBJECT_SHOW,
            nullptr,
            GsSilentWinEventProc,
            GetCurrentProcessId(),
            0,
            WINEVENT_OUTOFCONTEXT
        );
    }
}

void RemoveSilentWinEventHookLocked() {
    if (g_state.silent_win_event_hook) {
        UnhookWinEvent(g_state.silent_win_event_hook);
        g_state.silent_win_event_hook = nullptr;
    }
}

} // namespace

extern "C" {

void UNITY_INTERFACE_EXPORT UNITY_INTERFACE_API UnityPluginLoad(IUnityInterfaces* unity_interfaces) {
    std::lock_guard<std::mutex> lock(g_state.mutex);
    g_state.unity_interfaces = unity_interfaces;
    if (!unity_interfaces) return;
    g_state.unity_graphics = unity_interfaces->Get<IUnityGraphics>();
    g_state.unity_d3d11 = unity_interfaces->Get<IUnityGraphicsD3D11>();
    if (g_state.unity_graphics) {
        g_state.unity_graphics->RegisterDeviceEventCallback(OnGraphicsDeviceEvent);
        g_state.renderer = g_state.unity_graphics->GetRenderer();
        if (g_state.renderer == kUnityGfxRendererD3D11) {
            EnsureD3D11DeviceLocked();
            ProbeHardwareEncoderLocked();
        }
    }
}

void UNITY_INTERFACE_EXPORT UNITY_INTERFACE_API UnityPluginUnload(void) {
    gs_bridge_shutdown();
    std::lock_guard<std::mutex> lock(g_state.mutex);
    if (g_state.unity_graphics) {
        g_state.unity_graphics->UnregisterDeviceEventCallback(OnGraphicsDeviceEvent);
    }
    g_state.unity_graphics = nullptr;
    g_state.unity_d3d11 = nullptr;
    g_state.unity_interfaces = nullptr;
}

GS_BRIDGE_API UnityRenderingEvent UNITY_INTERFACE_API gs_bridge_get_render_event_func(void) {
    return OnRenderEvent;
}

GS_BRIDGE_API int32_t UNITY_INTERFACE_API gs_bridge_get_capabilities(GsBridgeCapabilities* out_caps) {
    if (!out_caps) return -1;
    std::memset(out_caps, 0, sizeof(*out_caps));
    std::lock_guard<std::mutex> lock(g_state.mutex);
    ProbeHardwareEncoderLocked();

    out_caps->native_plugin_loaded = 1;
    out_caps->native_surface_capable =
        (g_state.renderer == kUnityGfxRendererD3D11 && g_state.native_surface_compatible) ? 1 : 0;
    out_caps->hw_encoder_available = g_state.hw_available ? 1 : 0;
    if (!g_state.hw_encoder_name.empty()) {
        std::strncpy(out_caps->hw_encoder_name, g_state.hw_encoder_name.c_str(), sizeof(out_caps->hw_encoder_name) - 1);
    }
    const char* api_name = "unknown";
    switch (g_state.renderer) {
        case kUnityGfxRendererD3D11: api_name = "D3D11"; break;
        case kUnityGfxRendererD3D12: api_name = "D3D12"; break;
        case kUnityGfxRendererVulkan: api_name = "Vulkan"; break;
        case kUnityGfxRendererOpenGLCore: api_name = "OpenGLCore"; break;
        case kUnityGfxRendererNull: api_name = "Null"; break;
        default: break;
    }
    std::strncpy(out_caps->graphics_api, api_name, sizeof(out_caps->graphics_api) - 1);
    return 0;
}

GS_BRIDGE_API int32_t UNITY_INTERFACE_API gs_bridge_configure(const GsBridgeConfig* cfg) {
    if (!cfg) return -1;
    std::lock_guard<std::mutex> lock(g_state.mutex);
    const int32_t prev_mode = g_state.mode;
    g_state.mode = cfg->mode;
    g_state.surface_width = cfg->surface_width;
    g_state.surface_height = cfg->surface_height;
    g_state.stream_width = cfg->stream_width;
    g_state.stream_height = cfg->stream_height;
    g_state.stream_fps = std::clamp<uint32_t>(cfg->stream_fps > 0 ? cfg->stream_fps : 60, 5, 120);
    g_state.bitrate_kbps = std::clamp<uint32_t>(cfg->bitrate_kbps > 0 ? cfg->bitrate_kbps : 4500, 500, 25000);
    g_state.quality = cfg->quality;
    if (cfg->project_id[0] != '\0') {
        g_state.project_id.assign(cfg->project_id, strnlen(cfg->project_id, sizeof(cfg->project_id)));
    }
    if (cfg->mode == GS_MODE_OFF) {
        ReleaseEncoderLocked();
        g_state.packet_ring.clear();
    } else if (prev_mode != cfg->mode) {
        g_state.force_keyframe.store(true);
    }
    return 0;
}

GS_BRIDGE_API int32_t UNITY_INTERFACE_API gs_bridge_submit_texture(
    void* native_texture_ptr,
    uint32_t width,
    uint32_t height,
    int32_t flip_y
) {
    std::lock_guard<std::mutex> lock(g_state.mutex);
    g_state.pending_texture_ptr = native_texture_ptr;
    g_state.pending_tex_w = width;
    g_state.pending_tex_h = height;
    g_state.pending_flip_y = flip_y ? 1 : 0;
    return 0;
}

GS_BRIDGE_API int32_t UNITY_INTERFACE_API gs_bridge_get_surface_info(GsBridgeSurfaceInfo* out_info) {
    if (!out_info) return -1;
    std::memset(out_info, 0, sizeof(*out_info));
    std::lock_guard<std::mutex> lock(g_state.mutex);
    if (!g_state.shared_tex || g_state.shared_name_utf8.empty()) {
        out_info->kind = GS_SURFACE_NONE;
        return 1;
    }
    out_info->kind = GS_SURFACE_WINDOWS_DXGI_NAMED;
    out_info->surface_id = 0;
    out_info->secondary_surface_id = 0;
    out_info->active_slot = g_state.active_slot;
    out_info->width = g_state.shared_w;
    out_info->height = g_state.shared_h;
    out_info->pixel_format = GS_PIXEL_FORMAT_BGRA8;
    out_info->flipped_y = 0;
    out_info->generation = g_state.generation;
    out_info->pid = static_cast<uint32_t>(GetCurrentProcessId());
    std::strncpy(out_info->shared_name, g_state.shared_name_utf8.c_str(), sizeof(out_info->shared_name) - 1);
    return 0;
}

GS_BRIDGE_API int32_t UNITY_INTERFACE_API gs_bridge_poll_packet(
    uint8_t* out_buf,
    int32_t out_capacity,
    int32_t* out_codec,
    uint16_t* out_width,
    uint16_t* out_height,
    uint16_t* out_flags
) {
    {
        std::lock_guard<std::mutex> lock(g_state.mutex);
        if (g_state.enc_is_async) {
            EnsureComInitializedForCurrentThread();
            PumpAsyncEncoderEventsLocked();
        }
    }
    return g_state.packet_ring.pop(out_buf, out_capacity, out_codec, out_width, out_height, out_flags);
}

GS_BRIDGE_API void UNITY_INTERFACE_API gs_bridge_request_keyframe(void) {
    g_state.force_keyframe.store(true);
}

GS_BRIDGE_API int32_t UNITY_INTERFACE_API gs_bridge_configure_background_window(int32_t cloak_enabled) {
    // mode 0 = uncloak + release execution state
    // mode 1 = cloak hidden standalone player + prevent sleep
    // mode 2 = prevent sleep ONLY (keep Unity Editor window visible)
    // mode 3 = background Editor cloak + prevent sleep
    SetThreadExecutionState(cloak_enabled ? (ES_CONTINUOUS | ES_SYSTEM_REQUIRED) : ES_CONTINUOUS);
    if (cloak_enabled == 2) {
        return 0;
    }
    const bool enable_cloak = cloak_enabled == 1 || cloak_enabled == 3;
    g_state.silent_player_enabled.store(enable_cloak, std::memory_order_release);
    {
        std::lock_guard<std::mutex> lock(g_state.mutex);
        if (enable_cloak) {
            EnsureSilentWinEventHookLocked();
        } else {
            RemoveSilentWinEventHookLocked();
        }
    }
    EnumWindowsCtx ctx;
    ctx.pid = GetCurrentProcessId();
    EnumWindows(CollectProcessWindowsProc, reinterpret_cast<LPARAM>(&ctx));
    const auto& targets = !ctx.unity_hwnds.empty() ? ctx.unity_hwnds : ctx.fallback_hwnds;
    for (HWND hwnd : targets) {
        ApplyWindowCloak(hwnd, enable_cloak);
    }
    return 0;
}

GS_BRIDGE_API int32_t UNITY_INTERFACE_API gs_bridge_inject_pointer(
    int32_t event_type,
    float norm_x,
    float norm_y,
    int32_t button,
    int32_t buttons_mask,
    float delta_x,
    float delta_y
) {
    EnumWindowsCtx ctx;
    ctx.pid = GetCurrentProcessId();
    EnumWindows(CollectProcessWindowsProc, reinterpret_cast<LPARAM>(&ctx));
    const auto& targets = !ctx.unity_hwnds.empty() ? ctx.unity_hwnds : ctx.fallback_hwnds;
    if (targets.empty()) return 1;
    HWND hwnd = targets[0];
    RECT rc = {};
    if (!GetClientRect(hwnd, &rc)) return 1;
    const int width = std::max<int>(1, rc.right - rc.left);
    const int height = std::max<int>(1, rc.bottom - rc.top);
    const int px = static_cast<int>(std::clamp(norm_x, 0.0f, 1.0f) * static_cast<float>(width));
    const int py = static_cast<int>(std::clamp(norm_y, 0.0f, 1.0f) * static_cast<float>(height));
    const LPARAM lparam = MAKELPARAM(px, py);
    WPARAM wparam = 0;
    if (buttons_mask & 1) wparam |= MK_LBUTTON;
    if (buttons_mask & 2) wparam |= MK_RBUTTON;
    if (buttons_mask & 4) wparam |= MK_MBUTTON;

    UINT msg = WM_MOUSEMOVE;
    if (event_type == 1) {
        msg = button == 1 ? WM_RBUTTONDOWN : button == 2 ? WM_MBUTTONDOWN : WM_LBUTTONDOWN;
    } else if (event_type == 2) {
        msg = button == 1 ? WM_RBUTTONUP : button == 2 ? WM_MBUTTONUP : WM_LBUTTONUP;
    } else if (event_type == 3) {
        if (std::fabs(delta_y) > 0.0001f || std::fabs(delta_x) <= 0.0001f) {
            const short wheel = static_cast<short>(std::clamp(-delta_y * 120.0f, -1200.0f, 1200.0f));
            PostMessageW(hwnd, WM_MOUSEWHEEL, MAKEWPARAM(wparam, wheel), lparam);
        }
        if (std::fabs(delta_x) > 0.0001f) {
            const short hwheel = static_cast<short>(std::clamp(delta_x * 120.0f, -1200.0f, 1200.0f));
            PostMessageW(hwnd, WM_MOUSEHWHEEL, MAKEWPARAM(wparam, hwheel), lparam);
        }
        return 0;
    }
    PostMessageW(hwnd, msg, wparam, lparam);
    return 0;
}

GS_BRIDGE_API int32_t UNITY_INTERFACE_API gs_bridge_inject_editor_pointer(
    int32_t event_type,
    float screen_x,
    float screen_y,
    int32_t button,
    int32_t buttons_mask,
    float delta_x,
    float delta_y
) {
    POINT pt = { static_cast<LONG>(std::lround(screen_x)), static_cast<LONG>(std::lround(screen_y)) };
    HWND hwnd = WindowFromPoint(pt);
    if (!hwnd) {
        EnumWindowsCtx ctx;
        ctx.pid = GetCurrentProcessId();
        EnumWindows(CollectProcessWindowsProc, reinterpret_cast<LPARAM>(&ctx));
        const auto& targets = !ctx.unity_hwnds.empty() ? ctx.unity_hwnds : ctx.fallback_hwnds;
        if (targets.empty()) return 1;
        hwnd = targets[0];
    }
    if (!ScreenToClient(hwnd, &pt)) return 1;
    const LPARAM lparam = MAKELPARAM(pt.x, pt.y);
    WPARAM wparam = 0;
    if (buttons_mask & 1) wparam |= MK_LBUTTON;
    if (buttons_mask & 2) wparam |= MK_RBUTTON;
    if (buttons_mask & 4) wparam |= MK_MBUTTON;
    UINT msg = WM_MOUSEMOVE;
    if (event_type == 1) {
        msg = button == 1 ? WM_RBUTTONDOWN : button == 2 ? WM_MBUTTONDOWN : WM_LBUTTONDOWN;
    } else if (event_type == 2) {
        msg = button == 1 ? WM_RBUTTONUP : button == 2 ? WM_MBUTTONUP : WM_LBUTTONUP;
    } else if (event_type == 3) {
        if (std::fabs(delta_y) > 0.0001f || std::fabs(delta_x) <= 0.0001f) {
            const short wheel = static_cast<short>(std::clamp(-delta_y * 120.0f, -1200.0f, 1200.0f));
            PostMessageW(hwnd, WM_MOUSEWHEEL, MAKEWPARAM(wparam, wheel), lparam);
        }
        if (std::fabs(delta_x) > 0.0001f) {
            const short hwheel = static_cast<short>(std::clamp(delta_x * 120.0f, -1200.0f, 1200.0f));
            PostMessageW(hwnd, WM_MOUSEHWHEEL, MAKEWPARAM(wparam, hwheel), lparam);
        }
        return 0;
    }
    PostMessageW(hwnd, msg, wparam, lparam);
    return 0;
}

GS_BRIDGE_API int32_t UNITY_INTERFACE_API gs_bridge_inject_key(
    int32_t event_type,
    int32_t key_code,
    int32_t /*modifiers_mask*/,
    int32_t repeat,
    const char* text_utf8
) {
    EnumWindowsCtx ctx;
    ctx.pid = GetCurrentProcessId();
    EnumWindows(CollectProcessWindowsProc, reinterpret_cast<LPARAM>(&ctx));
    const auto& targets = !ctx.unity_hwnds.empty() ? ctx.unity_hwnds : ctx.fallback_hwnds;
    if (targets.empty()) return 1;
    HWND hwnd = targets[0];

    if (event_type == 2) {
        if (!text_utf8 || !*text_utf8) return 0;
        const std::wstring wide = Utf8ToWide(text_utf8);
        for (wchar_t ch : wide) {
            PostMessageW(hwnd, WM_CHAR, static_cast<WPARAM>(ch), 1);
        }
        return 0;
    }
    if (key_code <= 0) return 1;
    const WPARAM vk = static_cast<WPARAM>(key_code);
    const UINT scan = MapVirtualKeyW(static_cast<UINT>(vk), MAPVK_VK_TO_VSC);
    LPARAM lparam = 1 | (static_cast<LPARAM>(scan & 0xFF) << 16);
    if (event_type == 1) {
        lparam |= (1L << 30) | (1L << 31);
        PostMessageW(hwnd, WM_KEYUP, vk, lparam);
        return 0;
    }
    if (repeat != 0) {
        lparam |= (1L << 30);
    }
    PostMessageW(hwnd, WM_KEYDOWN, vk, lparam);
    if (text_utf8 && *text_utf8) {
        const std::wstring wide = Utf8ToWide(text_utf8);
        for (wchar_t ch : wide) {
            if (ch >= 0x20) {
                PostMessageW(hwnd, WM_CHAR, static_cast<WPARAM>(ch), 1);
            }
        }
    }
    return 0;
}

GS_BRIDGE_API void UNITY_INTERFACE_API gs_bridge_shutdown(void) {
    std::lock_guard<std::mutex> lock(g_state.mutex);
    g_state.silent_player_enabled.store(false, std::memory_order_release);
    RemoveSilentWinEventHookLocked();
    ReleaseEncoderLocked();
    ReleaseSharedSurfaceLocked();
    ReleaseFlipResourcesLocked();
    g_state.packet_ring.clear();
    g_state.pending_texture_ptr = nullptr;
    g_state.context.Reset();
    g_state.device.Reset();
    if (g_state.mf_started) {
        MFShutdown();
        g_state.mf_started = false;
    }
    SetThreadExecutionState(ES_CONTINUOUS);
}

} // extern "C"

BOOL APIENTRY DllMain(HMODULE /*module*/, DWORD reason, LPVOID /*reserved*/) {
    if (reason == DLL_PROCESS_ATTACH) {
        const char* env = std::getenv("GAMESTUDIO_SILENT_PLAYER");
        if (env && std::strcmp(env, "1") == 0) {
            g_state.silent_player_enabled.store(true, std::memory_order_release);
        }
    }
    return TRUE;
}

#endif // _WIN32
