// Pure Win32 N-API wrapper around
// native/surface-host/windows_surface_host.cpp.
// Ready for Windows x64 MSVC compilation; UNVERIFIED-ON-HARDWARE from macOS.

#if defined(_WIN32)

#define NAPI_VERSION 8
#include <node_api.h>
#include <windows.h>
#if defined(_MSC_VER)
#include <delayimp.h>
#endif

#include <algorithm>
#include <cstdint>
#include <cstring>
#include <memory>
#include <mutex>
#include <string>
#include <unordered_map>
#include <utility>
#include <vector>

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

struct HostEntry {
    napi_env owner_env = nullptr;
    std::mutex op_mutex;
    GsWindowsSurfaceHost* host = nullptr;
    bool detached = false;
};

std::mutex g_mutex;
uint64_t g_next_handle = 1;
std::unordered_map<uint64_t, std::shared_ptr<HostEntry>> g_hosts;

void DetachHostEntry(const std::shared_ptr<HostEntry>& entry) {
    if (!entry) return;
    std::lock_guard<std::mutex> op_lock(entry->op_mutex);
    if (entry->detached || !entry->host) return;
    entry->detached = true;
    GsWindowsSurfaceHost* raw = entry->host;
    entry->host = nullptr;
    gs_windows_surface_detach(raw);
}

void CleanupEnvResources(void* arg) {
    napi_env target_env = static_cast<napi_env>(arg);
    std::vector<std::shared_ptr<HostEntry>> hosts_to_free;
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
    }
    for (const auto& entry : hosts_to_free) {
        DetachHostEntry(entry);
    }
}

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
    const std::string shared_name = GetStringArg(env, args[1]);
    std::lock_guard<std::mutex> op_lock(entry->op_mutex);
    if (entry->detached || !entry->host) return MakeInt32(env, -11);
    return MakeInt32(env, gs_windows_surface_update(
        entry->host,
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
    std::shared_ptr<HostEntry> entry;
    {
        std::lock_guard<std::mutex> lock(g_mutex);
        auto it = g_hosts.find(handle);
        if (it != g_hosts.end()) entry = it->second;
    }
    if (!entry) return MakeInt32(env, -11);
    std::lock_guard<std::mutex> op_lock(entry->op_mutex);
    if (entry->detached || !entry->host) return MakeInt32(env, -11);
    return MakeInt32(env, gs_windows_surface_update_rect(
        entry->host,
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

std::wstring Utf8ToWide(const std::string& s) {
    if (s.empty()) return {};
    const int needed = MultiByteToWideChar(
        CP_UTF8, 0, s.data(), static_cast<int>(s.size()), nullptr, 0);
    if (needed <= 0) return {};
    std::wstring out(static_cast<size_t>(needed), L'\0');
    MultiByteToWideChar(
        CP_UTF8, 0, s.data(), static_cast<int>(s.size()), out.data(), needed);
    return out;
}

std::string WideToUtf8(const std::wstring& s) {
    if (s.empty()) return {};
    const int needed = WideCharToMultiByte(
        CP_UTF8, 0, s.data(), static_cast<int>(s.size()), nullptr, 0, nullptr, nullptr);
    if (needed <= 0) return {};
    std::string out(static_cast<size_t>(needed), '\0');
    WideCharToMultiByte(
        CP_UTF8, 0, s.data(), static_cast<int>(s.size()), out.data(), needed, nullptr, nullptr);
    return out;
}

napi_value MakeInspectError(napi_env env, DWORD win32Err, const std::string& msg) {
    napi_value out;
    napi_create_object(env, &out);
    napi_set_named_property(env, out, "ok", MakeBool(env, false));
    napi_set_named_property(env, out, "executablePath", MakeString(env, ""));
    napi_set_named_property(env, out, "accessDenied", MakeBool(env, win32Err == ERROR_ACCESS_DENIED));
    napi_set_named_property(env, out, "win32Error", MakeDouble(env, static_cast<double>(win32Err)));
    napi_set_named_property(env, out, "err", MakeString(env, msg.c_str()));
    return out;
}

napi_value InspectProcess(napi_env env, napi_callback_info info) {
    size_t argc = 1;
    napi_value args[1];
    napi_get_cb_info(env, info, &argc, args, nullptr, nullptr);
    if (argc < 1) {
        return MakeInspectError(env, 0, "expected pid argument");
    }
    uint32_t pid = 0;
    if (napi_get_value_uint32(env, args[0], &pid) != napi_ok || pid == 0) {
        return MakeInspectError(env, 0, "pid must be a positive uint32");
    }
    HANDLE hProc = OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, FALSE, static_cast<DWORD>(pid));
    if (!hProc) {
        const DWORD err = GetLastError();
        return MakeInspectError(env, err, "OpenProcess failed (win32 error " + std::to_string(err) + ")");
    }
    std::vector<wchar_t> buf(1024);
    DWORD lastErr = 0;
    while (buf.size() <= 32768) {
        DWORD size = static_cast<DWORD>(buf.size());
        if (QueryFullProcessImageNameW(hProc, 0, buf.data(), &size)) {
            CloseHandle(hProc);
            const std::string exeUtf8 = WideToUtf8(std::wstring(buf.data(), size));
            napi_value out;
            napi_create_object(env, &out);
            napi_set_named_property(env, out, "ok", MakeBool(env, true));
            napi_set_named_property(env, out, "executablePath", MakeString(env, exeUtf8.c_str()));
            napi_set_named_property(env, out, "accessDenied", MakeBool(env, false));
            napi_set_named_property(env, out, "win32Error", MakeDouble(env, 0.0));
            napi_set_named_property(env, out, "err", MakeString(env, ""));
            return out;
        }
        lastErr = GetLastError();
        if (lastErr != ERROR_INSUFFICIENT_BUFFER) {
            break;
        }
        buf.resize(buf.size() * 4);
    }
    CloseHandle(hProc);
    return MakeInspectError(env, lastErr, "QueryFullProcessImageNameW failed (win32 error " + std::to_string(lastErr) + ")");
}

std::wstring QuoteWinArg(const std::wstring& arg) {
    if (!arg.empty() && arg.find_first_of(L" \t\n\v\"") == std::wstring::npos) {
        return arg;
    }
    std::wstring out;
    out.push_back(L'"');
    size_t backslashes = 0;
    for (wchar_t ch : arg) {
        if (ch == L'\\') {
            backslashes += 1;
            continue;
        }
        if (ch == L'"') {
            out.append(backslashes * 2 + 1, L'\\');
            out.push_back(L'"');
            backslashes = 0;
            continue;
        }
        out.append(backslashes, L'\\');
        out.push_back(ch);
        backslashes = 0;
    }
    out.append(backslashes * 2, L'\\');
    out.push_back(L'"');
    return out;
}

bool GetNamedProp(napi_env env, napi_value obj, const char* name, napi_value* out) {
    bool has = false;
    if (napi_has_named_property(env, obj, name, &has) != napi_ok || !has) return false;
    return napi_get_named_property(env, obj, name, out) == napi_ok;
}

bool ReadEnvBlock(napi_env env, napi_value envVal, std::vector<wchar_t>& outBlock) {
    napi_valuetype type = napi_undefined;
    if (napi_typeof(env, envVal, &type) != napi_ok || type != napi_object) {
        return false;
    }
    bool isArray = false;
    if (napi_is_array(env, envVal, &isArray) == napi_ok && isArray) {
        return false;
    }
    napi_value names = nullptr;
    if (napi_get_property_names(env, envVal, &names) != napi_ok) {
        return false;
    }
    uint32_t count = 0;
    if (napi_get_array_length(env, names, &count) != napi_ok) {
        return false;
    }

    std::vector<std::pair<std::wstring, std::wstring>> entries;
    entries.reserve(count);
    for (uint32_t i = 0; i < count; i += 1) {
        napi_value keyVal = nullptr;
        if (napi_get_element(env, names, i, &keyVal) != napi_ok) continue;
        const std::string keyUtf8 = GetStringArg(env, keyVal);
        if (keyUtf8.empty() || keyUtf8.find('=') != std::string::npos ||
            keyUtf8.find('\0') != std::string::npos) {
            continue;
        }
        napi_value valVal = nullptr;
        if (napi_get_property(env, envVal, keyVal, &valVal) != napi_ok) continue;
        napi_valuetype valType = napi_undefined;
        if (napi_typeof(env, valVal, &valType) != napi_ok ||
            valType == napi_undefined || valType == napi_null) {
            continue;
        }
        if (valType != napi_string) {
            if (napi_coerce_to_string(env, valVal, &valVal) != napi_ok) continue;
        }
        const std::string valUtf8 = GetStringArg(env, valVal);
        if (valUtf8.find('\0') != std::string::npos) continue;

        std::wstring keyW = Utf8ToWide(keyUtf8);
        if (keyW.empty()) continue;
        std::wstring valW = Utf8ToWide(valUtf8);

        bool replaced = false;
        for (auto& existing : entries) {
            if (CompareStringOrdinal(existing.first.c_str(), -1, keyW.c_str(), -1, TRUE) == CSTR_EQUAL) {
                existing.first = keyW;
                existing.second = valW;
                replaced = true;
                break;
            }
        }
        if (!replaced) {
            entries.emplace_back(std::move(keyW), std::move(valW));
        }
    }

    std::sort(entries.begin(), entries.end(), [](const auto& a, const auto& b) {
        return CompareStringOrdinal(a.first.c_str(), -1, b.first.c_str(), -1, TRUE) == CSTR_LESS_THAN;
    });

    outBlock.clear();
    for (const auto& entry : entries) {
        outBlock.insert(outBlock.end(), entry.first.begin(), entry.first.end());
        outBlock.push_back(L'=');
        outBlock.insert(outBlock.end(), entry.second.begin(), entry.second.end());
        outBlock.push_back(L'\0');
    }
    if (outBlock.empty()) {
        outBlock.push_back(L'\0');
    }
    outBlock.push_back(L'\0');
    return true;
}

napi_value MakeSpawnError(napi_env env, const std::string& msg) {
    napi_value out;
    napi_create_object(env, &out);
    napi_set_named_property(env, out, "ok", MakeBool(env, false));
    napi_set_named_property(env, out, "err", MakeString(env, msg.c_str()));
    return out;
}

napi_value SpawnHiddenDetachedProcess(napi_env env, napi_callback_info info) {
    size_t argc = 1;
    napi_value args[1];
    napi_get_cb_info(env, info, &argc, args, nullptr, nullptr);
    if (argc < 1) {
        return MakeSpawnError(env, "expected options object");
    }
    napi_valuetype optsType = napi_undefined;
    if (napi_typeof(env, args[0], &optsType) != napi_ok || optsType != napi_object) {
        return MakeSpawnError(env, "options must be an object");
    }

    napi_value exeVal = nullptr;
    if (!GetNamedProp(env, args[0], "exePath", &exeVal)) {
        return MakeSpawnError(env, "exePath is required");
    }
    const std::string exeUtf8 = GetStringArg(env, exeVal);
    if (exeUtf8.empty()) {
        return MakeSpawnError(env, "exePath must be a non-empty string");
    }
    const std::wstring exeW = Utf8ToWide(exeUtf8);
    if (exeW.empty()) {
        return MakeSpawnError(env, "failed to convert exePath to UTF-16");
    }

    std::wstring cmdLine = QuoteWinArg(exeW);
    napi_value argvVal = nullptr;
    if (GetNamedProp(env, args[0], "args", &argvVal)) {
        bool isArr = false;
        if (napi_is_array(env, argvVal, &isArr) == napi_ok && isArr) {
            uint32_t argvLen = 0;
            napi_get_array_length(env, argvVal, &argvLen);
            for (uint32_t i = 0; i < argvLen; i += 1) {
                napi_value item = nullptr;
                if (napi_get_element(env, argvVal, i, &item) != napi_ok) continue;
                napi_valuetype itemType = napi_undefined;
                if (napi_typeof(env, item, &itemType) == napi_ok && itemType != napi_string) {
                    if (napi_coerce_to_string(env, item, &item) != napi_ok) continue;
                }
                cmdLine.push_back(L' ');
                cmdLine.append(QuoteWinArg(Utf8ToWide(GetStringArg(env, item))));
            }
        }
    }

    std::wstring cwdW;
    napi_value cwdVal = nullptr;
    if (GetNamedProp(env, args[0], "cwd", &cwdVal)) {
        napi_valuetype cwdType = napi_undefined;
        if (napi_typeof(env, cwdVal, &cwdType) == napi_ok && cwdType == napi_string) {
            cwdW = Utf8ToWide(GetStringArg(env, cwdVal));
        }
    }

    std::wstring logPathW;
    napi_value logVal = nullptr;
    if (GetNamedProp(env, args[0], "logPath", &logVal)) {
        napi_valuetype logType = napi_undefined;
        if (napi_typeof(env, logVal, &logType) == napi_ok && logType == napi_string) {
            logPathW = Utf8ToWide(GetStringArg(env, logVal));
        }
    }

    std::vector<wchar_t> envBlock;
    bool hasEnvBlock = false;
    napi_value envVal = nullptr;
    if (GetNamedProp(env, args[0], "env", &envVal)) {
        hasEnvBlock = ReadEnvBlock(env, envVal, envBlock);
    }

    SECURITY_ATTRIBUTES sa = {};
    sa.nLength = sizeof(SECURITY_ATTRIBUTES);
    sa.lpSecurityDescriptor = nullptr;
    sa.bInheritHandle = TRUE;

    HANDLE hIn = CreateFileW(
        L"NUL",
        GENERIC_READ,
        FILE_SHARE_READ | FILE_SHARE_WRITE,
        &sa,
        OPEN_EXISTING,
        FILE_ATTRIBUTE_NORMAL,
        nullptr);
    if (hIn == INVALID_HANDLE_VALUE) {
        const DWORD err = GetLastError();
        return MakeSpawnError(env, "CreateFileW(NUL stdin) failed (win32 error " + std::to_string(err) + ")");
    }

    HANDLE hOut = INVALID_HANDLE_VALUE;
    if (!logPathW.empty()) {
        hOut = CreateFileW(
            logPathW.c_str(),
            FILE_APPEND_DATA | SYNCHRONIZE,
            FILE_SHARE_READ | FILE_SHARE_WRITE | FILE_SHARE_DELETE,
            &sa,
            OPEN_ALWAYS,
            FILE_ATTRIBUTE_NORMAL,
            nullptr);
    } else {
        hOut = CreateFileW(
            L"NUL",
            GENERIC_WRITE,
            FILE_SHARE_READ | FILE_SHARE_WRITE,
            &sa,
            OPEN_EXISTING,
            FILE_ATTRIBUTE_NORMAL,
            nullptr);
    }
    if (hOut == INVALID_HANDLE_VALUE) {
        const DWORD err = GetLastError();
        CloseHandle(hIn);
        return MakeSpawnError(env, "CreateFileW(stdout/stderr) failed (win32 error " + std::to_string(err) + ")");
    }

    std::vector<HANDLE> inheritHandles;
    inheritHandles.push_back(hIn);
    if (hOut != hIn) {
        inheritHandles.push_back(hOut);
    }

    SIZE_T attrSize = 0;
    InitializeProcThreadAttributeList(nullptr, 1, 0, &attrSize);
    std::vector<uint8_t> attrBuf(attrSize);
    LPPROC_THREAD_ATTRIBUTE_LIST attrList =
        reinterpret_cast<LPPROC_THREAD_ATTRIBUTE_LIST>(attrBuf.data());
    if (!InitializeProcThreadAttributeList(attrList, 1, 0, &attrSize)) {
        const DWORD err = GetLastError();
        CloseHandle(hOut);
        CloseHandle(hIn);
        return MakeSpawnError(env, "InitializeProcThreadAttributeList failed (win32 error " + std::to_string(err) + ")");
    }
    if (!UpdateProcThreadAttribute(
            attrList,
            0,
            PROC_THREAD_ATTRIBUTE_HANDLE_LIST,
            inheritHandles.data(),
            inheritHandles.size() * sizeof(HANDLE),
            nullptr,
            nullptr)) {
        const DWORD err = GetLastError();
        DeleteProcThreadAttributeList(attrList);
        CloseHandle(hOut);
        CloseHandle(hIn);
        return MakeSpawnError(env, "UpdateProcThreadAttribute failed (win32 error " + std::to_string(err) + ")");
    }

    STARTUPINFOEXW si = {};
    si.StartupInfo.cb = sizeof(STARTUPINFOEXW);
    si.StartupInfo.dwFlags = STARTF_USESTDHANDLES | STARTF_USESHOWWINDOW;
    si.StartupInfo.wShowWindow = SW_HIDE;
    si.StartupInfo.hStdInput = hIn;
    si.StartupInfo.hStdOutput = hOut;
    si.StartupInfo.hStdError = hOut;
    si.lpAttributeList = attrList;

    const DWORD baseFlags =
        CREATE_NO_WINDOW |
        CREATE_NEW_PROCESS_GROUP |
        CREATE_UNICODE_ENVIRONMENT |
        EXTENDED_STARTUPINFO_PRESENT;
    LPVOID envPtr = hasEnvBlock ? static_cast<LPVOID>(envBlock.data()) : nullptr;
    LPCWSTR cwdPtr = cwdW.empty() ? nullptr : cwdW.c_str();

    std::vector<wchar_t> cmdBuf1(cmdLine.begin(), cmdLine.end());
    cmdBuf1.push_back(L'\0');
    PROCESS_INFORMATION pi = {};
    BOOL created = CreateProcessW(
        exeW.c_str(),
        cmdBuf1.data(),
        nullptr,
        nullptr,
        TRUE,
        baseFlags | CREATE_BREAKAWAY_FROM_JOB,
        envPtr,
        cwdPtr,
        &si.StartupInfo,
        &pi);
    DWORD createErr = created ? 0 : GetLastError();

    if (!created && createErr == ERROR_ACCESS_DENIED) {
        std::vector<wchar_t> cmdBuf2(cmdLine.begin(), cmdLine.end());
        cmdBuf2.push_back(L'\0');
        pi = {};
        created = CreateProcessW(
            exeW.c_str(),
            cmdBuf2.data(),
            nullptr,
            nullptr,
            TRUE,
            baseFlags,
            envPtr,
            cwdPtr,
            &si.StartupInfo,
            &pi);
        createErr = created ? 0 : GetLastError();
    }

    DeleteProcThreadAttributeList(attrList);
    CloseHandle(hOut);
    CloseHandle(hIn);

    if (!created) {
        return MakeSpawnError(env, "CreateProcessW failed (win32 error " + std::to_string(createErr) + ")");
    }

    const DWORD pid = pi.dwProcessId;
    CloseHandle(pi.hThread);
    CloseHandle(pi.hProcess);

    napi_value out;
    napi_create_object(env, &out);
    napi_set_named_property(env, out, "ok", MakeBool(env, true));
    napi_set_named_property(env, out, "pid", MakeDouble(env, static_cast<double>(pid)));
    napi_set_named_property(env, out, "err", MakeString(env, ""));
    return out;
}

#ifdef GS_ENABLE_TEST_EXPORTS
napi_value GetActiveResourceCounts(napi_env env, napi_callback_info /*info*/) {
    size_t host_count = 0;
    {
        std::lock_guard<std::mutex> lock(g_mutex);
        host_count = g_hosts.size();
    }
    napi_value out;
    napi_create_object(env, &out);
    napi_set_named_property(env, out, "hosts", MakeInt32(env, static_cast<int32_t>(host_count)));
    return out;
}
#endif

napi_value Init(napi_env env, napi_value exports) {
    napi_add_env_cleanup_hook(env, CleanupEnvResources, static_cast<void*>(env));
    std::vector<napi_property_descriptor> descs = {
        {"attachSurface", nullptr, AttachSurface, nullptr, nullptr, nullptr, napi_default, nullptr},
        {"updateSurface", nullptr, UpdateSurface, nullptr, nullptr, nullptr, napi_default, nullptr},
        {"updateRect", nullptr, UpdateRect, nullptr, nullptr, nullptr, napi_default, nullptr},
        {"detachSurface", nullptr, DetachSurface, nullptr, nullptr, nullptr, napi_default, nullptr},
        {"spawnHiddenDetachedProcess", nullptr, SpawnHiddenDetachedProcess, nullptr, nullptr, nullptr, napi_default, nullptr},
        {"inspectProcess", nullptr, InspectProcess, nullptr, nullptr, nullptr, napi_default, nullptr},
    };
#ifdef GS_ENABLE_TEST_EXPORTS
    descs.push_back({"getActiveResourceCounts", nullptr, GetActiveResourceCounts, nullptr, nullptr, nullptr, napi_default, nullptr});
#endif
    napi_define_properties(env, exports, descs.size(), descs.data());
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
