#import <Cocoa/Cocoa.h>
#import <CoreGraphics/CoreGraphics.h>
#import <CoreVideo/CoreVideo.h>
#import <IOSurface/IOSurface.h>
#import <QuartzCore/QuartzCore.h>

#define NAPI_VERSION 8
#include <node_api.h>

#include <atomic>
#include <chrono>
#include <cmath>
#include <cstdint>
#include <cstdio>
#include <cstring>
#include <memory>
#include <mutex>
#include <string>
#include <tuple>
#include <unordered_map>
#include <vector>

// External C-ABI symbols provided by native/surface-host/macos_surface_host.mm
extern "C" {
struct GsMacosSurfaceHost;
struct GsMacosSurfaceOverlay {
    double corner_radius;
    int32_t cutout_kind;
    double cutout_x;
    double cutout_y;
    double cutout_w;
    double cutout_h;
    double cutout_radius;
    int32_t show_safe_area;
    double safe_top;
    double safe_bottom;
    double safe_left;
    double safe_right;
};

GsMacosSurfaceHost* gs_macos_surface_attach(
    void* ns_view_ptr,
    uint32_t primary_surface_id,
    uint32_t secondary_surface_id,
    int32_t active_slot,
    int32_t flipped_y,
    double x,
    double y,
    double width,
    double height,
    double dpr,
    int32_t visible,
    char* err_buf,
    int32_t err_buf_len
);
int32_t gs_macos_surface_update(
    GsMacosSurfaceHost* host,
    uint32_t primary_surface_id,
    uint32_t secondary_surface_id,
    int32_t active_slot,
    int32_t flipped_y,
    double x,
    double y,
    double width,
    double height,
    double dpr,
    int32_t visible
);
int32_t gs_macos_surface_update_rect(
    GsMacosSurfaceHost* host,
    double x,
    double y,
    double width,
    double height,
    double dpr,
    int32_t visible
);
int32_t gs_macos_surface_set_overlay(
    GsMacosSurfaceHost* host,
    const GsMacosSurfaceOverlay* overlay
);
void gs_macos_surface_detach(GsMacosSurfaceHost* host);
#ifdef GS_ENABLE_TEST_EXPORTS
int32_t gs_macos_surface_self_test_no_blank_wipe(char* err_buf, int32_t err_buf_len);
int32_t gs_macos_surface_self_test_aspect_gravity(char* err_buf, int32_t err_buf_len);
int32_t gs_macos_surface_self_test_device_overlay(char* err_buf, int32_t err_buf_len);
#endif
}

namespace {

struct HostEntry {
    napi_env owner_env = nullptr;
    std::mutex op_mutex;
    GsMacosSurfaceHost* host = nullptr;
    bool detached = false;
};

struct OverlayEntry {
    napi_env owner_env = nullptr;
    std::mutex op_mutex;
    NSWindow* window = nil;
    bool destroyed = false;
};

#ifdef GS_ENABLE_TEST_EXPORTS
struct ProducerState {
    napi_env owner_env = nullptr;
    std::mutex op_mutex;
    uint32_t width = 0;
    uint32_t height = 0;
    IOSurfaceRef surfaces[2] = {nullptr, nullptr};
    uint32_t ids[2] = {0, 0};
    dispatch_queue_t queue = nullptr;
    dispatch_source_t timer = nullptr;
    std::atomic<bool> stopped{false};
    bool destroyed = false;
    std::atomic<uint64_t> frames_written{0};
    std::chrono::steady_clock::time_point started_at;
};
#endif

std::mutex g_mutex;
uint64_t g_next_handle = 1;
std::unordered_map<uint64_t, std::shared_ptr<HostEntry>> g_hosts;
std::unordered_map<uint64_t, std::shared_ptr<OverlayEntry>> g_overlays;
#ifdef GS_ENABLE_TEST_EXPORTS
std::unordered_map<uint64_t, std::shared_ptr<ProducerState>> g_producers;
#endif

void RunOnMainSync(void (^block)(void)) {
    if ([NSThread isMainThread]) {
        block();
    } else {
        dispatch_sync(dispatch_get_main_queue(), block);
    }
}

void DetachHostEntry(const std::shared_ptr<HostEntry>& entry) {
    if (!entry) return;
    std::lock_guard<std::mutex> op_lock(entry->op_mutex);
    if (entry->detached || !entry->host) return;
    entry->detached = true;
    GsMacosSurfaceHost* raw = entry->host;
    entry->host = nullptr;
    gs_macos_surface_detach(raw);
}

void DestroyOverlayEntry(const std::shared_ptr<OverlayEntry>& entry) {
    if (!entry) return;
    NSWindow* win = nil;
    {
        std::lock_guard<std::mutex> op_lock(entry->op_mutex);
        if (entry->destroyed || !entry->window) return;
        entry->destroyed = true;
        win = entry->window;
        entry->window = nil;
    }
    RunOnMainSync(^{
        NSWindow* parent = win.parentWindow;
        if (parent) {
            [parent removeChildWindow:win];
        }
        [win orderOut:nil];
        [win close];
    });
}

#ifdef GS_ENABLE_TEST_EXPORTS
void DestroyProducerEntry(const std::shared_ptr<ProducerState>& p) {
    if (!p) return;
    std::lock_guard<std::mutex> op_lock(p->op_mutex);
    if (p->destroyed) return;
    p->destroyed = true;
    p->stopped.store(true, std::memory_order_release);
    if (p->timer) {
        dispatch_source_cancel(p->timer);
        if (p->queue) {
            dispatch_sync(p->queue, ^{});
        }
        p->timer = nil;
    }
    p->queue = nil;
    for (int i = 0; i < 2; ++i) {
        if (p->surfaces[i]) {
            CFRelease(p->surfaces[i]);
            p->surfaces[i] = nullptr;
        }
    }
}
#endif

void CleanupEnvResources(void* arg) {
    napi_env target_env = static_cast<napi_env>(arg);
    std::vector<std::shared_ptr<HostEntry>> hosts_to_free;
    std::vector<std::shared_ptr<OverlayEntry>> overlays_to_free;
#ifdef GS_ENABLE_TEST_EXPORTS
    std::vector<std::shared_ptr<ProducerState>> producers_to_free;
#endif
    {
        std::lock_guard<std::mutex> lock(g_mutex);
        for (auto it = g_hosts.begin(); it != g_hosts.end(); ) {
            if (it->second && it->second->owner_env == target_env) {
                hosts_to_free.push_back(std::move(it->second));
                it = g_hosts.erase(it);
            } else {
                ++it;
            }
        }
        for (auto it = g_overlays.begin(); it != g_overlays.end(); ) {
            if (it->second && it->second->owner_env == target_env) {
                overlays_to_free.push_back(std::move(it->second));
                it = g_overlays.erase(it);
            } else {
                ++it;
            }
        }
#ifdef GS_ENABLE_TEST_EXPORTS
        for (auto it = g_producers.begin(); it != g_producers.end(); ) {
            if (it->second && it->second->owner_env == target_env) {
                producers_to_free.push_back(std::move(it->second));
                it = g_producers.erase(it);
            } else {
                ++it;
            }
        }
#endif
    }

    for (const auto& entry : hosts_to_free) {
        DetachHostEntry(entry);
    }
    for (const auto& entry : overlays_to_free) {
        DestroyOverlayEntry(entry);
    }
#ifdef GS_ENABLE_TEST_EXPORTS
    for (const auto& p : producers_to_free) {
        DestroyProducerEntry(p);
    }
#endif
}

#ifdef GS_ENABLE_TEST_EXPORTS
void FillAnimatedPattern(IOSurfaceRef surface, uint32_t w, uint32_t h, uint64_t frame_idx) {
    if (!surface) return;
    IOSurfaceLock(surface, 0, nullptr);
    uint8_t* base = static_cast<uint8_t*>(IOSurfaceGetBaseAddress(surface));
    const size_t stride = IOSurfaceGetBytesPerRow(surface);
    if (base) {
        const uint32_t bar_x = static_cast<uint32_t>((frame_idx * 8) % (w > 48 ? w - 48 : 1));
        const bool parity = (frame_idx % 2) == 0;
        for (uint32_t y = 0; y < h; ++y) {
            uint8_t* row = base + static_cast<size_t>(y) * stride;
            const uint8_t gy = static_cast<uint8_t>((y * 255) / (h > 1 ? h - 1 : 1));
            const bool h_grid = (y % 60 == 0);
            for (uint32_t x = 0; x < w; ++x) {
                uint8_t b = 120;
                uint8_t g = static_cast<uint8_t>(40 + (gy * 120) / 255);
                uint8_t r = static_cast<uint8_t>(20 + (x * 140) / (w > 1 ? w - 1 : 1));
                const uint8_t a = 255;

                if (h_grid || (x % 60 == 0)) {
                    r = 45; g = 180; b = 220;
                }
                if (x >= bar_x && x < bar_x + 48 && y >= 48 && y < h - 48) {
                    r = 255; g = 165; b = 20;
                }
                const uint32_t bar_y = static_cast<uint32_t>(
                    (h / 2) + std::sin(static_cast<double>(frame_idx) * 0.08) * (h * 0.25)
                );
                if (y >= (bar_y > 10 ? bar_y - 10 : 0) && y < bar_y + 10 && x >= w / 2 - 80 && x < w / 2 + 80) {
                    r = 40; g = 255; b = 140;
                }
                if (x < 28 && y < 28) { r = 255; g = 60; b = 60; }
                else if (x >= w - 28 && y < 28) { r = 60; g = 255; b = 90; }
                else if (x < 28 && y >= h - 28) { r = 60; g = 130; b = 255; }
                else if (x >= w - 28 && y >= h - 28) { r = parity ? 255 : 220; g = 70; b = 255; }
                if (x < 3 || y < 3 || x >= w - 3 || y >= h - 3) {
                    r = 56; g = 189; b = 248;
                }

                row[x * 4 + 0] = b;
                row[x * 4 + 1] = g;
                row[x * 4 + 2] = r;
                row[x * 4 + 3] = a;
            }
        }
    }
    IOSurfaceUnlock(surface, 0, nullptr);
}
#endif // GS_ENABLE_TEST_EXPORTS

napi_value MakeString(napi_env env, const char* s) {
    napi_value val;
    napi_create_string_utf8(env, s ? s : "", NAPI_AUTO_LENGTH, &val);
    return val;
}

napi_value MakeDouble(napi_env env, double v) {
    napi_value val;
    napi_create_double(env, v, &val);
    return val;
}

napi_value MakeUint32(napi_env env, uint32_t v) {
    napi_value val;
    napi_create_uint32(env, v, &val);
    return val;
}

napi_value MakeInt32(napi_env env, int32_t v) {
    napi_value val;
    napi_create_int32(env, v, &val);
    return val;
}

napi_value MakeBool(napi_env env, bool v) {
    napi_value val;
    napi_get_boolean(env, v, &val);
    return val;
}

double GetDoubleArg(napi_env env, napi_value val, double fallback = 0.0) {
    double out = fallback;
    if (napi_get_value_double(env, val, &out) != napi_ok) return fallback;
    return out;
}

uint32_t GetUint32Arg(napi_env env, napi_value val, uint32_t fallback = 0) {
    uint32_t out = fallback;
    if (napi_get_value_uint32(env, val, &out) != napi_ok) return fallback;
    return out;
}

int32_t GetInt32Arg(napi_env env, napi_value val, int32_t fallback = 0) {
    int32_t out = fallback;
    if (napi_get_value_int32(env, val, &out) != napi_ok) return fallback;
    return out;
}

uint64_t GetHandleArg(napi_env env, napi_value val) {
    double d = 0.0;
    if (napi_get_value_double(env, val, &d) != napi_ok || d <= 0.0) return 0;
    return static_cast<uint64_t>(d);
}

void* ExtractNativeViewPtr(napi_env env, napi_value buf_val, const char** err_out) {
    bool is_buf = false;
    napi_is_buffer(env, buf_val, &is_buf);
    if (!is_buf) {
        *err_out = "nativeHandle must be a Buffer";
        return nullptr;
    }
    void* data = nullptr;
    size_t len = 0;
    if (napi_get_buffer_info(env, buf_val, &data, &len) != napi_ok || !data || len != sizeof(void*)) {
        *err_out = "nativeHandle Buffer length mismatch (expected sizeof(void*))";
        return nullptr;
    }
    void* ptr = nullptr;
    std::memcpy(&ptr, data, sizeof(void*));
    if (!ptr) {
        *err_out = "nativeHandle pointer is null";
        return nullptr;
    }
    return ptr;
}

double GetObjDouble(napi_env env, napi_value obj, const char* key, double fallback = 0.0) {
    bool has = false;
    if (napi_has_named_property(env, obj, key, &has) != napi_ok || !has) return fallback;
    napi_value prop;
    if (napi_get_named_property(env, obj, key, &prop) != napi_ok) return fallback;
    return GetDoubleArg(env, prop, fallback);
}

int32_t GetObjInt32(napi_env env, napi_value obj, const char* key, int32_t fallback = 0) {
    bool has = false;
    if (napi_has_named_property(env, obj, key, &has) != napi_ok || !has) return fallback;
    napi_value prop;
    if (napi_get_named_property(env, obj, key, &prop) != napi_ok) return fallback;
    return GetInt32Arg(env, prop, fallback);
}

#ifdef GS_ENABLE_TEST_EXPORTS
napi_value RectToObj(napi_env env, NSRect r) {
    napi_value obj;
    napi_create_object(env, &obj);
    napi_set_named_property(env, obj, "x", MakeDouble(env, r.origin.x));
    napi_set_named_property(env, obj, "y", MakeDouble(env, r.origin.y));
    napi_set_named_property(env, obj, "width", MakeDouble(env, r.size.width));
    napi_set_named_property(env, obj, "height", MakeDouble(env, r.size.height));
    return obj;
}

napi_value RunSelfTests(napi_env env, napi_callback_info /*info*/) {
    auto wrap = [&](int32_t (*fn)(char*, int32_t)) {
        char err[512] = {0};
        int32_t rc = fn(err, sizeof(err));
        napi_value o;
        napi_create_object(env, &o);
        napi_set_named_property(env, o, "rc", MakeInt32(env, rc));
        napi_set_named_property(env, o, "err", MakeString(env, err));
        return o;
    };
    napi_value res;
    napi_create_object(env, &res);
    napi_set_named_property(env, res, "noBlankWipe", wrap(&gs_macos_surface_self_test_no_blank_wipe));
    napi_set_named_property(env, res, "aspectGravity", wrap(&gs_macos_surface_self_test_aspect_gravity));
    napi_set_named_property(env, res, "deviceOverlay", wrap(&gs_macos_surface_self_test_device_overlay));
    return res;
}

napi_value CreateTestProducer(napi_env env, napi_callback_info info) {
    size_t argc = 2;
    napi_value args[2];
    napi_get_cb_info(env, info, &argc, args, nullptr, nullptr);
    uint32_t w = (argc >= 1) ? GetUint32Arg(env, args[0], 640) : 640;
    uint32_t h = (argc >= 2) ? GetUint32Arg(env, args[1], 360) : 360;
    if (w < 64) w = 64;
    if (h < 64) h = 64;

#pragma clang diagnostic push
#pragma clang diagnostic ignored "-Wdeprecated-declarations"
    NSDictionary* props = @{
        (__bridge NSString*)kIOSurfaceWidth: @(w),
        (__bridge NSString*)kIOSurfaceHeight: @(h),
        (__bridge NSString*)kIOSurfaceBytesPerElement: @4,
        (__bridge NSString*)kIOSurfacePixelFormat: @(kCVPixelFormatType_32BGRA),
        (__bridge NSString*)kIOSurfaceBytesPerRow: @(w * 4),
        (__bridge NSString*)kIOSurfaceAllocSize: @(w * h * 4),
        (__bridge NSString*)kIOSurfaceIsGlobal: @YES,
    };
#pragma clang diagnostic pop

    IOSurfaceRef s0 = IOSurfaceCreate((__bridge CFDictionaryRef)props);
    IOSurfaceRef s1 = IOSurfaceCreate((__bridge CFDictionaryRef)props);
    if (!s0 || !s1) {
        if (s0) CFRelease(s0);
        if (s1) CFRelease(s1);
        napi_throw_error(env, nullptr, "IOSurfaceCreate failed");
        return nullptr;
    }

    auto p = std::make_shared<ProducerState>();
    p->owner_env = env;
    p->width = w;
    p->height = h;
    p->surfaces[0] = s0;
    p->surfaces[1] = s1;
    p->ids[0] = IOSurfaceGetID(s0);
    p->ids[1] = IOSurfaceGetID(s1);
    p->started_at = std::chrono::steady_clock::now();

    FillAnimatedPattern(s0, w, h, 0);
    FillAnimatedPattern(s1, w, h, 1);
    p->frames_written.store(2, std::memory_order_release);

    p->queue = dispatch_queue_create("com.gamestudio.desktop.iosurface-producer", DISPATCH_QUEUE_SERIAL);
    p->timer = dispatch_source_create(DISPATCH_SOURCE_TYPE_TIMER, 0, 0, p->queue);
    dispatch_source_set_timer(p->timer, dispatch_time(DISPATCH_TIME_NOW, 0), 16666667ULL, 1000000ULL);
    ProducerState* p_raw = p.get();
    dispatch_source_set_event_handler(p->timer, ^{
        if (p_raw->stopped.load(std::memory_order_acquire)) return;
        const uint64_t idx = p_raw->frames_written.fetch_add(1, std::memory_order_acq_rel);
        FillAnimatedPattern(p_raw->surfaces[idx % 2], p_raw->width, p_raw->height, idx);
    });
    dispatch_resume(p->timer);

    uint64_t handle = 0;
    {
        std::lock_guard<std::mutex> lock(g_mutex);
        handle = g_next_handle++;
        g_producers[handle] = p;
    }

    napi_value out;
    napi_create_object(env, &out);
    napi_set_named_property(env, out, "handle", MakeDouble(env, static_cast<double>(handle)));
    napi_set_named_property(env, out, "primarySurfaceId", MakeUint32(env, p->ids[0]));
    napi_set_named_property(env, out, "secondarySurfaceId", MakeUint32(env, p->ids[1]));
    napi_set_named_property(env, out, "width", MakeUint32(env, w));
    napi_set_named_property(env, out, "height", MakeUint32(env, h));
    return out;
}

napi_value GetProducerStats(napi_env env, napi_callback_info info) {
    size_t argc = 1;
    napi_value args[1];
    napi_get_cb_info(env, info, &argc, args, nullptr, nullptr);
    const uint64_t handle = argc >= 1 ? GetHandleArg(env, args[0]) : 0;

    std::shared_ptr<ProducerState> p;
    {
        std::lock_guard<std::mutex> lock(g_mutex);
        auto it = g_producers.find(handle);
        if (it != g_producers.end()) p = it->second;
    }
    if (!p) {
        napi_value null_val;
        napi_get_null(env, &null_val);
        return null_val;
    }
    std::lock_guard<std::mutex> op_lock(p->op_mutex);
    if (p->destroyed || !p->surfaces[0] || !p->surfaces[1]) {
        napi_value null_val;
        napi_get_null(env, &null_val);
        return null_val;
    }
    const uint64_t frames = p->frames_written.load(std::memory_order_acquire);
    const double elapsed = std::chrono::duration<double>(std::chrono::steady_clock::now() - p->started_at).count();
    const double fps = elapsed > 0.01 ? (static_cast<double>(frames) / elapsed) : 0.0;

    napi_value out;
    napi_create_object(env, &out);
    napi_set_named_property(env, out, "framesWritten", MakeDouble(env, static_cast<double>(frames)));
    napi_set_named_property(env, out, "seed0", MakeUint32(env, IOSurfaceGetSeed(p->surfaces[0])));
    napi_set_named_property(env, out, "seed1", MakeUint32(env, IOSurfaceGetSeed(p->surfaces[1])));
    napi_set_named_property(env, out, "elapsedSec", MakeDouble(env, elapsed));
    napi_set_named_property(env, out, "fps", MakeDouble(env, fps));
    return out;
}

napi_value DestroyTestProducer(napi_env env, napi_callback_info info) {
    size_t argc = 1;
    napi_value args[1];
    napi_get_cb_info(env, info, &argc, args, nullptr, nullptr);
    const uint64_t handle = argc >= 1 ? GetHandleArg(env, args[0]) : 0;

    std::shared_ptr<ProducerState> p;
    {
        std::lock_guard<std::mutex> lock(g_mutex);
        auto it = g_producers.find(handle);
        if (it != g_producers.end()) {
            p = std::move(it->second);
            g_producers.erase(it);
        }
    }
    DestroyProducerEntry(p);
    return MakeBool(env, p != nullptr);
}

napi_value GetActiveResourceCounts(napi_env env, napi_callback_info /*info*/) {
    size_t host_count = 0;
    size_t producer_count = 0;
    size_t overlay_count = 0;
    {
        std::lock_guard<std::mutex> lock(g_mutex);
        host_count = g_hosts.size();
        producer_count = g_producers.size();
        overlay_count = g_overlays.size();
    }
    napi_value out;
    napi_create_object(env, &out);
    napi_set_named_property(env, out, "hosts", MakeUint32(env, static_cast<uint32_t>(host_count)));
    napi_set_named_property(env, out, "producers", MakeUint32(env, static_cast<uint32_t>(producer_count)));
    napi_set_named_property(env, out, "overlays", MakeUint32(env, static_cast<uint32_t>(overlay_count)));
    return out;
}
#endif // GS_ENABLE_TEST_EXPORTS

napi_value AttachSurface(napi_env env, napi_callback_info info) {
    size_t argc = 11;
    napi_value args[11];
    napi_get_cb_info(env, info, &argc, args, nullptr, nullptr);

    napi_value out;
    napi_create_object(env, &out);
    if (argc < 11) {
        napi_set_named_property(env, out, "ok", MakeBool(env, false));
        napi_set_named_property(env, out, "err", MakeString(env, "expected 11 arguments"));
        return out;
    }

    const char* ptr_err = nullptr;
    void* ns_view_ptr = ExtractNativeViewPtr(env, args[0], &ptr_err);
    if (!ns_view_ptr) {
        napi_set_named_property(env, out, "ok", MakeBool(env, false));
        napi_set_named_property(env, out, "err", MakeString(env, ptr_err));
        return out;
    }

    char err[512] = {0};
    GsMacosSurfaceHost* host = gs_macos_surface_attach(
        ns_view_ptr,
        GetUint32Arg(env, args[1]),
        GetUint32Arg(env, args[2]),
        GetInt32Arg(env, args[3]),
        GetInt32Arg(env, args[4]),
        GetDoubleArg(env, args[5]),
        GetDoubleArg(env, args[6]),
        GetDoubleArg(env, args[7]),
        GetDoubleArg(env, args[8]),
        GetDoubleArg(env, args[9], 2.0),
        GetInt32Arg(env, args[10], 1),
        err,
        sizeof(err)
    );
    if (!host) {
        napi_set_named_property(env, out, "ok", MakeBool(env, false));
        napi_set_named_property(env, out, "err", MakeString(env, err));
        return out;
    }
    auto entry = std::make_shared<HostEntry>();
    entry->owner_env = env;
    entry->host = host;
    uint64_t handle = 0;
    {
        std::lock_guard<std::mutex> lock(g_mutex);
        handle = g_next_handle++;
        g_hosts[handle] = std::move(entry);
    }
    napi_set_named_property(env, out, "ok", MakeBool(env, true));
    napi_set_named_property(env, out, "handle", MakeDouble(env, static_cast<double>(handle)));
    napi_set_named_property(env, out, "err", MakeString(env, ""));
    return out;
}

napi_value UpdateSurface(napi_env env, napi_callback_info info) {
    size_t argc = 11;
    napi_value args[11];
    napi_get_cb_info(env, info, &argc, args, nullptr, nullptr);
    if (argc < 11) return MakeInt32(env, -10);
    const uint64_t handle = GetHandleArg(env, args[0]);
    std::shared_ptr<HostEntry> entry;
    {
        std::lock_guard<std::mutex> lock(g_mutex);
        auto it = g_hosts.find(handle);
        if (it != g_hosts.end()) entry = it->second;
    }
    if (!entry) return MakeInt32(env, -11);
    std::lock_guard<std::mutex> op_lock(entry->op_mutex);
    if (entry->detached || !entry->host) return MakeInt32(env, -11);
    return MakeInt32(env, gs_macos_surface_update(
        entry->host,
        GetUint32Arg(env, args[1]),
        GetUint32Arg(env, args[2]),
        GetInt32Arg(env, args[3]),
        GetInt32Arg(env, args[4]),
        GetDoubleArg(env, args[5]),
        GetDoubleArg(env, args[6]),
        GetDoubleArg(env, args[7]),
        GetDoubleArg(env, args[8]),
        GetDoubleArg(env, args[9], 2.0),
        GetInt32Arg(env, args[10], 1)
    ));
}

napi_value UpdateRect(napi_env env, napi_callback_info info) {
    size_t argc = 7;
    napi_value args[7];
    napi_get_cb_info(env, info, &argc, args, nullptr, nullptr);
    if (argc < 7) return MakeInt32(env, -10);
    const uint64_t handle = GetHandleArg(env, args[0]);
    std::shared_ptr<HostEntry> entry;
    {
        std::lock_guard<std::mutex> lock(g_mutex);
        auto it = g_hosts.find(handle);
        if (it != g_hosts.end()) entry = it->second;
    }
    if (!entry) return MakeInt32(env, -11);
    std::lock_guard<std::mutex> op_lock(entry->op_mutex);
    if (entry->detached || !entry->host) return MakeInt32(env, -11);
    return MakeInt32(env, gs_macos_surface_update_rect(
        entry->host,
        GetDoubleArg(env, args[1]),
        GetDoubleArg(env, args[2]),
        GetDoubleArg(env, args[3]),
        GetDoubleArg(env, args[4]),
        GetDoubleArg(env, args[5], 2.0),
        GetInt32Arg(env, args[6], 1)
    ));
}

napi_value SetOverlay(napi_env env, napi_callback_info info) {
    size_t argc = 2;
    napi_value args[2];
    napi_get_cb_info(env, info, &argc, args, nullptr, nullptr);
    if (argc < 2) return MakeInt32(env, -10);
    const uint64_t handle = GetHandleArg(env, args[0]);
    std::shared_ptr<HostEntry> entry;
    {
        std::lock_guard<std::mutex> lock(g_mutex);
        auto it = g_hosts.find(handle);
        if (it != g_hosts.end()) entry = it->second;
    }
    if (!entry) return MakeInt32(env, -11);

    napi_valuetype t;
    napi_typeof(env, args[1], &t);
    std::lock_guard<std::mutex> op_lock(entry->op_mutex);
    if (entry->detached || !entry->host) return MakeInt32(env, -11);
    if (t == napi_null || t == napi_undefined) {
        return MakeInt32(env, gs_macos_surface_set_overlay(entry->host, nullptr));
    }
    GsMacosSurfaceOverlay ov{};
    ov.corner_radius = GetObjDouble(env, args[1], "cornerRadius", 0.0);
    ov.cutout_kind = GetObjInt32(env, args[1], "cutoutKind", 0);
    ov.cutout_x = GetObjDouble(env, args[1], "cutoutX", 0.0);
    ov.cutout_y = GetObjDouble(env, args[1], "cutoutY", 0.0);
    ov.cutout_w = GetObjDouble(env, args[1], "cutoutW", 0.0);
    ov.cutout_h = GetObjDouble(env, args[1], "cutoutH", 0.0);
    ov.cutout_radius = GetObjDouble(env, args[1], "cutoutRadius", 0.0);
    ov.show_safe_area = GetObjInt32(env, args[1], "showSafeArea", 0);
    ov.safe_top = GetObjDouble(env, args[1], "safeTop", 0.0);
    ov.safe_bottom = GetObjDouble(env, args[1], "safeBottom", 0.0);
    ov.safe_left = GetObjDouble(env, args[1], "safeLeft", 0.0);
    ov.safe_right = GetObjDouble(env, args[1], "safeRight", 0.0);
    return MakeInt32(env, gs_macos_surface_set_overlay(entry->host, &ov));
}

napi_value DetachSurface(napi_env env, napi_callback_info info) {
    size_t argc = 1;
    napi_value args[1];
    napi_get_cb_info(env, info, &argc, args, nullptr, nullptr);
    const uint64_t handle = argc >= 1 ? GetHandleArg(env, args[0]) : 0;
    std::shared_ptr<HostEntry> entry;
    {
        std::lock_guard<std::mutex> lock(g_mutex);
        auto it = g_hosts.find(handle);
        if (it != g_hosts.end()) {
            entry = std::move(it->second);
            g_hosts.erase(it);
        }
    }
    DetachHostEntry(entry);
    return MakeBool(env, entry != nullptr);
}

#ifdef GS_ENABLE_TEST_EXPORTS
napi_value InspectWindow(napi_env env, napi_callback_info info) {
    size_t argc = 1;
    napi_value args[1];
    napi_get_cb_info(env, info, &argc, args, nullptr, nullptr);
    const char* err = nullptr;
    void* ns_view_ptr = argc >= 1 ? ExtractNativeViewPtr(env, args[0], &err) : nullptr;
    if (!ns_view_ptr) {
        napi_throw_error(env, nullptr, err ? err : "invalid native handle");
        return nullptr;
    }

    __block NSInteger win_num = 0;
    __block double scale = 0.0;
    __block NSRect win_frame = NSZeroRect;
    __block NSRect content_screen_rect = NSZeroRect;
    __block NSRect content_bounds = NSZeroRect;
    __block std::string first_responder_cls;
    __block bool conforms_ime = false;
    __block bool has_first_rect_sel = false;
    __block NSRect caret_rect = NSZeroRect;
    __block bool got_caret_rect = false;
    __block std::vector<std::tuple<std::string, NSRect, bool>> subviews_info;
    __block std::string content_view_cls;
    __block NSInteger child_window_count = 0;

    RunOnMainSync(^{
        NSView* base_view = (__bridge NSView*)ns_view_ptr;
        NSWindow* win = base_view.window;
        NSView* content = (win && win.contentView) ? win.contentView : base_view;
        if (content) {
            content_view_cls = std::string(object_getClassName(content));
            content_bounds = content.bounds;
            NSArray<NSView*>* subs = [content subviews];
            for (NSView* sv in subs) {
                subviews_info.emplace_back(std::string(object_getClassName(sv)), sv.frame, sv.hidden == YES);
            }
        }
        if (win) {
            win_num = [win windowNumber];
            scale = win.backingScaleFactor;
            win_frame = win.frame;
            content_screen_rect = [win contentRectForFrameRect:win.frame];
            child_window_count = static_cast<NSInteger>([[win childWindows] count]);
            NSResponder* fr = win.firstResponder;
            if (fr) {
                first_responder_cls = std::string(object_getClassName(fr));
                conforms_ime = [fr conformsToProtocol:@protocol(NSTextInputClient)] == YES;
                has_first_rect_sel = [fr respondsToSelector:@selector(firstRectForCharacterRange:actualRange:)] == YES;
                if (has_first_rect_sel) {
                    @try {
                        id<NSTextInputClient> ic = (id<NSTextInputClient>)fr;
                        NSRange actual = NSMakeRange(NSNotFound, 0);
                        caret_rect = [ic firstRectForCharacterRange:NSMakeRange(0, 0) actualRange:&actual];
                        got_caret_rect = true;
                    } @catch (...) {
                        got_caret_rect = false;
                    }
                }
            }
        }
    });

    napi_value out;
    napi_create_object(env, &out);
    napi_set_named_property(env, out, "windowNumber", MakeDouble(env, static_cast<double>(win_num)));
    napi_set_named_property(env, out, "backingScaleFactor", MakeDouble(env, scale));
    napi_set_named_property(env, out, "frame", RectToObj(env, win_frame));
    napi_set_named_property(env, out, "contentScreenRect", RectToObj(env, content_screen_rect));
    napi_set_named_property(env, out, "contentBounds", RectToObj(env, content_bounds));
    napi_set_named_property(env, out, "contentViewClass", MakeString(env, content_view_cls.c_str()));
    napi_set_named_property(env, out, "childWindowCount", MakeInt32(env, static_cast<int32_t>(child_window_count)));
    napi_set_named_property(env, out, "firstResponderClass", MakeString(env, first_responder_cls.c_str()));
    napi_set_named_property(env, out, "conformsToNSTextInputClient", MakeBool(env, conforms_ime));
    napi_set_named_property(env, out, "hasFirstRectSelector", MakeBool(env, has_first_rect_sel));
    napi_set_named_property(env, out, "gotCaretRect", MakeBool(env, got_caret_rect));
    napi_set_named_property(env, out, "caretRect", RectToObj(env, caret_rect));

    napi_value arr;
    napi_create_array_with_length(env, subviews_info.size(), &arr);
    int32_t unity_idx = -1;
    for (size_t i = 0; i < subviews_info.size(); ++i) {
        const auto& [cls, frame, hidden] = subviews_info[i];
        if (cls == "GSUnitySurfaceView") unity_idx = static_cast<int32_t>(i);
        napi_value item;
        napi_create_object(env, &item);
        napi_set_named_property(env, item, "index", MakeUint32(env, static_cast<uint32_t>(i)));
        napi_set_named_property(env, item, "className", MakeString(env, cls.c_str()));
        napi_set_named_property(env, item, "frame", RectToObj(env, frame));
        napi_set_named_property(env, item, "hidden", MakeBool(env, hidden));
        napi_set_element(env, arr, static_cast<uint32_t>(i), item);
    }
    napi_set_named_property(env, out, "subviews", arr);
    napi_set_named_property(env, out, "unitySubviewIndex", MakeInt32(env, unity_idx));
    napi_set_named_property(
        env, out, "isUnityOnTop",
        MakeBool(env, unity_idx >= 0 && static_cast<size_t>(unity_idx) == subviews_info.size() - 1)
    );
    return out;
}

napi_value TestNativeHitTest(napi_env env, napi_callback_info info) {
    size_t argc = 3;
    napi_value args[3];
    napi_get_cb_info(env, info, &argc, args, nullptr, nullptr);
    const char* err = nullptr;
    void* ns_view_ptr = argc >= 1 ? ExtractNativeViewPtr(env, args[0], &err) : nullptr;
    if (!ns_view_ptr || argc < 3) {
        napi_throw_error(env, nullptr, err ? err : "expected (nativeHandle, x, y)");
        return nullptr;
    }
    const double css_x = GetDoubleArg(env, args[1]);
    const double css_y = GetDoubleArg(env, args[2]);
    __block std::string hit_cls = "<nil>";
    __block bool is_unity = false;
    __block bool unity_present = false;
    __block NSPoint appkit_pt = NSZeroPoint;

    RunOnMainSync(^{
        NSView* base_view = (__bridge NSView*)ns_view_ptr;
        NSView* content = (base_view.window && base_view.window.contentView) ? base_view.window.contentView : base_view;
        if (!content) return;
        const CGFloat ch = NSHeight(content.bounds);
        appkit_pt = NSMakePoint(css_x, ch - css_y);
        for (NSView* sv in content.subviews) {
            if (std::strcmp(object_getClassName(sv), "GSUnitySurfaceView") == 0 && !sv.hidden) {
                unity_present = true;
            }
        }
        NSPoint super_pt = content.superview ? [content.superview convertPoint:appkit_pt fromView:content] : appkit_pt;
        NSView* hit = [content hitTest:super_pt];
        if (hit) {
            hit_cls = std::string(object_getClassName(hit));
            is_unity = (hit_cls == "GSUnitySurfaceView");
        }
    });

    napi_value out;
    napi_create_object(env, &out);
    napi_set_named_property(env, out, "hitClassName", MakeString(env, hit_cls.c_str()));
    napi_set_named_property(env, out, "isUnitySurfaceView", MakeBool(env, is_unity));
    napi_set_named_property(env, out, "unityVisiblePresent", MakeBool(env, unity_present));
    napi_set_named_property(env, out, "appKitX", MakeDouble(env, appkit_pt.x));
    napi_set_named_property(env, out, "appKitY", MakeDouble(env, appkit_pt.y));
    return out;
}
#endif // GS_ENABLE_TEST_EXPORTS

napi_value BringUnityViewToFront(napi_env env, napi_callback_info info) {
    size_t argc = 1;
    napi_value args[1];
    napi_get_cb_info(env, info, &argc, args, nullptr, nullptr);
    const char* err = nullptr;
    void* ns_view_ptr = argc >= 1 ? ExtractNativeViewPtr(env, args[0], &err) : nullptr;
    if (!ns_view_ptr) return MakeBool(env, false);
    __block bool found = false;
    RunOnMainSync(^{
        NSView* base_view = (__bridge NSView*)ns_view_ptr;
        NSView* content = (base_view.window && base_view.window.contentView) ? base_view.window.contentView : base_view;
        if (!content) return;
        NSView* unity = nil;
        for (NSView* sv in content.subviews) {
            if (std::strcmp(object_getClassName(sv), "GSUnitySurfaceView") == 0) {
                unity = sv;
                break;
            }
        }
        if (unity) {
            [content addSubview:unity positioned:NSWindowAbove relativeTo:nil];
            found = true;
        }
    });
    return MakeBool(env, found);
}

napi_value CreateOverlayChildWindow(napi_env env, napi_callback_info info) {
    size_t argc = 1;
    napi_value args[1];
    napi_get_cb_info(env, info, &argc, args, nullptr, nullptr);
    const char* err = nullptr;
    void* ns_view_ptr = argc >= 1 ? ExtractNativeViewPtr(env, args[0], &err) : nullptr;
    if (!ns_view_ptr) {
        napi_throw_error(env, nullptr, err ? err : "invalid parent nativeHandle");
        return nullptr;
    }

    __block NSWindow* overlay_win = nil;
    __block void* content_ptr = nullptr;
    __block NSInteger overlay_win_num = 0;

    RunOnMainSync(^{
        NSView* base_view = (__bridge NSView*)ns_view_ptr;
        NSWindow* parent_win = base_view.window;
        if (!parent_win) return;
        NSRect content_rect = [parent_win contentRectForFrameRect:parent_win.frame];
        NSWindow* ov = [[NSWindow alloc] initWithContentRect:content_rect
                                                   styleMask:NSWindowStyleMaskBorderless
                                                     backing:NSBackingStoreBuffered
                                                       defer:NO];
        ov.opaque = NO;
        ov.backgroundColor = [NSColor clearColor];
        ov.hasShadow = NO;
        ov.ignoresMouseEvents = YES;
        ov.releasedWhenClosed = NO;
        ov.collectionBehavior = NSWindowCollectionBehaviorCanJoinAllSpaces | NSWindowCollectionBehaviorFullScreenAuxiliary;
        [ov.contentView setWantsLayer:YES];
        [parent_win addChildWindow:ov ordered:NSWindowAbove];
        [ov orderFront:nil];
        overlay_win = ov;
        content_ptr = (__bridge void*)ov.contentView;
        overlay_win_num = [ov windowNumber];
    });

    if (!overlay_win || !content_ptr) {
        napi_throw_error(env, nullptr, "failed to create overlay child NSWindow");
        return nullptr;
    }

    auto st = std::make_shared<OverlayEntry>();
    st->owner_env = env;
    st->window = overlay_win;
    uint64_t handle = 0;
    {
        std::lock_guard<std::mutex> lock(g_mutex);
        handle = g_next_handle++;
        g_overlays[handle] = std::move(st);
    }

    napi_value buf;
    void* buf_data = nullptr;
    napi_create_buffer_copy(env, sizeof(void*), &content_ptr, &buf_data, &buf);

    napi_value out;
    napi_create_object(env, &out);
    napi_set_named_property(env, out, "overlayHandle", MakeDouble(env, static_cast<double>(handle)));
    napi_set_named_property(env, out, "contentViewBuf", buf);
    napi_set_named_property(env, out, "overlayWindowNumber", MakeDouble(env, static_cast<double>(overlay_win_num)));
    return out;
}

napi_value SyncOverlayChildWindow(napi_env env, napi_callback_info info) {
    size_t argc = 2;
    napi_value args[2];
    napi_get_cb_info(env, info, &argc, args, nullptr, nullptr);
    if (argc < 2) return MakeBool(env, false);
    const uint64_t handle = GetHandleArg(env, args[0]);
    const char* err = nullptr;
    void* ns_view_ptr = ExtractNativeViewPtr(env, args[1], &err);
    if (!ns_view_ptr) return MakeBool(env, false);
    std::shared_ptr<OverlayEntry> st;
    {
        std::lock_guard<std::mutex> lock(g_mutex);
        auto it = g_overlays.find(handle);
        if (it != g_overlays.end()) st = it->second;
    }
    if (!st) return MakeBool(env, false);
    NSWindow* ov_win = nil;
    {
        std::lock_guard<std::mutex> op_lock(st->op_mutex);
        if (st->destroyed || !st->window) return MakeBool(env, false);
        ov_win = st->window;
    }
    RunOnMainSync(^{
        NSView* base_view = (__bridge NSView*)ns_view_ptr;
        NSWindow* parent_win = base_view.window;
        if (!parent_win) return;
        NSRect content_rect = [parent_win contentRectForFrameRect:parent_win.frame];
        [ov_win setFrame:content_rect display:YES];
    });
    return MakeBool(env, true);
}

napi_value DestroyOverlayChildWindow(napi_env env, napi_callback_info info) {
    size_t argc = 1;
    napi_value args[1];
    napi_get_cb_info(env, info, &argc, args, nullptr, nullptr);
    const uint64_t handle = argc >= 1 ? GetHandleArg(env, args[0]) : 0;
    std::shared_ptr<OverlayEntry> st;
    {
        std::lock_guard<std::mutex> lock(g_mutex);
        auto it = g_overlays.find(handle);
        if (it != g_overlays.end()) {
            st = std::move(it->second);
            g_overlays.erase(it);
        }
    }
    DestroyOverlayEntry(st);
    return MakeBool(env, st != nullptr);
}

napi_value Init(napi_env env, napi_value exports) {
    napi_add_env_cleanup_hook(env, CleanupEnvResources, static_cast<void*>(env));
    std::vector<napi_property_descriptor> descs = {
        {"attachSurface", nullptr, AttachSurface, nullptr, nullptr, nullptr, napi_default, nullptr},
        {"updateSurface", nullptr, UpdateSurface, nullptr, nullptr, nullptr, napi_default, nullptr},
        {"updateRect", nullptr, UpdateRect, nullptr, nullptr, nullptr, napi_default, nullptr},
        {"setOverlay", nullptr, SetOverlay, nullptr, nullptr, nullptr, napi_default, nullptr},
        {"detachSurface", nullptr, DetachSurface, nullptr, nullptr, nullptr, napi_default, nullptr},
        {"bringUnityViewToFront", nullptr, BringUnityViewToFront, nullptr, nullptr, nullptr, napi_default, nullptr},
        {"createOverlayChildWindow", nullptr, CreateOverlayChildWindow, nullptr, nullptr, nullptr, napi_default, nullptr},
        {"syncOverlayChildWindow", nullptr, SyncOverlayChildWindow, nullptr, nullptr, nullptr, napi_default, nullptr},
        {"destroyOverlayChildWindow", nullptr, DestroyOverlayChildWindow, nullptr, nullptr, nullptr, napi_default, nullptr},
    };
#ifdef GS_ENABLE_TEST_EXPORTS
    descs.push_back({"runSelfTests", nullptr, RunSelfTests, nullptr, nullptr, nullptr, napi_default, nullptr});
    descs.push_back({"createTestProducer", nullptr, CreateTestProducer, nullptr, nullptr, nullptr, napi_default, nullptr});
    descs.push_back({"getProducerStats", nullptr, GetProducerStats, nullptr, nullptr, nullptr, napi_default, nullptr});
    descs.push_back({"destroyTestProducer", nullptr, DestroyTestProducer, nullptr, nullptr, nullptr, napi_default, nullptr});
    descs.push_back({"inspectWindow", nullptr, InspectWindow, nullptr, nullptr, nullptr, napi_default, nullptr});
    descs.push_back({"testNativeHitTest", nullptr, TestNativeHitTest, nullptr, nullptr, nullptr, napi_default, nullptr});
    descs.push_back({"getActiveResourceCounts", nullptr, GetActiveResourceCounts, nullptr, nullptr, nullptr, napi_default, nullptr});
#endif
    napi_define_properties(env, exports, descs.size(), descs.data());
    return exports;
}

NAPI_MODULE(NODE_GYP_MODULE_NAME, Init)

} // namespace
