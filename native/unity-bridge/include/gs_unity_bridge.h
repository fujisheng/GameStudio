#pragma once

#include <stdint.h>
#include "IUnityGraphics.h"

#if defined(_WIN32)
    #define GS_BRIDGE_API __declspec(dllexport)
#else
    #define GS_BRIDGE_API __attribute__((visibility("default")))
#endif

#ifdef __cplusplus
extern "C" {
#endif

enum GsBridgeMode {
    GS_MODE_OFF = 0,
    GS_MODE_NATIVE_SURFACE = 1,
    GS_MODE_HW_H264 = 2,
    GS_MODE_MJPEG_BINARY = 3,
    GS_MODE_NATIVE_AND_H264 = 4,
    GS_MODE_NATIVE_AND_MJPEG = 5
};

enum GsBridgeCodec {
    GS_CODEC_JPEG = 1,
    GS_CODEC_H264_ANNEX_B = 2
};

enum GsBridgePacketFlags {
    GS_FLAG_KEYFRAME = 1,
    GS_FLAG_SPS_PPS = 2
};

enum GsBridgeSurfaceKind {
    GS_SURFACE_NONE = 0,
    GS_SURFACE_MACOS_IOSURFACE = 1,
    GS_SURFACE_WINDOWS_DXGI_NAMED = 2
};

enum GsBridgePixelFormat {
    GS_PIXEL_FORMAT_BGRA8 = 0,
    GS_PIXEL_FORMAT_RGBA8 = 1
};

typedef struct GsBridgeCapabilities {
    int32_t native_plugin_loaded;
    int32_t native_surface_capable;
    int32_t hw_encoder_available;
    char hw_encoder_name[64];
    char graphics_api[32];
} GsBridgeCapabilities;

typedef struct GsBridgeConfig {
    int32_t mode;
    uint32_t surface_width;
    uint32_t surface_height;
    uint32_t stream_width;
    uint32_t stream_height;
    uint32_t stream_fps;
    uint32_t bitrate_kbps;
    int32_t quality;
    char project_id[128];
} GsBridgeConfig;

typedef struct GsBridgeSurfaceInfo {
    int32_t kind;
    uint32_t surface_id;
    uint32_t secondary_surface_id;
    int32_t active_slot;
    uint32_t width;
    uint32_t height;
    int32_t pixel_format;
    int32_t flipped_y;
    uint32_t generation;
    uint32_t pid;
    char shared_name[192];
} GsBridgeSurfaceInfo;

GS_BRIDGE_API UnityRenderingEvent UNITY_INTERFACE_API gs_bridge_get_render_event_func(void);
GS_BRIDGE_API int32_t UNITY_INTERFACE_API gs_bridge_get_capabilities(GsBridgeCapabilities* out_caps);
GS_BRIDGE_API int32_t UNITY_INTERFACE_API gs_bridge_configure(const GsBridgeConfig* cfg);
GS_BRIDGE_API int32_t UNITY_INTERFACE_API gs_bridge_submit_texture(
    void* native_texture_ptr,
    uint32_t width,
    uint32_t height,
    int32_t flip_y
);
GS_BRIDGE_API int32_t UNITY_INTERFACE_API gs_bridge_get_surface_info(GsBridgeSurfaceInfo* out_info);
GS_BRIDGE_API int32_t UNITY_INTERFACE_API gs_bridge_poll_packet(
    uint8_t* out_buf,
    int32_t out_capacity,
    int32_t* out_codec,
    uint16_t* out_width,
    uint16_t* out_height,
    uint16_t* out_flags
);
GS_BRIDGE_API void UNITY_INTERFACE_API gs_bridge_request_keyframe(void);
// mode 0 = restore/uncloak + release App Nap
// mode 1 = cloak hidden standalone player + prevent App Nap
// mode 2 = prevent App Nap only (keep user-opened visible Unity Editor interactive)
// mode 3 = background Editor cloak + NSWindow/NSApplication swizzles + Accessory policy + prevent App Nap
GS_BRIDGE_API int32_t UNITY_INTERFACE_API gs_bridge_configure_background_window(int32_t cloak_enabled);
GS_BRIDGE_API int32_t UNITY_INTERFACE_API gs_bridge_inject_pointer(
    int32_t event_type,
    float norm_x,
    float norm_y,
    int32_t button,
    int32_t buttons_mask,
    float delta_x,
    float delta_y
);
GS_BRIDGE_API int32_t UNITY_INTERFACE_API gs_bridge_inject_editor_pointer(
    int32_t event_type,
    float screen_x,
    float screen_y,
    int32_t button,
    int32_t buttons_mask,
    float delta_x,
    float delta_y
);
// event_type: 0 = key_down, 1 = key_up, 2 = text_input
// key_code: DOM/JS keyCode (or Windows VK code), modifiers_mask: 1=Shift, 2=Ctrl, 4=Alt, 8=Meta
GS_BRIDGE_API int32_t UNITY_INTERFACE_API gs_bridge_inject_key(
    int32_t event_type,
    int32_t key_code,
    int32_t modifiers_mask,
    int32_t repeat,
    const char* text_utf8
);
GS_BRIDGE_API void UNITY_INTERFACE_API gs_bridge_shutdown(void);

#if defined(__APPLE__)
// Headless macOS smoke-test hook proving real Metal + IOSurfaceLookup + VideoToolbox Annex-B output
// without needing a running Unity Editor instance.
GS_BRIDGE_API int32_t UNITY_INTERFACE_API gs_bridge_macos_selftest_encode_frame(
    uint32_t width,
    uint32_t height,
    uint8_t* out_annexb,
    int32_t out_capacity,
    int32_t* out_size,
    uint32_t* out_surface_id,
    int32_t* out_lookup_ok,
    int32_t* out_flags
);
GS_BRIDGE_API int32_t UNITY_INTERFACE_API gs_bridge_macos_selftest_pointer_drag(
    int32_t* out_down_count,
    int32_t* out_drag_count,
    int32_t* out_up_count,
    float* out_last_x,
    float* out_last_y
);
GS_BRIDGE_API int32_t UNITY_INTERFACE_API gs_bridge_macos_selftest_background_editor_mode(
    int32_t* out_cloaked_ok,
    int32_t* out_swizzle_blocked,
    int32_t* out_restored_ok
);
#endif

#ifdef __cplusplus
}
#endif
