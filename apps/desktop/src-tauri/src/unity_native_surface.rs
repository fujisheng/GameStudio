use serde::{Deserialize, Serialize};
#[cfg(any(target_os = "macos", target_os = "windows"))]
use std::sync::OnceLock;
#[cfg(any(target_os = "macos", target_os = "windows"))]
use std::thread::ThreadId;
use std::sync::Mutex;
use tauri::{AppHandle, Manager};

#[cfg(any(target_os = "macos", target_os = "windows"))]
use raw_window_handle::{HasWindowHandle, RawWindowHandle};
#[cfg(any(target_os = "macos", target_os = "windows"))]
use std::ffi::c_void;

pub const WINDOWS_SHARED_NAME_PREFIX: &str = "Local\\GameStudioUnitySurface_";

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct NativeSurfaceCapabilities {
    pub supported: bool,
    pub platform: String,
    pub backend: String,
}

#[derive(Debug, Clone, Copy, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct NativeSurfaceOverlay {
    pub corner_radius: f64,
    pub cutout_kind: i32,
    pub cutout_x: f64,
    pub cutout_y: f64,
    pub cutout_w: f64,
    pub cutout_h: f64,
    pub cutout_radius: f64,
    pub show_safe_area: bool,
    pub safe_top: f64,
    pub safe_bottom: f64,
    pub safe_left: f64,
    pub safe_right: f64,
}

#[derive(Debug, Clone, Copy, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct NativeSurfaceRect {
    pub x: f64,
    pub y: f64,
    pub width: f64,
    pub height: f64,
    pub dpr: f64,
    pub visible: bool,
    #[serde(default)]
    pub overlay: Option<NativeSurfaceOverlay>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct UnityNativeSurfaceInfo {
    pub kind: String,
    pub surface_id: Option<u32>,
    #[serde(default)]
    pub secondary_surface_id: Option<u32>,
    #[serde(default)]
    pub active_slot: Option<u8>,
    pub shared_name: Option<String>,
    pub width: u32,
    pub height: u32,
    pub pixel_format: String,
    pub flipped_y: bool,
    pub generation: u64,
    pub pid: u32,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct AttachNativeSurfaceParams {
    pub surface: UnityNativeSurfaceInfo,
    pub rect: NativeSurfaceRect,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct NativeSurfaceAttachResult {
    pub ok: bool,
    pub backend: String,
    pub generation: u64,
    pub hot_updated: bool,
    pub message: Option<String>,
}

#[cfg_attr(not(test), allow(dead_code))]
#[derive(Debug, Clone, Copy, PartialEq)]
pub struct MacosFrame {
    pub x: f64,
    pub y: f64,
    pub width: f64,
    pub height: f64,
}

#[cfg_attr(not(any(test, target_os = "windows")), allow(dead_code))]
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct WindowsPhysicalRect {
    pub x: i32,
    pub y: i32,
    pub width: i32,
    pub height: i32,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum NativeSurfacePhase {
    Idle,
    Attached,
    Hidden,
    Detached,
}

#[derive(Debug)]
pub struct NativeSurfaceState {
    phase: NativeSurfacePhase,
}

impl Default for NativeSurfaceState {
    fn default() -> Self {
        Self::new()
    }
}

impl NativeSurfaceState {
    pub fn new() -> Self {
        Self {
            phase: NativeSurfacePhase::Idle,
        }
    }

    #[cfg_attr(not(test), allow(dead_code))]
    pub fn phase(&self) -> NativeSurfacePhase {
        self.phase
    }

    pub fn apply_attach(
        &mut self,
        surface: UnityNativeSurfaceInfo,
        rect: NativeSurfaceRect,
        expected_kind: &str,
    ) -> Result<bool, String> {
        validate_surface_info(&surface, expected_kind)?;
        validate_rect(&rect)?;
        let hot_updated = matches!(
            self.phase,
            NativeSurfacePhase::Attached | NativeSurfacePhase::Hidden
        );
        self.phase = if rect_should_show(&rect) {
            NativeSurfacePhase::Attached
        } else {
            NativeSurfacePhase::Hidden
        };
        Ok(hot_updated)
    }

    pub fn apply_update_rect(&mut self, rect: NativeSurfaceRect) -> Result<bool, String> {
        validate_rect(&rect)?;
        if !matches!(
            self.phase,
            NativeSurfacePhase::Attached | NativeSurfacePhase::Hidden
        ) {
            return Ok(false);
        }
        self.phase = if rect_should_show(&rect) {
            NativeSurfacePhase::Attached
        } else {
            NativeSurfacePhase::Hidden
        };
        Ok(true)
    }

    pub fn apply_detach(&mut self) -> bool {
        if !matches!(
            self.phase,
            NativeSurfacePhase::Attached | NativeSurfacePhase::Hidden
        ) {
            return false;
        }
        self.phase = NativeSurfacePhase::Detached;
        true
    }
}

#[cfg_attr(not(any(test, target_os = "windows")), allow(dead_code))]
fn sanitize_finite(value: f64) -> f64 {
    if value.is_finite() {
        value
    } else {
        0.0
    }
}

fn rect_should_show(rect: &NativeSurfaceRect) -> bool {
    rect.visible && rect.width.is_finite() && rect.height.is_finite() && rect.width > 0.0 && rect.height > 0.0
}

fn validate_rect(rect: &NativeSurfaceRect) -> Result<(), String> {
    if !rect.x.is_finite()
        || !rect.y.is_finite()
        || !rect.width.is_finite()
        || !rect.height.is_finite()
    {
        return Err("native surface rect contains non-finite coordinates".to_string());
    }
    if !rect.dpr.is_finite() {
        return Err("native surface rect dpr must be finite".to_string());
    }
    Ok(())
}

#[cfg_attr(not(test), allow(dead_code))]
pub fn compute_macos_flipped_frame(content_h: f64, rect: NativeSurfaceRect) -> MacosFrame {
    let safe_content_h = sanitize_finite(content_h).max(0.0);
    let x = sanitize_finite(rect.x);
    let y_top = sanitize_finite(rect.y);
    let width = sanitize_finite(rect.width).max(0.0);
    let height = sanitize_finite(rect.height).max(0.0);
    let y = safe_content_h - y_top - height;
    MacosFrame {
        x,
        y,
        width,
        height,
    }
}

#[cfg_attr(not(any(test, target_os = "windows")), allow(dead_code))]
pub fn compute_windows_physical_rect(rect: NativeSurfaceRect) -> WindowsPhysicalRect {
    let dpr = if rect.dpr.is_finite() && rect.dpr > 0.0 {
        rect.dpr
    } else {
        1.0
    };
    let x = (sanitize_finite(rect.x) * dpr)
        .round()
        .clamp(-65_536.0, 65_536.0) as i32;
    let y = (sanitize_finite(rect.y) * dpr)
        .round()
        .clamp(-65_536.0, 65_536.0) as i32;
    let width = (sanitize_finite(rect.width) * dpr)
        .round()
        .clamp(1.0, 16_384.0) as i32;
    let height = (sanitize_finite(rect.height) * dpr)
        .round()
        .clamp(1.0, 16_384.0) as i32;
    WindowsPhysicalRect {
        x,
        y,
        width,
        height,
    }
}

pub fn resolve_active_iosurface_id(info: &UnityNativeSurfaceInfo) -> Option<u32> {
    if info.active_slot == Some(1) {
        info.secondary_surface_id
            .filter(|&id| id > 0)
            .or_else(|| info.surface_id.filter(|&id| id > 0))
    } else {
        info.surface_id.filter(|&id| id > 0)
    }
}

pub fn resolve_macos_iosurface_slots(info: &UnityNativeSurfaceInfo) -> Option<(u32, u32, i32)> {
    let primary_id = info
        .surface_id
        .filter(|&id| id > 0)
        .or_else(|| resolve_active_iosurface_id(info))?;
    let secondary_id = info
        .secondary_surface_id
        .filter(|&id| id > 0 && id != primary_id)
        .unwrap_or(0);
    let active_slot = if info.active_slot == Some(1) && secondary_id > 0 {
        1
    } else {
        0
    };
    Some((primary_id, secondary_id, active_slot))
}

pub fn is_valid_windows_shared_name(name: &str) -> bool {
    if name.contains('\0') {
        return false;
    }
    let Some(suffix) = name.strip_prefix(WINDOWS_SHARED_NAME_PREFIX) else {
        return false;
    };
    !suffix.is_empty()
        && suffix
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || b == b'_' || b == b'-')
}

pub fn validate_surface_info(
    info: &UnityNativeSurfaceInfo,
    expected_kind: &str,
) -> Result<(), String> {
    if info.kind != expected_kind {
        return Err(format!(
            "surface kind mismatch: expected {expected_kind}, got {}",
            info.kind
        ));
    }
    if info.width == 0 || info.height == 0 {
        return Err("native surface dimensions must be > 0".to_string());
    }
    if info.pixel_format != "bgra8" && info.pixel_format != "rgba8" {
        return Err(format!("unsupported pixel format: {}", info.pixel_format));
    }
    if let Some(slot) = info.active_slot {
        if slot > 1 {
            return Err(format!("invalid double-buffer activeSlot: {slot}"));
        }
    }
    match expected_kind {
        "macos_iosurface" => {
            if resolve_active_iosurface_id(info).is_none() {
                return Err("macOS IOSurface ID must be non-zero".to_string());
            }
        }
        "windows_dxgi_named" => {
            let shared_name = info
                .shared_name
                .as_deref()
                .ok_or_else(|| "Windows DXGI sharedName is required".to_string())?;
            if !is_valid_windows_shared_name(shared_name) {
                return Err(format!("invalid Windows DXGI sharedName: {shared_name}"));
            }
        }
        other => {
            return Err(format!("unsupported native surface kind: {other}"));
        }
    }
    Ok(())
}

pub fn platform_capabilities() -> NativeSurfaceCapabilities {
    #[cfg(target_os = "macos")]
    {
        NativeSurfaceCapabilities {
            supported: true,
            platform: "macos".to_string(),
            backend: "iosurface".to_string(),
        }
    }
    #[cfg(target_os = "windows")]
    {
        NativeSurfaceCapabilities {
            supported: true,
            platform: "windows".to_string(),
            backend: "dxgi_named".to_string(),
        }
    }
    #[cfg(not(any(target_os = "macos", target_os = "windows")))]
    {
        NativeSurfaceCapabilities {
            supported: false,
            platform: "other".to_string(),
            backend: "none".to_string(),
        }
    }
}

#[cfg(target_os = "macos")]
const EXPECTED_SURFACE_KIND: Option<&str> = Some("macos_iosurface");
#[cfg(target_os = "windows")]
const EXPECTED_SURFACE_KIND: Option<&str> = Some("windows_dxgi_named");
#[cfg(not(any(target_os = "macos", target_os = "windows")))]
const EXPECTED_SURFACE_KIND: Option<&str> = None;

#[cfg(any(target_os = "macos", target_os = "windows"))]
static MAIN_THREAD_ID: OnceLock<ThreadId> = OnceLock::new();

pub fn record_main_thread() {
    #[cfg(any(target_os = "macos", target_os = "windows"))]
    {
        let _ = MAIN_THREAD_ID.set(std::thread::current().id());
    }
}

#[cfg(any(target_os = "macos", target_os = "windows"))]
fn run_on_main_thread_sync<T, F>(app: &AppHandle, f: F) -> Result<T, String>
where
    T: Send + 'static,
    F: FnOnce() -> T + Send + 'static,
{
    if MAIN_THREAD_ID.get() == Some(&std::thread::current().id()) {
        return Ok(f());
    }
    let (tx, rx) = std::sync::mpsc::sync_channel::<T>(1);
    app.run_on_main_thread(move || {
        let _ = tx.send(f());
    })
    .map_err(|e| format!("failed to dispatch native surface call to main thread: {e}"))?;
    rx.recv()
        .map_err(|e| format!("native surface main-thread call dropped: {e}"))
}

#[cfg(target_os = "macos")]
mod ffi {
    use std::ffi::{c_char, c_void};

    #[repr(C)]
    pub struct GsMacosSurfaceHost {
        _private: [u8; 0],
    }

    #[repr(C)]
    pub struct GsMacosSurfaceOverlay {
        pub corner_radius: f64,
        pub cutout_kind: i32,
        pub cutout_x: f64,
        pub cutout_y: f64,
        pub cutout_w: f64,
        pub cutout_h: f64,
        pub cutout_radius: f64,
        pub show_safe_area: i32,
        pub safe_top: f64,
        pub safe_bottom: f64,
        pub safe_left: f64,
        pub safe_right: f64,
    }

    extern "C" {
        pub fn gs_macos_surface_attach(
            ns_view_ptr: *mut c_void,
            primary_surface_id: u32,
            secondary_surface_id: u32,
            active_slot: i32,
            flipped_y: i32,
            x: f64,
            y: f64,
            width: f64,
            height: f64,
            dpr: f64,
            visible: i32,
            err_buf: *mut c_char,
            err_buf_len: i32,
        ) -> *mut GsMacosSurfaceHost;

        pub fn gs_macos_surface_update(
            host: *mut GsMacosSurfaceHost,
            primary_surface_id: u32,
            secondary_surface_id: u32,
            active_slot: i32,
            flipped_y: i32,
            x: f64,
            y: f64,
            width: f64,
            height: f64,
            dpr: f64,
            visible: i32,
        ) -> i32;

        pub fn gs_macos_surface_update_rect(
            host: *mut GsMacosSurfaceHost,
            x: f64,
            y: f64,
            width: f64,
            height: f64,
            dpr: f64,
            visible: i32,
        ) -> i32;

        pub fn gs_macos_surface_set_overlay(
            host: *mut GsMacosSurfaceHost,
            overlay: *const GsMacosSurfaceOverlay,
        ) -> i32;

        pub fn gs_macos_surface_detach(host: *mut GsMacosSurfaceHost);

        #[cfg(test)]
        pub fn gs_macos_surface_self_test_no_blank_wipe(
            err_buf: *mut c_char,
            err_buf_len: i32,
        ) -> i32;

        #[cfg(test)]
        pub fn gs_macos_surface_self_test_aspect_gravity(
            err_buf: *mut c_char,
            err_buf_len: i32,
        ) -> i32;

        #[cfg(test)]
        pub fn gs_macos_surface_self_test_device_overlay(
            err_buf: *mut c_char,
            err_buf_len: i32,
        ) -> i32;
    }
}

#[cfg(target_os = "windows")]
mod ffi {
    use std::ffi::{c_char, c_void};

    #[repr(C)]
    pub struct GsWindowsSurfaceHost {
        _private: [u8; 0],
    }

    extern "C" {
        pub fn gs_windows_surface_attach(
            parent_hwnd_ptr: *mut c_void,
            shared_name_utf8: *const c_char,
            x: i32,
            y: i32,
            width: i32,
            height: i32,
            visible: i32,
            err_buf: *mut c_char,
            err_buf_len: i32,
        ) -> *mut GsWindowsSurfaceHost;

        pub fn gs_windows_surface_update(
            host: *mut GsWindowsSurfaceHost,
            shared_name_utf8: *const c_char,
            x: i32,
            y: i32,
            width: i32,
            height: i32,
            visible: i32,
        ) -> i32;

        pub fn gs_windows_surface_update_rect(
            host: *mut GsWindowsSurfaceHost,
            x: i32,
            y: i32,
            width: i32,
            height: i32,
            visible: i32,
        ) -> i32;

        pub fn gs_windows_surface_detach(host: *mut GsWindowsSurfaceHost);
    }
}

#[cfg(target_os = "macos")]
struct NativeHostHandle(*mut ffi::GsMacosSurfaceHost);

#[cfg(target_os = "windows")]
struct NativeHostHandle(*mut ffi::GsWindowsSurfaceHost);

#[cfg(not(any(target_os = "macos", target_os = "windows")))]
struct NativeHostHandle;

#[cfg(any(target_os = "macos", target_os = "windows"))]
unsafe impl Send for NativeHostHandle {}

struct NativeSurfaceInner {
    state: NativeSurfaceState,
    handle: Option<NativeHostHandle>,
}

pub struct NativeSurfaceManager {
    inner: Mutex<NativeSurfaceInner>,
}

impl Default for NativeSurfaceManager {
    fn default() -> Self {
        Self::new()
    }
}

impl NativeSurfaceManager {
    pub fn new() -> Self {
        Self {
            inner: Mutex::new(NativeSurfaceInner {
                state: NativeSurfaceState::new(),
                handle: None,
            }),
        }
    }
}

#[cfg(any(target_os = "macos", target_os = "windows"))]
fn read_c_err_buf(buf: &[std::ffi::c_char]) -> String {
    let nul = buf.iter().position(|&b| b == 0).unwrap_or(buf.len());
    let bytes: Vec<u8> = buf[..nul].iter().map(|&b| b as u8).collect();
    String::from_utf8_lossy(&bytes).trim().to_string()
}

#[cfg(target_os = "macos")]
fn macos_ns_view_ptr(app: &AppHandle) -> Result<*mut c_void, String> {
    let win = app
        .get_webview_window("main")
        .ok_or_else(|| "main window not found".to_string())?;
    let wh = win
        .window_handle()
        .map_err(|e| format!("failed to get window handle: {e}"))?;
    match wh.as_raw() {
        RawWindowHandle::AppKit(h) => Ok(h.ns_view.as_ptr()),
        _ => Err("expected AppKit NSView window handle on macOS".to_string()),
    }
}

#[cfg(target_os = "windows")]
fn windows_hwnd_ptr(app: &AppHandle) -> Result<*mut c_void, String> {
    let win = app
        .get_webview_window("main")
        .ok_or_else(|| "main window not found".to_string())?;
    let wh = win
        .window_handle()
        .map_err(|e| format!("failed to get window handle: {e}"))?;
    match wh.as_raw() {
        RawWindowHandle::Win32(h) => Ok(h.hwnd.get() as *mut c_void),
        _ => Err("expected Win32 HWND window handle on Windows".to_string()),
    }
}

#[cfg(target_os = "macos")]
fn to_ffi_overlay(overlay: Option<NativeSurfaceOverlay>) -> Option<ffi::GsMacosSurfaceOverlay> {
    overlay.map(|ov| ffi::GsMacosSurfaceOverlay {
        corner_radius: ov.corner_radius,
        cutout_kind: ov.cutout_kind,
        cutout_x: ov.cutout_x,
        cutout_y: ov.cutout_y,
        cutout_w: ov.cutout_w,
        cutout_h: ov.cutout_h,
        cutout_radius: ov.cutout_radius,
        show_safe_area: if ov.show_safe_area { 1 } else { 0 },
        safe_top: ov.safe_top,
        safe_bottom: ov.safe_bottom,
        safe_left: ov.safe_left,
        safe_right: ov.safe_right,
    })
}

#[cfg(target_os = "macos")]
fn apply_macos_overlay(handle: *mut ffi::GsMacosSurfaceHost, overlay: Option<NativeSurfaceOverlay>) {
    let ffi_ov = to_ffi_overlay(overlay);
    let ptr = ffi_ov
        .as_ref()
        .map(|o| o as *const ffi::GsMacosSurfaceOverlay)
        .unwrap_or(std::ptr::null());
    unsafe {
        let _ = ffi::gs_macos_surface_set_overlay(handle, ptr);
    }
}

#[cfg(target_os = "macos")]
fn attach_platform(
    app: &AppHandle,
    params: AttachNativeSurfaceParams,
) -> Result<NativeSurfaceAttachResult, String> {
    let app_for_main = app.clone();
    run_on_main_thread_sync(app, move || {
        let manager = app_for_main.state::<NativeSurfaceManager>();
        let (primary_surface_id, secondary_surface_id, active_slot) =
            resolve_macos_iosurface_slots(&params.surface)
                .ok_or_else(|| "macOS IOSurface ID must be non-zero".to_string())?;
        let flipped_y = if params.surface.flipped_y { 1 } else { 0 };
        let rect = params.rect;
        let visible = if rect_should_show(&rect) { 1 } else { 0 };
        let generation = params.surface.generation;

        let mut guard = manager
            .inner
            .lock()
            .map_err(|_| "native surface state lock poisoned".to_string())?;

        if let Some(ref handle) = guard.handle {
            let rc = unsafe {
                ffi::gs_macos_surface_update(
                    handle.0,
                    primary_surface_id,
                    secondary_surface_id,
                    active_slot,
                    flipped_y,
                    rect.x,
                    rect.y,
                    rect.width,
                    rect.height,
                    rect.dpr,
                    visible,
                )
            };
            if rc == 0 {
                apply_macos_overlay(handle.0, rect.overlay);
                let hot_updated = guard
                    .state
                    .apply_attach(params.surface, rect, "macos_iosurface")?;
                return Ok(NativeSurfaceAttachResult {
                    ok: true,
                    backend: "iosurface".to_string(),
                    generation,
                    hot_updated,
                    message: None,
                });
            }
            return Err(format!("macOS IOSurface hot-update failed (code {rc})"));
        }

        let ns_view_ptr = macos_ns_view_ptr(&app_for_main)?;
        let mut err_buf = [0 as std::ffi::c_char; 256];
        let host_ptr = unsafe {
            ffi::gs_macos_surface_attach(
                ns_view_ptr,
                primary_surface_id,
                secondary_surface_id,
                active_slot,
                flipped_y,
                rect.x,
                rect.y,
                rect.width,
                rect.height,
                rect.dpr,
                visible,
                err_buf.as_mut_ptr(),
                err_buf.len() as i32,
            )
        };
        if host_ptr.is_null() {
            let detail = read_c_err_buf(&err_buf);
            let msg = if detail.is_empty() {
                "macOS IOSurface attach failed".to_string()
            } else {
                detail
            };
            return Err(msg);
        }

        match guard
            .state
            .apply_attach(params.surface, rect, "macos_iosurface")
        {
            Ok(hot_updated) => {
                apply_macos_overlay(host_ptr, rect.overlay);
                guard.handle = Some(NativeHostHandle(host_ptr));
                Ok(NativeSurfaceAttachResult {
                    ok: true,
                    backend: "iosurface".to_string(),
                    generation,
                    hot_updated,
                    message: None,
                })
            }
            Err(err) => {
                unsafe {
                    ffi::gs_macos_surface_detach(host_ptr);
                }
                Err(err)
            }
        }
    })?
}

#[cfg(target_os = "windows")]
fn attach_platform(
    app: &AppHandle,
    params: AttachNativeSurfaceParams,
) -> Result<NativeSurfaceAttachResult, String> {
    let app_for_main = app.clone();
    run_on_main_thread_sync(app, move || {
        let manager = app_for_main.state::<NativeSurfaceManager>();
        let shared_name = params
            .surface
            .shared_name
            .clone()
            .ok_or_else(|| "Windows DXGI sharedName is required".to_string())?;
        let shared_name_c = std::ffi::CString::new(shared_name)
            .map_err(|_| "Windows DXGI sharedName contains NUL byte".to_string())?;
        let rect = params.rect;
        let phys = compute_windows_physical_rect(rect);
        let visible = if rect_should_show(&rect) { 1 } else { 0 };
        let generation = params.surface.generation;

        let mut guard = manager
            .inner
            .lock()
            .map_err(|_| "native surface state lock poisoned".to_string())?;

        if let Some(ref handle) = guard.handle {
            let rc = unsafe {
                ffi::gs_windows_surface_update(
                    handle.0,
                    shared_name_c.as_ptr(),
                    phys.x,
                    phys.y,
                    phys.width,
                    phys.height,
                    visible,
                )
            };
            if rc == 0 {
                let hot_updated = guard
                    .state
                    .apply_attach(params.surface, rect, "windows_dxgi_named")?;
                return Ok(NativeSurfaceAttachResult {
                    ok: true,
                    backend: "dxgi_named".to_string(),
                    generation,
                    hot_updated,
                    message: None,
                });
            }
            return Err(format!("Windows DXGI surface hot-update failed (code {rc})"));
        }

        let hwnd_ptr = windows_hwnd_ptr(&app_for_main)?;
        let mut err_buf = [0 as std::ffi::c_char; 256];
        let host_ptr = unsafe {
            ffi::gs_windows_surface_attach(
                hwnd_ptr,
                shared_name_c.as_ptr(),
                phys.x,
                phys.y,
                phys.width,
                phys.height,
                visible,
                err_buf.as_mut_ptr(),
                err_buf.len() as i32,
            )
        };
        if host_ptr.is_null() {
            let detail = read_c_err_buf(&err_buf);
            let msg = if detail.is_empty() {
                "Windows DXGI surface attach failed".to_string()
            } else {
                detail
            };
            return Err(msg);
        }

        match guard
            .state
            .apply_attach(params.surface, rect, "windows_dxgi_named")
        {
            Ok(hot_updated) => {
                guard.handle = Some(NativeHostHandle(host_ptr));
                Ok(NativeSurfaceAttachResult {
                    ok: true,
                    backend: "dxgi_named".to_string(),
                    generation,
                    hot_updated,
                    message: None,
                })
            }
            Err(err) => {
                unsafe {
                    ffi::gs_windows_surface_detach(host_ptr);
                }
                Err(err)
            }
        }
    })?
}

#[cfg(not(any(target_os = "macos", target_os = "windows")))]
fn attach_platform(
    _app: &AppHandle,
    _params: AttachNativeSurfaceParams,
) -> Result<NativeSurfaceAttachResult, String> {
    Err("native zero-copy Unity surface host is not supported on this platform".to_string())
}

#[cfg(target_os = "macos")]
fn update_rect_platform(app: &AppHandle, rect: NativeSurfaceRect) -> Result<bool, String> {
    let app_for_main = app.clone();
    run_on_main_thread_sync(app, move || {
        let manager = app_for_main.state::<NativeSurfaceManager>();
        let mut guard = manager
            .inner
            .lock()
            .map_err(|_| "native surface state lock poisoned".to_string())?;
        let Some(ref handle) = guard.handle else {
            return Ok(false);
        };
        let visible = if rect_should_show(&rect) { 1 } else { 0 };
        let rc = unsafe {
            ffi::gs_macos_surface_update_rect(
                handle.0,
                rect.x,
                rect.y,
                rect.width,
                rect.height,
                rect.dpr,
                visible,
            )
        };
        if rc != 0 {
            return Err(format!("macOS IOSurface update_rect failed (code {rc})"));
        }
        apply_macos_overlay(handle.0, rect.overlay);
        guard.state.apply_update_rect(rect)
    })?
}

#[cfg(target_os = "windows")]
fn update_rect_platform(app: &AppHandle, rect: NativeSurfaceRect) -> Result<bool, String> {
    let app_for_main = app.clone();
    run_on_main_thread_sync(app, move || {
        let manager = app_for_main.state::<NativeSurfaceManager>();
        let mut guard = manager
            .inner
            .lock()
            .map_err(|_| "native surface state lock poisoned".to_string())?;
        let Some(ref handle) = guard.handle else {
            return Ok(false);
        };
        let phys = compute_windows_physical_rect(rect);
        let visible = if rect_should_show(&rect) { 1 } else { 0 };
        let rc = unsafe {
            ffi::gs_windows_surface_update_rect(
                handle.0,
                phys.x,
                phys.y,
                phys.width,
                phys.height,
                visible,
            )
        };
        if rc != 0 {
            return Err(format!("Windows DXGI update_rect failed (code {rc})"));
        }
        guard.state.apply_update_rect(rect)
    })?
}

#[cfg(not(any(target_os = "macos", target_os = "windows")))]
fn update_rect_platform(_app: &AppHandle, rect: NativeSurfaceRect) -> Result<bool, String> {
    validate_rect(&rect)?;
    Ok(false)
}

pub fn detach_native_surface_if_active(app: &AppHandle) -> bool {
    #[cfg(any(target_os = "macos", target_os = "windows"))]
    {
        let app_for_main = app.clone();
        run_on_main_thread_sync(app, move || {
            let Some(manager) = app_for_main.try_state::<NativeSurfaceManager>() else {
                return false;
            };
            let (handle, state_changed) = {
                let Ok(mut guard) = manager.inner.lock() else {
                    return false;
                };
                let handle = guard.handle.take();
                let state_changed = guard.state.apply_detach();
                (handle, state_changed)
            };
            let had_handle = handle.is_some();
            if let Some(h) = handle {
                #[cfg(target_os = "macos")]
                unsafe {
                    ffi::gs_macos_surface_detach(h.0);
                }
                #[cfg(target_os = "windows")]
                unsafe {
                    ffi::gs_windows_surface_detach(h.0);
                }
            }
            had_handle || state_changed
        })
        .unwrap_or(false)
    }
    #[cfg(not(any(target_os = "macos", target_os = "windows")))]
    {
        let Some(manager) = app.try_state::<NativeSurfaceManager>() else {
            return false;
        };
        let Ok(mut guard) = manager.inner.lock() else {
            return false;
        };
        guard.handle = None;
        guard.state.apply_detach()
    }
}

#[tauri::command]
pub fn unity_native_surface_capabilities() -> NativeSurfaceCapabilities {
    platform_capabilities()
}

#[tauri::command]
pub fn unity_native_surface_attach(
    app: AppHandle,
    params: AttachNativeSurfaceParams,
) -> Result<NativeSurfaceAttachResult, String> {
    let Some(expected_kind) = EXPECTED_SURFACE_KIND else {
        return Err("native zero-copy Unity surface host is not supported on this platform".to_string());
    };
    validate_surface_info(&params.surface, expected_kind)?;
    validate_rect(&params.rect)?;
    attach_platform(&app, params)
}

#[tauri::command]
pub fn unity_native_surface_update_rect(
    app: AppHandle,
    rect: NativeSurfaceRect,
) -> Result<bool, String> {
    validate_rect(&rect)?;
    update_rect_platform(&app, rect)
}

#[tauri::command]
pub fn unity_native_surface_detach(app: AppHandle) -> bool {
    detach_native_surface_if_active(&app)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn sample_macos_surface(surface_id: Option<u32>, active_slot: Option<u8>) -> UnityNativeSurfaceInfo {
        UnityNativeSurfaceInfo {
            kind: "macos_iosurface".to_string(),
            surface_id,
            secondary_surface_id: Some(2002),
            active_slot,
            shared_name: None,
            width: 1280,
            height: 720,
            pixel_format: "bgra8".to_string(),
            flipped_y: true,
            generation: 1,
            pid: 4242,
        }
    }

    fn sample_windows_surface(shared_name: Option<&str>) -> UnityNativeSurfaceInfo {
        UnityNativeSurfaceInfo {
            kind: "windows_dxgi_named".to_string(),
            surface_id: None,
            secondary_surface_id: None,
            active_slot: Some(0),
            shared_name: shared_name.map(|s| s.to_string()),
            width: 1920,
            height: 1080,
            pixel_format: "bgra8".to_string(),
            flipped_y: false,
            generation: 3,
            pid: 8181,
        }
    }

    fn sample_rect(x: f64, y: f64, width: f64, height: f64, dpr: f64, visible: bool) -> NativeSurfaceRect {
        NativeSurfaceRect {
            x,
            y,
            width,
            height,
            dpr,
            visible,
            overlay: None,
        }
    }

    #[cfg(target_os = "macos")]
    #[test]
    fn macos_iosurface_layer_applies_device_overlay() {
        let mut err_buf = [0 as std::ffi::c_char; 256];
        let rc = unsafe {
            ffi::gs_macos_surface_self_test_device_overlay(
                err_buf.as_mut_ptr(),
                err_buf.len() as i32,
            )
        };
        let detail = read_c_err_buf(&err_buf);
        assert_eq!(rc, 0, "device overlay self-test failed: {detail}");
    }

    #[test]
    fn computes_macos_flipped_frame_and_clamps_invalid_dimensions() {
        let frame = compute_macos_flipped_frame(860.0, sample_rect(280.0, 64.0, 960.0, 540.0, 2.0, true));
        assert_eq!(
            frame,
            MacosFrame {
                x: 280.0,
                y: 256.0,
                width: 960.0,
                height: 540.0,
            }
        );

        let clamped_neg = compute_macos_flipped_frame(860.0, sample_rect(100.0, 50.0, -40.0, -20.0, 2.0, true));
        assert_eq!(clamped_neg.width, 0.0);
        assert_eq!(clamped_neg.height, 0.0);
        assert_eq!(clamped_neg.y, 810.0);

        let clamped_zero = compute_macos_flipped_frame(-100.0, sample_rect(f64::NAN, f64::INFINITY, 0.0, 0.0, 0.0, true));
        assert_eq!(
            clamped_zero,
            MacosFrame {
                x: 0.0,
                y: 0.0,
                width: 0.0,
                height: 0.0,
            }
        );
    }

    #[test]
    fn computes_windows_physical_rect_with_dpi_scaling_and_min_clamps() {
        let scaled_150 = compute_windows_physical_rect(sample_rect(280.0, 64.0, 960.0, 540.0, 1.5, true));
        assert_eq!(
            scaled_150,
            WindowsPhysicalRect {
                x: 420,
                y: 96,
                width: 1440,
                height: 810,
            }
        );

        let scaled_200 = compute_windows_physical_rect(sample_rect(10.4, 20.6, 300.5, 200.2, 2.0, true));
        assert_eq!(
            scaled_200,
            WindowsPhysicalRect {
                x: 21,
                y: 41,
                width: 601,
                height: 400,
            }
        );

        let clamped_min = compute_windows_physical_rect(sample_rect(12.0, 24.0, -10.0, 0.0, 2.0, true));
        assert_eq!(clamped_min.width, 1);
        assert_eq!(clamped_min.height, 1);

        let fallback_dpr = compute_windows_physical_rect(sample_rect(100.0, 50.0, 640.0, 360.0, 0.0, true));
        assert_eq!(
            fallback_dpr,
            WindowsPhysicalRect {
                x: 100,
                y: 50,
                width: 640,
                height: 360,
            }
        );
    }

    #[test]
    fn resolves_active_double_buffered_iosurface_id() {
        let slot0 = sample_macos_surface(Some(1001), Some(0));
        assert_eq!(resolve_active_iosurface_id(&slot0), Some(1001));

        let slot1 = sample_macos_surface(Some(1001), Some(1));
        assert_eq!(resolve_active_iosurface_id(&slot1), Some(2002));

        let mut slot1_missing_secondary = sample_macos_surface(Some(1001), Some(1));
        slot1_missing_secondary.secondary_surface_id = Some(0);
        assert_eq!(resolve_active_iosurface_id(&slot1_missing_secondary), Some(1001));

        let zero_primary = sample_macos_surface(Some(0), Some(0));
        assert_eq!(resolve_active_iosurface_id(&zero_primary), None);
    }

    #[test]
    fn resolves_macos_double_buffer_slots_and_normalizes_fallbacks() {
        let slot0 = sample_macos_surface(Some(1001), Some(0));
        assert_eq!(resolve_macos_iosurface_slots(&slot0), Some((1001, 2002, 0)));

        let slot1 = sample_macos_surface(Some(1001), Some(1));
        assert_eq!(resolve_macos_iosurface_slots(&slot1), Some((1001, 2002, 1)));

        let mut dup = sample_macos_surface(Some(1001), Some(1));
        dup.secondary_surface_id = Some(1001);
        assert_eq!(resolve_macos_iosurface_slots(&dup), Some((1001, 0, 0)));

        let mut missing_sec = sample_macos_surface(Some(1001), Some(1));
        missing_sec.secondary_surface_id = Some(0);
        assert_eq!(resolve_macos_iosurface_slots(&missing_sec), Some((1001, 0, 0)));

        let zero_primary_with_sec = sample_macos_surface(Some(0), Some(1));
        assert_eq!(
            resolve_macos_iosurface_slots(&zero_primary_with_sec),
            Some((2002, 0, 0))
        );

        let mut all_zero = sample_macos_surface(Some(0), Some(0));
        all_zero.secondary_surface_id = None;
        assert_eq!(resolve_macos_iosurface_slots(&all_zero), None);
    }

    #[cfg(target_os = "macos")]
    #[test]
    fn macos_iosurface_layer_never_wipes_to_backing_store_across_ticks() {
        let mut err_buf = [0 as std::ffi::c_char; 256];
        let rc = unsafe {
            ffi::gs_macos_surface_self_test_no_blank_wipe(
                err_buf.as_mut_ptr(),
                err_buf.len() as i32,
            )
        };
        assert_eq!(
            rc,
            0,
            "macOS IOSurface self-test failed ({rc}): {}",
            read_c_err_buf(&err_buf)
        );
    }

    #[cfg(target_os = "macos")]
    #[test]
    fn macos_iosurface_layer_uses_aspect_gravity() {
        let mut err_buf = [0 as std::ffi::c_char; 256];
        let rc = unsafe {
            ffi::gs_macos_surface_self_test_aspect_gravity(
                err_buf.as_mut_ptr(),
                err_buf.len() as i32,
            )
        };
        assert_eq!(
            rc,
            0,
            "macOS IOSurface aspect gravity self-test failed ({rc}): {}",
            read_c_err_buf(&err_buf)
        );
    }

    #[test]
    fn state_machine_transitions_validates_and_detaches_idempotently() {
        let mut state = NativeSurfaceState::new();
        assert_eq!(state.phase(), NativeSurfacePhase::Idle);

        // Reject invalid macOS surfaceId == 0
        assert!(state
            .apply_attach(
                sample_macos_surface(Some(0), Some(0)),
                sample_rect(0.0, 0.0, 640.0, 360.0, 2.0, true),
                "macos_iosurface"
            )
            .is_err());
        assert_eq!(state.phase(), NativeSurfacePhase::Idle);

        // Reject invalid / empty Windows sharedName
        assert!(state
            .apply_attach(
                sample_windows_surface(Some("")),
                sample_rect(0.0, 0.0, 640.0, 360.0, 1.5, true),
                "windows_dxgi_named"
            )
            .is_err());
        assert!(state
            .apply_attach(
                sample_windows_surface(None),
                sample_rect(0.0, 0.0, 640.0, 360.0, 1.5, true),
                "windows_dxgi_named"
            )
            .is_err());
        assert!(state
            .apply_attach(
                sample_windows_surface(Some("Global\\EvilObject_1")),
                sample_rect(0.0, 0.0, 640.0, 360.0, 1.5, true),
                "windows_dxgi_named"
            )
            .is_err());
        assert!(state
            .apply_attach(
                sample_windows_surface(Some("Local\\GameStudioUnitySurface_proj\\bad")),
                sample_rect(0.0, 0.0, 640.0, 360.0, 1.5, true),
                "windows_dxgi_named"
            )
            .is_err());
        assert_eq!(state.phase(), NativeSurfacePhase::Idle);

        // Valid Windows attach accepted by validator
        assert!(validate_surface_info(
            &sample_windows_surface(Some("Local\\GameStudioUnitySurface_proj1_3")),
            "windows_dxgi_named"
        )
        .is_ok());

        // Idle -> Attached (not a hot update)
        let hot1 = state
            .apply_attach(
                sample_macos_surface(Some(1001), Some(0)),
                sample_rect(280.0, 64.0, 960.0, 540.0, 2.0, true),
                "macos_iosurface",
            )
            .unwrap();
        assert!(!hot1);
        assert_eq!(state.phase(), NativeSurfacePhase::Attached);

        // Hot-update while Attached preserves state and reports hot_updated = true
        let mut next_gen = sample_macos_surface(Some(1001), Some(1));
        next_gen.generation = 2;
        let hot2 = state
            .apply_attach(
                next_gen,
                sample_rect(280.0, 64.0, 960.0, 540.0, 2.0, true),
                "macos_iosurface",
            )
            .unwrap();
        assert!(hot2);
        assert_eq!(state.phase(), NativeSurfacePhase::Attached);

        // Attached -> Hidden
        assert_eq!(
            state.apply_update_rect(sample_rect(280.0, 64.0, 960.0, 540.0, 2.0, false)),
            Ok(true)
        );
        assert_eq!(state.phase(), NativeSurfacePhase::Hidden);

        // Hidden -> Attached
        assert_eq!(
            state.apply_update_rect(sample_rect(280.0, 64.0, 960.0, 540.0, 2.0, true)),
            Ok(true)
        );
        assert_eq!(state.phase(), NativeSurfacePhase::Attached);

        // Attached -> Detached (idempotent on repeated detach)
        assert!(state.apply_detach());
        assert_eq!(state.phase(), NativeSurfacePhase::Detached);
        assert!(!state.apply_detach());
        assert_eq!(state.phase(), NativeSurfacePhase::Detached);

        // update_rect after detach is a harmless no-op returning Ok(false)
        assert_eq!(
            state.apply_update_rect(sample_rect(0.0, 0.0, 100.0, 100.0, 1.0, true)),
            Ok(false)
        );

        // Re-attach after detach works cleanly (not a hot update)
        let hot3 = state
            .apply_attach(
                sample_macos_surface(Some(1005), Some(0)),
                sample_rect(0.0, 0.0, 800.0, 600.0, 2.0, true),
                "macos_iosurface",
            )
            .unwrap();
        assert!(!hot3);
        assert_eq!(state.phase(), NativeSurfacePhase::Attached);
    }

    #[test]
    fn ipc_structs_serialize_and_deserialize_in_camel_case() {
        let caps = NativeSurfaceCapabilities {
            supported: true,
            platform: "macos".to_string(),
            backend: "iosurface".to_string(),
        };
        let caps_json = serde_json::to_value(&caps).unwrap();
        assert_eq!(caps_json["supported"], true);
        assert_eq!(caps_json["platform"], "macos");
        assert_eq!(caps_json["backend"], "iosurface");

        let raw_params = serde_json::json!({
            "surface": {
                "kind": "macos_iosurface",
                "surfaceId": 77,
                "secondarySurfaceId": 88,
                "activeSlot": 1,
                "sharedName": null,
                "width": 1280,
                "height": 720,
                "pixelFormat": "bgra8",
                "flippedY": false,
                "generation": 5,
                "pid": 9001
            },
            "rect": {
                "x": 280.0,
                "y": 64.0,
                "width": 960.0,
                "height": 540.0,
                "dpr": 2.0,
                "visible": true
            }
        });
        let parsed: AttachNativeSurfaceParams = serde_json::from_value(raw_params).unwrap();
        assert_eq!(parsed.surface.surface_id, Some(77));
        assert_eq!(parsed.surface.secondary_surface_id, Some(88));
        assert_eq!(parsed.surface.active_slot, Some(1));
        assert!(!parsed.surface.flipped_y);

        let result = NativeSurfaceAttachResult {
            ok: true,
            backend: "iosurface".to_string(),
            generation: 5,
            hot_updated: true,
            message: None,
        };
        let res_json = serde_json::to_value(&result).unwrap();
        assert_eq!(res_json["hotUpdated"], true);
    }
}
