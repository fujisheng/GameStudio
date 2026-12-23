#import <AppKit/AppKit.h>
#import <CoreGraphics/CoreGraphics.h>
#import <CoreMedia/CoreMedia.h>
#import <CoreVideo/CoreVideo.h>
#import <Foundation/Foundation.h>
#import <IOSurface/IOSurface.h>
#import <Metal/Metal.h>
#import <VideoToolbox/VideoToolbox.h>
#import <objc/runtime.h>

#include <algorithm>
#include <atomic>
#include <cmath>
#include <cstdint>
#include <cstdlib>
#include <cstring>
#include <mutex>
#include <string>
#include <unistd.h>
#include <unordered_map>
#include <vector>

#include "../common/packet_ring.hpp"
#include "../include/IUnityGraphics.h"
#include "../include/IUnityGraphicsMetal.h"
#include "../include/gs_unity_bridge.h"

namespace {

using gamestudio::bridge::BoundedPacketRing;

constexpr uint8_t kAnnexBStartCode[4] = {0x00, 0x00, 0x00, 0x01};

inline uint32_t AlignUp(uint32_t value, uint32_t align) {
    return (value + align - 1u) & ~(align - 1u);
}

inline uint32_t ReadU32BE(const uint8_t* p) {
    return (static_cast<uint32_t>(p[0]) << 24) |
           (static_cast<uint32_t>(p[1]) << 16) |
           (static_cast<uint32_t>(p[2]) << 8) |
           static_cast<uint32_t>(p[3]);
}

void AppendAnnexBNalu(std::vector<uint8_t>& out, const uint8_t* data, size_t len) {
    if (!data || len == 0) return;
    out.insert(out.end(), kAnnexBStartCode, kAnnexBStartCode + 4);
    out.insert(out.end(), data, data + len);
}

bool ExtractH264ParameterSets(
    CMFormatDescriptionRef fmt,
    std::vector<uint8_t>& out_sps,
    std::vector<uint8_t>& out_pps,
    int& out_nal_header_len
) {
    if (!fmt) return false;
    size_t param_count = 0;
    int nal_len = 4;
    if (CMVideoFormatDescriptionGetH264ParameterSetAtIndex(
            fmt, 0, nullptr, nullptr, &param_count, &nal_len) != noErr) {
        return false;
    }
    out_nal_header_len = (nal_len > 0 && nal_len <= 4) ? nal_len : 4;
    out_sps.clear();
    out_pps.clear();
    for (size_t i = 0; i < param_count; ++i) {
        const uint8_t* ptr = nullptr;
        size_t size = 0;
        if (CMVideoFormatDescriptionGetH264ParameterSetAtIndex(
                fmt, i, &ptr, &size, nullptr, nullptr) == noErr &&
            ptr && size > 0) {
            uint8_t nal_type = ptr[0] & 0x1F;
            if (nal_type == 7 && out_sps.empty()) {
                out_sps.assign(ptr, ptr + size);
            } else if (nal_type == 8 && out_pps.empty()) {
                out_pps.assign(ptr, ptr + size);
            }
        }
    }
    return !out_sps.empty() && !out_pps.empty();
}

bool IsSampleBufferKeyframe(CMSampleBufferRef sample_buffer) {
    CFArrayRef attachments = CMSampleBufferGetSampleAttachmentsArray(sample_buffer, false);
    if (!attachments || CFArrayGetCount(attachments) == 0) {
        return true;
    }
    auto dict = static_cast<CFDictionaryRef>(CFArrayGetValueAtIndex(attachments, 0));
    if (!dict) return true;
    CFBooleanRef not_sync = static_cast<CFBooleanRef>(
        CFDictionaryGetValue(dict, kCMSampleAttachmentKey_NotSync));
    if (!not_sync) return true;
    return !CFBooleanGetValue(not_sync);
}

bool ConvertAvccSampleBufferToAnnexB(
    CMSampleBufferRef sample_buffer,
    std::vector<uint8_t>& cached_sps,
    std::vector<uint8_t>& cached_pps,
    std::vector<uint8_t>& out_annexb,
    uint16_t& out_flags
) {
    out_annexb.clear();
    out_flags = 0;

    if (!sample_buffer || !CMSampleBufferDataIsReady(sample_buffer)) {
        return false;
    }

    const bool is_key = IsSampleBufferKeyframe(sample_buffer);
    int nal_header_len = 4;

    if (is_key) {
        CMFormatDescriptionRef fmt = CMSampleBufferGetFormatDescription(sample_buffer);
        std::vector<uint8_t> sps, pps;
        if (ExtractH264ParameterSets(fmt, sps, pps, nal_header_len)) {
            cached_sps = sps;
            cached_pps = pps;
        }
        if (!cached_sps.empty() && !cached_pps.empty()) {
            AppendAnnexBNalu(out_annexb, cached_sps.data(), cached_sps.size());
            AppendAnnexBNalu(out_annexb, cached_pps.data(), cached_pps.size());
            out_flags = static_cast<uint16_t>(GS_FLAG_KEYFRAME | GS_FLAG_SPS_PPS);
        } else {
            out_flags = static_cast<uint16_t>(GS_FLAG_KEYFRAME);
        }
    }

    CMBlockBufferRef block = CMSampleBufferGetDataBuffer(sample_buffer);
    if (!block) return false;

    size_t total_len = CMBlockBufferGetDataLength(block);
    if (total_len == 0) return false;

    std::vector<uint8_t> temp;
    const uint8_t* raw_ptr = nullptr;
    size_t len_at_offset = 0;
    char* data_ptr = nullptr;
    if (CMBlockBufferGetDataPointer(block, 0, &len_at_offset, &total_len, &data_ptr) == noErr &&
        len_at_offset == total_len && data_ptr != nullptr) {
        raw_ptr = reinterpret_cast<const uint8_t*>(data_ptr);
    } else {
        temp.resize(total_len);
        if (CMBlockBufferCopyDataBytes(block, 0, total_len, temp.data()) != noErr) {
            return false;
        }
        raw_ptr = temp.data();
    }

    size_t offset = 0;
    while (offset + static_cast<size_t>(nal_header_len) <= total_len) {
        uint32_t nal_len = 0;
        if (nal_header_len == 4) {
            nal_len = ReadU32BE(raw_ptr + offset);
        } else if (nal_header_len == 2) {
            nal_len = (static_cast<uint32_t>(raw_ptr[offset]) << 8) | raw_ptr[offset + 1];
        } else if (nal_header_len == 1) {
            nal_len = raw_ptr[offset];
        } else {
            return false;
        }
        offset += static_cast<size_t>(nal_header_len);
        if (nal_len == 0 || offset + nal_len > total_len) {
            break;
        }
        uint8_t nal_type = raw_ptr[offset] & 0x1F;
        // Skip redundant inline SPS/PPS/AUD when already prepended cleanly on IDR
        if (is_key && (out_flags & GS_FLAG_SPS_PPS) &&
            (nal_type == 7 || nal_type == 8 || nal_type == 9)) {
            offset += nal_len;
            continue;
        }
        AppendAnnexBNalu(out_annexb, raw_ptr + offset, nal_len);
        offset += nal_len;
    }

    return !out_annexb.empty();
}

IOSurfaceRef CreateGlobalBgraIOSurface(uint32_t width, uint32_t height) {
    if (width == 0 || height == 0) return nullptr;
    const uint32_t bytes_per_row = AlignUp(width * 4u, 64u);
    const uint32_t alloc_size = bytes_per_row * height;
#pragma clang diagnostic push
#pragma clang diagnostic ignored "-Wdeprecated-declarations"
    NSDictionary* props = @{
        (__bridge NSString*)kIOSurfaceWidth: @(width),
        (__bridge NSString*)kIOSurfaceHeight: @(height),
        (__bridge NSString*)kIOSurfaceBytesPerElement: @(4),
        (__bridge NSString*)kIOSurfaceBytesPerRow: @(bytes_per_row),
        (__bridge NSString*)kIOSurfaceAllocSize: @(alloc_size),
        (__bridge NSString*)kIOSurfacePixelFormat: @(kCVPixelFormatType_32BGRA),
        (__bridge NSString*)kIOSurfaceIsGlobal: @YES,
    };
#pragma clang diagnostic pop
    return IOSurfaceCreate((__bridge CFDictionaryRef)props);
}

id<MTLTexture> WrapIOSurfaceAsMetalTexture(
    id<MTLDevice> device,
    IOSurfaceRef surface,
    uint32_t width,
    uint32_t height
) {
    if (!device || !surface || width == 0 || height == 0) return nil;
    MTLTextureDescriptor* desc = [MTLTextureDescriptor
        texture2DDescriptorWithPixelFormat:MTLPixelFormatBGRA8Unorm
                                     width:width
                                    height:height
                                 mipmapped:NO];
    desc.usage = MTLTextureUsageShaderRead | MTLTextureUsageRenderTarget;
    desc.storageMode = [device hasUnifiedMemory] ? MTLStorageModeShared : MTLStorageModeManaged;
    return [device newTextureWithDescriptor:desc iosurface:surface plane:0];
}

NSString* const kBlitFlipShaderSource = @R"(
#include <metal_stdlib>
using namespace metal;

struct VertexOut {
    float4 position [[position]];
    float2 texcoord;
};

vertex VertexOut gs_vs_fullscreen(uint vid [[vertex_id]], constant uint& flipY [[buffer(0)]]) {
    float2 pos[3] = {
        float2(-1.0, -1.0),
        float2( 3.0, -1.0),
        float2(-1.0,  3.0)
    };
    float2 uv[3] = {
        float2(0.0, 1.0),
        float2(2.0, 1.0),
        float2(0.0, -1.0)
    };
    VertexOut out;
    out.position = float4(pos[vid], 0.0, 1.0);
    float2 t = uv[vid];
    if (flipY != 0) {
        t.y = 1.0 - t.y;
    }
    out.texcoord = t;
    return out;
}

fragment float4 gs_fs_sample(
    VertexOut in [[stage_in]],
    texture2d<float> src [[texture(0)]],
    constant uint& encodeSrgb [[buffer(0)]]
) {
    constexpr sampler s(mag_filter::linear, min_filter::linear, address::clamp_to_edge);
    float4 c = src.sample(s, in.texcoord);
    if (encodeSrgb != 0) {
        float3 lin = max(c.rgb, float3(0.0));
        float3 lo = lin * 12.92;
        float3 hi = 1.055 * pow(lin, float3(1.0 / 2.4)) - 0.055;
        c.rgb = select(hi, lo, lin <= float3(0.0031308));
    }
    return c;
}
)";

struct BridgeState {
    std::mutex mutex;
    IUnityInterfaces* unity_interfaces = nullptr;
    IUnityGraphics* unity_graphics = nullptr;
    IUnityGraphicsMetalV2* metal_v2 = nullptr;
    IUnityGraphicsMetalV1* metal_v1 = nullptr;
    IUnityGraphicsMetal* metal_legacy = nullptr;
    UnityGfxRenderer renderer = kUnityGfxRendererNull;

    id<MTLDevice> mtl_device = nil;
    id<MTLCommandQueue> mtl_queue = nil;
    id<MTLRenderPipelineState> blit_pipeline = nil;

    // Pending texture submitted from main thread for render-thread blit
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
    std::string project_id;

    // Double-buffered IOSurface for local desktop zero-copy sharing
    IOSurfaceRef surfaces[2] = {nullptr, nullptr};
    id<MTLTexture> surface_textures[2] = {nil, nil};
    uint32_t surface_ids[2] = {0, 0};
    uint32_t alloc_surface_w = 0;
    uint32_t alloc_surface_h = 0;
    int32_t active_slot = 0;
    uint32_t generation = 0;
    int32_t last_flipped_y = 0;

    // Dedicated downscaled IOSurface for H.264 encode when stream size != surface size
    IOSurfaceRef encode_surface = nullptr;
    id<MTLTexture> encode_texture = nil;
    uint32_t alloc_encode_w = 0;
    uint32_t alloc_encode_h = 0;

    // VideoToolbox encoder
    VTCompressionSessionRef vt_session = nullptr;
    uint32_t vt_width = 0;
    uint32_t vt_height = 0;
    uint32_t vt_fps = 0;
    uint32_t vt_bitrate_kbps = 0;
    bool vt_is_hardware = false;
    bool vt_probed = false;
    bool vt_probe_ok = false;
    bool vt_probe_hw = false;
    int64_t frame_pts = 0;
    std::atomic<bool> force_keyframe{true};
    std::mutex sps_mutex;
    std::vector<uint8_t> cached_sps;
    std::vector<uint8_t> cached_pps;

    // App Nap prevention token
    id<NSObject> app_nap_activity = nil;

    // Cloak & virtual pointer tracking for hidden-window mousePosition & drag injection
    std::atomic<bool> window_cloaked{false};
    std::atomic<bool> editor_bg_cloaked{false};
    std::atomic<bool> virtual_pointer_active{false};
    std::atomic<double> virtual_pointer_norm_x{0.5};
    std::atomic<double> virtual_pointer_norm_y{0.5};

    // Uncloaked Unity Editor GameView virtual pointer tracking (expires quickly so user cursor is never stuck)
    std::atomic<bool> editor_pointer_active{false};
    std::atomic<double> editor_pointer_win_x{0.0};
    std::atomic<double> editor_pointer_win_y{0.0};
    std::atomic<int64_t> editor_pointer_window_num{0};
    std::atomic<double> editor_pointer_expire_uptime{0.0};

    BoundedPacketRing packet_ring;
};

BridgeState g_state;

// Per-class NSWindow::mouseLocationOutsideOfEventStream hook so hidden Standalone Players
// positioned at (-16000, -16000) report the injected virtual pointer location instead of
// (+16000 + OS cursor), keeping Legacy Unity Input.mousePosition accurate during drags.
using MouseLocationOutsideFn = NSPoint (*)(id, SEL);
std::mutex g_mouse_loc_hook_mutex;
std::unordered_map<Class, MouseLocationOutsideFn> g_orig_mouse_loc_imps;

MouseLocationOutsideFn LookupOrigMouseLocationImp(Class cls) {
    std::lock_guard<std::mutex> lock(g_mouse_loc_hook_mutex);
    Class cur = cls;
    while (cur != Nil) {
        auto it = g_orig_mouse_loc_imps.find(cur);
        if (it != g_orig_mouse_loc_imps.end()) {
            return it->second;
        }
        cur = class_getSuperclass(cur);
    }
    return nullptr;
}

NSPoint GsHookedMouseLocationOutsideOfEventStream(NSWindow* self, SEL _cmd) {
    if (g_state.window_cloaked.load(std::memory_order_acquire) &&
        g_state.virtual_pointer_active.load(std::memory_order_acquire) &&
        self && self.contentView != nil) {
        const NSRect bounds = self.contentView.bounds;
        if (bounds.size.width > 1.0 && bounds.size.height > 1.0) {
            const double norm_x = g_state.virtual_pointer_norm_x.load(std::memory_order_acquire);
            const double norm_y = g_state.virtual_pointer_norm_y.load(std::memory_order_acquire);
            const NSPoint view_pt = NSMakePoint(
                norm_x * bounds.size.width,
                (1.0 - norm_y) * bounds.size.height);
            return [self.contentView convertPoint:view_pt toView:nil];
        }
    }
    if (!g_state.window_cloaked.load(std::memory_order_acquire) &&
        g_state.editor_pointer_active.load(std::memory_order_acquire) &&
        self && static_cast<int64_t>([self windowNumber]) == g_state.editor_pointer_window_num.load(std::memory_order_acquire)) {
        const double now_uptime = [[NSProcessInfo processInfo] systemUptime];
        if (now_uptime <= g_state.editor_pointer_expire_uptime.load(std::memory_order_acquire)) {
            return NSMakePoint(
                g_state.editor_pointer_win_x.load(std::memory_order_acquire),
                g_state.editor_pointer_win_y.load(std::memory_order_acquire));
        }
        g_state.editor_pointer_active.store(false, std::memory_order_release);
    }
    MouseLocationOutsideFn orig = LookupOrigMouseLocationImp(object_getClass(self));
    if (orig) {
        return orig(self, _cmd);
    }
    return NSZeroPoint;
}

void InstallMouseLocationHookForWindow(NSWindow* win) {
    if (!win) return;
    Class cls = object_getClass(win);
    if (!cls) return;
    std::lock_guard<std::mutex> lock(g_mouse_loc_hook_mutex);
    if (g_orig_mouse_loc_imps.find(cls) != g_orig_mouse_loc_imps.end()) {
        return;
    }
    SEL sel = @selector(mouseLocationOutsideOfEventStream);
    Method m = class_getInstanceMethod(cls, sel);
    if (!m) return;
    IMP orig_imp = class_getMethodImplementation(cls, sel);
    const char* encoding = method_getTypeEncoding(m);
    if (!class_addMethod(cls, sel, reinterpret_cast<IMP>(GsHookedMouseLocationOutsideOfEventStream), encoding)) {
        orig_imp = method_setImplementation(m, reinterpret_cast<IMP>(GsHookedMouseLocationOutsideOfEventStream));
    }
    if (orig_imp && orig_imp != reinterpret_cast<IMP>(GsHookedMouseLocationOutsideOfEventStream)) {
        g_orig_mouse_loc_imps[cls] = reinterpret_cast<MouseLocationOutsideFn>(orig_imp);
    }
}

void ReleaseSurfacesLocked() {
    for (int i = 0; i < 2; ++i) {
        g_state.surface_textures[i] = nil;
        if (g_state.surfaces[i]) {
            CFRelease(g_state.surfaces[i]);
            g_state.surfaces[i] = nullptr;
        }
        g_state.surface_ids[i] = 0;
    }
    g_state.alloc_surface_w = 0;
    g_state.alloc_surface_h = 0;
}

void ReleaseEncodeSurfaceLocked() {
    g_state.encode_texture = nil;
    if (g_state.encode_surface) {
        CFRelease(g_state.encode_surface);
        g_state.encode_surface = nullptr;
    }
    g_state.alloc_encode_w = 0;
    g_state.alloc_encode_h = 0;
}

void ReleaseEncoderLocked() {
    if (g_state.vt_session) {
        VTCompressionSessionInvalidate(g_state.vt_session);
        CFRelease(g_state.vt_session);
        g_state.vt_session = nullptr;
    }
    g_state.vt_width = 0;
    g_state.vt_height = 0;
    g_state.vt_fps = 0;
    g_state.vt_bitrate_kbps = 0;
    g_state.vt_is_hardware = false;
    g_state.frame_pts = 0;
}

void EnsureMetalDeviceLocked() {
    if (!g_state.mtl_device) {
        if (g_state.metal_v2 && g_state.metal_v2->MetalDevice) {
            g_state.mtl_device = g_state.metal_v2->MetalDevice();
        } else if (g_state.metal_v1 && g_state.metal_v1->MetalDevice) {
            g_state.mtl_device = g_state.metal_v1->MetalDevice();
        } else if (g_state.metal_legacy && g_state.metal_legacy->MetalDevice) {
            g_state.mtl_device = g_state.metal_legacy->MetalDevice();
        }
    }
    if (g_state.mtl_device && !g_state.mtl_queue) {
        if (g_state.metal_v2 && g_state.metal_v2->CommandQueue) {
            g_state.mtl_queue = g_state.metal_v2->CommandQueue();
        }
        if (!g_state.mtl_queue) {
            g_state.mtl_queue = [g_state.mtl_device newCommandQueue];
        }
    }
    if (g_state.mtl_device && !g_state.blit_pipeline) {
        NSError* err = nil;
        id<MTLLibrary> lib = [g_state.mtl_device newLibraryWithSource:kBlitFlipShaderSource
                                                              options:nil
                                                                error:&err];
        if (lib) {
            MTLRenderPipelineDescriptor* desc = [[MTLRenderPipelineDescriptor alloc] init];
            desc.vertexFunction = [lib newFunctionWithName:@"gs_vs_fullscreen"];
            desc.fragmentFunction = [lib newFunctionWithName:@"gs_fs_sample"];
            desc.colorAttachments[0].pixelFormat = MTLPixelFormatBGRA8Unorm;
            g_state.blit_pipeline = [g_state.mtl_device newRenderPipelineStateWithDescriptor:desc
                                                                                       error:&err];
        }
    }
}

bool EnsureSurfacesLocked(uint32_t width, uint32_t height) {
    EnsureMetalDeviceLocked();
    if (!g_state.mtl_device || width == 0 || height == 0) return false;
    if (g_state.surfaces[0] && g_state.surfaces[1] &&
        g_state.alloc_surface_w == width && g_state.alloc_surface_h == height) {
        return true;
    }
    ReleaseSurfacesLocked();
    for (int i = 0; i < 2; ++i) {
        IOSurfaceRef s = CreateGlobalBgraIOSurface(width, height);
        id<MTLTexture> t = s ? WrapIOSurfaceAsMetalTexture(g_state.mtl_device, s, width, height) : nil;
        if (!s || !t) {
            if (s) CFRelease(s);
            ReleaseSurfacesLocked();
            return false;
        }
        g_state.surfaces[i] = s;
        g_state.surface_textures[i] = t;
        g_state.surface_ids[i] = IOSurfaceGetID(s);
    }
    g_state.alloc_surface_w = width;
    g_state.alloc_surface_h = height;
    g_state.active_slot = 0;
    g_state.generation += 1;
    return true;
}

bool EnsureEncodeSurfaceLocked(uint32_t width, uint32_t height) {
    EnsureMetalDeviceLocked();
    if (!g_state.mtl_device || width == 0 || height == 0) return false;
    if (g_state.encode_surface && g_state.encode_texture &&
        g_state.alloc_encode_w == width && g_state.alloc_encode_h == height) {
        return true;
    }
    ReleaseEncodeSurfaceLocked();
    IOSurfaceRef s = CreateGlobalBgraIOSurface(width, height);
    id<MTLTexture> t = s ? WrapIOSurfaceAsMetalTexture(g_state.mtl_device, s, width, height) : nil;
    if (!s || !t) {
        if (s) CFRelease(s);
        return false;
    }
    g_state.encode_surface = s;
    g_state.encode_texture = t;
    g_state.alloc_encode_w = width;
    g_state.alloc_encode_h = height;
    return true;
}

void VtStreamOutputCallback(
    void* /*output_refcon*/,
    void* /*source_frame_refcon*/,
    OSStatus status,
    VTEncodeInfoFlags /*info_flags*/,
    CMSampleBufferRef sample_buffer
) {
    if (status != noErr || !sample_buffer) return;
    std::vector<uint8_t> annexb;
    uint16_t flags = 0;
    bool ok = false;
    {
        std::lock_guard<std::mutex> slock(g_state.sps_mutex);
        ok = ConvertAvccSampleBufferToAnnexB(
            sample_buffer, g_state.cached_sps, g_state.cached_pps, annexb, flags);
    }
    if (!ok) return;

    uint16_t w = 0;
    uint16_t h = 0;
    CMFormatDescriptionRef fmt = CMSampleBufferGetFormatDescription(sample_buffer);
    if (fmt) {
        CMVideoDimensions dims = CMVideoFormatDescriptionGetDimensions(fmt);
        w = static_cast<uint16_t>(std::max<int32_t>(0, dims.width));
        h = static_cast<uint16_t>(std::max<int32_t>(0, dims.height));
    }
    g_state.packet_ring.push(GS_CODEC_H264_ANNEX_B, w, h, flags, std::move(annexb));
}

bool ConfigureVtSessionProperties(
    VTCompressionSessionRef session,
    uint32_t fps,
    uint32_t bitrate_kbps
) {
    const int32_t safe_fps = static_cast<int32_t>(std::clamp<uint32_t>(fps, 5, 120));
    const int32_t bitrate_bps = static_cast<int32_t>(std::clamp<uint32_t>(bitrate_kbps, 500, 25000) * 1000u);
    const int32_t gop = safe_fps * 2;
    const double gop_sec = 2.0;

    VTSessionSetProperty(session, kVTCompressionPropertyKey_RealTime, kCFBooleanTrue);
    VTSessionSetProperty(session, kVTCompressionPropertyKey_AllowFrameReordering, kCFBooleanFalse);
    VTSessionSetProperty(session, kVTCompressionPropertyKey_ProfileLevel, kVTProfileLevel_H264_Baseline_AutoLevel);
    VTSessionSetProperty(session, kVTCompressionPropertyKey_ExpectedFrameRate, (__bridge CFNumberRef)@(safe_fps));
    VTSessionSetProperty(session, kVTCompressionPropertyKey_AverageBitRate, (__bridge CFNumberRef)@(bitrate_bps));
    VTSessionSetProperty(session, kVTCompressionPropertyKey_MaxKeyFrameInterval, (__bridge CFNumberRef)@(gop));
    VTSessionSetProperty(session, kVTCompressionPropertyKey_MaxKeyFrameIntervalDuration, (__bridge CFNumberRef)@(gop_sec));
    return true;
}

bool EnsureEncoderLocked(uint32_t width, uint32_t height, uint32_t fps, uint32_t bitrate_kbps) {
    if (width < 16 || height < 16) return false;
    // H.264 prefers even dimensions
    width = AlignUp(width, 2);
    height = AlignUp(height, 2);
    if (g_state.vt_session &&
        g_state.vt_width == width &&
        g_state.vt_height == height &&
        g_state.vt_fps == fps &&
        g_state.vt_bitrate_kbps == bitrate_kbps) {
        return true;
    }
    ReleaseEncoderLocked();
    NSDictionary* spec = @{
        (__bridge NSString*)kVTVideoEncoderSpecification_EnableHardwareAcceleratedVideoEncoder: @YES,
    };
    VTCompressionSessionRef session = nullptr;
    OSStatus st = VTCompressionSessionCreate(
        kCFAllocatorDefault,
        static_cast<int32_t>(width),
        static_cast<int32_t>(height),
        kCMVideoCodecType_H264,
        (__bridge CFDictionaryRef)spec,
        nullptr,
        kCFAllocatorDefault,
        VtStreamOutputCallback,
        nullptr,
        &session);
    if (st != noErr || !session) {
        return false;
    }
    ConfigureVtSessionProperties(session, fps, bitrate_kbps);
    st = VTCompressionSessionPrepareToEncodeFrames(session);
    if (st != noErr) {
        VTCompressionSessionInvalidate(session);
        CFRelease(session);
        return false;
    }

    CFBooleanRef using_hw = nullptr;
    bool is_hw = false;
    if (VTSessionCopyProperty(
            session,
            kVTCompressionPropertyKey_UsingHardwareAcceleratedVideoEncoder,
            kCFAllocatorDefault,
            &using_hw) == noErr &&
        using_hw) {
        is_hw = CFBooleanGetValue(using_hw);
        CFRelease(using_hw);
    }

    g_state.vt_session = session;
    g_state.vt_width = width;
    g_state.vt_height = height;
    g_state.vt_fps = fps;
    g_state.vt_bitrate_kbps = bitrate_kbps;
    g_state.vt_is_hardware = is_hw;
    g_state.force_keyframe.store(true);
    return true;
}

bool BlitTextureToTarget(
    id<MTLCommandBuffer> cmd_buf,
    id<MTLTexture> src,
    id<MTLTexture> dst,
    id<MTLRenderPipelineState> pipeline,
    bool flip_y
) {
    if (!cmd_buf || !src || !dst) return false;
    if (!flip_y && src.width == dst.width && src.height == dst.height &&
        src.pixelFormat == dst.pixelFormat) {
        id<MTLBlitCommandEncoder> blit = [cmd_buf blitCommandEncoder];
        if (!blit) return false;
        [blit copyFromTexture:src
                  sourceSlice:0
                  sourceLevel:0
                 sourceOrigin:MTLOriginMake(0, 0, 0)
                   sourceSize:MTLSizeMake(src.width, src.height, 1)
                    toTexture:dst
             destinationSlice:0
             destinationLevel:0
            destinationOrigin:MTLOriginMake(0, 0, 0)];
        [blit endEncoding];
        return true;
    }
    if (!pipeline) return false;
    MTLRenderPassDescriptor* rp = [MTLRenderPassDescriptor renderPassDescriptor];
    rp.colorAttachments[0].texture = dst;
    rp.colorAttachments[0].loadAction = MTLLoadActionDontCare;
    rp.colorAttachments[0].storeAction = MTLStoreActionStore;
    id<MTLRenderCommandEncoder> enc = [cmd_buf renderCommandEncoderWithDescriptor:rp];
    if (!enc) return false;
    [enc setRenderPipelineState:pipeline];
    uint32_t flip_flag = flip_y ? 1u : 0u;
    uint32_t encode_srgb =
        (src.pixelFormat == MTLPixelFormatBGRA8Unorm_sRGB ||
         src.pixelFormat == MTLPixelFormatRGBA8Unorm_sRGB) ? 1u : 0u;
    [enc setVertexBytes:&flip_flag length:sizeof(flip_flag) atIndex:0];
    [enc setFragmentBytes:&encode_srgb length:sizeof(encode_srgb) atIndex:0];
    [enc setFragmentTexture:src atIndex:0];
    [enc drawPrimitives:MTLPrimitiveTypeTriangle vertexStart:0 vertexCount:3];
    [enc endEncoding];
    return true;
}

void UNITY_INTERFACE_API OnGraphicsDeviceEvent(UnityGfxDeviceEventType event_type) {
    std::lock_guard<std::mutex> lock(g_state.mutex);
    if (event_type == kUnityGfxDeviceEventInitialize) {
        if (g_state.unity_graphics) {
            g_state.renderer = g_state.unity_graphics->GetRenderer();
        }
        if (g_state.renderer == kUnityGfxRendererMetal) {
            EnsureMetalDeviceLocked();
        }
    } else if (event_type == kUnityGfxDeviceEventShutdown) {
        ReleaseEncoderLocked();
        ReleaseEncodeSurfaceLocked();
        ReleaseSurfacesLocked();
        g_state.blit_pipeline = nil;
        g_state.mtl_queue = nil;
        g_state.mtl_device = nil;
    }
}

void UNITY_INTERFACE_API OnRenderEvent(int /*event_id*/) {
    @autoreleasepool {
        void* tex_ptr = nullptr;
        uint32_t tex_w = 0;
        uint32_t tex_h = 0;
        int32_t flip_y = 0;
        int32_t mode = GS_MODE_OFF;
        uint32_t surf_w = 0, surf_h = 0;
        uint32_t stream_w = 0, stream_h = 0, stream_fps = 60, bitrate_kbps = 4500;
        id<MTLCommandQueue> queue = nil;
        id<MTLRenderPipelineState> pipeline = nil;
        id<MTLTexture> surface_dst = nil;
        int next_slot = 0;
        id<MTLTexture> encode_dst = nil;
        IOSurfaceRef surface_to_encode = nullptr;
        VTCompressionSessionRef vt_session = nullptr;
        int64_t pts = 0;

        {
            std::lock_guard<std::mutex> lock(g_state.mutex);
            mode = g_state.mode;
            tex_ptr = g_state.pending_texture_ptr;
            tex_w = g_state.pending_tex_w;
            tex_h = g_state.pending_tex_h;
            flip_y = g_state.pending_flip_y;
            if (!tex_ptr || mode == GS_MODE_OFF || g_state.renderer != kUnityGfxRendererMetal) {
                return;
            }

            const bool wants_native = (mode == GS_MODE_NATIVE_SURFACE ||
                                       mode == GS_MODE_NATIVE_AND_H264 ||
                                       mode == GS_MODE_NATIVE_AND_MJPEG);
            const bool wants_h264 = (mode == GS_MODE_HW_H264 || mode == GS_MODE_NATIVE_AND_H264);

            EnsureMetalDeviceLocked();
            queue = g_state.mtl_queue;
            pipeline = g_state.blit_pipeline;
            if (!queue) return;

            surf_w = g_state.surface_width > 0 ? g_state.surface_width : tex_w;
            surf_h = g_state.surface_height > 0 ? g_state.surface_height : tex_h;
            stream_w = g_state.stream_width > 0 ? g_state.stream_width : surf_w;
            stream_h = g_state.stream_height > 0 ? g_state.stream_height : surf_h;
            stream_fps = std::clamp<uint32_t>(g_state.stream_fps, 5, 120);
            bitrate_kbps = std::clamp<uint32_t>(g_state.bitrate_kbps, 500, 25000);

            if (wants_native) {
                if (EnsureSurfacesLocked(surf_w, surf_h)) {
                    next_slot = (g_state.active_slot + 1) & 1;
                    surface_dst = g_state.surface_textures[next_slot];
                    // BlitTextureToTarget bakes vertical flip directly into surface_dst when flip_y != 0.
                    g_state.last_flipped_y = 0;
                }
            }

            if (wants_h264) {
                if (EnsureEncoderLocked(stream_w, stream_h, stream_fps, bitrate_kbps)) {
                    if (wants_native && stream_w == surf_w && stream_h == surf_h &&
                        (stream_w & 1u) == 0u && (stream_h & 1u) == 0u && surface_dst) {
                        surface_to_encode = g_state.surfaces[next_slot];
                    } else if (EnsureEncodeSurfaceLocked(AlignUp(stream_w, 2), AlignUp(stream_h, 2))) {
                        encode_dst = g_state.encode_texture;
                        surface_to_encode = g_state.encode_surface;
                    }
                    if (surface_to_encode) {
                        CFRetain(surface_to_encode);
                        vt_session = g_state.vt_session;
                        CFRetain(vt_session);
                        pts = g_state.frame_pts++;
                    }
                }
            }
        }

        id<MTLTexture> src = (__bridge id<MTLTexture>)tex_ptr;
        if (!src || (!surface_dst && !encode_dst)) {
            if (surface_to_encode) CFRelease(surface_to_encode);
            if (vt_session) CFRelease(vt_session);
            return;
        }

        id<MTLCommandBuffer> cmd_buf = [queue commandBuffer];
        bool blit_ok = true;
        if (surface_dst) {
            blit_ok = BlitTextureToTarget(cmd_buf, src, surface_dst, pipeline, flip_y != 0) && blit_ok;
        }
        if (encode_dst) {
            blit_ok = BlitTextureToTarget(cmd_buf, src, encode_dst, pipeline, flip_y != 0) && blit_ok;
        }
        if (blit_ok) {
            [cmd_buf commit];
            [cmd_buf waitUntilCompleted];
        }

        if (blit_ok && surface_dst) {
            std::lock_guard<std::mutex> lock(g_state.mutex);
            g_state.active_slot = next_slot;
        }

        if (blit_ok && surface_to_encode && vt_session) {
            CVPixelBufferRef px_buf = nullptr;
            NSDictionary* attrs = @{
                (__bridge NSString*)kCVPixelBufferMetalCompatibilityKey: @YES,
            };
            if (CVPixelBufferCreateWithIOSurface(
                    kCFAllocatorDefault,
                    surface_to_encode,
                    (__bridge CFDictionaryRef)attrs,
                    &px_buf) == kCVReturnSuccess &&
                px_buf) {
                CMTime pts_time = CMTimeMake(pts, static_cast<int32_t>(stream_fps));
                CMTime dur_time = CMTimeMake(1, static_cast<int32_t>(stream_fps));
                NSDictionary* frame_props = nil;
                if (g_state.force_keyframe.exchange(false)) {
                    frame_props = @{
                        (__bridge NSString*)kVTEncodeFrameOptionKey_ForceKeyFrame: @YES,
                    };
                }
                VTEncodeInfoFlags info_flags = 0;
                VTCompressionSessionEncodeFrame(
                    vt_session,
                    px_buf,
                    pts_time,
                    dur_time,
                    (__bridge CFDictionaryRef)frame_props,
                    nullptr,
                    &info_flags);
                CVPixelBufferRelease(px_buf);
            }
        }

        if (surface_to_encode) CFRelease(surface_to_encode);
        if (vt_session) CFRelease(vt_session);
    }
}

struct SelfTestCapture {
    std::mutex mutex;
    std::vector<uint8_t> annexb;
    uint16_t flags = 0;
    bool got_keyframe = false;
    std::vector<uint8_t> sps;
    std::vector<uint8_t> pps;
};

void VtSelfTestOutputCallback(
    void* output_refcon,
    void* /*source_frame_refcon*/,
    OSStatus status,
    VTEncodeInfoFlags /*info_flags*/,
    CMSampleBufferRef sample_buffer
) {
    if (status != noErr || !output_refcon || !sample_buffer) return;
    auto* cap = static_cast<SelfTestCapture*>(output_refcon);
    std::vector<uint8_t> bytes;
    uint16_t flags = 0;
    std::lock_guard<std::mutex> lock(cap->mutex);
    if (cap->got_keyframe) return;
    if (ConvertAvccSampleBufferToAnnexB(sample_buffer, cap->sps, cap->pps, bytes, flags)) {
        if ((flags & GS_FLAG_KEYFRAME) != 0) {
            cap->annexb = std::move(bytes);
            cap->flags = flags;
            cap->got_keyframe = true;
        }
    }
}

} // namespace

extern "C" {

void UNITY_INTERFACE_EXPORT UNITY_INTERFACE_API UnityPluginLoad(IUnityInterfaces* unity_interfaces) {
    std::lock_guard<std::mutex> lock(g_state.mutex);
    g_state.unity_interfaces = unity_interfaces;
    if (!unity_interfaces) return;
    g_state.unity_graphics = unity_interfaces->Get<IUnityGraphics>();
    g_state.metal_v2 = unity_interfaces->Get<IUnityGraphicsMetalV2>();
    g_state.metal_v1 = unity_interfaces->Get<IUnityGraphicsMetalV1>();
    g_state.metal_legacy = unity_interfaces->Get<IUnityGraphicsMetal>();
    if (g_state.unity_graphics) {
        g_state.unity_graphics->RegisterDeviceEventCallback(OnGraphicsDeviceEvent);
        g_state.renderer = g_state.unity_graphics->GetRenderer();
        if (g_state.renderer == kUnityGfxRendererMetal) {
            EnsureMetalDeviceLocked();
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
    g_state.metal_v2 = nullptr;
    g_state.metal_v1 = nullptr;
    g_state.metal_legacy = nullptr;
    g_state.unity_interfaces = nullptr;
}

GS_BRIDGE_API UnityRenderingEvent UNITY_INTERFACE_API gs_bridge_get_render_event_func(void) {
    return OnRenderEvent;
}

GS_BRIDGE_API int32_t UNITY_INTERFACE_API gs_bridge_get_capabilities(GsBridgeCapabilities* out_caps) {
    if (!out_caps) return -1;
    std::memset(out_caps, 0, sizeof(*out_caps));
    std::lock_guard<std::mutex> lock(g_state.mutex);

    out_caps->native_plugin_loaded = 1;
    const bool is_metal = (g_state.renderer == kUnityGfxRendererMetal);
    out_caps->native_surface_capable = is_metal ? 1 : 0;

    // Probe VideoToolbox availability once and cache result for O(1) capability polling
    bool vt_ok = false;
    bool is_hw = g_state.vt_is_hardware;
    if (g_state.vt_session) {
        vt_ok = true;
    } else if (g_state.vt_probed) {
        vt_ok = g_state.vt_probe_ok;
        is_hw = g_state.vt_probe_hw;
    } else {
        @autoreleasepool {
            g_state.vt_probed = true;
            NSDictionary* spec = @{
                (__bridge NSString*)kVTVideoEncoderSpecification_EnableHardwareAcceleratedVideoEncoder: @YES,
            };
            VTCompressionSessionRef probe = nullptr;
            if (VTCompressionSessionCreate(
                    kCFAllocatorDefault,
                    640,
                    360,
                    kCMVideoCodecType_H264,
                    (__bridge CFDictionaryRef)spec,
                    nullptr,
                    kCFAllocatorDefault,
                    nullptr,
                    nullptr,
                    &probe) == noErr &&
                probe) {
                vt_ok = true;
                CFBooleanRef using_hw = nullptr;
                if (VTSessionCopyProperty(
                        probe,
                        kVTCompressionPropertyKey_UsingHardwareAcceleratedVideoEncoder,
                        kCFAllocatorDefault,
                        &using_hw) == noErr &&
                    using_hw) {
                    is_hw = CFBooleanGetValue(using_hw);
                    CFRelease(using_hw);
                }
                VTCompressionSessionInvalidate(probe);
                CFRelease(probe);
            }
            g_state.vt_probe_ok = vt_ok;
            g_state.vt_probe_hw = is_hw;
        }
    }

    out_caps->hw_encoder_available = vt_ok ? 1 : 0;
    const char* enc_name = vt_ok
        ? (is_hw ? "VideoToolbox H.264 (HW)" : "VideoToolbox H.264")
        : "";
    std::strncpy(out_caps->hw_encoder_name, enc_name, sizeof(out_caps->hw_encoder_name) - 1);

    const char* api_name = "unknown";
    switch (g_state.renderer) {
        case kUnityGfxRendererMetal: api_name = "Metal"; break;
        case kUnityGfxRendererOpenGLCore: api_name = "OpenGLCore"; break;
        case kUnityGfxRendererVulkan: api_name = "Vulkan"; break;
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
    if (!g_state.surfaces[0] || g_state.surface_ids[0] == 0) {
        out_info->kind = GS_SURFACE_NONE;
        return 1;
    }
    out_info->kind = GS_SURFACE_MACOS_IOSURFACE;
    out_info->surface_id = g_state.surface_ids[0];
    out_info->secondary_surface_id = g_state.surface_ids[1];
    out_info->active_slot = g_state.active_slot;
    out_info->width = g_state.alloc_surface_w;
    out_info->height = g_state.alloc_surface_h;
    out_info->pixel_format = GS_PIXEL_FORMAT_BGRA8;
    // BlitTextureToTarget already bakes Y-flip in the Metal shader, so published IOSurfaces are upright.
    out_info->flipped_y = 0;
    out_info->generation = g_state.generation;
    out_info->pid = static_cast<uint32_t>(getpid());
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
    return g_state.packet_ring.pop(out_buf, out_capacity, out_codec, out_width, out_height, out_flags);
}

GS_BRIDGE_API void UNITY_INTERFACE_API gs_bridge_request_keyframe(void) {
    g_state.force_keyframe.store(true);
}

struct SavedEditorWinState {
    NSPoint origin;
    CGFloat alpha;
    BOOL ignores_mouse;
    NSWindowCollectionBehavior behavior;
};

std::mutex g_saved_editor_win_mutex;
std::unordered_map<NSInteger, SavedEditorWinState> g_saved_editor_win_states;
bool g_saved_activation_policy = false;
NSApplicationActivationPolicy g_orig_activation_policy = NSApplicationActivationPolicyRegular;
std::atomic<int32_t> g_swizzle_block_count{0};
std::atomic<bool> g_silent_player_premain{false};
thread_local bool t_applying_silent_cloak = false;

inline bool IsSilentWindowSuppressed() {
    return g_state.window_cloaked.load(std::memory_order_acquire) ||
           g_state.editor_bg_cloaked.load(std::memory_order_acquire) ||
           g_silent_player_premain.load(std::memory_order_acquire);
}

using WinSenderImp = void (*)(id, SEL, id);
using WinVoidImp = void (*)(id, SEL);
using WinOrderWindowImp = void (*)(id, SEL, NSWindowOrderingMode, NSInteger);
using WinSetFrameDisplayImp = void (*)(id, SEL, NSRect, BOOL);
using WinSetFrameDisplayAnimateImp = void (*)(id, SEL, NSRect, BOOL, BOOL);
using WinSetVisibleImp = void (*)(id, SEL, BOOL);
using AppBoolImp = void (*)(id, SEL, BOOL);
using AppVoidImp = void (*)(id, SEL);
using AppSenderImp = void (*)(id, SEL, id);
using AppSetPolicyImp = BOOL (*)(id, SEL, NSApplicationActivationPolicy);

WinSenderImp g_orig_make_key_and_order_front = nullptr;
WinSenderImp g_orig_order_front = nullptr;
WinVoidImp g_orig_order_front_regardless = nullptr;
WinOrderWindowImp g_orig_order_window = nullptr;
WinVoidImp g_orig_make_key_window = nullptr;
WinSetFrameDisplayImp g_orig_set_frame_display = nullptr;
WinSetFrameDisplayAnimateImp g_orig_set_frame_display_animate = nullptr;
WinSetVisibleImp g_orig_set_is_visible = nullptr;
AppBoolImp g_orig_activate_ignoring = nullptr;
AppVoidImp g_orig_activate = nullptr;
AppSenderImp g_orig_unhide = nullptr;
AppVoidImp g_orig_unhide_without_activation = nullptr;
AppSetPolicyImp g_orig_set_activation_policy = nullptr;

void ApplyEditorCloakToWindow(NSWindow* win) {
    if (!win || t_applying_silent_cloak) return;
    t_applying_silent_cloak = true;
    const NSInteger num = [win windowNumber];
    if (g_state.editor_bg_cloaked.load(std::memory_order_acquire)) {
        std::lock_guard<std::mutex> lock(g_saved_editor_win_mutex);
        if (num > 0 && g_saved_editor_win_states.find(num) == g_saved_editor_win_states.end()) {
            g_saved_editor_win_states[num] = SavedEditorWinState{
                win.frame.origin,
                win.alphaValue,
                win.ignoresMouseEvents,
                win.collectionBehavior,
            };
        }
    }
    if (g_state.window_cloaked.load(std::memory_order_acquire) ||
        g_silent_player_premain.load(std::memory_order_acquire)) {
        InstallMouseLocationHookForWindow(win);
    }
    [win setAlphaValue:0.0];
    [win setHasShadow:NO];
    [win setIgnoresMouseEvents:YES];
    [win setHidesOnDeactivate:NO];
    [win setCollectionBehavior:
        NSWindowCollectionBehaviorCanJoinAllSpaces |
        NSWindowCollectionBehaviorStationary |
        NSWindowCollectionBehaviorIgnoresCycle];
    [win setFrameOrigin:NSMakePoint(-16000.0, -16000.0)];
    if (g_orig_order_window) {
        g_orig_order_window(win, @selector(orderWindow:relativeTo:), NSWindowBelow, 0);
    } else {
        [win orderBack:nil];
    }
    t_applying_silent_cloak = false;
}

void RestoreEditorCloakedWindows() {
    std::unordered_map<NSInteger, SavedEditorWinState> copy;
    {
        std::lock_guard<std::mutex> lock(g_saved_editor_win_mutex);
        copy = g_saved_editor_win_states;
        g_saved_editor_win_states.clear();
    }
    if (!NSApp) return;
    for (NSWindow* win in [NSApp windows]) {
        if (!win) continue;
        auto it = copy.find([win windowNumber]);
        if (it != copy.end()) {
            [win setFrameOrigin:it->second.origin];
            [win setAlphaValue:it->second.alpha > 0.05 ? it->second.alpha : 1.0];
            [win setIgnoresMouseEvents:it->second.ignores_mouse];
            [win setCollectionBehavior:it->second.behavior];
        } else {
            [win setAlphaValue:1.0];
            [win setIgnoresMouseEvents:NO];
        }
        [win setHasShadow:YES];
    }
    if (g_saved_activation_policy) {
        [NSApp setActivationPolicy:g_orig_activation_policy];
        g_saved_activation_policy = false;
    }
}

void GsSwizzledMakeKeyAndOrderFront(NSWindow* self, SEL _cmd, id sender) {
    if (IsSilentWindowSuppressed() && !t_applying_silent_cloak) {
        g_swizzle_block_count.fetch_add(1, std::memory_order_relaxed);
        ApplyEditorCloakToWindow(self);
        return;
    }
    if (g_orig_make_key_and_order_front) {
        g_orig_make_key_and_order_front(self, _cmd, sender);
    }
}

void GsSwizzledOrderFront(NSWindow* self, SEL _cmd, id sender) {
    if (IsSilentWindowSuppressed() && !t_applying_silent_cloak) {
        g_swizzle_block_count.fetch_add(1, std::memory_order_relaxed);
        ApplyEditorCloakToWindow(self);
        return;
    }
    if (g_orig_order_front) {
        g_orig_order_front(self, _cmd, sender);
    }
}

void GsSwizzledOrderFrontRegardless(NSWindow* self, SEL _cmd) {
    if (IsSilentWindowSuppressed() && !t_applying_silent_cloak) {
        g_swizzle_block_count.fetch_add(1, std::memory_order_relaxed);
        ApplyEditorCloakToWindow(self);
        return;
    }
    if (g_orig_order_front_regardless) {
        g_orig_order_front_regardless(self, _cmd);
    }
}

void GsSwizzledOrderWindow(NSWindow* self, SEL _cmd, NSWindowOrderingMode place, NSInteger otherWin) {
    if (place != NSWindowOut && IsSilentWindowSuppressed() && !t_applying_silent_cloak) {
        g_swizzle_block_count.fetch_add(1, std::memory_order_relaxed);
        ApplyEditorCloakToWindow(self);
        return;
    }
    if (g_orig_order_window) {
        g_orig_order_window(self, _cmd, place, otherWin);
    }
}

void GsSwizzledMakeKeyWindow(NSWindow* self, SEL _cmd) {
    if (IsSilentWindowSuppressed() && !t_applying_silent_cloak) {
        g_swizzle_block_count.fetch_add(1, std::memory_order_relaxed);
        return;
    }
    if (g_orig_make_key_window) {
        g_orig_make_key_window(self, _cmd);
    }
}

void GsSwizzledSetFrameDisplay(NSWindow* self, SEL _cmd, NSRect frameRect, BOOL flag) {
    if (IsSilentWindowSuppressed() && !t_applying_silent_cloak) {
        t_applying_silent_cloak = true;
        // Preserve frameRect.size so Screen.SetResolution works identically; only move origin off-screen!
        frameRect.origin = NSMakePoint(-16000.0, -16000.0);
        [self setAlphaValue:0.0];
        [self setHasShadow:NO];
        [self setIgnoresMouseEvents:YES];
        if (g_orig_set_frame_display) {
            g_orig_set_frame_display(self, _cmd, frameRect, flag);
        }
        t_applying_silent_cloak = false;
        return;
    }
    if (g_orig_set_frame_display) {
        g_orig_set_frame_display(self, _cmd, frameRect, flag);
    }
}

void GsSwizzledSetFrameDisplayAnimate(NSWindow* self, SEL _cmd, NSRect frameRect, BOOL displayFlag, BOOL animateFlag) {
    if (IsSilentWindowSuppressed() && !t_applying_silent_cloak) {
        t_applying_silent_cloak = true;
        frameRect.origin = NSMakePoint(-16000.0, -16000.0);
        [self setAlphaValue:0.0];
        [self setHasShadow:NO];
        [self setIgnoresMouseEvents:YES];
        if (g_orig_set_frame_display_animate) {
            g_orig_set_frame_display_animate(self, _cmd, frameRect, displayFlag, NO);
        }
        t_applying_silent_cloak = false;
        return;
    }
    if (g_orig_set_frame_display_animate) {
        g_orig_set_frame_display_animate(self, _cmd, frameRect, displayFlag, animateFlag);
    }
}

void GsSwizzledSetIsVisible(NSWindow* self, SEL _cmd, BOOL visible) {
    if (visible && IsSilentWindowSuppressed() && !t_applying_silent_cloak) {
        g_swizzle_block_count.fetch_add(1, std::memory_order_relaxed);
        ApplyEditorCloakToWindow(self);
        return;
    }
    if (g_orig_set_is_visible) {
        g_orig_set_is_visible(self, _cmd, visible);
    }
}

void GsSwizzledActivateIgnoringOtherApps(NSApplication* self, SEL _cmd, BOOL flag) {
    if (IsSilentWindowSuppressed()) {
        g_swizzle_block_count.fetch_add(1, std::memory_order_relaxed);
        return;
    }
    if (g_orig_activate_ignoring) {
        g_orig_activate_ignoring(self, _cmd, flag);
    }
}

void GsSwizzledActivate(NSApplication* self, SEL _cmd) {
    if (IsSilentWindowSuppressed()) {
        g_swizzle_block_count.fetch_add(1, std::memory_order_relaxed);
        return;
    }
    if (g_orig_activate) {
        g_orig_activate(self, _cmd);
    }
}

void GsSwizzledUnhide(NSApplication* self, SEL _cmd, id sender) {
    if (IsSilentWindowSuppressed()) {
        g_swizzle_block_count.fetch_add(1, std::memory_order_relaxed);
        return;
    }
    if (g_orig_unhide) {
        g_orig_unhide(self, _cmd, sender);
    }
}

void GsSwizzledUnhideWithoutActivation(NSApplication* self, SEL _cmd) {
    if (IsSilentWindowSuppressed()) {
        g_swizzle_block_count.fetch_add(1, std::memory_order_relaxed);
        return;
    }
    if (g_orig_unhide_without_activation) {
        g_orig_unhide_without_activation(self, _cmd);
    }
}

BOOL GsSwizzledSetActivationPolicy(NSApplication* self, SEL _cmd, NSApplicationActivationPolicy policy) {
    if (IsSilentWindowSuppressed()) {
        // Always coerce to Accessory (never Regular -> no Dock/activation flash; never Prohibited -> keep Metal loop alive)
        policy = NSApplicationActivationPolicyAccessory;
    }
    if (g_orig_set_activation_policy) {
        return g_orig_set_activation_policy(self, _cmd, policy);
    }
    return NO;
}

void InstallEditorBackgroundSwizzlesOnce() {
    static dispatch_once_t s_once;
    dispatch_once(&s_once, ^{
        Class winCls = [NSWindow class];
        if (Method m = class_getInstanceMethod(winCls, @selector(makeKeyAndOrderFront:))) {
            g_orig_make_key_and_order_front = reinterpret_cast<WinSenderImp>(
                method_setImplementation(m, reinterpret_cast<IMP>(GsSwizzledMakeKeyAndOrderFront)));
        }
        if (Method m = class_getInstanceMethod(winCls, @selector(orderFront:))) {
            g_orig_order_front = reinterpret_cast<WinSenderImp>(
                method_setImplementation(m, reinterpret_cast<IMP>(GsSwizzledOrderFront)));
        }
        if (Method m = class_getInstanceMethod(winCls, @selector(orderFrontRegardless))) {
            g_orig_order_front_regardless = reinterpret_cast<WinVoidImp>(
                method_setImplementation(m, reinterpret_cast<IMP>(GsSwizzledOrderFrontRegardless)));
        }
        if (Method m = class_getInstanceMethod(winCls, @selector(orderWindow:relativeTo:))) {
            g_orig_order_window = reinterpret_cast<WinOrderWindowImp>(
                method_setImplementation(m, reinterpret_cast<IMP>(GsSwizzledOrderWindow)));
        }
        if (Method m = class_getInstanceMethod(winCls, @selector(makeKeyWindow))) {
            g_orig_make_key_window = reinterpret_cast<WinVoidImp>(
                method_setImplementation(m, reinterpret_cast<IMP>(GsSwizzledMakeKeyWindow)));
        }
        if (Method m = class_getInstanceMethod(winCls, @selector(setFrame:display:))) {
            g_orig_set_frame_display = reinterpret_cast<WinSetFrameDisplayImp>(
                method_setImplementation(m, reinterpret_cast<IMP>(GsSwizzledSetFrameDisplay)));
        }
        if (Method m = class_getInstanceMethod(winCls, @selector(setFrame:display:animate:))) {
            g_orig_set_frame_display_animate = reinterpret_cast<WinSetFrameDisplayAnimateImp>(
                method_setImplementation(m, reinterpret_cast<IMP>(GsSwizzledSetFrameDisplayAnimate)));
        }
        if (Method m = class_getInstanceMethod(winCls, @selector(setIsVisible:))) {
            g_orig_set_is_visible = reinterpret_cast<WinSetVisibleImp>(
                method_setImplementation(m, reinterpret_cast<IMP>(GsSwizzledSetIsVisible)));
        }
        Class appCls = [NSApplication class];
        if (Method m = class_getInstanceMethod(appCls, @selector(activateIgnoringOtherApps:))) {
            g_orig_activate_ignoring = reinterpret_cast<AppBoolImp>(
                method_setImplementation(m, reinterpret_cast<IMP>(GsSwizzledActivateIgnoringOtherApps)));
        }
        SEL actSel = NSSelectorFromString(@"activate");
        if (Method m = class_getInstanceMethod(appCls, actSel)) {
            g_orig_activate = reinterpret_cast<AppVoidImp>(
                method_setImplementation(m, reinterpret_cast<IMP>(GsSwizzledActivate)));
        }
        if (Method m = class_getInstanceMethod(appCls, @selector(unhide:))) {
            g_orig_unhide = reinterpret_cast<AppSenderImp>(
                method_setImplementation(m, reinterpret_cast<IMP>(GsSwizzledUnhide)));
        }
        if (Method m = class_getInstanceMethod(appCls, @selector(unhideWithoutActivation))) {
            g_orig_unhide_without_activation = reinterpret_cast<AppVoidImp>(
                method_setImplementation(m, reinterpret_cast<IMP>(GsSwizzledUnhideWithoutActivation)));
        }
        if (Method m = class_getInstanceMethod(appCls, @selector(setActivationPolicy:))) {
            g_orig_set_activation_policy = reinterpret_cast<AppSetPolicyImp>(
                method_setImplementation(m, reinterpret_cast<IMP>(GsSwizzledSetActivationPolicy)));
        }
    });
}

__attribute__((constructor))
static void GsSilentPlayerPreMainBootstrap() {
    const char* env = std::getenv("GAMESTUDIO_SILENT_PLAYER");
    if (!env || std::strcmp(env, "1") != 0) return;
    g_silent_player_premain.store(true, std::memory_order_release);
    g_state.window_cloaked.store(true, std::memory_order_release);
    @autoreleasepool {
        // CRITICAL: Never call [NSApplication sharedApplication] here — that breaks Unity's NSPrincipalClass = PlayerApplication!
        InstallEditorBackgroundSwizzlesOnce();
        NSNotificationCenter* nc = [NSNotificationCenter defaultCenter];
        void (^onLaunch)(NSNotification*) = ^(NSNotification* /*note*/) {
            if (!IsSilentWindowSuppressed()) return;
            if (!NSApp) return;
            if ([NSApp activationPolicy] != NSApplicationActivationPolicyAccessory) {
                [NSApp setActivationPolicy:NSApplicationActivationPolicyAccessory];
            }
            NSArray<NSWindow*>* wins = [[NSApp windows] copy];
            for (NSWindow* win in wins) {
                ApplyEditorCloakToWindow(win);
            }
        };
        [nc addObserverForName:NSApplicationWillFinishLaunchingNotification
                        object:nil
                         queue:nil
                    usingBlock:onLaunch];
        [nc addObserverForName:NSApplicationDidFinishLaunchingNotification
                        object:nil
                         queue:nil
                    usingBlock:onLaunch];
    }
}

GS_BRIDGE_API int32_t UNITY_INTERFACE_API gs_bridge_configure_background_window(int32_t cloak_enabled) {
    @autoreleasepool {
        // mode 0 = restore/uncloak + release App Nap
        // mode 1 = cloak hidden standalone player + prevent App Nap
        // mode 2 = prevent App Nap ONLY (keep Unity Editor window visible and interactive)
        // mode 3 = background Editor cloak + NSWindow/NSApplication swizzles + Accessory policy + prevent App Nap
        const bool prevent_app_nap = cloak_enabled != 0;
        const bool enable_cloak = cloak_enabled == 1;
        const bool enable_editor_cloak = cloak_enabled == 3;
        g_state.window_cloaked.store(enable_cloak, std::memory_order_release);
        g_state.editor_bg_cloaked.store(enable_editor_cloak, std::memory_order_release);
        if (cloak_enabled == 0) {
            g_silent_player_premain.store(false, std::memory_order_release);
        }
        if (!enable_cloak) {
            g_state.virtual_pointer_active.store(false, std::memory_order_release);
        }
        if (cloak_enabled == 0) {
            g_state.editor_pointer_active.store(false, std::memory_order_release);
        }
        {
            std::lock_guard<std::mutex> lock(g_state.mutex);
            if (prevent_app_nap && !g_state.app_nap_activity) {
                NSActivityOptions opts = NSActivityUserInitiatedAllowingIdleSystemSleep |
                                         NSActivityLatencyCritical;
                g_state.app_nap_activity = [[NSProcessInfo processInfo]
                    beginActivityWithOptions:opts
                                      reason:@"GameStudio Unity Live Preview"];
            } else if (!prevent_app_nap && g_state.app_nap_activity) {
                [[NSProcessInfo processInfo] endActivity:g_state.app_nap_activity];
                g_state.app_nap_activity = nil;
            }
        }

        if (cloak_enabled == 2) {
            return 0;
        }

        dispatch_async(dispatch_get_main_queue(), ^{
            @autoreleasepool {
                if (!NSApp) return;
                if (enable_editor_cloak) {
                    InstallEditorBackgroundSwizzlesOnce();
                    if (!g_saved_activation_policy) {
                        g_orig_activation_policy = [NSApp activationPolicy];
                        g_saved_activation_policy = true;
                    }
                    if ([NSApp activationPolicy] != NSApplicationActivationPolicyAccessory) {
                        [NSApp setActivationPolicy:NSApplicationActivationPolicyAccessory];
                    }
                    NSArray<NSWindow*>* wins = [[NSApp windows] copy];
                    for (NSWindow* win in wins) {
                        ApplyEditorCloakToWindow(win);
                    }
                    return;
                }
                if (cloak_enabled == 0) {
                    RestoreEditorCloakedWindows();
                    return;
                }
                if (enable_cloak) {
                    InstallEditorBackgroundSwizzlesOnce();
                    if ([NSApp activationPolicy] != NSApplicationActivationPolicyAccessory) {
                        [NSApp setActivationPolicy:NSApplicationActivationPolicyAccessory];
                    }
                    NSArray<NSWindow*>* wins = [[NSApp windows] copy];
                    for (NSWindow* win in wins) {
                        ApplyEditorCloakToWindow(win);
                    }
                }
            }
        });
        return 0;
    }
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
    @autoreleasepool {
        static std::atomic<NSInteger> s_event_number{1};
        const float clamped_x = std::clamp(norm_x, 0.0f, 1.0f);
        const float clamped_y = std::clamp(norm_y, 0.0f, 1.0f);
        g_state.virtual_pointer_norm_x.store(clamped_x, std::memory_order_release);
        g_state.virtual_pointer_norm_y.store(clamped_y, std::memory_order_release);
        g_state.virtual_pointer_active.store(true, std::memory_order_release);
        const NSInteger ev_num = s_event_number.fetch_add(1, std::memory_order_relaxed);
        dispatch_async(dispatch_get_main_queue(), ^{
            @autoreleasepool {
                if (!NSApp) return;
                NSWindow* target_win = nil;
                for (NSWindow* win in [NSApp windows]) {
                    if (win && win.contentView && win.contentView.bounds.size.width > 1.0 &&
                        win.contentView.bounds.size.height > 1.0) {
                        target_win = win;
                        break;
                    }
                }
                if (!target_win) return;
                if (g_state.window_cloaked.load(std::memory_order_acquire)) {
                    InstallMouseLocationHookForWindow(target_win);
                }
                NSView* view = target_win.contentView;
                const NSRect bounds = view.bounds;
                const NSPoint view_pt = NSMakePoint(
                    static_cast<CGFloat>(clamped_x) * bounds.size.width,
                    (1.0 - static_cast<CGFloat>(clamped_y)) * bounds.size.height);
                const NSPoint win_loc = [view convertPoint:view_pt toView:nil];

                if (event_type == 3) {
                    CGEventRef cg_ev = CGEventCreateScrollWheelEvent(
                        nullptr,
                        kCGScrollEventUnitPixel,
                        2,
                        static_cast<int32_t>(std::lround(-delta_y)),
                        static_cast<int32_t>(std::lround(-delta_x)));
                    if (cg_ev) {
                        NSEvent* scroll_ev = [NSEvent eventWithCGEvent:cg_ev];
                        if (scroll_ev) {
                            [view scrollWheel:scroll_ev];
                        }
                        CFRelease(cg_ev);
                    }
                    return;
                }

                NSEventType ev_type = NSEventTypeMouseMoved;
                if (event_type == 1) {
                    ev_type = button == 1 ? NSEventTypeRightMouseDown
                        : button == 2 ? NSEventTypeOtherMouseDown
                        : NSEventTypeLeftMouseDown;
                } else if (event_type == 2) {
                    ev_type = button == 1 ? NSEventTypeRightMouseUp
                        : button == 2 ? NSEventTypeOtherMouseUp
                        : NSEventTypeLeftMouseUp;
                } else if (event_type == 0) {
                    if ((buttons_mask & 1) != 0) ev_type = NSEventTypeLeftMouseDragged;
                    else if ((buttons_mask & 2) != 0) ev_type = NSEventTypeRightMouseDragged;
                    else if ((buttons_mask & 4) != 0) ev_type = NSEventTypeOtherMouseDragged;
                    else ev_type = NSEventTypeMouseMoved;
                } else {
                    return;
                }

                NSEvent* ev = [NSEvent
                    mouseEventWithType:ev_type
                              location:win_loc
                         modifierFlags:0
                             timestamp:[[NSProcessInfo processInfo] systemUptime]
                          windowNumber:[target_win windowNumber]
                               context:nil
                           eventNumber:ev_num
                            clickCount:1
                              pressure:(event_type == 1 || (buttons_mask != 0 && event_type == 0)) ? 1.0f : 0.0f];
                if (!ev) return;

                // Dispatch directly to contentView responder methods because PlayerWindowView
                // forwards straight to [[NSApp delegate] DidSendEvent:ev], bypassing AppKit's
                // acceptsFirstMouse: / ignoresMouseEvents drop on unfocused hidden windows.
                if (event_type == 1) {
                    if (button == 1) [view rightMouseDown:ev];
                    else if (button == 2) [view otherMouseDown:ev];
                    else [view mouseDown:ev];
                } else if (event_type == 2) {
                    if (button == 1) [view rightMouseUp:ev];
                    else if (button == 2) [view otherMouseUp:ev];
                    else [view mouseUp:ev];
                } else if (event_type == 0) {
                    if ((buttons_mask & 1) != 0) [view mouseDragged:ev];
                    else if ((buttons_mask & 2) != 0) [view rightMouseDragged:ev];
                    else if ((buttons_mask & 4) != 0) [view otherMouseDragged:ev];
                    else [view mouseMoved:ev];
                }
            }
        });
        return 0;
    }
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
    @autoreleasepool {
        static std::atomic<NSInteger> s_editor_event_number{100000};
        const NSInteger ev_num = s_editor_event_number.fetch_add(1, std::memory_order_relaxed);
        dispatch_async(dispatch_get_main_queue(), ^{
            @autoreleasepool {
                if (!NSApp) return;
                NSArray<NSScreen*>* screens = [NSScreen screens];
                CGFloat main_h = (screens && screens.count > 0) ? screens.firstObject.frame.size.height : 1080.0;
                const NSPoint screen_pt = NSMakePoint(
                    static_cast<CGFloat>(screen_x),
                    main_h - static_cast<CGFloat>(screen_y));

                const bool allow_hidden =
                    g_state.editor_bg_cloaked.load(std::memory_order_acquire) || [NSApp isHidden];
                NSWindow* target_win = nil;
                NSWindow* fallback_win = nil;
                CGFloat max_area = 0.0;
                for (NSWindow* win in [NSApp windows]) {
                    if (!win || !win.contentView) continue;
                    if (!allow_hidden && !win.isVisible) continue;
                    const NSRect fr = win.frame;
                    if (fr.size.width <= 1.0 || fr.size.height <= 1.0) continue;
                    if (NSPointInRect(screen_pt, fr)) {
                        target_win = win;
                        break;
                    }
                    const CGFloat area = fr.size.width * fr.size.height;
                    if (area > max_area) {
                        max_area = area;
                        fallback_win = win;
                    }
                }
                if (!target_win) {
                    target_win = fallback_win;
                }
                if (!target_win || !target_win.contentView) return;

                InstallMouseLocationHookForWindow(target_win);
                const NSPoint win_loc = [target_win convertPointFromScreen:screen_pt];
                const double now_uptime = [[NSProcessInfo processInfo] systemUptime];
                g_state.editor_pointer_win_x.store(win_loc.x, std::memory_order_release);
                g_state.editor_pointer_win_y.store(win_loc.y, std::memory_order_release);
                g_state.editor_pointer_window_num.store(static_cast<int64_t>([target_win windowNumber]), std::memory_order_release);
                g_state.editor_pointer_expire_uptime.store(now_uptime + 0.35, std::memory_order_release);
                g_state.editor_pointer_active.store(true, std::memory_order_release);

                NSView* root = target_win.contentView;
                NSView* superv = root.superview;
                const NSPoint hit_pt = superv ? [superv convertPoint:win_loc fromView:nil] : win_loc;
                NSView* target_view = [root hitTest:hit_pt] ?: root;

                if (event_type == 3) {
                    CGEventRef cg_ev = CGEventCreateScrollWheelEvent(
                        nullptr,
                        kCGScrollEventUnitPixel,
                        2,
                        static_cast<int32_t>(std::lround(-delta_y)),
                        static_cast<int32_t>(std::lround(-delta_x)));
                    if (cg_ev) {
                        NSEvent* scroll_ev = [NSEvent eventWithCGEvent:cg_ev];
                        if (scroll_ev) {
                            [target_view scrollWheel:scroll_ev];
                        }
                        CFRelease(cg_ev);
                    }
                    return;
                }

                NSEventType ev_type = NSEventTypeMouseMoved;
                if (event_type == 1) {
                    ev_type = button == 1 ? NSEventTypeRightMouseDown
                        : button == 2 ? NSEventTypeOtherMouseDown
                        : NSEventTypeLeftMouseDown;
                } else if (event_type == 2) {
                    ev_type = button == 1 ? NSEventTypeRightMouseUp
                        : button == 2 ? NSEventTypeOtherMouseUp
                        : NSEventTypeLeftMouseUp;
                } else if (event_type == 0) {
                    if ((buttons_mask & 1) != 0) ev_type = NSEventTypeLeftMouseDragged;
                    else if ((buttons_mask & 2) != 0) ev_type = NSEventTypeRightMouseDragged;
                    else if ((buttons_mask & 4) != 0) ev_type = NSEventTypeOtherMouseDragged;
                    else ev_type = NSEventTypeMouseMoved;
                } else {
                    return;
                }

                NSEvent* ev = [NSEvent
                    mouseEventWithType:ev_type
                              location:win_loc
                         modifierFlags:0
                             timestamp:now_uptime
                          windowNumber:[target_win windowNumber]
                               context:nil
                           eventNumber:ev_num
                            clickCount:1
                              pressure:(event_type == 1 || (buttons_mask != 0 && event_type == 0)) ? 1.0f : 0.0f];
                if (!ev) return;

                if (event_type == 1) {
                    if (button == 1) [target_view rightMouseDown:ev];
                    else if (button == 2) [target_view otherMouseDown:ev];
                    else [target_view mouseDown:ev];
                } else if (event_type == 2) {
                    if (button == 1) [target_view rightMouseUp:ev];
                    else if (button == 2) [target_view otherMouseUp:ev];
                    else [target_view mouseUp:ev];
                    if (buttons_mask == 0) {
                        g_state.editor_pointer_expire_uptime.store(now_uptime + 0.05, std::memory_order_release);
                    }
                } else if (event_type == 0) {
                    if ((buttons_mask & 1) != 0) [target_view mouseDragged:ev];
                    else if ((buttons_mask & 2) != 0) [target_view rightMouseDragged:ev];
                    else if ((buttons_mask & 4) != 0) [target_view otherMouseDragged:ev];
                    else [target_view mouseMoved:ev];
                }
            }
        });
        return 0;
    }
}

namespace {

static uint16_t MapJsKeyCodeToMacVirtualKey(int32_t key_code) {
    switch (key_code) {
        case 65: return 0;   // A
        case 83: return 1;   // S
        case 68: return 2;   // D
        case 70: return 3;   // F
        case 72: return 4;   // H
        case 71: return 5;   // G
        case 90: return 6;   // Z
        case 88: return 7;   // X
        case 67: return 8;   // C
        case 86: return 9;   // V
        case 66: return 11;  // B
        case 81: return 12;  // Q
        case 87: return 13;  // W
        case 69: return 14;  // E
        case 82: return 15;  // R
        case 89: return 16;  // Y
        case 84: return 17;  // T
        case 49: return 18;  // 1
        case 50: return 19;  // 2
        case 51: return 20;  // 3
        case 52: return 21;  // 4
        case 54: return 22;  // 6
        case 53: return 23;  // 5
        case 187: return 24; // =
        case 57: return 25;  // 9
        case 55: return 26;  // 7
        case 189: return 27; // -
        case 56: return 28;  // 8
        case 48: return 29;  // 0
        case 221: return 30; // ]
        case 79: return 31;  // O
        case 85: return 32;  // U
        case 219: return 33; // [
        case 73: return 34;  // I
        case 80: return 35;  // P
        case 13: return 36;  // Return
        case 76: return 37;  // L
        case 74: return 38;  // J
        case 222: return 39; // '
        case 75: return 40;  // K
        case 186: return 41; // ;
        case 220: return 42; // \
        case 188: return 43; // ,
        case 191: return 44; // /
        case 78: return 45;  // N
        case 77: return 46;  // M
        case 190: return 47; // .
        case 9: return 48;   // Tab
        case 32: return 49;  // Space
        case 192: return 50; // `
        case 8: return 51;   // Backspace
        case 27: return 53;  // Escape
        case 91: return 55;  // Meta/Command
        case 16: return 56;  // Shift
        case 20: return 57;  // CapsLock
        case 18: return 58;  // Alt/Option
        case 17: return 59;  // Control
        case 112: return 122; // F1
        case 113: return 120; // F2
        case 114: return 99;  // F3
        case 115: return 118; // F4
        case 116: return 96;  // F5
        case 117: return 97;  // F6
        case 118: return 98;  // F7
        case 119: return 100; // F8
        case 120: return 101; // F9
        case 121: return 109; // F10
        case 122: return 103; // F11
        case 123: return 111; // F12
        case 46: return 117;  // Forward Delete
        case 36: return 115;  // Home
        case 35: return 119;  // End
        case 33: return 116;  // PageUp
        case 34: return 121;  // PageDown
        case 37: return 123;  // Left
        case 39: return 124;  // Right
        case 40: return 125;  // Down
        case 38: return 126;  // Up
        default: return 0;
    }
}

} // namespace

GS_BRIDGE_API int32_t UNITY_INTERFACE_API gs_bridge_inject_key(
    int32_t event_type,
    int32_t key_code,
    int32_t modifiers_mask,
    int32_t repeat,
    const char* text_utf8
) {
    @autoreleasepool {
        std::string text_copy = text_utf8 ? std::string(text_utf8) : std::string();
        dispatch_async(dispatch_get_main_queue(), ^{
            @autoreleasepool {
                if (!NSApp) return;
                NSWindow* target_win = nil;
                for (NSWindow* win in [NSApp windows]) {
                    if (win && win.contentView && win.contentView.bounds.size.width > 1.0 &&
                        win.contentView.bounds.size.height > 1.0) {
                        target_win = win;
                        break;
                    }
                }
                if (!target_win || !target_win.contentView) return;
                NSView* view = target_win.contentView;
                NSEventModifierFlags mods = 0;
                if (modifiers_mask & 1) mods |= NSEventModifierFlagShift;
                if (modifiers_mask & 2) mods |= NSEventModifierFlagControl;
                if (modifiers_mask & 4) mods |= NSEventModifierFlagOption;
                if (modifiers_mask & 8) mods |= NSEventModifierFlagCommand;
                NSString* chars = text_copy.empty()
                    ? @""
                    : [NSString stringWithUTF8String:text_copy.c_str()];
                if (!chars) chars = @"";
                const uint16_t vk = MapJsKeyCodeToMacVirtualKey(key_code);
                const double ts = [[NSProcessInfo processInfo] systemUptime];
                if (event_type == 2) {
                    if (chars.length == 0) return;
                    NSEvent* down_ev = [NSEvent keyEventWithType:NSEventTypeKeyDown
                                                        location:NSZeroPoint
                                                   modifierFlags:mods
                                                       timestamp:ts
                                                    windowNumber:[target_win windowNumber]
                                                         context:nil
                                                      characters:chars
                                     charactersIgnoringModifiers:chars
                                                       isARepeat:NO
                                                         keyCode:vk];
                    if (down_ev) [view keyDown:down_ev];
                    return;
                }
                NSEventType ev_type = (event_type == 1) ? NSEventTypeKeyUp : NSEventTypeKeyDown;
                NSEvent* ev = [NSEvent keyEventWithType:ev_type
                                               location:NSZeroPoint
                                          modifierFlags:mods
                                              timestamp:ts
                                           windowNumber:[target_win windowNumber]
                                                context:nil
                                             characters:chars
                            charactersIgnoringModifiers:chars
                                              isARepeat:(repeat != 0)
                                                keyCode:vk];
                if (!ev) return;
                if (event_type == 1) [view keyUp:ev];
                else [view keyDown:ev];
            }
        });
        return 0;
    }
}

GS_BRIDGE_API void UNITY_INTERFACE_API gs_bridge_shutdown(void) {
    std::lock_guard<std::mutex> lock(g_state.mutex);
    g_state.virtual_pointer_active.store(false, std::memory_order_release);
    g_state.editor_pointer_active.store(false, std::memory_order_release);
    ReleaseEncoderLocked();
    ReleaseEncodeSurfaceLocked();
    ReleaseSurfacesLocked();
    g_state.packet_ring.clear();
    g_state.pending_texture_ptr = nullptr;
    if (g_state.app_nap_activity) {
        [[NSProcessInfo processInfo] endActivity:g_state.app_nap_activity];
        g_state.app_nap_activity = nil;
    }
    g_state.blit_pipeline = nil;
    g_state.mtl_queue = nil;
    g_state.mtl_device = nil;
}

GS_BRIDGE_API int32_t UNITY_INTERFACE_API gs_bridge_macos_selftest_encode_frame(
    uint32_t width,
    uint32_t height,
    uint8_t* out_annexb,
    int32_t out_capacity,
    int32_t* out_size,
    uint32_t* out_surface_id,
    int32_t* out_lookup_ok,
    int32_t* out_flags
) {
    @autoreleasepool {
        if (!out_annexb || out_capacity <= 0 || !out_size || !out_surface_id || !out_lookup_ok || !out_flags) {
            return -1;
        }
        *out_size = 0;
        *out_surface_id = 0;
        *out_lookup_ok = 0;
        *out_flags = 0;

        const uint32_t w = AlignUp(std::max<uint32_t>(width, 64), 2);
        const uint32_t h = AlignUp(std::max<uint32_t>(height, 64), 2);

        id<MTLDevice> device = MTLCreateSystemDefaultDevice();
        if (!device) return -2;

        IOSurfaceRef surface = CreateGlobalBgraIOSurface(w, h);
        if (!surface) return -3;

        id<MTLTexture> tex = WrapIOSurfaceAsMetalTexture(device, surface, w, h);
        if (!tex) {
            CFRelease(surface);
            return -4;
        }

        // Write a real synthetic BGRA gradient frame into the IOSurface-backed Metal texture
        const size_t bpr = static_cast<size_t>(w) * 4u;
        std::vector<uint8_t> pixels(bpr * h);
        for (uint32_t y = 0; y < h; ++y) {
            for (uint32_t x = 0; x < w; ++x) {
                const size_t idx = y * bpr + x * 4u;
                pixels[idx + 0] = static_cast<uint8_t>((x * 255u) / w);       // B
                pixels[idx + 1] = static_cast<uint8_t>((y * 255u) / h);       // G
                pixels[idx + 2] = static_cast<uint8_t>(((x + y) * 127u) / (w + h)); // R
                pixels[idx + 3] = 255u;                                       // A
            }
        }
        [tex replaceRegion:MTLRegionMake2D(0, 0, w, h)
               mipmapLevel:0
                 withBytes:pixels.data()
               bytesPerRow:bpr];

        id<MTLCommandQueue> queue = [device newCommandQueue];
        id<MTLCommandBuffer> sync_cmd = [queue commandBuffer];
        [sync_cmd commit];
        [sync_cmd waitUntilCompleted];

        const IOSurfaceID sid = IOSurfaceGetID(surface);
        *out_surface_id = sid;
        IOSurfaceRef looked = IOSurfaceLookup(sid);
        if (looked) {
            *out_lookup_ok = 1;
            CFRelease(looked);
        } else {
            CFRelease(surface);
            return -5;
        }

        SelfTestCapture cap;
        NSDictionary* spec = @{
            (__bridge NSString*)kVTVideoEncoderSpecification_EnableHardwareAcceleratedVideoEncoder: @YES,
        };
        VTCompressionSessionRef session = nullptr;
        OSStatus st = VTCompressionSessionCreate(
            kCFAllocatorDefault,
            static_cast<int32_t>(w),
            static_cast<int32_t>(h),
            kCMVideoCodecType_H264,
            (__bridge CFDictionaryRef)spec,
            nullptr,
            kCFAllocatorDefault,
            VtSelfTestOutputCallback,
            &cap,
            &session);
        if (st != noErr || !session) {
            CFRelease(surface);
            return -6;
        }
        ConfigureVtSessionProperties(session, 30, 3000);
        st = VTCompressionSessionPrepareToEncodeFrames(session);
        if (st != noErr) {
            VTCompressionSessionInvalidate(session);
            CFRelease(session);
            CFRelease(surface);
            return -7;
        }

        CVPixelBufferRef px_buf = nullptr;
        NSDictionary* attrs = @{
            (__bridge NSString*)kCVPixelBufferMetalCompatibilityKey: @YES,
        };
        if (CVPixelBufferCreateWithIOSurface(
                kCFAllocatorDefault, surface, (__bridge CFDictionaryRef)attrs, &px_buf) != kCVReturnSuccess ||
            !px_buf) {
            VTCompressionSessionInvalidate(session);
            CFRelease(session);
            CFRelease(surface);
            return -8;
        }

        NSDictionary* frame_props = @{
            (__bridge NSString*)kVTEncodeFrameOptionKey_ForceKeyFrame: @YES,
        };
        VTEncodeInfoFlags info_flags = 0;
        st = VTCompressionSessionEncodeFrame(
            session,
            px_buf,
            CMTimeMake(0, 30),
            CMTimeMake(1, 30),
            (__bridge CFDictionaryRef)frame_props,
            nullptr,
            &info_flags);
        CVPixelBufferRelease(px_buf);
        if (st == noErr) {
            VTCompressionSessionCompleteFrames(session, kCMTimeInvalid);
        }
        VTCompressionSessionInvalidate(session);
        CFRelease(session);
        CFRelease(surface);

        std::lock_guard<std::mutex> lock(cap.mutex);
        if (!cap.got_keyframe || cap.annexb.empty()) {
            return -9;
        }
        if (static_cast<int32_t>(cap.annexb.size()) > out_capacity) {
            return -10;
        }
        std::memcpy(out_annexb, cap.annexb.data(), cap.annexb.size());
        *out_size = static_cast<int32_t>(cap.annexb.size());
        *out_flags = static_cast<int32_t>(cap.flags);
        return 0;
    }
}

GS_BRIDGE_API int32_t UNITY_INTERFACE_API gs_bridge_macos_selftest_pointer_drag(
    int32_t* out_down_count,
    int32_t* out_drag_count,
    int32_t* out_up_count,
    float* out_last_x,
    float* out_last_y
) {
    @autoreleasepool {
        if (!out_down_count || !out_drag_count || !out_up_count || !out_last_x || !out_last_y) {
            return -1;
        }
        *out_down_count = 0;
        *out_drag_count = 0;
        *out_up_count = 0;
        *out_last_x = 0.0f;
        *out_last_y = 0.0f;

        __block int32_t downs = 0;
        __block int32_t drags = 0;
        __block int32_t ups = 0;
        __block float last_x = 0.0f;
        __block float last_y = 0.0f;
        __block int32_t rc = 0;

        auto run = ^{
            NSString* cls_name = @"GsSelfTestDragView";
            Class view_cls = NSClassFromString(cls_name);
            if (!view_cls) {
                view_cls = objc_allocateClassPair([NSView class], cls_name.UTF8String, 0);
                if (!view_cls) {
                    rc = -2;
                    return;
                }
                objc_registerClassPair(view_cls);
            }
            NSWindow* win = [[NSWindow alloc]
                initWithContentRect:NSMakeRect(-16000.0, -16000.0, 200.0, 100.0)
                          styleMask:NSWindowStyleMaskBorderless
                            backing:NSBackingStoreBuffered
                              defer:NO];
            NSView* view = [[view_cls alloc] initWithFrame:NSMakeRect(0.0, 0.0, 200.0, 100.0)];
            win.contentView = view;
            win.ignoresMouseEvents = YES;
            win.alphaValue = 0.0;

            // Attach recording overrides directly onto this test view instance's dynamic subclass
            static int s_seq = 0;
            NSString* sub_name = [NSString stringWithFormat:@"GsSelfTestDragViewInst_%d", ++s_seq];
            Class sub_cls = objc_allocateClassPair(view_cls, sub_name.UTF8String, 0);
            if (!sub_cls) {
                rc = -3;
                return;
            }
            auto record = ^(id self_obj, NSEvent* ev, int kind) {
                NSView* v = static_cast<NSView*>(self_obj);
                NSPoint pt = [v convertPoint:ev.locationInWindow fromView:nil];
                last_x = static_cast<float>(pt.x);
                last_y = static_cast<float>(pt.y);
                if (kind == 1) downs++;
                else if (kind == 2) drags++;
                else if (kind == 3) ups++;
            };
            class_addMethod(sub_cls, @selector(mouseDown:), imp_implementationWithBlock(^(id s, NSEvent* e) { record(s, e, 1); }), "v@:@");
            class_addMethod(sub_cls, @selector(mouseDragged:), imp_implementationWithBlock(^(id s, NSEvent* e) { record(s, e, 2); }), "v@:@");
            class_addMethod(sub_cls, @selector(mouseUp:), imp_implementationWithBlock(^(id s, NSEvent* e) { record(s, e, 3); }), "v@:@");
            objc_registerClassPair(sub_cls);
            object_setClass(view, sub_cls);

            const bool prev_cloaked = g_state.window_cloaked.load(std::memory_order_acquire);
            const bool prev_active = g_state.virtual_pointer_active.load(std::memory_order_acquire);
            const double prev_nx = g_state.virtual_pointer_norm_x.load(std::memory_order_acquire);
            const double prev_ny = g_state.virtual_pointer_norm_y.load(std::memory_order_acquire);

            g_state.window_cloaked.store(true, std::memory_order_release);
            InstallMouseLocationHookForWindow(win);

            struct Step { int type; float nx; float ny; int mask; };
            const Step steps[4] = {
                {1, 0.25f, 0.20f, 1}, // down at (50, 80)
                {0, 0.50f, 0.40f, 1}, // drag at (100, 60)
                {0, 0.75f, 0.60f, 1}, // drag at (150, 40)
                {2, 0.75f, 0.60f, 0}, // up at (150, 40)
            };
            for (int i = 0; i < 4; ++i) {
                const Step& st = steps[i];
                g_state.virtual_pointer_norm_x.store(st.nx, std::memory_order_release);
                g_state.virtual_pointer_norm_y.store(st.ny, std::memory_order_release);
                g_state.virtual_pointer_active.store(true, std::memory_order_release);

                NSPoint hooked = [win mouseLocationOutsideOfEventStream];
                const CGFloat exp_x = st.nx * 200.0;
                const CGFloat exp_y = (1.0 - st.ny) * 100.0;
                if (std::fabs(hooked.x - exp_x) > 0.5 || std::fabs(hooked.y - exp_y) > 0.5) {
                    rc = -10 - i;
                    break;
                }
                NSEventType ev_type = st.type == 1 ? NSEventTypeLeftMouseDown
                    : st.type == 2 ? NSEventTypeLeftMouseUp
                    : NSEventTypeLeftMouseDragged;
                NSEvent* ev = [NSEvent
                    mouseEventWithType:ev_type
                              location:hooked
                         modifierFlags:0
                             timestamp:[[NSProcessInfo processInfo] systemUptime]
                          windowNumber:[win windowNumber]
                               context:nil
                           eventNumber:100 + i
                            clickCount:1
                              pressure:(st.type == 1 || st.mask != 0) ? 1.0f : 0.0f];
                if (!ev) {
                    rc = -20 - i;
                    break;
                }
                if (st.type == 1) [view mouseDown:ev];
                else if (st.type == 2) [view mouseUp:ev];
                else [view mouseDragged:ev];
            }

            g_state.window_cloaked.store(prev_cloaked, std::memory_order_release);
            g_state.virtual_pointer_active.store(prev_active, std::memory_order_release);
            g_state.virtual_pointer_norm_x.store(prev_nx, std::memory_order_release);
            g_state.virtual_pointer_norm_y.store(prev_ny, std::memory_order_release);
        };

        if ([NSThread isMainThread]) {
            run();
        } else {
            dispatch_sync(dispatch_get_main_queue(), run);
        }

        if (rc != 0) return rc;
        *out_down_count = downs;
        *out_drag_count = drags;
        *out_up_count = ups;
        *out_last_x = last_x;
        *out_last_y = last_y;
        return (downs == 1 && drags == 2 && ups == 1 &&
                std::fabs(last_x - 150.0f) < 0.5f && std::fabs(last_y - 40.0f) < 0.5f) ? 0 : -30;
    }
}

GS_BRIDGE_API int32_t UNITY_INTERFACE_API gs_bridge_macos_selftest_background_editor_mode(
    int32_t* out_cloaked_ok,
    int32_t* out_swizzle_blocked,
    int32_t* out_restored_ok
) {
    if (!out_cloaked_ok || !out_swizzle_blocked || !out_restored_ok) return -1;
    *out_cloaked_ok = 0;
    *out_swizzle_blocked = 0;
    *out_restored_ok = 0;
    @autoreleasepool {
        __block int32_t cloaked_ok = 0;
        __block int32_t swizzle_blocked = 0;
        __block int32_t restored_ok = 0;

        void (^run)(void) = ^{
            [NSApplication sharedApplication];
            InstallEditorBackgroundSwizzlesOnce();
            const bool prev_bg = g_state.editor_bg_cloaked.load(std::memory_order_acquire);
            const NSApplicationActivationPolicy prev_pol = [NSApp activationPolicy];
            const bool prev_saved_pol = g_saved_activation_policy;
            const NSApplicationActivationPolicy prev_orig_pol = g_orig_activation_policy;

            NSWindow* win = [[NSWindow alloc]
                initWithContentRect:NSMakeRect(100, 100, 200, 200)
                          styleMask:NSWindowStyleMaskBorderless
                            backing:NSBackingStoreBuffered
                              defer:NO];
            [win setReleasedWhenClosed:NO];
            [win setAlphaValue:1.0];
            [win setIgnoresMouseEvents:NO];

            g_saved_activation_policy = true;
            g_orig_activation_policy = prev_pol;
            g_swizzle_block_count.store(0, std::memory_order_relaxed);
            g_state.editor_bg_cloaked.store(true, std::memory_order_release);
            [win makeKeyAndOrderFront:nil];
            cloaked_ok = (win.alphaValue < 0.01 && win.ignoresMouseEvents == YES) ? 1 : 0;
            swizzle_blocked = g_swizzle_block_count.load(std::memory_order_relaxed) > 0 ? 1 : 0;

            g_state.editor_bg_cloaked.store(false, std::memory_order_release);
            RestoreEditorCloakedWindows();
            restored_ok = (win.alphaValue > 0.99 && win.ignoresMouseEvents == NO) ? 1 : 0;

            [win close];
            g_state.editor_bg_cloaked.store(prev_bg, std::memory_order_release);
            g_saved_activation_policy = prev_saved_pol;
            g_orig_activation_policy = prev_orig_pol;
            [NSApp setActivationPolicy:prev_pol];
        };

        if ([NSThread isMainThread]) {
            run();
        } else {
            dispatch_sync(dispatch_get_main_queue(), run);
        }

        *out_cloaked_ok = cloaked_ok;
        *out_swizzle_blocked = swizzle_blocked;
        *out_restored_ok = restored_ok;
        return (cloaked_ok == 1 && swizzle_blocked == 1 && restored_ok == 1) ? 0 : 1;
    }
}

} // extern "C"
