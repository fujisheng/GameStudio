#if defined(_WIN32)

#ifndef WIN32_LEAN_AND_MEAN
#define WIN32_LEAN_AND_MEAN
#endif
#ifndef NOMINMAX
#define NOMINMAX
#endif

#include <windows.h>
#include <d3d11_1.h>
#include <dxgi1_2.h>
#include <wrl/client.h>

#include <algorithm>
#include <atomic>
#include <cstdint>
#include <cstdio>
#include <cstring>
#include <mutex>
#include <string>
#include <thread>
#include <utility>

namespace {

using Microsoft::WRL::ComPtr;

constexpr wchar_t kSurfaceWindowClassName[] = L"GameStudioUnitySurfaceHostWnd";
constexpr wchar_t kAllowedSharedPrefix[] = L"Local\\GameStudioUnitySurface_";
constexpr UINT kMsgEnsureSwapChain = WM_APP + 1;

void WriteErr(char* err_buf, int32_t err_buf_len, const char* msg) {
    if (!err_buf || err_buf_len <= 0 || !msg) return;
    std::snprintf(err_buf, static_cast<size_t>(err_buf_len), "%s", msg);
}

std::wstring Utf8ToWide(const char* utf8) {
    if (!utf8 || utf8[0] == '\0') return L"";
    const size_t len = std::strlen(utf8);
    if (len == 0 || len > 512) return L"";
    const int src_len = static_cast<int>(len);
    const int needed = MultiByteToWideChar(CP_UTF8, 0, utf8, src_len, nullptr, 0);
    if (needed <= 0) return L"";
    std::wstring out(static_cast<size_t>(needed), L'\0');
    const int written = MultiByteToWideChar(CP_UTF8, 0, utf8, src_len, out.data(), needed);
    if (written <= 0) return L"";
    out.resize(static_cast<size_t>(written));
    return out;
}

bool IsAllowedSharedName(const std::wstring& name) {
    constexpr size_t kPrefixLen = (sizeof(kAllowedSharedPrefix) / sizeof(wchar_t)) - 1;
    if (name.size() <= kPrefixLen) return false;
    if (name.compare(0, kPrefixLen, kAllowedSharedPrefix) != 0) return false;
    for (size_t i = kPrefixLen; i < name.size(); ++i) {
        const wchar_t c = name[i];
        const bool ok = (c >= L'a' && c <= L'z') || (c >= L'A' && c <= L'Z') ||
                        (c >= L'0' && c <= L'9') || c == L'_' || c == L'-';
        if (!ok) return false;
    }
    return true;
}

struct RenderResources {
    ComPtr<ID3D11Device> device;
    ComPtr<ID3D11Device1> device1;
    ComPtr<ID3D11DeviceContext> context;
    ComPtr<IDXGISwapChain1> swap_chain;
    ComPtr<ID3D11Texture2D> shared_tex;
    ComPtr<IDXGIKeyedMutex> keyed_mutex;
    D3D11_TEXTURE2D_DESC shared_desc = {};
    std::wstring opened_name;
    UINT swap_w = 0;
    UINT swap_h = 0;

    void ResetShared() {
        keyed_mutex.Reset();
        shared_tex.Reset();
        shared_desc = {};
        opened_name.clear();
    }

    void ResetAll() {
        ResetShared();
        swap_chain.Reset();
        swap_w = 0;
        swap_h = 0;
        context.Reset();
        device1.Reset();
        device.Reset();
    }

    bool EnsureDevice() {
        if (device && device1 && context) return true;
        ResetAll();

        constexpr D3D_FEATURE_LEVEL kLevels[] = {
            D3D_FEATURE_LEVEL_11_1,
            D3D_FEATURE_LEVEL_11_0,
            D3D_FEATURE_LEVEL_10_1,
        };
        const UINT flags = D3D11_CREATE_DEVICE_BGRA_SUPPORT;
        HRESULT hr = D3D11CreateDevice(
            nullptr,
            D3D_DRIVER_TYPE_HARDWARE,
            nullptr,
            flags,
            kLevels,
            static_cast<UINT>(sizeof(kLevels) / sizeof(kLevels[0])),
            D3D11_SDK_VERSION,
            &device,
            nullptr,
            &context
        );
        if (FAILED(hr) || !device || !context) {
            ResetAll();
            return false;
        }
        hr = device.As(&device1);
        if (FAILED(hr) || !device1) {
            ResetAll();
            return false;
        }
        return true;
    }

    // Must ONLY be called on the UI thread that owns `hwnd` to avoid DXGI cross-thread SendMessage deadlocks.
    bool EnsureSwapChainOnUi(HWND hwnd, UINT width, UINT height) {
        if (!device || !hwnd || width == 0 || height == 0) return false;
        if (swap_chain) {
            if (swap_w == width && swap_h == height) {
                return true;
            }
            const HRESULT resize_hr =
                swap_chain->ResizeBuffers(2, width, height, DXGI_FORMAT_B8G8R8A8_UNORM, 0);
            if (SUCCEEDED(resize_hr)) {
                swap_w = width;
                swap_h = height;
                return true;
            }
            swap_chain.Reset();
            swap_w = 0;
            swap_h = 0;
            if (resize_hr == DXGI_ERROR_DEVICE_REMOVED || resize_hr == DXGI_ERROR_DEVICE_RESET) {
                ResetAll();
                return false;
            }
        }

        ComPtr<IDXGIDevice> dxgi_device;
        HRESULT hr = device.As(&dxgi_device);
        if (FAILED(hr) || !dxgi_device) return false;

        ComPtr<IDXGIAdapter> adapter;
        hr = dxgi_device->GetParent(IID_PPV_ARGS(&adapter));
        if (FAILED(hr) || !adapter) return false;

        ComPtr<IDXGIFactory2> factory2;
        hr = adapter->GetParent(IID_PPV_ARGS(&factory2));
        if (FAILED(hr) || !factory2) return false;

        DXGI_SWAP_CHAIN_DESC1 desc = {};
        desc.Width = width;
        desc.Height = height;
        desc.Format = DXGI_FORMAT_B8G8R8A8_UNORM;
        desc.SampleDesc.Count = 1;
        desc.BufferUsage = DXGI_USAGE_RENDER_TARGET_OUTPUT;
        desc.BufferCount = 2;
        desc.Scaling = DXGI_SCALING_STRETCH;
        desc.SwapEffect = DXGI_SWAP_EFFECT_FLIP_DISCARD;
        desc.AlphaMode = DXGI_ALPHA_MODE_IGNORE;

        hr = factory2->CreateSwapChainForHwnd(device.Get(), hwnd, &desc, nullptr, nullptr, &swap_chain);
        if (FAILED(hr) || !swap_chain) {
            if (hr == DXGI_ERROR_DEVICE_REMOVED || hr == DXGI_ERROR_DEVICE_RESET) {
                ResetAll();
            }
            return false;
        }
        factory2->MakeWindowAssociation(hwnd, DXGI_MWA_NO_ALT_ENTER);
        swap_w = width;
        swap_h = height;
        return true;
    }
};

}  // namespace

struct GsWindowsSurfaceHost {
    HWND child_hwnd = nullptr;
    HANDLE stop_event = nullptr;
    HANDLE wake_event = nullptr;
    std::atomic<bool> stop_requested{false};
    std::atomic<bool> visible{false};
    std::atomic<bool> force_reopen{false};
    std::atomic<bool> device_reset_pending{false};
    std::atomic<bool> needs_swapchain_sync{false};
    std::atomic<bool> swapchain_post_inflight{false};
    std::atomic<bool> retry_post_swapchain{false};
    std::atomic<UINT> pending_swap_w{1};
    std::atomic<UINT> pending_swap_h{1};
    std::mutex name_mutex;
    std::wstring desired_shared_name;
    std::mutex res_mutex;
    RenderResources res;
    std::thread render_thread;
};

namespace {

void PostSwapChainSync(GsWindowsSurfaceHost* host, UINT width, UINT height) {
    if (!host || !host->child_hwnd || width == 0 || height == 0) return;
    host->pending_swap_w.store(width, std::memory_order_release);
    host->pending_swap_h.store(height, std::memory_order_release);
    host->needs_swapchain_sync.store(true, std::memory_order_release);
    if (!host->swapchain_post_inflight.exchange(true, std::memory_order_acq_rel)) {
        if (!PostMessageW(host->child_hwnd, kMsgEnsureSwapChain, 0, 0)) {
            host->swapchain_post_inflight.store(false, std::memory_order_release);
        }
    }
}

void ServicePendingSwapChainOnUi(GsWindowsSurfaceHost* host) {
    if (!host || host->stop_requested.load(std::memory_order_acquire) ||
        !host->child_hwnd || !IsWindow(host->child_hwnd)) {
        if (host) {
            host->swapchain_post_inflight.store(false, std::memory_order_release);
        }
        return;
    }

    // Never block the UI thread on res_mutex (RenderThreadMain may hold it inside Present).
    std::unique_lock<std::mutex> lock(host->res_mutex, std::try_to_lock);
    if (!lock.owns_lock()) {
        host->retry_post_swapchain.store(true, std::memory_order_release);
        host->swapchain_post_inflight.store(false, std::memory_order_release);
        return;
    }

    const bool do_sync = host->needs_swapchain_sync.exchange(false, std::memory_order_acq_rel);
    const bool do_reset = host->device_reset_pending.exchange(false, std::memory_order_acq_rel);
    if (do_sync || do_reset) {
        const UINT target_w = host->pending_swap_w.load(std::memory_order_acquire);
        const UINT target_h = host->pending_swap_h.load(std::memory_order_acquire);
        if (do_reset) {
            host->res.ResetAll();
        }
        if (host->res.EnsureDevice() && target_w > 0 && target_h > 0) {
            host->res.EnsureSwapChainOnUi(host->child_hwnd, target_w, target_h);
        }
        host->retry_post_swapchain.store(false, std::memory_order_release);
    }
    host->swapchain_post_inflight.store(false, std::memory_order_release);
    if (host->wake_event) {
        SetEvent(host->wake_event);
    }
}

LRESULT CALLBACK SurfaceWndProc(HWND hwnd, UINT msg, WPARAM wparam, LPARAM lparam) {
    switch (msg) {
        case WM_NCHITTEST:
            return HTTRANSPARENT;
        case WM_ERASEBKGND:
            return 1;
        case WM_MOUSEACTIVATE:
            return MA_NOACTIVATE;
        case kMsgEnsureSwapChain: {
            auto* host = reinterpret_cast<GsWindowsSurfaceHost*>(GetWindowLongPtrW(hwnd, GWLP_USERDATA));
            ServicePendingSwapChainOnUi(host);
            return 0;
        }
        default:
            return DefWindowProcW(hwnd, msg, wparam, lparam);
    }
}

bool EnsureWindowClassRegistered() {
    WNDCLASSEXW wc = {};
    wc.cbSize = sizeof(wc);
    wc.lpfnWndProc = &SurfaceWndProc;
    wc.hInstance = GetModuleHandleW(nullptr);
    wc.lpszClassName = kSurfaceWindowClassName;
    const ATOM atom = RegisterClassExW(&wc);
    return atom != 0 || GetLastError() == ERROR_CLASS_ALREADY_EXISTS;
}

void WaitInterruptible(GsWindowsSurfaceHost* host, DWORD timeout_ms) {
    HANDLE handles[2] = {host->stop_event, host->wake_event};
    WaitForMultipleObjects(2, handles, FALSE, timeout_ms);
}

void ApplyChildWindowRect(HWND hwnd, int32_t x, int32_t y, int32_t width, int32_t height, bool visible) {
    const int safe_w = std::max<int32_t>(1, width);
    const int safe_h = std::max<int32_t>(1, height);
    const UINT flags = SWP_NOACTIVATE | SWP_NOOWNERZORDER | (visible ? SWP_SHOWWINDOW : SWP_HIDEWINDOW);
    SetWindowPos(hwnd, HWND_TOP, x, y, safe_w, safe_h, flags);
}

void FlushRetrySwapChainPost(GsWindowsSurfaceHost* host) {
    if (host->retry_post_swapchain.exchange(false, std::memory_order_acq_rel)) {
        const UINT w = host->pending_swap_w.load(std::memory_order_acquire);
        const UINT h = host->pending_swap_h.load(std::memory_order_acquire);
        PostSwapChainSync(host, w, h);
    }
}

void RenderThreadMain(GsWindowsSurfaceHost* host) {
    while (!host->stop_requested.load(std::memory_order_acquire)) {
        if (!host->child_hwnd || !IsWindow(host->child_hwnd)) {
            break;
        }

        FlushRetrySwapChainPost(host);

        std::wstring target_name;
        {
            std::lock_guard<std::mutex> lock(host->name_mutex);
            target_name = host->desired_shared_name;
        }

        if (!host->visible.load(std::memory_order_acquire) || target_name.empty()) {
            WaitInterruptible(host, 50);
            continue;
        }

        DWORD sleep_ms = 0;
        bool need_swap_sync = false;
        UINT sync_w = 0;
        UINT sync_h = 0;

        {
            std::lock_guard<std::mutex> lock(host->res_mutex);
            RenderResources& res = host->res;

            if (host->device_reset_pending.load(std::memory_order_acquire) ||
                !res.device || !res.device1 || !res.context || !res.swap_chain) {
                need_swap_sync = true;
                sync_w = host->pending_swap_w.load(std::memory_order_acquire);
                sync_h = host->pending_swap_h.load(std::memory_order_acquire);
                sleep_ms = 16;
            } else {
                const bool force_reopen = host->force_reopen.exchange(false, std::memory_order_acq_rel);
                if (force_reopen || res.opened_name != target_name || !res.shared_tex) {
                    res.ResetShared();
                    const HRESULT open_hr = res.device1->OpenSharedResourceByName(
                        target_name.c_str(),
                        DXGI_SHARED_RESOURCE_READ,
                        IID_PPV_ARGS(&res.shared_tex)
                    );
                    if (FAILED(open_hr) || !res.shared_tex) {
                        if (open_hr == DXGI_ERROR_DEVICE_REMOVED || open_hr == DXGI_ERROR_DEVICE_RESET) {
                            res.ResetShared();
                            host->device_reset_pending.store(true, std::memory_order_release);
                            need_swap_sync = true;
                            sync_w = host->pending_swap_w.load(std::memory_order_acquire);
                            sync_h = host->pending_swap_h.load(std::memory_order_acquire);
                        }
                        sleep_ms = 100;
                    } else {
                        res.opened_name = target_name;
                        res.shared_tex.As(&res.keyed_mutex);
                        res.shared_tex->GetDesc(&res.shared_desc);
                    }
                }

                if (sleep_ms == 0) {
                    if (res.shared_desc.Format != DXGI_FORMAT_B8G8R8A8_UNORM ||
                        res.shared_desc.SampleDesc.Count != 1 ||
                        res.shared_desc.Width == 0 || res.shared_desc.Height == 0) {
                        res.ResetShared();
                        sleep_ms = 100;
                    } else if (res.swap_w != res.shared_desc.Width || res.swap_h != res.shared_desc.Height) {
                        need_swap_sync = true;
                        sync_w = res.shared_desc.Width;
                        sync_h = res.shared_desc.Height;
                        sleep_ms = 16;
                    } else {
                        ComPtr<ID3D11Texture2D> back_buffer;
                        const HRESULT buf_hr = res.swap_chain->GetBuffer(0, IID_PPV_ARGS(&back_buffer));
                        if (FAILED(buf_hr) || !back_buffer) {
                            if (buf_hr == DXGI_ERROR_DEVICE_REMOVED || buf_hr == DXGI_ERROR_DEVICE_RESET) {
                                res.ResetShared();
                                host->device_reset_pending.store(true, std::memory_order_release);
                                need_swap_sync = true;
                                sync_w = host->pending_swap_w.load(std::memory_order_acquire);
                                sync_h = host->pending_swap_h.load(std::memory_order_acquire);
                            }
                            sleep_ms = 33;
                        } else {
                            bool acquired = false;
                            if (res.keyed_mutex) {
                                const HRESULT sync_hr = res.keyed_mutex->AcquireSync(0, 16);
                                if (sync_hr != S_OK) {
                                    if (sync_hr == WAIT_ABANDONED) {
                                        res.ResetShared();
                                    }
                                    sleep_ms = 8;
                                } else {
                                    acquired = true;
                                }
                            }

                            if (sleep_ms == 0) {
                                if (res.shared_desc.MipLevels == 1 && res.shared_desc.ArraySize == 1) {
                                    res.context->CopyResource(back_buffer.Get(), res.shared_tex.Get());
                                } else {
                                    res.context->CopySubresourceRegion(
                                        back_buffer.Get(), 0, 0, 0, 0, res.shared_tex.Get(), 0, nullptr);
                                }
                                if (acquired) {
                                    res.keyed_mutex->ReleaseSync(0);
                                }
                                back_buffer.Reset();

                                const HRESULT present_hr = res.swap_chain->Present(1, 0);
                                if (present_hr == DXGI_STATUS_OCCLUDED) {
                                    sleep_ms = 16;
                                } else if (present_hr == DXGI_ERROR_DEVICE_REMOVED ||
                                           present_hr == DXGI_ERROR_DEVICE_RESET) {
                                    res.ResetShared();
                                    host->device_reset_pending.store(true, std::memory_order_release);
                                    need_swap_sync = true;
                                    sync_w = host->pending_swap_w.load(std::memory_order_acquire);
                                    sync_h = host->pending_swap_h.load(std::memory_order_acquire);
                                    sleep_ms = 100;
                                } else if (FAILED(present_hr)) {
                                    sleep_ms = 16;
                                }
                            }
                        }
                    }
                }
            }
        }

        if (need_swap_sync) {
            PostSwapChainSync(host, sync_w, sync_h);
        } else {
            FlushRetrySwapChainPost(host);
        }
        if (sleep_ms > 0) {
            WaitInterruptible(host, sleep_ms);
        }
    }
}

}  // namespace

extern "C" {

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
) {
    HWND parent_hwnd = static_cast<HWND>(parent_hwnd_ptr);
    if (!parent_hwnd || !IsWindow(parent_hwnd)) {
        WriteErr(err_buf, err_buf_len, "invalid parent HWND");
        return nullptr;
    }

    std::wstring shared_name = Utf8ToWide(shared_name_utf8);
    if (!IsAllowedSharedName(shared_name)) {
        WriteErr(err_buf, err_buf_len, "invalid DXGI shared surface name");
        return nullptr;
    }

    if (!EnsureWindowClassRegistered()) {
        WriteErr(err_buf, err_buf_len, "RegisterClassExW failed for surface host");
        return nullptr;
    }

    const int safe_w = std::max<int32_t>(1, width);
    const int safe_h = std::max<int32_t>(1, height);
    HWND child_hwnd = CreateWindowExW(
        WS_EX_TRANSPARENT | WS_EX_NOACTIVATE,
        kSurfaceWindowClassName,
        L"",
        WS_CHILD | WS_CLIPSIBLINGS,
        x,
        y,
        safe_w,
        safe_h,
        parent_hwnd,
        nullptr,
        GetModuleHandleW(nullptr),
        nullptr
    );
    if (!child_hwnd) {
        WriteErr(err_buf, err_buf_len, "CreateWindowExW failed for surface host");
        return nullptr;
    }

    HANDLE stop_event = CreateEventW(nullptr, TRUE, FALSE, nullptr);
    HANDLE wake_event = CreateEventW(nullptr, FALSE, FALSE, nullptr);
    if (!stop_event || !wake_event) {
        if (stop_event) CloseHandle(stop_event);
        if (wake_event) CloseHandle(wake_event);
        DestroyWindow(child_hwnd);
        WriteErr(err_buf, err_buf_len, "CreateEventW failed for surface host");
        return nullptr;
    }

    const bool should_show = visible != 0 && width > 0 && height > 0;
    auto* host = new GsWindowsSurfaceHost();
    host->child_hwnd = child_hwnd;
    host->stop_event = stop_event;
    host->wake_event = wake_event;
    host->desired_shared_name = std::move(shared_name);
    host->visible.store(should_show, std::memory_order_release);

    UINT init_swap_w = static_cast<UINT>(safe_w);
    UINT init_swap_h = static_cast<UINT>(safe_h);
    if (host->res.EnsureDevice()) {
        if (SUCCEEDED(host->res.device1->OpenSharedResourceByName(
                host->desired_shared_name.c_str(),
                DXGI_SHARED_RESOURCE_READ,
                IID_PPV_ARGS(&host->res.shared_tex))) &&
            host->res.shared_tex) {
            host->res.opened_name = host->desired_shared_name;
            host->res.shared_tex.As(&host->res.keyed_mutex);
            host->res.shared_tex->GetDesc(&host->res.shared_desc);
            if (host->res.shared_desc.Format == DXGI_FORMAT_B8G8R8A8_UNORM &&
                host->res.shared_desc.SampleDesc.Count == 1 &&
                host->res.shared_desc.Width > 0 && host->res.shared_desc.Height > 0) {
                init_swap_w = host->res.shared_desc.Width;
                init_swap_h = host->res.shared_desc.Height;
            } else {
                host->res.ResetShared();
            }
        }
        host->res.EnsureSwapChainOnUi(child_hwnd, init_swap_w, init_swap_h);
    }
    host->pending_swap_w.store(init_swap_w, std::memory_order_release);
    host->pending_swap_h.store(init_swap_h, std::memory_order_release);

    SetWindowLongPtrW(child_hwnd, GWLP_USERDATA, reinterpret_cast<LONG_PTR>(host));
    ApplyChildWindowRect(child_hwnd, x, y, width, height, should_show);
    host->render_thread = std::thread(&RenderThreadMain, host);
    return host;
}

int32_t gs_windows_surface_update(
    GsWindowsSurfaceHost* host,
    const char* shared_name_utf8,
    int32_t x,
    int32_t y,
    int32_t width,
    int32_t height,
    int32_t visible
) {
    if (!host || !host->child_hwnd || !IsWindow(host->child_hwnd)) return -1;
    std::wstring shared_name = Utf8ToWide(shared_name_utf8);
    if (!IsAllowedSharedName(shared_name)) return -2;

    {
        std::lock_guard<std::mutex> lock(host->name_mutex);
        host->desired_shared_name = std::move(shared_name);
    }
    host->force_reopen.store(true, std::memory_order_release);
    const bool should_show = visible != 0 && width > 0 && height > 0;
    host->visible.store(should_show, std::memory_order_release);
    ApplyChildWindowRect(host->child_hwnd, x, y, width, height, should_show);
    ServicePendingSwapChainOnUi(host);
    if (host->wake_event) SetEvent(host->wake_event);
    return 0;
}

int32_t gs_windows_surface_update_rect(
    GsWindowsSurfaceHost* host,
    int32_t x,
    int32_t y,
    int32_t width,
    int32_t height,
    int32_t visible
) {
    if (!host || !host->child_hwnd || !IsWindow(host->child_hwnd)) return -1;
    const bool should_show = visible != 0 && width > 0 && height > 0;
    host->visible.store(should_show, std::memory_order_release);
    ApplyChildWindowRect(host->child_hwnd, x, y, width, height, should_show);
    ServicePendingSwapChainOnUi(host);
    if (host->wake_event) SetEvent(host->wake_event);
    return 0;
}

void gs_windows_surface_detach(GsWindowsSurfaceHost* host) {
    if (!host) return;
    host->stop_requested.store(true, std::memory_order_release);
    if (host->stop_event) SetEvent(host->stop_event);
    if (host->wake_event) SetEvent(host->wake_event);

    if (host->render_thread.joinable()) {
        HANDLE thread_handle = static_cast<HANDLE>(host->render_thread.native_handle());
        while (thread_handle != nullptr) {
            // Drain incoming cross-thread SendMessage calls before waiting (never dispatch queued WM_CLOSE).
            MSG msg = {};
            PeekMessageW(&msg, nullptr, 0, 0, PM_NOREMOVE | PM_QS_SENDMESSAGE);
            const DWORD wait_rc = MsgWaitForMultipleObjectsEx(
                1, &thread_handle, 50, QS_SENDMESSAGE, MWMO_INPUTAVAILABLE);
            if (wait_rc == WAIT_OBJECT_0 || wait_rc == WAIT_FAILED) {
                break;
            }
            if (wait_rc == WAIT_OBJECT_0 + 1) {
                PeekMessageW(&msg, nullptr, 0, 0, PM_NOREMOVE | PM_QS_SENDMESSAGE);
            }
        }
        host->render_thread.join();
    }

    if (host->child_hwnd && IsWindow(host->child_hwnd)) {
        SetWindowLongPtrW(host->child_hwnd, GWLP_USERDATA, 0);
    }
    // Release swap chain and D3D11 resources strictly on the UI thread after render_thread exits.
    host->res.ResetAll();

    if (host->child_hwnd && IsWindow(host->child_hwnd)) {
        DestroyWindow(host->child_hwnd);
        host->child_hwnd = nullptr;
    }
    if (host->stop_event) {
        CloseHandle(host->stop_event);
        host->stop_event = nullptr;
    }
    if (host->wake_event) {
        CloseHandle(host->wake_event);
        host->wake_event = nullptr;
    }
    delete host;
}

}  // extern "C"

#endif  // defined(_WIN32)
