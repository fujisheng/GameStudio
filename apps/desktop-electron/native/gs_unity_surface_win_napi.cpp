// Pure Win32 N-API wrapper around unmodified
// apps/desktop/src-tauri/native/windows_surface_host.cpp.
// Ready for Windows x64 MSVC compilation; UNVERIFIED-ON-HARDWARE from macOS.

#if defined(_WIN32)

#define NAPI_VERSION 8
#include <node_api.h>
#include <windows.h>
#if defined(_MSC_VER)
#include <delayimp.h>
#endif

#include <cstdint>
#include <cstring>
#include <mutex>
#include <string>
#include <unordered_map>

extern "C" {
struct GsWindowsSurfaceHost;

GsWindowsSurfaceHost* gs_windows_surface_attach(
    void* parent_hwnd_ptr,
    const char* shared_name_utf8,
    int32_t x,
    int32_t y,
    int32_t width,
    int32_t height,
    int32_t visible,
    char* err_buf,
    int32_t err_buf_len
);
int32_t gs_windows_surface_update(
    GsWindowsSurfaceHost* host,
    const char* shared_name_utf8,
    int32_t x,
    int32_t y,
    int32_t width,
    int32_t height,
    int32_t visible
);
int32_t gs_windows_surface_update_rect(
    GsWindowsSurfaceHost* host,
    int32_t x,
    int32_t y,
    int32_t width,
    int32_t height,
    int32_t visible
);
void gs_windows_surface_detach(GsWindowsSurfaceHost* host);
}

namespace {

std::mutex g_mutex;
uint64_t g_next_handle = 1;
std::unordered_map<uint64_t, GsWindowsSurfaceHost*> g_hosts;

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

std::string GetStringArg(napi_env env, napi_value val) {
    size_t len = 0;
    if (napi_get_value_string_utf8(env, val, nullptr, 0, &len) != napi_ok) return {};
    std::string out(len, '\0');
    napi_get_value_string_utf8(env, val, out.data(), len + 1, &len);
    return out;
}

void* ExtractHwndPtr(napi_env env, napi_value buf_val, const char** err_out) {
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
        *err_out = "nativeHandle HWND is null";
        return nullptr;
    }
    return ptr;
}

napi_value AttachSurface(napi_env env, napi_callback_info info) {
    size_t argc = 7;
    napi_value args[7];
    napi_get_cb_info(env, info, &argc, args, nullptr, nullptr);

    napi_value out;
    napi_create_object(env, &out);
    if (argc < 7) {
        napi_set_named_property(env, out, "ok", MakeBool(env, false));
        napi_set_named_property(env, out, "err", MakeString(env, "expected 7 arguments"));
        return out;
    }
    const char* ptr_err = nullptr;
    void* hwnd_ptr = ExtractHwndPtr(env, args[0], &ptr_err);
    if (!hwnd_ptr) {
        napi_set_named_property(env, out, "ok", MakeBool(env, false));
        napi_set_named_property(env, out, "err", MakeString(env, ptr_err));
        return out;
    }

    const std::string shared_name = GetStringArg(env, args[1]);
    char err[512] = {0};
    GsWindowsSurfaceHost* host = gs_windows_surface_attach(
        hwnd_ptr,
        shared_name.c_str(),
        GetInt32Arg(env, args[2]),
        GetInt32Arg(env, args[3]),
        GetInt32Arg(env, args[4]),
        GetInt32Arg(env, args[5]),
        GetInt32Arg(env, args[6], 1),
        err,
        sizeof(err)
    );
    if (!host) {
        napi_set_named_property(env, out, "ok", MakeBool(env, false));
        napi_set_named_property(env, out, "err", MakeString(env, err));
        return out;
    }

    uint64_t handle = 0;
    {
        std::lock_guard<std::mutex> lock(g_mutex);
        handle = g_next_handle++;
        g_hosts[handle] = host;
    }
    napi_set_named_property(env, out, "ok", MakeBool(env, true));
    napi_set_named_property(env, out, "handle", MakeDouble(env, static_cast<double>(handle)));
    napi_set_named_property(env, out, "err", MakeString(env, ""));
    return out;
}

napi_value UpdateSurface(napi_env env, napi_callback_info info) {
    size_t argc = 7;
    napi_value args[7];
    napi_get_cb_info(env, info, &argc, args, nullptr, nullptr);
    if (argc < 7) return MakeInt32(env, -10);
    const uint64_t handle = GetHandleArg(env, args[0]);
    GsWindowsSurfaceHost* host = nullptr;
    {
        std::lock_guard<std::mutex> lock(g_mutex);
        auto it = g_hosts.find(handle);
        if (it != g_hosts.end()) host = it->second;
    }
    if (!host) return MakeInt32(env, -11);
    const std::string shared_name = GetStringArg(env, args[1]);
    return MakeInt32(env, gs_windows_surface_update(
        host,
        shared_name.c_str(),
        GetInt32Arg(env, args[2]),
        GetInt32Arg(env, args[3]),
        GetInt32Arg(env, args[4]),
        GetInt32Arg(env, args[5]),
        GetInt32Arg(env, args[6], 1)
    ));
}

napi_value UpdateRect(napi_env env, napi_callback_info info) {
    size_t argc = 6;
    napi_value args[6];
    napi_get_cb_info(env, info, &argc, args, nullptr, nullptr);
    if (argc < 6) return MakeInt32(env, -10);
    const uint64_t handle = GetHandleArg(env, args[0]);
    GsWindowsSurfaceHost* host = nullptr;
    {
        std::lock_guard<std::mutex> lock(g_mutex);
        auto it = g_hosts.find(handle);
        if (it != g_hosts.end()) host = it->second;
    }
    if (!host) return MakeInt32(env, -11);
    return MakeInt32(env, gs_windows_surface_update_rect(
        host,
        GetInt32Arg(env, args[1]),
        GetInt32Arg(env, args[2]),
        GetInt32Arg(env, args[3]),
        GetInt32Arg(env, args[4]),
        GetInt32Arg(env, args[5], 1)
    ));
}

napi_value DetachSurface(napi_env env, napi_callback_info info) {
    size_t argc = 1;
    napi_value args[1];
    napi_get_cb_info(env, info, &argc, args, nullptr, nullptr);
    const uint64_t handle = argc >= 1 ? GetHandleArg(env, args[0]) : 0;
    GsWindowsSurfaceHost* host = nullptr;
    {
        std::lock_guard<std::mutex> lock(g_mutex);
        auto it = g_hosts.find(handle);
        if (it != g_hosts.end()) {
            host = it->second;
            g_hosts.erase(it);
        }
    }
    if (host) gs_windows_surface_detach(host);
    return MakeBool(env, host != nullptr);
}

napi_value Init(napi_env env, napi_value exports) {
    napi_property_descriptor descs[] = {
        {"attachSurface", nullptr, AttachSurface, nullptr, nullptr, nullptr, napi_default, nullptr},
        {"updateSurface", nullptr, UpdateSurface, nullptr, nullptr, nullptr, napi_default, nullptr},
        {"updateRect", nullptr, UpdateRect, nullptr, nullptr, nullptr, napi_default, nullptr},
        {"detachSurface", nullptr, DetachSurface, nullptr, nullptr, nullptr, napi_default, nullptr},
    };
    napi_define_properties(env, exports, sizeof(descs) / sizeof(descs[0]), descs);
    return exports;
}

} // namespace

// Redirect delay-loaded node.exe / iojs.exe N-API imports to the current host
// executable (node.exe, electron.exe, or renamed GameStudio.exe).
#if defined(_MSC_VER)
static FARPROC WINAPI GsWinDelayLoadHook(unsigned int event, DelayLoadInfo* info) {
    if (event != dliNotePreLoadLibrary || !info || !info->szDll) {
        return nullptr;
    }
    if (_stricmp(info->szDll, "node.exe") == 0 ||
        _stricmp(info->szDll, "iojs.exe") == 0) {
        return reinterpret_cast<FARPROC>(GetModuleHandleW(nullptr));
    }
    return nullptr;
}

extern "C" const PfnDliHook __pfnDliNotifyHook2 = GsWinDelayLoadHook;
#endif

NAPI_MODULE(gs_unity_surface, Init)

#endif // defined(_WIN32)
