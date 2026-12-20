use serde::Serialize;
use std::fs::{self, OpenOptions};
use std::io::{BufRead, BufReader, Read, Write};
use std::net::{IpAddr, Ipv4Addr, SocketAddr, TcpListener, TcpStream};
#[cfg(unix)]
use std::os::unix::process::CommandExt;
#[cfg(windows)]
use std::os::windows::process::CommandExt;
use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};
use tauri::menu::{Menu, MenuItem};
use tauri::tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent};
use tauri::window::Color;
use tauri::{AppHandle, Emitter, Manager, RunEvent, Theme, WindowEvent};
use tauri_plugin_notification::NotificationExt;
use tauri_plugin_updater::UpdaterExt;
use url::Url;

mod unity_native_surface;

const DEFAULT_PORT: u16 = 3900;
#[cfg(target_os = "macos")]
const LAUNCH_AGENT_LABEL: &str = "com.gamestudio.server";
const LEGACY_LOCAL_STUDIO_ROOT: &str = "/Volumes/FData/GameStudio";
const LEGACY_LOCAL_DATA_DIR: &str = "/Volumes/FData/MacStorage/GameStudioData";

#[derive(Default)]
struct DesktopState {
    daemon_pid: Mutex<Option<u32>>,
    managed_server: Mutex<bool>,
    spawn_lock: Mutex<()>,
    user_stopped_server: AtomicBool,
    is_exiting: AtomicBool,
    updating: AtomicBool,
    last_server_error: Mutex<Option<String>>,
    server_source: Mutex<Option<String>>,
    instance_guard: Mutex<Option<DesktopInstanceGuard>>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct DesktopRuntimeInfo {
    server_url: String,
    managed_server: bool,
    app_version: String,
    local_server_available: bool,
    local_server_running: bool,
    can_launch_local_server: bool,
    server_source: Option<String>,
    last_server_error: Option<String>,
    install_dir_writable: bool,
    install_bundle_path: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum EndpointTransportPolicy {
    /// Verified RFC1918 / loopback / .local LAN endpoint: allows HTTP transport while still enforcing Minisign Ed25519 signature verification.
    LanHttp(Url),
    /// Public mirror or GitHub Releases endpoint: strictly enforces HTTPS + Minisign Ed25519 signature verification.
    StrictHttps(Url),
}

#[derive(Serialize, Clone)]
#[serde(rename_all = "camelCase")]
struct DesktopUpdateCheckResult {
    available: bool,
    current_version: String,
    version: Option<String>,
    notes: Option<String>,
    pub_date: Option<String>,
    source_endpoint: Option<String>,
    checked_endpoints: Vec<String>,
    errors: Vec<String>,
    install_dir_writable: bool,
}

#[derive(Serialize, Clone)]
#[serde(rename_all = "camelCase")]
struct DesktopUpdateProgressEvent {
    phase: String,
    downloaded_bytes: u64,
    total_bytes: Option<u64>,
    version: Option<String>,
    message: Option<String>,
}

fn is_private_ipv4(ip: Ipv4Addr) -> bool {
    let octets = ip.octets();
    ip.is_loopback()
        || octets[0] == 10
        || (octets[0] == 172 && (16..=31).contains(&octets[1]))
        || (octets[0] == 192 && octets[1] == 168)
        || (octets[0] == 169 && octets[1] == 254)
}

pub fn is_private_or_loopback_host(host: &str) -> bool {
    let clean = host
        .trim()
        .trim_start_matches('[')
        .trim_end_matches(']')
        .to_lowercase();
    if clean.is_empty() {
        return false;
    }
    if clean == "localhost" || clean.ends_with(".local") {
        return true;
    }
    if let Ok(ip) = clean.parse::<IpAddr>() {
        return match ip {
            IpAddr::V4(v4) => is_private_ipv4(v4),
            IpAddr::V6(v6) => {
                v6.is_loopback()
                    || (v6.segments()[0] & 0xfe00) == 0xfc00
                    || (v6.segments()[0] & 0xffc0) == 0xfe80
            }
        };
    }
    false
}

/// V1 传输安全边界分类器：
/// - 公网端点强制 HTTPS（拒绝明文 `http://` 公网更新源）；
/// - 仅已验证的 RFC1918 / 回环 / `.local` 局域网端点允许按次启用 `dangerous_insecure_transport_protocol`；
/// - 任何包含内嵌账号密码或非法协议的 URL 一律拒绝。
pub fn classify_update_endpoint(raw: &str) -> Result<EndpointTransportPolicy, String> {
    let trimmed = raw.trim();
    if trimmed.is_empty() {
        return Err("更新源地址不能为空".to_string());
    }
    let parsed = Url::parse(trimmed).map_err(|e| format!("无效的更新源 URL ({trimmed}): {e}"))?;
    if !parsed.username().is_empty() || parsed.password().is_some() {
        return Err("更新源 URL 不允许内嵌认证凭据".to_string());
    }
    let host = parsed
        .host_str()
        .ok_or_else(|| "更新源 URL 缺少主机名".to_string())?;

    match parsed.scheme() {
        "https" => Ok(EndpointTransportPolicy::StrictHttps(parsed)),
        "http" => {
            if is_private_or_loopback_host(host) {
                Ok(EndpointTransportPolicy::LanHttp(parsed))
            } else {
                Err(format!(
                    "公网更新源必须使用 HTTPS（已拦截明文 HTTP 源: {host}）"
                ))
            }
        }
        other => Err(format!("不支持的更新源协议: {other}")),
    }
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum LocalServerProbe {
    Down,
    Healthy,
    PortOccupiedByOther,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct LocalServerProbeInfo {
    pub probe: LocalServerProbe,
    pub server_version: Option<String>,
    pub web_build_id: Option<String>,
    pub web_built_at_ms: Option<i64>,
    pub server_code_stale: bool,
    pub server_dist_stale: Option<bool>,
    pub server_source_ahead: bool,
    pub pending_migrations_count: u64,
    pub build_mismatch: bool,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct BundledRuntimeFingerprint {
    pub server_version: Option<String>,
    pub web_build_id: Option<String>,
    pub web_built_at_ms: Option<i64>,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct DesktopUpdateCandidateMeta {
    pub endpoint_index: usize,
    pub version: String,
    pub endpoint: String,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum ExistingInstanceAction {
    FocusExistingAndExit,
    ReplaceExisting,
}

pub struct DesktopInstanceGuard {
    lock_path: PathBuf,
    port: u16,
    stop_flag: Arc<AtomicBool>,
    released: AtomicBool,
}

impl DesktopInstanceGuard {
    pub fn release(&self) {
        if self.released.swap(true, Ordering::SeqCst) {
            return;
        }
        self.stop_flag.store(true, Ordering::SeqCst);
        let addr = SocketAddr::from(([127, 0, 0, 1], self.port));
        let _ = TcpStream::connect_timeout(&addr, Duration::from_millis(120));
        if let Ok(raw) = fs::read_to_string(&self.lock_path) {
            if let Ok(val) = serde_json::from_str::<serde_json::Value>(&raw) {
                let recorded = val.get("pid").and_then(|v| v.as_u64());
                if recorded == Some(u64::from(std::process::id())) {
                    let _ = fs::remove_file(&self.lock_path);
                }
            }
        }
    }
}

impl Drop for DesktopInstanceGuard {
    fn drop(&mut self) {
        self.release();
    }
}

pub enum SingleInstanceOutcome {
    Acquired(DesktopInstanceGuard),
    HandedOffToExisting,
}

/// Windows 后台脱离式子进程创建标志：
/// - 必须携带 `CREATE_NO_WINDOW` (0x08000000) 隐藏控制台窗口并让子进程继承隐藏控制台；
/// - 必须携带 `CREATE_NEW_PROCESS_GROUP` (0x00000200) 避免桌面端退出/信号波及后台服务端；
/// - 严禁与 `DETACHED_PROCESS` (0x00000008) 联用（Win32 规范下两者互斥且会忽略 CREATE_NO_WINDOW）。
pub fn windows_detached_server_creation_flags() -> u32 {
    const CREATE_NO_WINDOW: u32 = 0x0800_0000;
    const CREATE_NEW_PROCESS_GROUP: u32 = 0x0000_0200;
    CREATE_NO_WINDOW | CREATE_NEW_PROCESS_GROUP
}

pub fn should_hide_instead_of_close(is_exiting: bool) -> bool {
    !is_exiting
}

pub fn pick_best_desktop_update_index(
    candidates: &[DesktopUpdateCandidateMeta],
    preferred_endpoint: Option<&str>,
) -> Option<usize> {
    if candidates.is_empty() {
        return None;
    }
    let preferred_trimmed = preferred_endpoint.map(str::trim).filter(|s| !s.is_empty());
    let mut best_idx: usize = 0;
    for idx in 1..candidates.len() {
        let cur = &candidates[idx];
        let best = &candidates[best_idx];
        let cur_ver = parse_node_semver(&cur.version);
        let best_ver = parse_node_semver(&best.version);
        let cmp = cur_ver.cmp(&best_ver);
        if cmp == std::cmp::Ordering::Greater {
            best_idx = idx;
            continue;
        }
        if cmp == std::cmp::Ordering::Equal {
            let cur_is_pref = preferred_trimmed.is_some_and(|p| cur.endpoint == p);
            let best_is_pref = preferred_trimmed.is_some_and(|p| best.endpoint == p);
            if cur_is_pref && !best_is_pref {
                best_idx = idx;
            } else if cur_is_pref == best_is_pref && cur.endpoint_index < best.endpoint_index {
                best_idx = idx;
            }
        }
    }
    Some(best_idx)
}

pub fn decide_existing_instance_action(
    existing_version: &str,
    new_version: &str,
    force_replace: bool,
) -> ExistingInstanceAction {
    if force_replace {
        return ExistingInstanceAction::ReplaceExisting;
    }
    if let (Some(existing), Some(incoming)) = (
        parse_node_semver(existing_version),
        parse_node_semver(new_version),
    ) {
        if incoming > existing {
            return ExistingInstanceAction::ReplaceExisting;
        }
    }
    ExistingInstanceAction::FocusExistingAndExit
}

fn desktop_instance_lock_path(data_dir: &Path) -> PathBuf {
    data_dir.join("desktop-instance.json")
}

fn pending_server_upgrade_marker_path(data_dir: &Path) -> PathBuf {
    data_dir.join("pending-server-upgrade.json")
}

fn write_pending_server_upgrade_marker(data_dir: &Path, target_version: &str) {
    let _ = fs::create_dir_all(data_dir);
    let path = pending_server_upgrade_marker_path(data_dir);
    let ts = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_secs())
        .unwrap_or(0);
    let payload = serde_json::json!({
        "targetVersion": target_version,
        "requestedAt": ts,
    });
    let _ = fs::write(path, payload.to_string());
}

const PENDING_SERVER_UPGRADE_TTL_SECS: u64 = 600;

fn has_pending_server_upgrade_marker(data_dir: &Path, app_version: &str) -> bool {
    let path = pending_server_upgrade_marker_path(data_dir);
    if !path.is_file() {
        return false;
    }
    let Ok(raw) = fs::read_to_string(&path) else {
        return false;
    };
    let Ok(val) = serde_json::from_str::<serde_json::Value>(&raw) else {
        let _ = fs::remove_file(&path);
        return false;
    };
    let now_secs = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_secs())
        .unwrap_or(0);
    if let Some(requested_at) = val.get("requestedAt").and_then(|v| v.as_u64()) {
        if now_secs > requested_at
            && now_secs.saturating_sub(requested_at) > PENDING_SERVER_UPGRADE_TTL_SECS
        {
            let _ = fs::remove_file(&path);
            return false;
        }
    }
    if let Some(target_ver) = val.get("targetVersion").and_then(|v| v.as_str()) {
        let target_clean = target_ver.trim();
        if !target_clean.is_empty() {
            if let (Some(t), Some(a)) = (parse_node_semver(target_clean), parse_node_semver(app_version)) {
                if t != a {
                    let _ = fs::remove_file(&path);
                    return false;
                }
            } else if target_clean != app_version.trim() {
                let _ = fs::remove_file(&path);
                return false;
            }
        }
    }
    true
}

fn clear_pending_server_upgrade_marker(data_dir: &Path) {
    let _ = fs::remove_file(pending_server_upgrade_marker_path(data_dir));
}

pub fn notify_existing_instance_at(
    data_dir: &Path,
    new_version: &str,
    force_replace: bool,
) -> Option<ExistingInstanceAction> {
    let lock_path = desktop_instance_lock_path(data_dir);
    let raw = fs::read_to_string(&lock_path).ok()?;
    let val = serde_json::from_str::<serde_json::Value>(&raw).ok()?;
    let pid = val.get("pid").and_then(|v| v.as_u64()).and_then(|n| u32::try_from(n).ok())?;
    let port = val.get("port").and_then(|v| v.as_u64()).and_then(|n| u16::try_from(n).ok())?;
    let token = val.get("token").and_then(|v| v.as_str())?;
    let existing_ver = val
        .get("version")
        .and_then(|v| v.as_str())
        .unwrap_or("0.0.0");

    if pid == 0 || port == 0 || token.trim().is_empty() {
        return None;
    }
    if pid != std::process::id() && !is_pid_alive(pid) {
        return None;
    }

    let action = decide_existing_instance_action(existing_ver, new_version, force_replace);
    let cmd_word = match action {
        ExistingInstanceAction::FocusExistingAndExit => "FOCUS",
        ExistingInstanceAction::ReplaceExisting => "QUIT_FOR_UPDATE",
    };

    let addr = SocketAddr::from(([127, 0, 0, 1], port));
    let mut stream = TcpStream::connect_timeout(&addr, Duration::from_millis(500)).ok()?;
    let _ = stream.set_read_timeout(Some(Duration::from_millis(800)));
    let _ = stream.set_write_timeout(Some(Duration::from_millis(500)));
    stream
        .write_all(format!("{cmd_word} {token}\n").as_bytes())
        .ok()?;
    let mut resp = String::new();
    let _ = BufReader::new(stream).read_line(&mut resp);
    if resp.trim() == "OK" {
        Some(action)
    } else {
        None
    }
}

pub fn acquire_or_handoff_single_instance<F1, F2>(
    data_dir: &Path,
    app_version: &str,
    force_replace: bool,
    on_focus: F1,
    on_quit_for_update: F2,
) -> SingleInstanceOutcome
where
    F1: Fn() + Send + Sync + 'static,
    F2: Fn() + Send + Sync + 'static,
{
    let lock_path = desktop_instance_lock_path(data_dir);
    let existing_pid = fs::read_to_string(&lock_path)
        .ok()
        .and_then(|raw| serde_json::from_str::<serde_json::Value>(&raw).ok())
        .and_then(|v| v.get("pid").and_then(|p| p.as_u64()))
        .and_then(|n| u32::try_from(n).ok());

    if let Some(action) = notify_existing_instance_at(data_dir, app_version, force_replace) {
        match action {
            ExistingInstanceAction::FocusExistingAndExit => {
                return SingleInstanceOutcome::HandedOffToExisting;
            }
            ExistingInstanceAction::ReplaceExisting => {
                if let Some(old_pid) = existing_pid.filter(|&p| p > 0 && p != std::process::id()) {
                    let deadline = Instant::now() + Duration::from_secs(4);
                    while Instant::now() < deadline && is_pid_alive(old_pid) {
                        std::thread::sleep(Duration::from_millis(80));
                    }
                }
            }
        }
    }

    let _ = fs::create_dir_all(data_dir);
    let listener = match TcpListener::bind("127.0.0.1:0") {
        Ok(l) => l,
        Err(_) => {
            return SingleInstanceOutcome::Acquired(DesktopInstanceGuard {
                lock_path,
                port: 0,
                stop_flag: Arc::new(AtomicBool::new(true)),
                released: AtomicBool::new(true),
            });
        }
    };
    let port = listener.local_addr().map(|a| a.port()).unwrap_or(0);
    let nanos = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_nanos())
        .unwrap_or(0);
    let token = format!("gs-{}-{nanos}", std::process::id());
    let payload = serde_json::json!({
        "pid": std::process::id(),
        "port": port,
        "version": app_version,
        "token": token,
    });
    let tmp_lock = lock_path.with_extension(format!("{}.tmp", std::process::id()));
    if fs::write(&tmp_lock, payload.to_string()).is_ok() {
        let _ = fs::rename(&tmp_lock, &lock_path);
    } else {
        let _ = fs::write(&lock_path, payload.to_string());
    }

    let stop_flag = Arc::new(AtomicBool::new(false));
    let stop_for_thread = stop_flag.clone();
    let expected_token = token;
    let on_focus = Arc::new(on_focus);
    let on_quit = Arc::new(on_quit_for_update);

    std::thread::spawn(move || {
        for incoming in listener.incoming() {
            if stop_for_thread.load(Ordering::SeqCst) {
                break;
            }
            let Ok(stream) = incoming else {
                continue;
            };
            let _ = stream.set_read_timeout(Some(Duration::from_millis(500)));
            let mut line = String::new();
            let mut reader = BufReader::new(stream.try_clone().unwrap_or_else(|_| stream));
            if reader.read_line(&mut line).is_err() {
                continue;
            }
            let trimmed = line.trim();
            let mut parts = trimmed.splitn(2, ' ');
            let cmd = parts.next().unwrap_or("");
            let tok = parts.next().unwrap_or("").trim();
            if tok != expected_token {
                let _ = reader.into_inner().write_all(b"ERR\n");
                continue;
            }
            match cmd {
                "FOCUS" => {
                    let _ = reader.into_inner().write_all(b"OK\n");
                    on_focus();
                }
                "QUIT_FOR_UPDATE" => {
                    let _ = reader.into_inner().write_all(b"OK\n");
                    stop_for_thread.store(true, Ordering::SeqCst);
                    on_quit();
                    break;
                }
                _ => {
                    let _ = reader.into_inner().write_all(b"ERR\n");
                }
            }
        }
    });

    SingleInstanceOutcome::Acquired(DesktopInstanceGuard {
        lock_path,
        port,
        stop_flag,
        released: AtomicBool::new(false),
    })
}

/// 纯 std 解析 `YYYY-MM-DDTHH:MM:SS(.sss)?Z` UTC 时间戳为毫秒（无外部 chrono 依赖）
pub fn parse_iso8601_utc_ms(raw: &str) -> Option<i64> {
    let s = raw.trim();
    let stripped = s.strip_suffix('Z').or_else(|| s.strip_suffix('z'))?;
    let (date_part, time_part) = stripped.split_once('T').or_else(|| stripped.split_once('t'))?;
    let mut d_iter = date_part.split('-');
    let year: i64 = d_iter.next()?.parse().ok()?;
    let month: i64 = d_iter.next()?.parse().ok()?;
    let day: i64 = d_iter.next()?.parse().ok()?;
    if d_iter.next().is_some() || !(1..=12).contains(&month) || !(1..=31).contains(&day) {
        return None;
    }
    let (hms, frac_opt) = match time_part.split_once('.') {
        Some((a, b)) => (a, Some(b)),
        None => (time_part, None),
    };
    let mut t_iter = hms.split(':');
    let hour: i64 = t_iter.next()?.parse().ok()?;
    let minute: i64 = t_iter.next()?.parse().ok()?;
    let second: i64 = t_iter.next()?.parse().ok()?;
    if t_iter.next().is_some()
        || !(0..=23).contains(&hour)
        || !(0..=59).contains(&minute)
        || !(0..=60).contains(&second)
    {
        return None;
    }
    let millis: i64 = match frac_opt {
        None => 0,
        Some(f) => {
            let digits: String = f.chars().take(3).collect();
            if digits.is_empty() || !digits.chars().all(|c| c.is_ascii_digit()) {
                return None;
            }
            let padded = format!("{digits:0<3}");
            padded.parse().ok()?
        }
    };
    let y = year - if month <= 2 { 1 } else { 0 };
    let era = if y >= 0 { y } else { y - 399 } / 400;
    let yoe = y - era * 400;
    let doy = (153 * (month + if month > 2 { -3 } else { 9 }) + 2) / 5 + day - 1;
    let doe = yoe * 365 + yoe / 4 - yoe / 100 + doy;
    let days = era * 146_097 + doe - 719_468;
    Some(days * 86_400_000 + hour * 3_600_000 + minute * 60_000 + second * 1_000 + millis)
}

pub fn read_bundled_runtime_fingerprint(studio_root: &Path) -> BundledRuntimeFingerprint {
    let clean_root = normalize_windows_verbatim_path(studio_root);
    let server_version =
        fs::read_to_string(join_path_segments(&clean_root, &["apps", "server", "package.json"]))
            .ok()
            .and_then(|raw| serde_json::from_str::<serde_json::Value>(&raw).ok())
            .and_then(|v| {
                v.get("version")
                    .and_then(|s| s.as_str())
                    .map(|s| s.trim().to_string())
                    .filter(|s| !s.is_empty())
            });
    let build_meta_json = fs::read_to_string(join_path_segments(
        &clean_root,
        &["apps", "web", "dist", "build-meta.json"],
    ))
    .ok()
    .and_then(|raw| serde_json::from_str::<serde_json::Value>(&raw).ok());
    let web_build_id = build_meta_json.as_ref().and_then(|v| {
        v.get("buildId")
            .and_then(|s| s.as_str())
            .map(|s| s.trim().to_string())
            .filter(|s| !s.is_empty())
    });
    let web_built_at_ms = build_meta_json.as_ref().and_then(|v| {
        v.get("builtAtMs")
            .and_then(|n| n.as_i64())
            .or_else(|| v.get("builtAt").and_then(|s| s.as_str()).and_then(parse_iso8601_utc_ms))
    });
    BundledRuntimeFingerprint {
        server_version,
        web_build_id,
        web_built_at_ms,
    }
}

pub fn should_restart_local_server_for_update(
    probe: &LocalServerProbeInfo,
    app_version: &str,
    bundled: Option<&BundledRuntimeFingerprint>,
    has_pending_upgrade_marker: bool,
) -> bool {
    if probe.probe != LocalServerProbe::Healthy {
        return false;
    }
    // 严格防降级守卫：若本机已运行更新版本的服务端（例如源码开发态或已先行升级），绝不触发重启或覆盖降级
    if is_server_version_newer_than_app(probe.server_version.as_deref(), app_version) {
        return false;
    }
    if let Some(fp) = bundled {
        if let Some(target_ver) = fp.server_version.as_deref() {
            if is_server_version_newer_than_app(probe.server_version.as_deref(), target_ver) {
                return false;
            }
        }
    }
    if has_pending_upgrade_marker {
        return true;
    }
    // 仅当编译产物 dist 真正更新或存在待执行迁移时才需重启；源码未构建（server_source_ahead）时不盲目重启或 bootout LaunchAgent
    let effective_dist_stale = match probe.server_dist_stale {
        Some(dist_stale) => dist_stale,
        None => probe.server_code_stale && !probe.server_source_ahead,
    };
    if effective_dist_stale || probe.pending_migrations_count > 0 {
        return true;
    }
    if is_server_version_older_than_app(probe.server_version.as_deref(), app_version) {
        return true;
    }
    if let Some(fp) = bundled {
        if let Some(target_ver) = fp.server_version.as_deref() {
            if is_server_version_older_than_app(probe.server_version.as_deref(), target_ver) {
                return true;
            }
        }
        if let (Some(running_build), Some(target_build)) = (
            probe.web_build_id.as_deref(),
            fp.web_build_id.as_deref(),
        ) {
            if !running_build.is_empty()
                && !target_build.is_empty()
                && running_build != target_build
            {
                // 若双端均提供构建时间戳，仅在桌面自带构建严格更新于运行中服务时才重启（防同版本开发态回滚）
                match (probe.web_built_at_ms, fp.web_built_at_ms) {
                    (Some(running_ms), Some(target_ms)) => {
                        if target_ms > running_ms {
                            return true;
                        }
                    }
                    _ => return true,
                }
            }
        }
    }
    false
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ResolvedServerRoot {
    pub root: PathBuf,
    pub source: &'static str,
}

fn resolve_server_port() -> u16 {
    for key in ["GAMESTUDIO_PORT", "STUDIO_PORT"] {
        if let Ok(raw) = std::env::var(key) {
            if let Ok(port) = raw.trim().parse::<u16>() {
                if port > 0 {
                    return port;
                }
            }
        }
    }
    DEFAULT_PORT
}

pub fn is_server_version_older_than_app(server_version: Option<&str>, app_version: &str) -> bool {
    let Some(srv_ver) = server_version.and_then(parse_node_semver) else {
        return false;
    };
    let Some(app_ver) = parse_node_semver(app_version) else {
        return false;
    };
    srv_ver < app_ver
}

pub fn is_server_version_newer_than_app(server_version: Option<&str>, app_version: &str) -> bool {
    let Some(srv_ver) = server_version.and_then(parse_node_semver) else {
        return false;
    };
    let Some(app_ver) = parse_node_semver(app_version) else {
        return false;
    };
    srv_ver > app_ver
}

pub fn should_continue_after_no_update_response() -> bool {
    true
}

pub fn probe_local_server_info(port: u16) -> LocalServerProbeInfo {
    let down = LocalServerProbeInfo {
        probe: LocalServerProbe::Down,
        server_version: None,
        web_build_id: None,
        web_built_at_ms: None,
        server_code_stale: false,
        server_dist_stale: None,
        server_source_ahead: false,
        pending_migrations_count: 0,
        build_mismatch: false,
    };
    let occupied = LocalServerProbeInfo {
        probe: LocalServerProbe::PortOccupiedByOther,
        server_version: None,
        web_build_id: None,
        web_built_at_ms: None,
        server_code_stale: false,
        server_dist_stale: None,
        server_source_ahead: false,
        pending_migrations_count: 0,
        build_mismatch: false,
    };

    let addr = SocketAddr::from(([127, 0, 0, 1], port));
    let Ok(mut stream) = TcpStream::connect_timeout(&addr, Duration::from_millis(300)) else {
        return down;
    };
    let _ = stream.set_read_timeout(Some(Duration::from_millis(800)));
    let _ = stream.set_write_timeout(Some(Duration::from_millis(400)));

    let req = format!(
        "GET /healthz HTTP/1.1\r\nHost: 127.0.0.1:{port}\r\nConnection: close\r\nAccept: application/json\r\n\r\n"
    );
    if stream.write_all(req.as_bytes()).is_err() {
        return occupied;
    }

    let mut raw = Vec::new();
    let mut buf = [0u8; 2048];
    loop {
        match stream.read(&mut buf) {
            Ok(0) => break,
            Ok(n) => {
                raw.extend_from_slice(&buf[..n]);
                if raw.len() >= 16_384 {
                    break;
                }
            }
            Err(err)
                if err.kind() == std::io::ErrorKind::WouldBlock
                    || err.kind() == std::io::ErrorKind::TimedOut =>
            {
                if !raw.is_empty() {
                    break;
                }
                return occupied;
            }
            Err(_) => return occupied,
        }
    }

    let text = String::from_utf8_lossy(&raw);
    let Some((headers, body)) = text
        .split_once("\r\n\r\n")
        .or_else(|| text.split_once("\n\n"))
    else {
        return occupied;
    };
    let status_line = headers.lines().next().unwrap_or("");
    if !status_line.starts_with("HTTP/1.") || !status_line.contains(" 200") {
        return occupied;
    }
    let body_trimmed = body.trim();
    if let Ok(json) = serde_json::from_str::<serde_json::Value>(body_trimmed) {
        if json.get("status").and_then(|v| v.as_str()) == Some("ok") {
            let server_version = json
                .get("serverVersion")
                .and_then(|v| v.as_str())
                .map(|s| s.trim().to_string())
                .filter(|s| !s.is_empty());
            let web_build_id = json
                .get("webBuildId")
                .and_then(|v| v.as_str())
                .map(|s| s.trim().to_string())
                .filter(|s| !s.is_empty());
            let web_built_at_ms = json
                .get("webBuiltAtMs")
                .and_then(|v| v.as_i64())
                .or_else(|| {
                    json.get("webBuiltAt")
                        .and_then(|v| v.as_str())
                        .and_then(parse_iso8601_utc_ms)
                });
            let server_code_stale = json
                .get("serverCodeStale")
                .and_then(|v| v.as_bool())
                .unwrap_or(false);
            let server_dist_stale = json.get("serverDistStale").and_then(|v| v.as_bool());
            let server_source_ahead = json
                .get("serverSourceAhead")
                .and_then(|v| v.as_bool())
                .unwrap_or(false);
            let pending_migrations_count = json
                .get("pendingMigrationsCount")
                .and_then(|v| v.as_u64())
                .unwrap_or(0);
            let build_mismatch = json
                .get("buildMismatch")
                .and_then(|v| v.as_bool())
                .unwrap_or(false);
            return LocalServerProbeInfo {
                probe: LocalServerProbe::Healthy,
                server_version,
                web_build_id,
                web_built_at_ms,
                server_code_stale,
                server_dist_stale,
                server_source_ahead,
                pending_migrations_count,
                build_mismatch,
            };
        }
    }
    if body_trimmed.contains("\"status\":\"ok\"") || body_trimmed.contains("\"status\": \"ok\"") {
        return LocalServerProbeInfo {
            probe: LocalServerProbe::Healthy,
            server_version: None,
            web_build_id: None,
            web_built_at_ms: None,
            server_code_stale: false,
            server_dist_stale: None,
            server_source_ahead: false,
            pending_migrations_count: 0,
            build_mismatch: false,
        };
    }
    occupied
}

pub fn probe_local_server_health(port: u16) -> LocalServerProbe {
    probe_local_server_info(port).probe
}

fn is_local_server_listening(port: u16) -> bool {
    probe_local_server_health(port) == LocalServerProbe::Healthy
}

pub fn resolve_data_dir_with(
    explicit_env: Option<String>,
    home_dir: Option<PathBuf>,
    legacy_dir_exists: bool,
) -> PathBuf {
    if let Some(explicit) = explicit_env {
        let trimmed = explicit.trim();
        if !trimmed.is_empty() {
            return PathBuf::from(trimmed);
        }
    }
    if legacy_dir_exists {
        return PathBuf::from(LEGACY_LOCAL_DATA_DIR);
    }
    if let Some(home) = home_dir {
        return home.join(".gamestudio");
    }
    PathBuf::from(".gamestudio")
}

pub fn resolve_home_dir_with(
    home: Option<&str>,
    user_profile: Option<&str>,
    home_drive: Option<&str>,
    home_path: Option<&str>,
) -> Option<PathBuf> {
    for candidate in [home, user_profile] {
        if let Some(val) = candidate.map(str::trim).filter(|s| !s.is_empty()) {
            return Some(PathBuf::from(val));
        }
    }
    if let (Some(drive), Some(hp)) = (
        home_drive.map(str::trim).filter(|s| !s.is_empty()),
        home_path.map(str::trim).filter(|s| !s.is_empty()),
    ) {
        return Some(PathBuf::from(format!("{drive}{hp}")));
    }
    None
}

fn resolve_home_dir() -> Option<PathBuf> {
    resolve_home_dir_with(
        std::env::var("HOME").ok().as_deref(),
        std::env::var("USERPROFILE").ok().as_deref(),
        std::env::var("HOMEDRIVE").ok().as_deref(),
        std::env::var("HOMEPATH").ok().as_deref(),
    )
}

fn resolve_data_dir() -> PathBuf {
    let explicit = std::env::var("STUDIO_DATA_DIR").ok();
    let home = resolve_home_dir();
    let legacy_exists = Path::new(LEGACY_LOCAL_DATA_DIR).exists();
    resolve_data_dir_with(explicit, home, legacy_exists)
}

pub fn resolve_tmp_dir_with(
    explicit_env: Option<String>,
    data_dir: &Path,
    legacy_data_dir_exists: bool,
) -> Option<PathBuf> {
    if let Some(explicit) = explicit_env {
        let trimmed = explicit.trim();
        if !trimmed.is_empty() {
            return Some(PathBuf::from(trimmed));
        }
    }
    if legacy_data_dir_exists {
        return Some(data_dir.join("tmp"));
    }
    None
}

fn pid_file_path(data_dir: &Path) -> PathBuf {
    data_dir.join("gamestudio-server.pid")
}

fn daemon_log_path(data_dir: &Path) -> PathBuf {
    data_dir.join("server-daemon.log")
}

fn desktop_launch_log_path(data_dir: &Path) -> PathBuf {
    data_dir.join("desktop-launch.log")
}

fn append_desktop_launch_log(data_dir: &Path, message: &str) {
    let _ = fs::create_dir_all(data_dir);
    let path = desktop_launch_log_path(data_dir);
    let ts = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_secs())
        .unwrap_or(0);
    if let Ok(mut file) = OpenOptions::new().create(true).append(true).open(path) {
        let _ = writeln!(file, "[{ts}] {message}");
    }
}

fn read_log_tail(log_path: &Path, max_lines: usize) -> String {
    let Ok(raw) = fs::read_to_string(log_path) else {
        return String::new();
    };
    let lines: Vec<&str> = raw
        .lines()
        .map(str::trim)
        .filter(|line| !line.is_empty())
        .collect();
    if lines.is_empty() {
        return String::new();
    }
    let start = lines.len().saturating_sub(max_lines);
    lines[start..].join(" | ")
}

/// 读取本次启动尝试新增的日志摘要：优先保留前部错误标题行 + 后部堆栈尾行，
/// 避免较长堆栈把 `Error: ...` 顶行截断，并隔离历史日志噪音。
pub fn read_launch_failure_excerpt(
    log_path: &Path,
    start_offset: u64,
    max_lines: usize,
) -> String {
    let max_lines = max_lines.max(2);
    let raw_slice = fs::read(log_path)
        .ok()
        .map(|bytes| {
            let start = usize::try_from(start_offset).unwrap_or(bytes.len());
            if start < bytes.len() {
                String::from_utf8_lossy(&bytes[start..]).into_owned()
            } else {
                String::new()
            }
        })
        .unwrap_or_default();

    let lines: Vec<&str> = raw_slice
        .lines()
        .map(str::trim)
        .filter(|line| !line.is_empty())
        .collect();

    if lines.is_empty() {
        return read_log_tail(log_path, max_lines);
    }
    if lines.len() <= max_lines {
        return lines.join(" | ");
    }
    let head_count = 3.min(max_lines.saturating_sub(1));
    let tail_count = max_lines.saturating_sub(head_count);
    let mut selected: Vec<&str> = Vec::with_capacity(max_lines + 1);
    selected.extend_from_slice(&lines[..head_count]);
    selected.push("...");
    selected.extend_from_slice(&lines[lines.len().saturating_sub(tail_count)..]);
    selected.join(" | ")
}

fn is_windows_reserved_device_name(seg: &str) -> bool {
    let stem = seg.split('.').next().unwrap_or(seg);
    matches!(
        stem.to_ascii_uppercase().as_str(),
        "CON"
            | "PRN"
            | "AUX"
            | "NUL"
            | "COM1"
            | "COM2"
            | "COM3"
            | "COM4"
            | "COM5"
            | "COM6"
            | "COM7"
            | "COM8"
            | "COM9"
            | "LPT1"
            | "LPT2"
            | "LPT3"
            | "LPT4"
            | "LPT5"
            | "LPT6"
            | "LPT7"
            | "LPT8"
            | "LPT9"
    )
}

/// 剥离 Windows Win32 verbatim/扩展长度路径前缀（`\\?\C:\...` -> `C:\...`、
/// `\\?\UNC\server\share\...` -> `\\server\share\...`）并将混用正斜杠规范为反斜杠。
///
/// Tauri v2 在 Windows 上 `app.path().resource_dir()` 返回 `std::fs::canonicalize()`
/// 产生的 `\\?\` 路径，直接传给 Node.js v22.20+（如 v22.24.0）会在 `run_main` / `realpathSync`
/// 触发 `EISDIR: lstat 'C:\'` 崩溃（nodejs/node#60435）。
pub fn strip_windows_verbatim_prefix(raw: &str) -> String {
    let bytes = raw.as_bytes();
    let is_unc_verbatim = raw.len() >= 9
        && raw.starts_with(r"\\?\")
        && raw[4..7].eq_ignore_ascii_case("UNC")
        && matches!(bytes.get(7), Some(b'\\') | Some(b'/'));
    let is_drive_verbatim = raw.len() >= 7
        && raw.starts_with(r"\\?\")
        && bytes[4].is_ascii_alphabetic()
        && bytes[5] == b':'
        && matches!(bytes[6], b'\\' | b'/');

    if !is_unc_verbatim && !is_drive_verbatim {
        return raw.to_string();
    }

    let candidate = if is_unc_verbatim {
        format!(r"\\{}", raw[8..].replace('/', r"\"))
    } else {
        raw[4..].replace('/', r"\")
    };

    if candidate.len() >= 248 {
        return raw.to_string();
    }

    for (idx, seg) in candidate.split('\\').filter(|s| !s.is_empty()).enumerate() {
        if idx == 0 && seg.len() == 2 && seg.as_bytes()[0].is_ascii_alphabetic() && seg.as_bytes()[1] == b':' {
            continue;
        }
        if seg == "."
            || seg == ".."
            || seg.ends_with('.')
            || seg.ends_with(' ')
            || is_windows_reserved_device_name(seg)
        {
            return raw.to_string();
        }
    }

    candidate
}

fn normalize_windows_verbatim_path(path: &Path) -> PathBuf {
    let raw = path.to_string_lossy();
    let cleaned = strip_windows_verbatim_prefix(&raw);
    PathBuf::from(cleaned)
}

fn join_path_segments(base: &Path, segments: &[&str]) -> PathBuf {
    let mut out = base.to_path_buf();
    for seg in segments {
        out.push(seg);
    }
    out
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct PreparedServerLaunchPaths {
    pub root: PathBuf,
    pub node_bin: PathBuf,
    pub entry_js: PathBuf,
    pub web_dist: PathBuf,
    pub data_dir: PathBuf,
}

pub fn prepare_server_launch_paths(
    resolved_root: &Path,
    node_bin: &Path,
    data_dir: &Path,
    is_windows: bool,
) -> PreparedServerLaunchPaths {
    let root_str = strip_windows_verbatim_prefix(&resolved_root.to_string_lossy());
    let node_str = strip_windows_verbatim_prefix(&node_bin.to_string_lossy());
    let data_str = strip_windows_verbatim_prefix(&data_dir.to_string_lossy());

    if is_windows {
        let root_win = root_str.replace('/', r"\");
        let node_win = node_str.replace('/', r"\");
        let data_win = data_str.replace('/', r"\");
        let entry_win = join_subpath(&root_win, &["apps", "server", "dist", "index.js"], true);
        let web_win = join_subpath(&root_win, &["apps", "web", "dist"], true);
        return PreparedServerLaunchPaths {
            root: PathBuf::from(root_win),
            node_bin: PathBuf::from(node_win),
            entry_js: PathBuf::from(entry_win),
            web_dist: PathBuf::from(web_win),
            data_dir: PathBuf::from(data_win),
        };
    }

    let root = PathBuf::from(root_str);
    PreparedServerLaunchPaths {
        entry_js: join_path_segments(&root, &["apps", "server", "dist", "index.js"]),
        web_dist: join_path_segments(&root, &["apps", "web", "dist"]),
        root,
        node_bin: PathBuf::from(node_str),
        data_dir: PathBuf::from(data_str),
    }
}

pub fn parse_windows_netstat_listening_pids(output: &str, port: u16) -> Vec<u32> {
    let port_suffix = format!(":{port}");
    let mut pids = Vec::new();
    for line in output.lines() {
        let cols: Vec<&str> = line.split_whitespace().collect();
        if cols.len() < 5 {
            continue;
        }
        if !cols[0].eq_ignore_ascii_case("TCP") {
            continue;
        }
        if !cols[1].ends_with(&port_suffix) {
            continue;
        }
        if !cols[3].eq_ignore_ascii_case("LISTENING") {
            continue;
        }
        if let Ok(pid) = cols[4].parse::<u32>() {
            if pid > 0 && !pids.contains(&pid) {
                pids.push(pid);
            }
        }
    }
    pids
}

pub fn parse_windows_tasklist_has_pid(output: &str, pid: u32) -> bool {
    let pid_str = pid.to_string();
    for line in output.lines() {
        let trimmed = line.trim();
        if !trimmed.starts_with('"') {
            continue;
        }
        let mut fields = trimmed.split("\",\"");
        let _image = fields.next();
        if let Some(pid_field) = fields.next() {
            if pid_field.trim_matches('"').trim() == pid_str {
                return true;
            }
        }
    }
    false
}

#[cfg(windows)]
fn apply_no_window_flags(cmd: &mut Command) {
    const CREATE_NO_WINDOW: u32 = 0x0800_0000;
    cmd.creation_flags(CREATE_NO_WINDOW);
}

fn is_pid_alive(pid: u32) -> bool {
    if pid == 0 {
        return false;
    }
    #[cfg(windows)]
    {
        let mut cmd = Command::new("tasklist");
        cmd.args(["/FI", &format!("PID eq {pid}"), "/NH", "/FO", "CSV"]);
        apply_no_window_flags(&mut cmd);
        let Ok(out) = cmd.output() else {
            return false;
        };
        if !out.status.success() {
            return false;
        }
        return parse_windows_tasklist_has_pid(&String::from_utf8_lossy(&out.stdout), pid);
    }
    #[cfg(not(windows))]
    {
        Command::new("kill")
            .args(["-0", &pid.to_string()])
            .stdout(Stdio::null())
            .stderr(Stdio::null())
            .status()
            .map(|s| s.success())
            .unwrap_or(false)
    }
}

fn read_daemon_pid_for_port(data_dir: &Path, expected_port: u16) -> Option<u32> {
    let path = pid_file_path(data_dir);
    let raw = fs::read_to_string(path).ok()?;
    let trimmed = raw.trim();
    if trimmed.is_empty() {
        return None;
    }
    let pid_opt = if trimmed.starts_with('{') {
        let val = serde_json::from_str::<serde_json::Value>(trimmed).ok()?;
        if let Some(recorded_port) = val.get("port").and_then(|p| p.as_u64()) {
            if recorded_port != u64::from(expected_port) {
                return None;
            }
        }
        val.get("pid")
            .and_then(|p| p.as_u64())
            .and_then(|n| u32::try_from(n).ok())
    } else if expected_port == DEFAULT_PORT {
        trimmed.parse::<u32>().ok()
    } else {
        None
    };
    pid_opt.filter(|&pid| is_pid_alive(pid))
}

fn is_gamestudio_pid(pid: u32) -> bool {
    if pid == 0 {
        return false;
    }
    #[cfg(windows)]
    {
        let mut cmd = Command::new("powershell");
        cmd.args([
            "-NoProfile",
            "-NonInteractive",
            "-Command",
            &format!(
                "(Get-CimInstance Win32_Process -Filter \"ProcessId={pid}\").CommandLine"
            ),
        ]);
        apply_no_window_flags(&mut cmd);
        if let Ok(out) = cmd.output() {
            if out.status.success() {
                let cmdline = String::from_utf8_lossy(&out.stdout).to_lowercase();
                if cmdline.contains("apps\\server\\dist\\index.js")
                    || cmdline.contains("apps/server/dist/index.js")
                    || cmdline.contains("gamestudio")
                {
                    return true;
                }
            }
        }
        return false;
    }
    #[cfg(not(windows))]
    {
        let Ok(out) = Command::new("ps")
            .args(["-p", &pid.to_string(), "-o", "command="])
            .output()
        else {
            return false;
        };
        if !out.status.success() {
            return false;
        }
        let cmd = String::from_utf8_lossy(&out.stdout).to_lowercase();
        cmd.contains("apps/server/dist/index.js") || cmd.contains("gamestudio")
    }
}

fn find_listening_gamestudio_pid(port: u16) -> Option<u32> {
    #[cfg(windows)]
    {
        let mut cmd = Command::new("netstat");
        cmd.args(["-ano", "-p", "TCP"]);
        apply_no_window_flags(&mut cmd);
        if let Ok(out) = cmd.output() {
            if out.status.success() {
                let pids = parse_windows_netstat_listening_pids(
                    &String::from_utf8_lossy(&out.stdout),
                    port,
                );
                let recorded_pid = read_daemon_pid_for_port(&resolve_data_dir(), port);
                for pid in &pids {
                    if recorded_pid == Some(*pid) || is_gamestudio_pid(*pid) {
                        return Some(*pid);
                    }
                }
            }
        }
        return read_daemon_pid_for_port(&resolve_data_dir(), port);
    }
    #[cfg(not(windows))]
    {
        let arg = format!("-tiTCP:{port}");
        let out = Command::new("lsof")
            .args(["-nP", &arg, "-sTCP:LISTEN"])
            .output()
            .ok()?;
        if !out.status.success() {
            return None;
        }
        for line in String::from_utf8_lossy(&out.stdout).lines() {
            if let Ok(pid) = line.trim().parse::<u32>() {
                if is_gamestudio_pid(pid) {
                    return Some(pid);
                }
            }
        }
        None
    }
}

fn parent_dir_str(raw: &str, is_windows: bool) -> Option<String> {
    let trimmed = raw.trim();
    if trimmed.is_empty() {
        return None;
    }
    if is_windows {
        let idx = trimmed.rfind(['\\', '/'])?;
        if idx == 0 {
            return Some(trimmed[..1].to_string());
        }
        if idx == 2 && trimmed.as_bytes().get(1) == Some(&b':') {
            return Some(trimmed[..=idx].to_string());
        }
        return Some(trimmed[..idx].to_string());
    }
    Path::new(trimmed)
        .parent()
        .map(|p| p.to_string_lossy().into_owned())
        .filter(|s| !s.is_empty())
}

fn join_subpath(base: &str, segments: &[&str], is_windows: bool) -> String {
    let sep = if is_windows { '\\' } else { '/' };
    let mut out = base.trim_end_matches(['\\', '/']).to_string();
    for seg in segments {
        if !out.is_empty() {
            out.push(sep);
        }
        out.push_str(seg);
    }
    out
}

pub fn build_enriched_path_with(
    node_bin: &Path,
    is_windows: bool,
    home_dir: Option<&str>,
    app_data: Option<&str>,
    local_app_data: Option<&str>,
    existing_path: Option<&str>,
) -> String {
    let mut parts: Vec<String> = Vec::new();
    let clean_node_str = if is_windows {
        strip_windows_verbatim_prefix(&node_bin.to_string_lossy())
    } else {
        node_bin.to_string_lossy().into_owned()
    };
    if let Some(parent) = parent_dir_str(&clean_node_str, is_windows) {
        parts.push(parent);
    }

    if is_windows {
        if let Some(home_raw) = home_dir.map(str::trim).filter(|s| !s.is_empty()) {
            let home = strip_windows_verbatim_prefix(home_raw);
            parts.push(join_subpath(&home, &[".opencode", "bin"], true));
            parts.push(join_subpath(&home, &[".local", "bin"], true));
            parts.push(join_subpath(&home, &[".antigravity", "bin"], true));
            parts.push(join_subpath(&home, &[".bun", "bin"], true));
            parts.push(join_subpath(&home, &["scoop", "shims"], true));
        }
        if let Some(ad_raw) = app_data.map(str::trim).filter(|s| !s.is_empty()) {
            let ad = strip_windows_verbatim_prefix(ad_raw);
            parts.push(join_subpath(&ad, &["npm"], true));
        }
        if let Some(lad_raw) = local_app_data.map(str::trim).filter(|s| !s.is_empty()) {
            let lad = strip_windows_verbatim_prefix(lad_raw);
            parts.push(join_subpath(&lad, &["Programs", "Antigravity", "bin"], true));
            parts.push(join_subpath(&lad, &["pnpm"], true));
        }
        if let Some(existing) = existing_path {
            for raw in existing.split(';') {
                let clean = strip_windows_verbatim_prefix(raw.trim().trim_matches('"').trim());
                if !clean.is_empty() {
                    parts.push(clean);
                }
            }
        }
    } else {
        if let Some(home) = home_dir.map(str::trim).filter(|s| !s.is_empty()) {
            parts.push(join_subpath(home, &[".local", "bin"], false));
        }
        parts.push("/opt/homebrew/bin".to_string());
        parts.push("/usr/local/bin".to_string());
        if let Some(existing) = existing_path {
            for raw in existing.split(':') {
                let clean = raw.trim();
                if !clean.is_empty() {
                    parts.push(clean.to_string());
                }
            }
        }
        for sys in ["/usr/bin", "/bin", "/usr/sbin", "/sbin"] {
            parts.push(sys.to_string());
        }
    }

    let mut deduped: Vec<String> = Vec::new();
    let mut seen: Vec<String> = Vec::new();
    for p in parts {
        let clean = p.trim();
        if clean.is_empty() {
            continue;
        }
        let key = if is_windows {
            clean.to_lowercase()
        } else {
            clean.to_string()
        };
        if !seen.contains(&key) {
            seen.push(key);
            deduped.push(clean.to_string());
        }
    }

    let joined = deduped.join(if is_windows { ";" } else { ":" });
    if joined.is_empty() {
        existing_path.unwrap_or("").to_string()
    } else {
        joined
    }
}

fn build_enriched_path(node_bin: &Path) -> String {
    let home = resolve_home_dir().map(|p| p.to_string_lossy().into_owned());
    let app_data = std::env::var("APPDATA").ok();
    let local_app_data = std::env::var("LOCALAPPDATA").ok();
    let existing = std::env::var("PATH").ok();
    build_enriched_path_with(
        node_bin,
        cfg!(windows),
        home.as_deref(),
        app_data.as_deref(),
        local_app_data.as_deref(),
        existing.as_deref(),
    )
}

pub fn parse_node_semver(raw: &str) -> Option<(u64, u64, u64)> {
    let trimmed = raw.trim().trim_start_matches('v').trim_start_matches('V');
    if trimmed.is_empty() {
        return None;
    }
    let core = trimmed.split(['-', '+']).next().unwrap_or("");
    let mut parts = core.split('.');
    let major = parts.next()?.parse::<u64>().ok()?;
    let minor = parts.next().and_then(|p| p.parse::<u64>().ok()).unwrap_or(0);
    let patch = parts.next().and_then(|p| p.parse::<u64>().ok()).unwrap_or(0);
    Some((major, minor, patch))
}

fn find_semver_node_in_dir(
    versions_dir: &Path,
    bin_rel_path: &str,
) -> Option<PathBuf> {
    let entries = fs::read_dir(versions_dir).ok()?;
    let mut candidates: Vec<((u64, u64, u64), PathBuf)> = Vec::new();
    for entry in entries.flatten() {
        let dir_name = entry.file_name().to_string_lossy().into_owned();
        if let Some(ver) = parse_node_semver(&dir_name) {
            let candidate = entry.path().join(bin_rel_path);
            if candidate.is_file() {
                candidates.push((ver, candidate));
            }
        }
    }
    candidates.sort_by(|a, b| b.0.cmp(&a.0));
    candidates.into_iter().next().map(|(_, p)| p)
}

pub fn find_node_binary_for_root_with(
    studio_root: &Path,
    explicit_node_env: Option<&str>,
    path_env: Option<&str>,
    home_dir: Option<&Path>,
    static_candidates: &[&Path],
) -> Option<PathBuf> {
    if let Some(explicit) = explicit_node_env {
        let trimmed = explicit.trim();
        if !trimmed.is_empty() {
            let p = normalize_windows_verbatim_path(&PathBuf::from(trimmed));
            if p.is_file() {
                return Some(p);
            }
        }
    }

    let clean_root = normalize_windows_verbatim_path(studio_root);
    let bin_name = if cfg!(windows) { "node.exe" } else { "node" };
    if !clean_root.as_os_str().is_empty() {
        let bundled = clean_root.join("bin").join(bin_name);
        if bundled.is_file() {
            return Some(bundled);
        }
    }

    if let Some(raw_path) = path_env {
        for dir in std::env::split_paths(raw_path) {
            let candidate = dir.join(bin_name);
            if candidate.is_file() {
                return Some(candidate);
            }
        }
    }
    for static_candidate in static_candidates {
        if static_candidate.is_file() {
            return Some(static_candidate.to_path_buf());
        }
    }

    if let Some(home) = home_dir {
        for rel in [
            ".volta/bin/node",
            ".local/share/mise/shims/node",
            ".asdf/shims/node",
            ".nodenv/shims/node",
        ] {
            let shim = home.join(rel);
            if shim.is_file() {
                return Some(shim);
            }
        }

        let nvm_dir = home.join(".nvm/versions/node");
        let nvm_bin_rel = if cfg!(windows) { "node.exe" } else { "bin/node" };
        if let Some(found) = find_semver_node_in_dir(&nvm_dir, nvm_bin_rel) {
            return Some(found);
        }

        for fnm_rel in [
            ".local/share/fnm/node-versions",
            "Library/Application Support/fnm/node-versions",
        ] {
            let fnm_dir = home.join(fnm_rel);
            if let Some(found) = find_semver_node_in_dir(&fnm_dir, "installation/bin/node") {
                return Some(found);
            }
        }
    }

    #[cfg(windows)]
    {
        for env_key in [
            "ProgramFiles",
            "ProgramFiles(x86)",
            "LOCALAPPDATA",
            "NVM_SYMLINK",
        ] {
            if let Ok(raw) = std::env::var(env_key) {
                let base = raw.trim();
                if base.is_empty() {
                    continue;
                }
                for candidate in [
                    PathBuf::from(base).join("nodejs").join("node.exe"),
                    PathBuf::from(base)
                        .join("Programs")
                        .join("nodejs")
                        .join("node.exe"),
                    PathBuf::from(base).join("node.exe"),
                ] {
                    if candidate.is_file() {
                        return Some(candidate);
                    }
                }
            }
        }
        let default_win = PathBuf::from("C:\\Program Files\\nodejs\\node.exe");
        if default_win.is_file() {
            return Some(default_win);
        }
    }

    None
}

fn find_node_binary_for_root(studio_root: &Path) -> Option<PathBuf> {
    let explicit = std::env::var("GAMESTUDIO_NODE_BIN").ok();
    let path_env = std::env::var("PATH").ok();
    let home = resolve_home_dir();
    let static_candidates: &[&Path] = if cfg!(windows) {
        &[]
    } else {
        &[
            Path::new("/opt/homebrew/bin/node"),
            Path::new("/usr/local/bin/node"),
        ]
    };
    find_node_binary_for_root_with(
        studio_root,
        explicit.as_deref(),
        path_env.as_deref(),
        home.as_deref(),
        static_candidates,
    )
}

#[cfg(test)]
fn find_node_binary() -> Option<PathBuf> {
    find_node_binary_for_root(Path::new(""))
}

fn has_server_entry(dir: &Path) -> bool {
    let clean = normalize_windows_verbatim_path(dir);
    join_path_segments(&clean, &["apps", "server", "dist", "index.js"]).is_file()
}

pub fn resolve_studio_root_with(
    explicit_env: Option<String>,
    cwd: Option<&Path>,
    exe_path: Option<&Path>,
    resource_dir: Option<&Path>,
    legacy_root: Option<&Path>,
) -> Option<ResolvedServerRoot> {
    if let Some(explicit) = explicit_env {
        let trimmed = explicit.trim();
        if !trimmed.is_empty() {
            let p = normalize_windows_verbatim_path(&PathBuf::from(trimmed));
            if has_server_entry(&p) {
                return Some(ResolvedServerRoot {
                    root: p,
                    source: "env",
                });
            }
        }
    }

    if let Some(cwd_path) = cwd {
        let clean_cwd = normalize_windows_verbatim_path(cwd_path);
        for ancestor in clean_cwd.ancestors().take(7) {
            if has_server_entry(ancestor) {
                return Some(ResolvedServerRoot {
                    root: ancestor.to_path_buf(),
                    source: "cwd",
                });
            }
        }
    }

    if let Some(res_dir) = resource_dir {
        let clean_res = normalize_windows_verbatim_path(res_dir);
        for candidate in [
            clean_res.join("server-runtime"),
            join_path_segments(&clean_res, &["resources", "server-runtime"]),
        ] {
            if has_server_entry(&candidate) {
                return Some(ResolvedServerRoot {
                    root: candidate,
                    source: "bundled",
                });
            }
        }
    }

    if let Some(exe) = exe_path {
        let clean_exe = normalize_windows_verbatim_path(exe);
        if let Some(contents_dir) = clean_exe.parent().and_then(Path::parent) {
            let mac_bundled = join_path_segments(contents_dir, &["Resources", "server-runtime"]);
            if has_server_entry(&mac_bundled) {
                return Some(ResolvedServerRoot {
                    root: mac_bundled,
                    source: "bundled",
                });
            }
        }
        if let Some(exe_parent) = clean_exe.parent() {
            let sibling_bundled = exe_parent.join("server-runtime");
            if has_server_entry(&sibling_bundled) {
                return Some(ResolvedServerRoot {
                    root: sibling_bundled,
                    source: "bundled",
                });
            }
            for ancestor in exe_parent.ancestors().take(9) {
                if has_server_entry(ancestor) {
                    return Some(ResolvedServerRoot {
                        root: ancestor.to_path_buf(),
                        source: "exe_ancestor",
                    });
                }
            }
        }
    }

    if let Some(legacy) = legacy_root {
        let clean_legacy = normalize_windows_verbatim_path(legacy);
        if has_server_entry(&clean_legacy) {
            return Some(ResolvedServerRoot {
                root: clean_legacy,
                source: "legacy",
            });
        }
    }

    None
}

fn resolve_studio_root(resource_dir: Option<&Path>) -> Option<ResolvedServerRoot> {
    let explicit = std::env::var("GAMESTUDIO_ROOT").ok();
    let cwd = std::env::current_dir().ok();
    let exe = std::env::current_exe().ok();
    let disable_legacy =
        std::env::var("GAMESTUDIO_DISABLE_LEGACY_ROOT").ok().as_deref() == Some("1");
    let legacy = if disable_legacy {
        None
    } else {
        Some(Path::new(LEGACY_LOCAL_STUDIO_ROOT))
    };
    resolve_studio_root_with(
        explicit,
        cwd.as_deref(),
        exe.as_deref(),
        resource_dir,
        legacy,
    )
}

fn current_app_bundle_path() -> Option<PathBuf> {
    let exe = normalize_windows_verbatim_path(&std::env::current_exe().ok()?);
    for ancestor in exe.ancestors() {
        if ancestor.extension().and_then(|e| e.to_str()) == Some("app") {
            return Some(ancestor.to_path_buf());
        }
    }
    exe.parent().map(Path::to_path_buf)
}

fn is_install_dir_writable() -> bool {
    let Some(bundle_path) = current_app_bundle_path() else {
        return true;
    };
    let parent = bundle_path.parent().unwrap_or(&bundle_path);
    let probe = parent.join(format!(".gamestudio-write-probe-{}", std::process::id()));
    match OpenOptions::new().write(true).create_new(true).open(&probe) {
        Ok(_) => {
            let _ = fs::remove_file(&probe);
            true
        }
        Err(_) => false,
    }
}

fn spawn_local_server(
    state: &DesktopState,
    resource_dir: Option<&Path>,
) -> Result<bool, String> {
    spawn_local_server_on_port_with(
        state,
        resolve_server_port(),
        resource_dir,
        Duration::from_secs(15),
    )
}

fn spawn_local_server_on_port_with(
    state: &DesktopState,
    port: u16,
    resource_dir: Option<&Path>,
    startup_timeout: Duration,
) -> Result<bool, String> {
    spawn_local_server_on_port_with_context(
        state,
        port,
        resource_dir,
        None,
        None,
        startup_timeout,
    )
}

fn spawn_local_server_on_port_with_context(
    state: &DesktopState,
    port: u16,
    resource_dir: Option<&Path>,
    data_dir_override: Option<&Path>,
    cwd_override: Option<&Path>,
    startup_timeout: Duration,
) -> Result<bool, String> {
    match probe_local_server_health(port) {
        LocalServerProbe::Healthy => {
            let existing_pid = find_listening_gamestudio_pid(port);
            if let Ok(mut pid_guard) = state.daemon_pid.lock() {
                *pid_guard = existing_pid;
            }
            if let Ok(mut managed) = state.managed_server.lock() {
                *managed = false;
            }
            if let Ok(mut src) = state.server_source.lock() {
                *src = Some("already_running".to_string());
            }
            if let Ok(mut err_guard) = state.last_server_error.lock() {
                *err_guard = None;
            }
            return Ok(false);
        }
        LocalServerProbe::PortOccupiedByOther => {
            return Err(format!(
                "本地端口 {port} 已被其他非 GameStudio 服务占用，请释放该端口或配置远程服务端"
            ));
        }
        LocalServerProbe::Down => {}
    }

    let resolved = if let Some(cwd_path) = cwd_override {
        let exe = std::env::current_exe().ok();
        resolve_studio_root_with(None, Some(cwd_path), exe.as_deref(), resource_dir, None)
    } else {
        resolve_studio_root(resource_dir)
    }
    .ok_or_else(|| {
        "未找到内置或本地 GameStudio 服务端运行目录（server-runtime / GAMESTUDIO_ROOT）"
            .to_string()
    })?;
    let data_dir_raw = data_dir_override
        .map(Path::to_path_buf)
        .unwrap_or_else(resolve_data_dir);
    let node_bin_raw = find_node_binary_for_root(&resolved.root)
        .ok_or_else(|| "未找到本机或内置 Node.js 运行环境".to_string())?;
    let launch = prepare_server_launch_paths(
        &resolved.root,
        &node_bin_raw,
        &data_dir_raw,
        cfg!(windows),
    );
    if !launch.entry_js.is_file() {
        return Err(format!("服务端入口不存在: {}", launch.entry_js.display()));
    }
    let _ = fs::create_dir_all(&launch.data_dir);
    let log_path = daemon_log_path(&launch.data_dir);
    let log_start_offset = fs::metadata(&log_path).map(|m| m.len()).unwrap_or(0);

    let (stdout_stdio, stderr_stdio) = match OpenOptions::new()
        .create(true)
        .append(true)
        .open(&log_path)
    {
        Ok(file) => match file.try_clone() {
            Ok(cloned) => (Stdio::from(file), Stdio::from(cloned)),
            Err(_) => (Stdio::from(file), Stdio::null()),
        },
        Err(_) => (Stdio::null(), Stdio::null()),
    };

    let enriched_path = build_enriched_path(&launch.node_bin);

    append_desktop_launch_log(
        &launch.data_dir,
        &format!(
            "spawning local server on :{port} (source={}, node={}, entry={}, cwd={})",
            resolved.source,
            launch.node_bin.display(),
            launch.entry_js.display(),
            launch.root.display(),
        ),
    );

    let mut cmd = Command::new(&launch.node_bin);
    cmd.arg(&launch.entry_js)
        .current_dir(&launch.root)
        .env("STUDIO_DATA_DIR", &launch.data_dir)
        .env("STUDIO_HOST", "0.0.0.0")
        .env("STUDIO_PORT", port.to_string())
        .env("PATH", enriched_path)
        .stdin(Stdio::null())
        .stdout(stdout_stdio)
        .stderr(stderr_stdio);

    if launch.web_dist.join("index.html").is_file() {
        cmd.env("STUDIO_WEB_DIST_DIR", &launch.web_dist);
    }

    if let Ok(admin_pwd) = std::env::var("STUDIO_ADMIN_PASSWORD") {
        let trimmed = admin_pwd.trim();
        if !trimmed.is_empty() {
            cmd.env("STUDIO_ADMIN_PASSWORD", trimmed);
        }
    }

    if let Some(tmp_dir) = resolve_tmp_dir_with(
        std::env::var("TMPDIR").ok(),
        &launch.data_dir,
        Path::new(LEGACY_LOCAL_DATA_DIR).exists(),
    ) {
        let clean_tmp = normalize_windows_verbatim_path(&tmp_dir);
        let _ = fs::create_dir_all(&clean_tmp);
        cmd.env("TMPDIR", clean_tmp);
    }

    #[cfg(unix)]
    {
        // Detach server daemon into its own process group so desktop UI quits/reinstalls/updates
        // never terminate active background workers (Orca-style decoupled daemon model).
        cmd.process_group(0);
    }

    #[cfg(windows)]
    {
        cmd.creation_flags(windows_detached_server_creation_flags());
    }

    let mut child = cmd
        .spawn()
        .map_err(|err| format!("启动本机 GameStudio Server 失败: {err}"))?;
    let pid = child.id();

    if let Ok(mut pid_guard) = state.daemon_pid.lock() {
        *pid_guard = Some(pid);
    }
    if let Ok(mut managed) = state.managed_server.lock() {
        *managed = true;
    }
    if let Ok(mut src) = state.server_source.lock() {
        *src = Some(resolved.source.to_string());
    }

    let deadline = Instant::now() + startup_timeout;
    while Instant::now() < deadline {
        match probe_local_server_health(port) {
            LocalServerProbe::Healthy => {
                if let Ok(mut err_guard) = state.last_server_error.lock() {
                    *err_guard = None;
                }
                return Ok(true);
            }
            LocalServerProbe::PortOccupiedByOther => {
                let _ = child.kill();
                let _ = child.wait();
                return Err(format!("本地端口 {port} 已被其他进程占用"));
            }
            LocalServerProbe::Down => {}
        }

        match child.try_wait() {
            Ok(Some(status)) => {
                let tail = read_launch_failure_excerpt(&log_path, log_start_offset, 10);
                if let Ok(mut pid_guard) = state.daemon_pid.lock() {
                    *pid_guard = None;
                }
                if let Ok(mut managed) = state.managed_server.lock() {
                    *managed = false;
                }
                return Err(if tail.is_empty() {
                    format!(
                        "本机服务端启动后立即退出（exit={status}），请查看日志: {}",
                        log_path.display()
                    )
                } else {
                    format!("本机服务端启动后立即退出（exit={status}）：{tail}")
                });
            }
            Ok(None) | Err(_) => {}
        }

        std::thread::sleep(Duration::from_millis(120));
    }

    if probe_local_server_health(port) == LocalServerProbe::Healthy {
        if let Ok(mut err_guard) = state.last_server_error.lock() {
            *err_guard = None;
        }
        return Ok(true);
    }

    let tail = read_launch_failure_excerpt(&log_path, log_start_offset, 10);
    Err(if tail.is_empty() {
        format!(
            "等待本机服务端 (:{port}) 就绪超时，请查看日志: {}",
            log_path.display()
        )
    } else {
        format!("等待本机服务端 (:{port}) 就绪超时：{tail}")
    })
}

fn stop_daemon_server_gracefully(state: &DesktopState) {
    let port = resolve_server_port();
    let target_pid = find_listening_gamestudio_pid(port)
        .or_else(|| state.daemon_pid.lock().ok().and_then(|g| *g))
        .or_else(|| read_daemon_pid_for_port(&resolve_data_dir(), port));

    if let Some(pid) = target_pid.filter(|&p| p > 0) {
        let pid_str = pid.to_string();
        #[cfg(windows)]
        {
            let mut graceful = Command::new("taskkill");
            graceful
                .args(["/PID", &pid_str, "/T"])
                .stdout(Stdio::null())
                .stderr(Stdio::null());
            apply_no_window_flags(&mut graceful);
            let _ = graceful.status();

            let deadline = Instant::now() + Duration::from_secs(4);
            while Instant::now() < deadline {
                if !is_pid_alive(pid) && !is_local_server_listening(port) {
                    break;
                }
                std::thread::sleep(Duration::from_millis(120));
            }

            if is_pid_alive(pid) || is_local_server_listening(port) {
                let mut forced = Command::new("taskkill");
                forced
                    .args(["/PID", &pid_str, "/T", "/F"])
                    .stdout(Stdio::null())
                    .stderr(Stdio::null());
                apply_no_window_flags(&mut forced);
                let _ = forced.status();
                let kill_deadline = Instant::now() + Duration::from_millis(1200);
                while Instant::now() < kill_deadline {
                    if !is_pid_alive(pid) && !is_local_server_listening(port) {
                        break;
                    }
                    std::thread::sleep(Duration::from_millis(60));
                }
            }
        }

        #[cfg(not(windows))]
        {
            let _ = Command::new("kill")
                .args(["-TERM", &pid_str])
                .stdout(Stdio::null())
                .stderr(Stdio::null())
                .status();

            let deadline = Instant::now() + Duration::from_secs(8);
            while Instant::now() < deadline {
                if !is_pid_alive(pid) && !is_local_server_listening(port) {
                    break;
                }
                std::thread::sleep(Duration::from_millis(120));
            }

            if is_pid_alive(pid) {
                let _ = Command::new("kill")
                    .args(["-KILL", &pid_str])
                    .stdout(Stdio::null())
                    .stderr(Stdio::null())
                    .status();
                let kill_deadline = Instant::now() + Duration::from_millis(600);
                while Instant::now() < kill_deadline {
                    if !is_pid_alive(pid) {
                        break;
                    }
                    std::thread::sleep(Duration::from_millis(60));
                }
            }
        }
    }

    if let Ok(mut pid_guard) = state.daemon_pid.lock() {
        *pid_guard = None;
    }
    if let Ok(mut managed) = state.managed_server.lock() {
        *managed = false;
    }
}

#[cfg(target_os = "macos")]
fn launch_agent_plist_path() -> Option<PathBuf> {
    std::env::var("HOME")
        .ok()
        .map(|h| h.trim().to_string())
        .filter(|h| !h.is_empty())
        .map(|home| {
            PathBuf::from(home)
                .join("Library")
                .join("LaunchAgents")
                .join(format!("{LAUNCH_AGENT_LABEL}.plist"))
        })
}

#[cfg(target_os = "macos")]
fn current_uid_string() -> Option<String> {
    let out = Command::new("id").arg("-u").output().ok()?;
    if !out.status.success() {
        return None;
    }
    let uid = String::from_utf8_lossy(&out.stdout).trim().to_string();
    if uid.is_empty() {
        None
    } else {
        Some(uid)
    }
}

#[cfg(target_os = "macos")]
fn is_launch_agent_loaded(uid: &str) -> bool {
    let service = format!("gui/{uid}/{LAUNCH_AGENT_LABEL}");
    Command::new("launchctl")
        .args(["print", &service])
        .stdout(Stdio::null())
        .stderr(Stdio::null())
        .status()
        .map(|s| s.success())
        .unwrap_or(false)
}

#[cfg(target_os = "macos")]
fn wait_for_local_server_listening(port: u16, timeout: Duration) -> bool {
    let deadline = Instant::now() + timeout;
    while Instant::now() < deadline {
        if is_local_server_listening(port) {
            return true;
        }
        std::thread::sleep(Duration::from_millis(120));
    }
    is_local_server_listening(port)
}

fn unescape_plist_xml(raw: &str) -> String {
    raw.replace("&amp;", "&")
        .replace("&lt;", "<")
        .replace("&gt;", ">")
        .replace("&quot;", "\"")
        .replace("&apos;", "'")
}

pub fn plist_program_arguments_exist(plist_content: &str) -> bool {
    let Some(key_idx) = plist_content.find("<key>ProgramArguments</key>") else {
        return false;
    };
    let after_key = &plist_content[key_idx..];
    let Some(arr_start) = after_key.find("<array>") else {
        return false;
    };
    let after_arr = &after_key[arr_start + "<array>".len()..];
    let Some(arr_end) = after_arr.find("</array>") else {
        return false;
    };
    let array_body = &after_arr[..arr_end];

    let mut args = Vec::new();
    let mut rest = array_body;
    while let Some(open_idx) = rest.find("<string>") {
        let after_open = &rest[open_idx + "<string>".len()..];
        let Some(close_idx) = after_open.find("</string>") else {
            break;
        };
        let raw_val = after_open[..close_idx].trim();
        args.push(unescape_plist_xml(raw_val));
        rest = &after_open[close_idx + "</string>".len()..];
    }

    if args.len() < 2 {
        return false;
    }
    Path::new(&args[0]).is_file() && Path::new(&args[1]).is_file()
}

#[cfg(target_os = "macos")]
fn launch_agent_disabled_by_env() -> bool {
    std::env::var("GAMESTUDIO_DISABLE_LAUNCH_AGENT")
        .ok()
        .as_deref()
        == Some("1")
}

#[cfg(target_os = "macos")]
fn launch_agent_has_valid_plist() -> bool {
    let Some(plist_path) = launch_agent_plist_path().filter(|p| p.is_file()) else {
        return false;
    };
    let Ok(content) = fs::read_to_string(plist_path) else {
        return false;
    };
    plist_program_arguments_exist(&content)
}

#[cfg(target_os = "macos")]
fn try_start_via_launch_agent(port: u16) -> bool {
    if port != DEFAULT_PORT || launch_agent_disabled_by_env() {
        return false;
    }
    let Some(plist_path) = launch_agent_plist_path().filter(|p| p.is_file()) else {
        return false;
    };
    let Ok(content) = fs::read_to_string(&plist_path) else {
        return false;
    };
    if !plist_program_arguments_exist(&content) {
        return false;
    }
    let Some(uid) = current_uid_string() else {
        return false;
    };
    let domain = format!("gui/{uid}");
    let service = format!("{domain}/{LAUNCH_AGENT_LABEL}");

    if !is_launch_agent_loaded(&uid) {
        let Some(plist_str) = plist_path.to_str() else {
            return false;
        };
        let bootstrapped = Command::new("launchctl")
            .args(["bootstrap", &domain, plist_str])
            .stdout(Stdio::null())
            .stderr(Stdio::null())
            .status()
            .map(|s| s.success())
            .unwrap_or(false);
        if !bootstrapped && !is_launch_agent_loaded(&uid) {
            return false;
        }
    }

    let kicked = Command::new("launchctl")
        .args(["kickstart", &service])
        .stdout(Stdio::null())
        .stderr(Stdio::null())
        .status()
        .map(|s| s.success())
        .unwrap_or(false);
    if !kicked && !is_launch_agent_loaded(&uid) {
        return false;
    }

    wait_for_local_server_listening(port, Duration::from_secs(10))
}

#[cfg(target_os = "macos")]
fn try_restart_via_launch_agent(port: u16) -> bool {
    if port != DEFAULT_PORT || launch_agent_disabled_by_env() {
        return false;
    }
    let Some(plist_path) = launch_agent_plist_path().filter(|p| p.is_file()) else {
        return false;
    };
    let Ok(content) = fs::read_to_string(&plist_path) else {
        return false;
    };
    if !plist_program_arguments_exist(&content) {
        return false;
    }
    let Some(uid) = current_uid_string() else {
        return false;
    };
    let domain = format!("gui/{uid}");
    let service = format!("{domain}/{LAUNCH_AGENT_LABEL}");

    if is_launch_agent_loaded(&uid) {
        let kicked = Command::new("launchctl")
            .args(["kickstart", "-k", &service])
            .stdout(Stdio::null())
            .stderr(Stdio::null())
            .status()
            .map(|s| s.success())
            .unwrap_or(false);
        if kicked && wait_for_local_server_listening(port, Duration::from_secs(10)) {
            return true;
        }
    }

    let Some(plist_str) = plist_path.to_str() else {
        return false;
    };
    let _ = Command::new("launchctl")
        .args(["bootstrap", &domain, plist_str])
        .stdout(Stdio::null())
        .stderr(Stdio::null())
        .status();
    let kicked = Command::new("launchctl")
        .args(["kickstart", "-k", &service])
        .stdout(Stdio::null())
        .stderr(Stdio::null())
        .status()
        .map(|s| s.success())
        .unwrap_or(false);
    if !kicked && !is_launch_agent_loaded(&uid) {
        return false;
    }

    wait_for_local_server_listening(port, Duration::from_secs(10))
}

#[cfg(target_os = "macos")]
fn dev_keep_launch_agent_enabled() -> bool {
    std::env::var("GAMESTUDIO_DEV_KEEP_LAUNCHD")
        .map(|v| matches!(v.trim().to_ascii_lowercase().as_str(), "1" | "true" | "yes"))
        .unwrap_or(false)
}

#[cfg(target_os = "macos")]
fn try_bootout_launch_agent() {
    if resolve_server_port() != DEFAULT_PORT
        || launch_agent_disabled_by_env()
        || dev_keep_launch_agent_enabled()
    {
        return;
    }
    let Some(uid) = current_uid_string() else {
        return;
    };
    let service = format!("gui/{uid}/{LAUNCH_AGENT_LABEL}");
    let _ = Command::new("launchctl")
        .args(["bootout", &service])
        .stdout(Stdio::null())
        .stderr(Stdio::null())
        .status();
    let deadline = Instant::now() + Duration::from_secs(3);
    while Instant::now() < deadline {
        if !is_launch_agent_loaded(&uid) {
            break;
        }
        std::thread::sleep(Duration::from_millis(100));
    }
}

#[cfg(not(target_os = "macos"))]
fn try_bootout_launch_agent() {}

/// 看门狗自愈判定：仅当端口不可达、连续异常 >=2 次、用户未主动退出服务且距上次尝试 >=15s 时拉起。
pub fn should_attempt_server_revive(
    is_listening: bool,
    consecutive_down: u32,
    user_stopped: bool,
    secs_since_last_attempt: Option<u64>,
) -> bool {
    should_attempt_server_revive_with_update(
        is_listening,
        consecutive_down,
        user_stopped,
        false,
        secs_since_last_attempt,
    )
}

/// 看门狗自愈判定（含在线更新期保护）：更新安装/停服期间严禁看门狗提前复活旧版服务端。
pub fn should_attempt_server_revive_with_update(
    is_listening: bool,
    consecutive_down: u32,
    user_stopped: bool,
    is_updating: bool,
    secs_since_last_attempt: Option<u64>,
) -> bool {
    if is_listening || user_stopped || is_updating || consecutive_down < 2 {
        return false;
    }
    match secs_since_last_attempt {
        Some(secs) => secs >= 15,
        None => true,
    }
}

fn ensure_local_server_inner(
    state: &DesktopState,
    resource_dir: Option<&Path>,
) -> Result<bool, String> {
    let port = resolve_server_port();
    let app_version = env!("CARGO_PKG_VERSION");
    let data_dir = resolve_data_dir();
    let resolved_root = resolve_studio_root(resource_dir);
    let bundled_fp = resolved_root
        .as_ref()
        .map(|r| read_bundled_runtime_fingerprint(&r.root));
    let pending_upgrade = has_pending_server_upgrade_marker(&data_dir, app_version);
    let probe_info = probe_local_server_info(port);
    if probe_info.probe == LocalServerProbe::Healthy {
        let needs_restart = resolved_root.is_some()
            && should_restart_local_server_for_update(
                &probe_info,
                app_version,
                bundled_fp.as_ref(),
                pending_upgrade,
            );

        if !needs_restart {
            if state.daemon_pid.lock().map(|g| g.is_none()).unwrap_or(false) {
                if let Some(pid) = find_listening_gamestudio_pid(port) {
                    if let Ok(mut pid_guard) = state.daemon_pid.lock() {
                        *pid_guard = Some(pid);
                    }
                }
            }
            if let Ok(mut src) = state.server_source.lock() {
                if src.is_none() {
                    *src = Some("already_running".to_string());
                }
            }
            if let Ok(mut err_guard) = state.last_server_error.lock() {
                *err_guard = None;
            }
            return Ok(false);
        }
    }

    let _guard = state
        .spawn_lock
        .lock()
        .map_err(|_| "服务启动锁异常".to_string())?;
    let mut skip_launch_agent = false;
    let recheck = probe_local_server_info(port);
    if recheck.probe == LocalServerProbe::Healthy {
        let pending_upgrade_recheck = has_pending_server_upgrade_marker(&data_dir, app_version);
        let needs_restart = resolved_root.is_some()
            && should_restart_local_server_for_update(
                &recheck,
                app_version,
                bundled_fp.as_ref(),
                pending_upgrade_recheck,
            );
        if !needs_restart {
            if let Ok(mut err_guard) = state.last_server_error.lock() {
                *err_guard = None;
            }
            return Ok(false);
        }
        append_desktop_launch_log(
            &data_dir,
            &format!(
                "stopping stale local server v{} (webBuildId={:?}, stale={}, migrations={}, pendingUpgrade={}) on :{port} before launching v{app_version}",
                recheck.server_version.as_deref().unwrap_or("unknown"),
                recheck.web_build_id,
                recheck.server_code_stale,
                recheck.pending_migrations_count,
                pending_upgrade_recheck,
            ),
        );
        #[cfg(target_os = "macos")]
        {
            if try_restart_via_launch_agent(port) {
                let recheck_after_restart = probe_local_server_info(port);
                let still_needs_restart = should_restart_local_server_for_update(
                    &recheck_after_restart,
                    app_version,
                    bundled_fp.as_ref(),
                    false,
                );
                let should_bootout_launch_agent = still_needs_restart
                    && !dev_keep_launch_agent_enabled()
                    && is_server_version_older_than_app(
                        recheck_after_restart.server_version.as_deref(),
                        app_version,
                    );
                if !should_bootout_launch_agent {
                    clear_pending_server_upgrade_marker(&data_dir);
                    let pid = find_listening_gamestudio_pid(port);
                    if let Ok(mut pid_guard) = state.daemon_pid.lock() {
                        *pid_guard = pid;
                    }
                    if let Ok(mut managed) = state.managed_server.lock() {
                        *managed = false;
                    }
                    if let Ok(mut src) = state.server_source.lock() {
                        *src = Some("launch_agent".to_string());
                    }
                    if let Ok(mut err_guard) = state.last_server_error.lock() {
                        *err_guard = None;
                    }
                    return Ok(true);
                }
                append_desktop_launch_log(
                    &data_dir,
                    "LaunchAgent restarted an outdated server runtime; booting out LaunchAgent and switching to bundled runtime",
                );
                try_bootout_launch_agent();
                skip_launch_agent = true;
            }
        }
        stop_daemon_server_gracefully(state);
    }

    state.user_stopped_server.store(false, Ordering::SeqCst);

    #[cfg(target_os = "macos")]
    {
        if !skip_launch_agent && try_start_via_launch_agent(port) {
            let launched_probe = probe_local_server_info(port);
            let launched_stale = resolved_root.is_some()
                && should_restart_local_server_for_update(
                    &launched_probe,
                    app_version,
                    bundled_fp.as_ref(),
                    false,
                );
            let should_bootout_launch_agent = launched_stale
                && !dev_keep_launch_agent_enabled()
                && is_server_version_older_than_app(
                    launched_probe.server_version.as_deref(),
                    app_version,
                );
            if !should_bootout_launch_agent {
                clear_pending_server_upgrade_marker(&data_dir);
                let pid = find_listening_gamestudio_pid(port);
                if let Ok(mut pid_guard) = state.daemon_pid.lock() {
                    *pid_guard = pid;
                }
                if let Ok(mut managed) = state.managed_server.lock() {
                    *managed = false;
                }
                if let Ok(mut src) = state.server_source.lock() {
                    *src = Some("launch_agent".to_string());
                }
                if let Ok(mut err_guard) = state.last_server_error.lock() {
                    *err_guard = None;
                }
                append_desktop_launch_log(
                    &data_dir,
                    &format!("started local server via LaunchAgent on :{port}"),
                );
                return Ok(true);
            }
            try_bootout_launch_agent();
            stop_daemon_server_gracefully(state);
        }
    }

    match spawn_local_server_on_port_with(state, port, resource_dir, Duration::from_secs(15)) {
        Ok(started) => {
            clear_pending_server_upgrade_marker(&data_dir);
            if let Ok(mut err_guard) = state.last_server_error.lock() {
                *err_guard = None;
            }
            append_desktop_launch_log(
                &data_dir,
                &format!("local server ready on :{port} (started={started})"),
            );
            Ok(started)
        }
        Err(err) => {
            if let Ok(mut err_guard) = state.last_server_error.lock() {
                *err_guard = Some(err.clone());
            }
            append_desktop_launch_log(
                &data_dir,
                &format!("failed to start local server on :{port}: {err}"),
            );
            Err(err)
        }
    }
}

fn build_desktop_runtime_info(
    state: &DesktopState,
    resource_dir: Option<&Path>,
) -> DesktopRuntimeInfo {
    let port = resolve_server_port();
    let managed = state.managed_server.lock().map(|g| *g).unwrap_or(false);
    let server_source = state.server_source.lock().ok().and_then(|g| g.clone());
    let last_server_error = state.last_server_error.lock().ok().and_then(|g| g.clone());
    let running = probe_local_server_health(port) == LocalServerProbe::Healthy;
    #[cfg(target_os = "macos")]
    let can_launch = resolve_studio_root(resource_dir).is_some() || launch_agent_has_valid_plist();
    #[cfg(not(target_os = "macos"))]
    let can_launch = resolve_studio_root(resource_dir).is_some();

    let bundle_path = current_app_bundle_path();
    DesktopRuntimeInfo {
        server_url: format!("http://127.0.0.1:{port}"),
        managed_server: managed,
        app_version: env!("CARGO_PKG_VERSION").to_string(),
        local_server_available: running,
        local_server_running: running,
        can_launch_local_server: can_launch,
        server_source,
        last_server_error,
        install_dir_writable: is_install_dir_writable(),
        install_bundle_path: bundle_path.map(|p| p.to_string_lossy().into_owned()),
    }
}

#[tauri::command]
fn get_desktop_runtime_info(
    app: AppHandle,
    state: tauri::State<'_, DesktopState>,
) -> DesktopRuntimeInfo {
    let resource_dir = app.path().resource_dir().ok();
    build_desktop_runtime_info(&state, resource_dir.as_deref())
}

#[tauri::command]
async fn ensure_local_server(app: AppHandle) -> Result<DesktopRuntimeInfo, String> {
    let app_clone = app.clone();
    let resource_dir = app.path().resource_dir().ok();
    tauri::async_runtime::spawn_blocking(move || {
        let state = app_clone.state::<DesktopState>();
        if let Ok(true) = ensure_local_server_inner(&state, resource_dir.as_deref()) {
            let port = resolve_server_port();
            let _ = app_clone.emit(
                "local-server-recovered",
                serde_json::json!({ "port": port }),
            );
        }
        Ok(build_desktop_runtime_info(&state, resource_dir.as_deref()))
    })
    .await
    .map_err(|e| format!("检查并拉起本地服务任务异常: {e}"))?
}

#[tauri::command]
async fn check_desktop_update(
    app: AppHandle,
    endpoints: Vec<String>,
) -> Result<DesktopUpdateCheckResult, String> {
    let current_version = app.package_info().version.to_string();
    let writable = is_install_dir_writable();
    let mut checked_endpoints = Vec::new();
    let mut errors = Vec::new();
    let mut first_up_to_date_source: Option<String> = None;

    struct CheckedDesktopUpdate {
        meta: DesktopUpdateCandidateMeta,
        notes: Option<String>,
        pub_date: Option<String>,
    }
    let mut candidates: Vec<CheckedDesktopUpdate> = Vec::new();

    for (endpoint_index, raw) in endpoints.into_iter().enumerate() {
        let policy = match classify_update_endpoint(&raw) {
            Ok(p) => p,
            Err(err) => {
                errors.push(err);
                continue;
            }
        };

        let url = match policy {
            EndpointTransportPolicy::LanHttp(u) | EndpointTransportPolicy::StrictHttps(u) => u,
        };
        let url_str = url.to_string();
        checked_endpoints.push(url_str.clone());

        let builder = match app
            .updater_builder()
            .timeout(Duration::from_secs(12))
            .endpoints(vec![url])
        {
            Ok(b) => b,
            Err(err) => {
                errors.push(format!("{url_str}: {err}"));
                continue;
            }
        };

        match builder.build() {
            Ok(updater) => match updater.check().await {
                Ok(Some(update)) => {
                    // V1 defense-in-depth: also validate the manifest-provided download_url
                    if let Err(dl_err) = classify_update_endpoint(update.download_url.as_str()) {
                        errors.push(format!("{url_str} (download_url): {dl_err}"));
                        continue;
                    }
                    candidates.push(CheckedDesktopUpdate {
                        meta: DesktopUpdateCandidateMeta {
                            endpoint_index,
                            version: update.version,
                            endpoint: url_str,
                        },
                        notes: update.body,
                        pub_date: update.date.map(|d| d.to_string()),
                    });
                }
                Ok(None) => {
                    if first_up_to_date_source.is_none() {
                        first_up_to_date_source = Some(url_str);
                    }
                    if should_continue_after_no_update_response() {
                        continue;
                    }
                    break;
                }
                Err(err) => {
                    errors.push(format!("{url_str}: {err}"));
                }
            },
            Err(err) => {
                errors.push(format!("{url_str}: {err}"));
            }
        }
    }

    let metas: Vec<DesktopUpdateCandidateMeta> =
        candidates.iter().map(|c| c.meta.clone()).collect();
    if let Some(best_idx) = pick_best_desktop_update_index(&metas, None) {
        let best = &candidates[best_idx];
        return Ok(DesktopUpdateCheckResult {
            available: true,
            current_version,
            version: Some(best.meta.version.clone()),
            notes: best.notes.clone(),
            pub_date: best.pub_date.clone(),
            source_endpoint: Some(best.meta.endpoint.clone()),
            checked_endpoints,
            errors,
            install_dir_writable: writable,
        });
    }

    Ok(DesktopUpdateCheckResult {
        available: false,
        current_version,
        version: None,
        notes: None,
        pub_date: None,
        source_endpoint: first_up_to_date_source,
        checked_endpoints,
        errors,
        install_dir_writable: writable,
    })
}

fn relaunch_desktop_in_place(app: &AppHandle, _data_dir: &Path) {
    let state = app.state::<DesktopState>();
    state.is_exiting.store(true, Ordering::SeqCst);

    if let Ok(mut guard_slot) = state.instance_guard.lock() {
        if let Some(guard) = guard_slot.take() {
            guard.release();
        }
    }
    if let Some(win) = app.get_webview_window("main") {
        unity_native_surface::detach_native_surface_if_active(app);
        let _ = win.hide();
    }

    let current_pid = std::process::id();

    #[cfg(target_os = "macos")]
    {
        if let Some(bundle_path) = current_app_bundle_path() {
            if bundle_path.extension().and_then(|e| e.to_str()) == Some("app") {
                let mut cmd = Command::new("/bin/sh");
                cmd.args([
                    "-c",
                    r#"pid="$1"; bundle="$2"; i=0; while kill -0 "$pid" 2>/dev/null && [ "$i" -lt 100 ]; do sleep 0.1; i=$((i+1)); done; open "$bundle" --args --replace-existing"#,
                    "_",
                    &current_pid.to_string(),
                    &bundle_path.to_string_lossy(),
                ])
                .stdin(Stdio::null())
                .stdout(Stdio::null())
                .stderr(Stdio::null());
                cmd.process_group(0);
                if cmd.spawn().is_ok() {
                    app.exit(0);
                    return;
                }
            }
        }
        app.restart();
    }

    #[cfg(windows)]
    {
        if let Ok(exe_path_raw) = std::env::current_exe() {
            let exe_path = normalize_windows_verbatim_path(&exe_path_raw);
            let lock_path = normalize_windows_verbatim_path(&desktop_instance_lock_path(_data_dir));
            let script = format!(
                "$oldPid={current_pid}; $exe='{}'; $lock='{}'; \
                 for ($i=0; $i -lt 80; $i++) {{ if (-not (Get-Process -Id $oldPid -ErrorAction SilentlyContinue)) {{ break }}; Start-Sleep -Milliseconds 100 }}; \
                 Start-Sleep -Milliseconds 900; \
                 if (Test-Path $lock) {{ try {{ $j = Get-Content $lock -Raw | ConvertFrom-Json; if ($j.pid -and $j.pid -ne $oldPid -and (Get-Process -Id ([int]$j.pid) -ErrorAction SilentlyContinue)) {{ exit 0 }} }} catch {{}} }}; \
                 Start-Process -FilePath $exe -ArgumentList '--replace-existing'",
                exe_path.to_string_lossy().replace('\'', "''"),
                lock_path.to_string_lossy().replace('\'', "''"),
            );
            let mut cmd = Command::new("powershell");
            cmd.args(["-NoProfile", "-NonInteractive", "-WindowStyle", "Hidden", "-Command", &script])
                .stdin(Stdio::null())
                .stdout(Stdio::null())
                .stderr(Stdio::null());
            cmd.creation_flags(windows_detached_server_creation_flags());
            if cmd.spawn().is_ok() {
                app.exit(0);
                return;
            }
        }
        app.restart();
    }

    #[cfg(all(not(target_os = "macos"), not(windows)))]
    {
        let _ = (current_pid, _data_dir);
        app.restart();
    }
}

#[tauri::command]
async fn install_desktop_update(
    app: AppHandle,
    endpoints: Vec<String>,
    preferred_endpoint: Option<String>,
    expected_version: Option<String>,
    relaunch: Option<bool>,
) -> Result<String, String> {
    if !is_install_dir_writable() {
        #[cfg(target_os = "macos")]
        {
            return Err(
                "当前 GameStudio.app 所在目录不可写，无法原地覆盖更新。请先将 GameStudio.app 移至 ~/Applications/ 后重试。"
                    .to_string(),
            );
        }
        #[cfg(not(target_os = "macos"))]
        {
            return Err(
                "当前应用安装目录不可写，无法原地覆盖更新。请以管理员身份运行或从 GitHub Releases 下载最新安装包覆盖安装。"
                    .to_string(),
            );
        }
    }

    let mut errors = Vec::new();
    let mut saw_up_to_date = false;
    let mut available_updates: Vec<(DesktopUpdateCandidateMeta, tauri_plugin_updater::Update)> =
        Vec::new();

    for (endpoint_index, raw) in endpoints.into_iter().enumerate() {
        let policy = match classify_update_endpoint(&raw) {
            Ok(p) => p,
            Err(err) => {
                errors.push(err);
                continue;
            }
        };
        let url = match policy {
            EndpointTransportPolicy::LanHttp(u) | EndpointTransportPolicy::StrictHttps(u) => u,
        };
        let url_str = url.to_string();

        let builder = match app
            .updater_builder()
            .timeout(Duration::from_secs(60))
            .endpoints(vec![url])
        {
            Ok(b) => b,
            Err(err) => {
                errors.push(format!("{url_str}: {err}"));
                continue;
            }
        };

        let updater = match builder.build() {
            Ok(u) => u,
            Err(err) => {
                errors.push(format!("{url_str}: {err}"));
                continue;
            }
        };

        match updater.check().await {
            Ok(Some(update)) => {
                if let Err(dl_err) = classify_update_endpoint(update.download_url.as_str()) {
                    errors.push(format!("{url_str} (download_url): {dl_err}"));
                    continue;
                }
                let meta = DesktopUpdateCandidateMeta {
                    endpoint_index,
                    version: update.version.clone(),
                    endpoint: url_str,
                };
                available_updates.push((meta, update));
            }
            Ok(None) => {
                saw_up_to_date = true;
                if should_continue_after_no_update_response() {
                    continue;
                }
                break;
            }
            Err(err) => {
                errors.push(format!("{url_str}: {err}"));
            }
        }
    }

    let metas: Vec<DesktopUpdateCandidateMeta> =
        available_updates.iter().map(|(m, _)| m.clone()).collect();
    if let Some(best_idx) = pick_best_desktop_update_index(&metas, preferred_endpoint.as_deref()) {
        let (_, update) = available_updates.swap_remove(best_idx);
        let target_version = update.version.clone();
        if let Some(exp) = expected_version.as_deref().map(str::trim).filter(|s| !s.is_empty()) {
            if let (Some(exp_sv), Some(got_sv)) =
                (parse_node_semver(exp), parse_node_semver(&target_version))
            {
                if got_sv < exp_sv {
                    return Err(format!(
                        "更新源返回的版本 v{target_version} 低于预期最新版本 v{exp}，已中止安装以避免回退"
                    ));
                }
            }
        }

        let data_dir = resolve_data_dir();
        let state = app.state::<DesktopState>();
        state.updating.store(true, Ordering::SeqCst);
        write_pending_server_upgrade_marker(&data_dir, &target_version);

        let mut downloaded: u64 = 0;
        let app_for_progress = app.clone();
        let version_for_progress = target_version.clone();
        let app_for_finish = app.clone();
        let version_for_finish = target_version.clone();

        let _ = app.emit(
            "desktop-update-progress",
            DesktopUpdateProgressEvent {
                phase: "downloading".to_string(),
                downloaded_bytes: 0,
                total_bytes: None,
                version: Some(target_version.clone()),
                message: Some(format!("正在下载并校验桌面端 v{target_version}...")),
            },
        );

        #[cfg(windows)]
        {
            // Stop bundled local server daemon and allow WM_CLOSE before NSIS overwrites
            // GameStudio.exe / server-runtime\bin\node.exe to avoid sharing violations or dual windows.
            state.is_exiting.store(true, Ordering::SeqCst);
            stop_daemon_server_gracefully(&state);
        }

        let install_res = update
            .download_and_install(
                move |chunk_length, content_length| {
                    downloaded = downloaded.saturating_add(chunk_length as u64);
                    let _ = app_for_progress.emit(
                        "desktop-update-progress",
                        DesktopUpdateProgressEvent {
                            phase: "downloading".to_string(),
                            downloaded_bytes: downloaded,
                            total_bytes: content_length,
                            version: Some(version_for_progress.clone()),
                            message: None,
                        },
                    );
                },
                move || {
                    let _ = app_for_finish.emit(
                        "desktop-update-progress",
                        DesktopUpdateProgressEvent {
                            phase: "installing".to_string(),
                            downloaded_bytes: 0,
                            total_bytes: None,
                            version: Some(version_for_finish.clone()),
                            message: Some("Minisign 验签通过，正在替换应用包并准备重启服务端...".to_string()),
                        },
                    );
                },
            )
            .await;

        if let Err(e) = install_res {
            state.updating.store(false, Ordering::SeqCst);
            state.is_exiting.store(false, Ordering::SeqCst);
            clear_pending_server_upgrade_marker(&data_dir);
            #[cfg(windows)]
            {
                let res_dir = app.path().resource_dir().ok();
                let _ = ensure_local_server_inner(&state, res_dir.as_deref());
            }
            return Err(format!("桌面端更新下载或验签安装失败（当前版本未受损）: {e}"));
        }

        // Stop outdated local server so the relaunched new desktop app immediately boots
        // the updated bundled server runtime without serving stale backend code or webBuildId.
        stop_daemon_server_gracefully(&state);

        let _ = app.emit(
            "desktop-update-progress",
            DesktopUpdateProgressEvent {
                phase: "installed".to_string(),
                downloaded_bytes: 0,
                total_bytes: None,
                version: Some(target_version.clone()),
                message: Some(format!("v{target_version} 安装完成，正在原位重启桌面端与本地服务端...")),
            },
        );

        if relaunch.unwrap_or(true) {
            relaunch_desktop_in_place(&app, &data_dir);
        } else {
            state.updating.store(false, Ordering::SeqCst);
            state.is_exiting.store(false, Ordering::SeqCst);
        }
        return Ok(target_version);
    }

    if saw_up_to_date && errors.is_empty() {
        return Err("当前桌面端已是最新版本".to_string());
    }

    Err(if errors.is_empty() {
        "未配置可用的桌面更新源".to_string()
    } else {
        format!("桌面端更新检查失败: {}", errors.join(" | "))
    })
}

#[tauri::command]
fn set_tray_badge(app: AppHandle, count: u32) {
    if let Some(tray) = app.tray_by_id("main-tray") {
        let title = if count > 0 {
            format!(" ⚡{count}")
        } else {
            String::new()
        };
        let _ = tray.set_title(Some(title));
    }
}

#[tauri::command]
fn send_native_notification(app: AppHandle, title: String, body: String) {
    let _ = app.notification().builder().title(title).body(body).show();
}

fn force_restart_local_server_locked(
    state: &DesktopState,
    resource_dir: Option<&Path>,
) -> Result<(), String> {
    let port = resolve_server_port();
    let app_version = env!("CARGO_PKG_VERSION");
    let data_dir = resolve_data_dir();
    let resolved_root = resolve_studio_root(resource_dir);
    let bundled_fp = resolved_root
        .as_ref()
        .map(|r| read_bundled_runtime_fingerprint(&r.root));
    state.user_stopped_server.store(false, Ordering::SeqCst);

    #[cfg(target_os = "macos")]
    {
        if try_restart_via_launch_agent(port) {
            let recheck = probe_local_server_info(port);
            let still_stale = resolved_root.is_some()
                && should_restart_local_server_for_update(
                    &recheck,
                    app_version,
                    bundled_fp.as_ref(),
                    false,
                );
            let should_bootout_launch_agent = still_stale
                && !dev_keep_launch_agent_enabled()
                && is_server_version_older_than_app(recheck.server_version.as_deref(), app_version);
            if !should_bootout_launch_agent {
                clear_pending_server_upgrade_marker(&data_dir);
                let pid = find_listening_gamestudio_pid(port);
                if let Ok(mut pid_guard) = state.daemon_pid.lock() {
                    *pid_guard = pid;
                }
                if let Ok(mut managed) = state.managed_server.lock() {
                    *managed = false;
                }
                if let Ok(mut src) = state.server_source.lock() {
                    *src = Some("launch_agent".to_string());
                }
                if let Ok(mut err_guard) = state.last_server_error.lock() {
                    *err_guard = None;
                }
                return Ok(());
            }
            try_bootout_launch_agent();
        }
    }

    stop_daemon_server_gracefully(state);
    spawn_local_server(state, resource_dir)?;
    clear_pending_server_upgrade_marker(&data_dir);
    Ok(())
}

#[tauri::command]
async fn restart_local_server(app: AppHandle) -> Result<DesktopRuntimeInfo, String> {
    let app_clone = app.clone();
    let resource_dir = app.path().resource_dir().ok();
    tauri::async_runtime::spawn_blocking(move || {
        let port = resolve_server_port();
        let state = app_clone.state::<DesktopState>();
        let _guard = state
            .spawn_lock
            .lock()
            .map_err(|_| "服务启动锁异常".to_string())?;
        if let Err(err) = force_restart_local_server_locked(&state, resource_dir.as_deref()) {
            if let Ok(mut err_guard) = state.last_server_error.lock() {
                *err_guard = Some(err.clone());
            }
            return Err(err);
        }
        let _ = app_clone.emit(
            "local-server-recovered",
            serde_json::json!({ "port": port }),
        );
        Ok(build_desktop_runtime_info(&state, resource_dir.as_deref()))
    })
    .await
    .map_err(|e| format!("重启本地服务任务异常: {e}"))?
}

#[tauri::command]
fn reload_client_ui(app: AppHandle) -> Result<(), String> {
    let win = app
        .get_webview_window("main")
        .ok_or_else(|| "未找到主窗口".to_string())?;
    win.eval("window.location.reload()")
        .map_err(|e| format!("刷新客户端界面失败: {e}"))
}

#[tauri::command]
fn relaunch_client_only(app: AppHandle) -> Result<(), String> {
    let data_dir = resolve_data_dir();
    relaunch_desktop_in_place(&app, &data_dir);
    Ok(())
}

fn parse_hex_color(hex: &str) -> Option<Color> {
    let clean = hex.trim().strip_prefix('#').unwrap_or(hex.trim());
    if clean.len() != 6 || !clean.is_ascii() {
        return None;
    }
    let r = u8::from_str_radix(&clean[0..2], 16).ok()?;
    let g = u8::from_str_radix(&clean[2..4], 16).ok()?;
    let b = u8::from_str_radix(&clean[4..6], 16).ok()?;
    Some(Color(r, g, b, 255))
}

#[tauri::command]
fn set_window_appearance(app: AppHandle, theme: String, bg_hex: Option<String>) {
    if let Some(win) = app.get_webview_window("main") {
        let is_dark = theme == "dark";
        let _ = win.set_theme(Some(if is_dark { Theme::Dark } else { Theme::Light }));
        let default_bg = if is_dark {
            Color(22, 22, 22, 255)
        } else {
            Color(250, 250, 250, 255)
        };
        let bg = bg_hex
            .as_deref()
            .and_then(parse_hex_color)
            .unwrap_or(default_bg);
        let _ = win.set_background_color(Some(bg));
    }
}

fn focus_main_window(app: &AppHandle) {
    if let Some(win) = app.get_webview_window("main") {
        let _ = win.unminimize();
        let _ = win.show();
        let _ = win.set_focus();
    }
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    unity_native_surface::record_main_thread();
    let force_replace = std::env::args().any(|a| a == "--replace-existing");
    let app_version = env!("CARGO_PKG_VERSION");
    let data_dir = resolve_data_dir();

    // Cross-platform single-instance preflight BEFORE creating any WebView window:
    // - Same/older relaunch focuses the existing window and exits immediately (no duplicate windows);
    // - Newer version or `--replace-existing` asks the older instance to quit cleanly and takes over.
    if let Some(action) = notify_existing_instance_at(&data_dir, app_version, force_replace) {
        match action {
            ExistingInstanceAction::FocusExistingAndExit => return,
            ExistingInstanceAction::ReplaceExisting => {
                if let Ok(raw) = fs::read_to_string(desktop_instance_lock_path(&data_dir)) {
                    if let Some(old_pid) = serde_json::from_str::<serde_json::Value>(&raw)
                        .ok()
                        .and_then(|v| v.get("pid").and_then(|p| p.as_u64()))
                        .and_then(|n| u32::try_from(n).ok())
                        .filter(|&p| p > 0 && p != std::process::id())
                    {
                        let deadline = Instant::now() + Duration::from_secs(4);
                        while Instant::now() < deadline && is_pid_alive(old_pid) {
                            std::thread::sleep(Duration::from_millis(80));
                        }
                    }
                }
            }
        }
    }

    let desktop_state = DesktopState::default();

    let app = tauri::Builder::default()
        .manage(desktop_state)
        .manage(unity_native_surface::NativeSurfaceManager::new())
        .plugin(tauri_plugin_notification::init())
        .plugin(tauri_plugin_process::init())
        .plugin(tauri_plugin_updater::Builder::new().build())
        .setup(move |app| {
            let app_for_focus = app.handle().clone();
            let app_for_quit = app.handle().clone();
            match acquire_or_handoff_single_instance(
                &data_dir,
                app_version,
                force_replace,
                move || focus_main_window(&app_for_focus),
                move || {
                    let st = app_for_quit.state::<DesktopState>();
                    st.is_exiting.store(true, Ordering::SeqCst);
                    if let Some(win) = app_for_quit.get_webview_window("main") {
                        unity_native_surface::detach_native_surface_if_active(&app_for_quit);
                        let _ = win.hide();
                    }
                    app_for_quit.exit(0);
                },
            ) {
                SingleInstanceOutcome::Acquired(guard) => {
                    let st = app.state::<DesktopState>();
                    if let Ok(mut slot) = st.instance_guard.lock() {
                        *slot = Some(guard);
                    };
                }
                SingleInstanceOutcome::HandedOffToExisting => {
                    let st = app.state::<DesktopState>();
                    st.is_exiting.store(true, Ordering::SeqCst);
                    app.handle().exit(0);
                    return Ok(());
                }
            }

            let resource_dir = app.path().resource_dir().ok();
            let app_handle_for_server = app.handle().clone();
            let resource_dir_for_server = resource_dir.clone();
            std::thread::spawn(move || {
                let state = app_handle_for_server.state::<DesktopState>();
                if let Ok(true) =
                    ensure_local_server_inner(&state, resource_dir_for_server.as_deref())
                {
                    let port = resolve_server_port();
                    let _ = app_handle_for_server.emit(
                        "local-server-recovered",
                        serde_json::json!({ "port": port }),
                    );
                }
            });
            let app_handle_for_watchdog = app.handle().clone();
            let resource_dir_for_watchdog = resource_dir.clone();
            std::thread::spawn(move || {
                let mut consecutive_down: u32 = 0;
                let mut last_revive_attempt: Option<Instant> = None;
                loop {
                    std::thread::sleep(Duration::from_secs(5));
                    let port = resolve_server_port();
                    let state = app_handle_for_watchdog.state::<DesktopState>();
                    let user_stopped = state.user_stopped_server.load(Ordering::SeqCst);
                    let is_updating = state.updating.load(Ordering::SeqCst);
                    let listening = is_local_server_listening(port);
                    if listening {
                        consecutive_down = 0;
                        continue;
                    }
                    consecutive_down = consecutive_down.saturating_add(1);
                    let secs_since_last = last_revive_attempt.map(|t| t.elapsed().as_secs());
                    if should_attempt_server_revive_with_update(
                        listening,
                        consecutive_down,
                        user_stopped,
                        is_updating,
                        secs_since_last,
                    ) {
                        last_revive_attempt = Some(Instant::now());
                        if let Ok(true) = ensure_local_server_inner(
                            &state,
                            resource_dir_for_watchdog.as_deref(),
                        ) {
                            consecutive_down = 0;
                            let _ = app_handle_for_watchdog.emit(
                                "local-server-recovered",
                                serde_json::json!({ "port": port }),
                            );
                        }
                    }
                }
            });
            let open_item =
                MenuItem::with_id(app, "open", "打开 GameStudio", true, None::<&str>)?;
            let reload_ui_item = MenuItem::with_id(
                app,
                "reload_ui",
                "刷新客户端界面（后台任务不中断）",
                true,
                None::<&str>,
            )?;
            let restart_item = MenuItem::with_id(
                app,
                "restart",
                "重启后台服务（安全续跑）",
                true,
                None::<&str>,
            )?;
            let quit_item = MenuItem::with_id(
                app,
                "quit",
                "退出桌面端（后台任务继续）",
                true,
                None::<&str>,
            )?;
            let quit_all_item = MenuItem::with_id(
                app,
                "quit_all",
                "退出并停止后台服务",
                true,
                None::<&str>,
            )?;
            let menu = Menu::with_items(
                app,
                &[&open_item, &reload_ui_item, &restart_item, &quit_item, &quit_all_item],
            )?;

            let mut tray_builder = TrayIconBuilder::with_id("main-tray")
                .menu(&menu)
                .tooltip("GameStudio 个人游戏创作台")
                .on_menu_event(|app, event| match event.id.as_ref() {
                    "open" => focus_main_window(app),
                    "reload_ui" => {
                        focus_main_window(app);
                        if let Some(win) = app.get_webview_window("main") {
                            let _ = win.eval("window.location.reload()");
                        }
                    }
                    "restart" => {
                        let app_handle = app.clone();
                        std::thread::spawn(move || {
                            let port = resolve_server_port();
                            let resource_dir = app_handle.path().resource_dir().ok();
                            let state = app_handle.state::<DesktopState>();
                            let _guard = match state.spawn_lock.lock() {
                                Ok(guard) => guard,
                                Err(_) => return,
                            };
                            if force_restart_local_server_locked(&state, resource_dir.as_deref())
                                .is_ok()
                            {
                                let _ = app_handle.emit(
                                    "local-server-recovered",
                                    serde_json::json!({ "port": port }),
                                );
                            }
                        });
                    }
                    "quit" => {
                        let state = app.state::<DesktopState>();
                        state.is_exiting.store(true, Ordering::SeqCst);
                        app.exit(0);
                    }
                    "quit_all" => {
                        let state = app.state::<DesktopState>();
                        state.is_exiting.store(true, Ordering::SeqCst);
                        state.user_stopped_server.store(true, Ordering::SeqCst);
                        try_bootout_launch_agent();
                        stop_daemon_server_gracefully(&state);
                        app.exit(0);
                    }
                    _ => {}
                })
                .on_tray_icon_event(|tray, event| {
                    if let TrayIconEvent::Click {
                        button: MouseButton::Left,
                        button_state: MouseButtonState::Up,
                        ..
                    } = event
                    {
                        focus_main_window(tray.app_handle());
                    }
                });

            if let Some(icon) = app.default_window_icon() {
                tray_builder = tray_builder.icon(icon.clone());
            }
            tray_builder.build(app)?;
            Ok(())
        })
        .on_window_event(|window, event| {
            if window.label() != "main" {
                return;
            }
            match event {
                WindowEvent::CloseRequested { api, .. } => {
                    unity_native_surface::detach_native_surface_if_active(window.app_handle());
                    let is_exiting = window
                        .app_handle()
                        .state::<DesktopState>()
                        .is_exiting
                        .load(Ordering::SeqCst);
                    if should_hide_instead_of_close(is_exiting) {
                        let _ = window.hide();
                        api.prevent_close();
                    }
                }
                WindowEvent::Destroyed => {
                    unity_native_surface::detach_native_surface_if_active(window.app_handle());
                }
                #[cfg(not(target_os = "macos"))]
                WindowEvent::Resized(size) => {
                    if size.width == 0 || size.height == 0 || window.is_minimized().unwrap_or(false)
                    {
                        unity_native_surface::detach_native_surface_if_active(window.app_handle());
                    }
                }
                _ => {}
            }
        })
        .invoke_handler(tauri::generate_handler![
            get_desktop_runtime_info,
            ensure_local_server,
            check_desktop_update,
            install_desktop_update,
            set_tray_badge,
            send_native_notification,
            restart_local_server,
            reload_client_ui,
            relaunch_client_only,
            set_window_appearance,
            unity_native_surface::unity_native_surface_capabilities,
            unity_native_surface::unity_native_surface_attach,
            unity_native_surface::unity_native_surface_update_rect,
            unity_native_surface::unity_native_surface_detach,
        ])
        .build(tauri::generate_context!())
        .expect("error while building GameStudio desktop application");

    app.run(|app_handle, event| {
        if let RunEvent::Exit = event {
            unity_native_surface::detach_native_surface_if_active(app_handle);
            let state = app_handle.state::<DesktopState>();
            if let Ok(mut guard_slot) = state.instance_guard.lock() {
                if let Some(guard) = guard_slot.take() {
                    guard.release();
                }
            };
            // Intentionally keep the detached background daemon running across desktop app
            // quits; users can stop it via tray "退出并停止后台服务".
        }
    });
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn v1_allows_lan_http_and_blocks_public_http() {
        assert!(matches!(
            classify_update_endpoint("http://192.168.1.10:3900/api/updates/desktop/darwin/aarch64/0.3.2"),
            Ok(EndpointTransportPolicy::LanHttp(_))
        ));
        assert!(matches!(
            classify_update_endpoint("http://127.0.0.1:3900/api/updates/desktop/latest.json"),
            Ok(EndpointTransportPolicy::LanHttp(_))
        ));
        assert!(matches!(
            classify_update_endpoint("http://10.0.0.8:3900/api/updates/desktop/latest.json"),
            Ok(EndpointTransportPolicy::LanHttp(_))
        ));
        assert!(matches!(
            classify_update_endpoint("http://172.16.2.4:3900/api/updates/desktop/latest.json"),
            Ok(EndpointTransportPolicy::LanHttp(_))
        ));
        assert!(matches!(
            classify_update_endpoint("http://mac-studio.local:3900/api/updates/desktop/latest.json"),
            Ok(EndpointTransportPolicy::LanHttp(_))
        ));

        // Public HTTP MUST be rejected (V1 security boundary)
        assert!(classify_update_endpoint("http://example.com/latest.json").is_err());
        assert!(classify_update_endpoint("http://8.8.8.8/latest.json").is_err());
        assert!(classify_update_endpoint("https://user:pass@github.com/latest.json").is_err());

        // Public HTTPS MUST use StrictHttps (never dangerous_insecure_transport_protocol)
        assert!(matches!(
            classify_update_endpoint("https://github.com/owner/repo/releases/latest/download/latest.json"),
            Ok(EndpointTransportPolicy::StrictHttps(_))
        ));
        assert!(matches!(
            classify_update_endpoint("https://updates.example.com/stable/latest.json"),
            Ok(EndpointTransportPolicy::StrictHttps(_))
        ));
    }

    #[test]
    fn resolves_data_dir_without_hardcoding_external_disk_on_clean_machines() {
        let explicit = resolve_data_dir_with(
            Some("/custom/data".to_string()),
            Some(PathBuf::from("/Users/alice")),
            true,
        );
        assert_eq!(explicit, PathBuf::from("/custom/data"));

        let clean_machine =
            resolve_data_dir_with(None, Some(PathBuf::from("/Users/alice")), false);
        assert_eq!(clean_machine, PathBuf::from("/Users/alice/.gamestudio"));

        let legacy_machine =
            resolve_data_dir_with(None, Some(PathBuf::from("/Users/alice")), true);
        assert_eq!(legacy_machine, PathBuf::from(LEGACY_LOCAL_DATA_DIR));
    }

    #[test]
    fn resolves_tmp_dir_from_env_or_data_dir_without_hardcoded_username() {
        assert_eq!(
            resolve_tmp_dir_with(
                Some("/custom/tmp".to_string()),
                Path::new("/custom/data"),
                true
            ),
            Some(PathBuf::from("/custom/tmp"))
        );
        assert_eq!(
            resolve_tmp_dir_with(None, Path::new("/custom/data"), false),
            None
        );
        assert_eq!(
            resolve_tmp_dir_with(None, Path::new("/Volumes/FData/MacStorage/GameStudioData"), true),
            Some(PathBuf::from("/Volumes/FData/MacStorage/GameStudioData/tmp"))
        );
    }

    #[test]
    fn spawn_local_server_returns_without_spawning_when_port_already_listening() {
        use std::io::{Read, Write};

        let listener = std::net::TcpListener::bind("127.0.0.1:0").expect("bind ephemeral port");
        let port = listener.local_addr().expect("local addr").port();
        let handle = std::thread::spawn(move || {
            if let Ok((mut stream, _)) = listener.accept() {
                let mut buf = [0u8; 512];
                let _ = stream.read(&mut buf);
                let body = r#"{"status":"ok"}"#;
                let resp = format!(
                    "HTTP/1.1 200 OK\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{}",
                    body.len(),
                    body
                );
                let _ = stream.write_all(resp.as_bytes());
            }
        });
        let state = DesktopState {
            managed_server: Mutex::new(true),
            ..Default::default()
        };
        let res = spawn_local_server_on_port_with(&state, port, None, Duration::from_secs(2));
        assert_eq!(res, Ok(false));
        assert!(!*state.managed_server.lock().unwrap());
        let _ = handle.join();
    }

    #[test]
    fn watchdog_revive_respects_user_stop_threshold_and_cooldown() {
        assert!(!should_attempt_server_revive(true, 5, false, None));
        assert!(!should_attempt_server_revive(false, 1, false, None));
        assert!(should_attempt_server_revive(false, 2, false, None));
        assert!(!should_attempt_server_revive(false, 3, true, None));
        assert!(!should_attempt_server_revive(false, 3, false, Some(14)));
        assert!(should_attempt_server_revive(false, 3, false, Some(15)));
    }

    #[test]
    fn resolves_home_dir_on_windows_from_userprofile_when_home_unset() {
        assert_eq!(
            resolve_home_dir_with(None, Some("C:\\Users\\alice"), None, None),
            Some(PathBuf::from("C:\\Users\\alice"))
        );
        assert_eq!(
            resolve_home_dir_with(None, None, Some("D:"), Some("\\Users\\bob")),
            Some(PathBuf::from("D:\\Users\\bob"))
        );
        assert_eq!(
            resolve_home_dir_with(Some("/Users/mac"), Some("C:\\Users\\ignored"), None, None),
            Some(PathBuf::from("/Users/mac"))
        );
    }

    #[test]
    fn builds_windows_and_unix_enriched_paths_without_cross_contaminating() {
        let win_path = build_enriched_path_with(
            Path::new("C:\\Program Files\\nodejs\\node.exe"),
            true,
            Some("C:\\Users\\alice"),
            Some("C:\\Users\\alice\\AppData\\Roaming"),
            Some("C:\\Users\\alice\\AppData\\Local"),
            Some("C:\\Windows\\System32;\"C:\\Custom\\Bin\""),
        );
        let win_entries: Vec<&str> = win_path.split(';').collect();
        assert!(win_entries.contains(&"C:\\Program Files\\nodejs"));
        assert!(win_entries.contains(&"C:\\Users\\alice\\.opencode\\bin"));
        assert!(win_entries.contains(&"C:\\Users\\alice\\AppData\\Roaming\\npm"));
        assert!(win_entries.contains(&"C:\\Users\\alice\\AppData\\Local\\Programs\\Antigravity\\bin"));
        assert!(win_entries.contains(&"C:\\Users\\alice\\.local\\bin"));
        assert!(win_entries.contains(&"C:\\Windows\\System32"));
        assert!(win_entries.contains(&"C:\\Custom\\Bin"));
        assert!(!win_path.contains("/opt/homebrew/bin"));
        assert!(!win_path.contains("/usr/bin"));

        let unix_path = build_enriched_path_with(
            Path::new("/opt/homebrew/bin/node"),
            false,
            Some("/Users/alice"),
            None,
            None,
            Some("/custom/bin"),
        );
        let unix_entries: Vec<&str> = unix_path.split(':').collect();
        assert!(unix_entries.contains(&"/opt/homebrew/bin"));
        assert!(unix_entries.contains(&"/Users/alice/.local/bin"));
        assert!(unix_entries.contains(&"/custom/bin"));
        assert!(unix_entries.contains(&"/usr/bin"));
    }

    #[test]
    fn resolves_bundled_and_ancestor_studio_roots_without_legacy_hardcode() {
        let tmp = std::env::temp_dir().join(format!("gs-root-test-{}", std::process::id()));
        let _ = fs::remove_dir_all(&tmp);

        let repo_root = tmp.join("workspace-repo");
        let nested_cwd = repo_root.join("apps/desktop/src-tauri");
        fs::create_dir_all(&nested_cwd).unwrap();
        fs::create_dir_all(repo_root.join("apps/server/dist")).unwrap();
        fs::write(repo_root.join("apps/server/dist/index.js"), "// repo").unwrap();

        let bundled_res = tmp.join("app-bundle/Contents/Resources");
        let bundled_root = bundled_res.join("server-runtime");
        fs::create_dir_all(bundled_root.join("apps/server/dist")).unwrap();
        fs::write(bundled_root.join("apps/server/dist/index.js"), "// bundled").unwrap();

        let mac_exe = tmp.join("app-bundle/Contents/MacOS/gamestudio-desktop");
        fs::create_dir_all(mac_exe.parent().unwrap()).unwrap();

        // 1. Standalone app with cwd=/ and no legacy root MUST resolve bundled server-runtime
        let resolved_bundled = resolve_studio_root_with(
            None,
            Some(Path::new("/")),
            Some(&mac_exe),
            Some(&bundled_res),
            None,
        )
        .expect("should resolve bundled runtime");
        assert_eq!(resolved_bundled.root, bundled_root);
        assert_eq!(resolved_bundled.source, "bundled");

        // 2. Running from nested workspace dir resolves ancestor repo root over bundled
        let resolved_cwd = resolve_studio_root_with(
            None,
            Some(&nested_cwd),
            Some(&mac_exe),
            Some(&bundled_res),
            None,
        )
        .expect("should resolve cwd ancestor");
        assert_eq!(resolved_cwd.root, repo_root);
        assert_eq!(resolved_cwd.source, "cwd");

        // 3. Explicit GAMESTUDIO_ROOT overrides everything
        let explicit_root = tmp.join("explicit-root");
        fs::create_dir_all(explicit_root.join("apps/server/dist")).unwrap();
        fs::write(explicit_root.join("apps/server/dist/index.js"), "// explicit").unwrap();
        let resolved_env = resolve_studio_root_with(
            Some(explicit_root.to_string_lossy().into_owned()),
            Some(&nested_cwd),
            Some(&mac_exe),
            Some(&bundled_res),
            None,
        )
        .expect("should resolve explicit env");
        assert_eq!(resolved_env.root, explicit_root);
        assert_eq!(resolved_env.source, "env");

        let _ = fs::remove_dir_all(&tmp);
    }

    #[test]
    fn prefers_bundled_node_and_sorts_nvm_versions_by_numeric_semver() {
        assert_eq!(parse_node_semver("v24.22.2"), Some((24, 22, 2)));
        assert_eq!(parse_node_semver("v9.11.2"), Some((9, 11, 2)));
        assert_eq!(parse_node_semver("22.12.0"), Some((22, 12, 0)));

        let tmp = std::env::temp_dir().join(format!("gs-node-test-{}", std::process::id()));
        let _ = fs::remove_dir_all(&tmp);

        let studio_root = tmp.join("studio");
        let bundled_node_name = if cfg!(windows) { "node.exe" } else { "node" };
        let bundled_node = studio_root.join("bin").join(bundled_node_name);
        fs::create_dir_all(bundled_node.parent().unwrap()).unwrap();
        fs::write(&bundled_node, "node").unwrap();

        let home_dir = tmp.join("home");
        for ver in ["v9.11.2", "v22.9.0", "v24.22.2"] {
            let ver_dir = join_path_segments(&home_dir, &[".nvm", "versions", "node", ver]);
            let nvm_bin = if cfg!(windows) {
                ver_dir
            } else {
                ver_dir.join("bin")
            };
            fs::create_dir_all(&nvm_bin).unwrap();
            fs::write(nvm_bin.join(bundled_node_name), "node").unwrap();
        }

        // Bundled node wins when present
        let picked_bundled =
            find_node_binary_for_root_with(&studio_root, None, None, Some(&home_dir), &[])
                .expect("should find bundled node");
        assert_eq!(picked_bundled, bundled_node);

        // When bundled node is absent, nvm selects v24.22.2 numerically (not v9.11.2 lexicographically)
        let _ = fs::remove_file(&bundled_node);
        let picked_nvm =
            find_node_binary_for_root_with(&studio_root, None, None, Some(&home_dir), &[])
                .expect("should find nvm node");
        let expected_nvm = if cfg!(windows) {
            join_path_segments(
                &home_dir,
                &[".nvm", "versions", "node", "v24.22.2", bundled_node_name],
            )
        } else {
            join_path_segments(
                &home_dir,
                &[".nvm", "versions", "node", "v24.22.2", "bin", bundled_node_name],
            )
        };
        assert_eq!(picked_nvm, expected_nvm);

        let _ = fs::remove_dir_all(&tmp);
    }

    #[test]
    fn probes_local_server_health_distinguishing_down_healthy_and_foreign_port() {
        use std::io::{Read, Write};

        let free_listener = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
        let down_port = free_listener.local_addr().unwrap().port();
        drop(free_listener);
        assert_eq!(probe_local_server_health(down_port), LocalServerProbe::Down);

        // Healthy GameStudio /healthz responder
        let healthy_listener = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
        let healthy_port = healthy_listener.local_addr().unwrap().port();
        let healthy_handle = std::thread::spawn(move || {
            if let Ok((mut stream, _)) = healthy_listener.accept() {
                let mut buf = [0u8; 512];
                let _ = stream.read(&mut buf);
                let body = r#"{"status":"ok","serverVersion":"0.4.12"}"#;
                let resp = format!(
                    "HTTP/1.1 200 OK\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{}",
                    body.len(),
                    body
                );
                let _ = stream.write_all(resp.as_bytes());
            }
        });
        assert_eq!(
            probe_local_server_health(healthy_port),
            LocalServerProbe::Healthy
        );
        let _ = healthy_handle.join();

        // Foreign HTTP service on port
        let foreign_listener = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
        let foreign_port = foreign_listener.local_addr().unwrap().port();
        let foreign_handle = std::thread::spawn(move || {
            if let Ok((mut stream, _)) = foreign_listener.accept() {
                let mut buf = [0u8; 512];
                let _ = stream.read(&mut buf);
                let body = "<html>other server</html>";
                let resp = format!(
                    "HTTP/1.1 200 OK\r\nContent-Type: text/html\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{}",
                    body.len(),
                    body
                );
                let _ = stream.write_all(resp.as_bytes());
            }
        });
        assert_eq!(
            probe_local_server_health(foreign_port),
            LocalServerProbe::PortOccupiedByOther
        );
        let _ = foreign_handle.join();
    }

    #[test]
    fn spawn_local_server_starts_real_bundled_server_on_custom_port_and_detects_early_crash() {
        let Some(node_bin) = find_node_binary() else {
            panic!("node binary must exist on test machine");
        };

        let tmp = std::env::temp_dir().join(format!("gs-spawn-test-{}", std::process::id()));
        let _ = fs::remove_dir_all(&tmp);
        let data_dir = tmp.join("data");
        let res_dir = tmp.join("Resources");
        let server_runtime = res_dir.join("server-runtime");
        fs::create_dir_all(server_runtime.join("apps/server/dist")).unwrap();
        fs::create_dir_all(server_runtime.join("apps/web/dist")).unwrap();
        fs::create_dir_all(server_runtime.join("bin")).unwrap();
        let node_name = if cfg!(windows) { "node.exe" } else { "node" };
        fs::copy(&node_bin, server_runtime.join("bin").join(node_name)).unwrap();

        let entry_js = server_runtime.join("apps/server/dist/index.js");
        fs::write(
            &entry_js,
            r#"const http = require("node:http");
const port = Number(process.env.STUDIO_PORT || 0);
const srv = http.createServer((req, res) => {
  if (req.url === "/healthz") {
    res.writeHead(200, { "Content-Type": "application/json" });
    res.end(JSON.stringify({ status: "ok", port }));
    return;
  }
  res.writeHead(404);
  res.end();
});
srv.listen(port, "127.0.0.1");
process.on("SIGTERM", () => srv.close(() => process.exit(0)));
"#,
        )
        .unwrap();

        let probe_listener = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
        let test_port = probe_listener.local_addr().unwrap().port();
        drop(probe_listener);

        let state = DesktopState::default();

        let started = spawn_local_server_on_port_with_context(
            &state,
            test_port,
            Some(&res_dir),
            Some(&data_dir),
            Some(Path::new("/")),
            Duration::from_secs(8),
        )
        .expect("should spawn bundled server on custom port");
        assert!(started);
        assert_eq!(
            probe_local_server_health(test_port),
            LocalServerProbe::Healthy
        );
        assert_eq!(
            state.server_source.lock().unwrap().as_deref(),
            Some("bundled")
        );
        assert!(*state.managed_server.lock().unwrap());
        let spawned_pid = state.daemon_pid.lock().unwrap().expect("daemon pid recorded");

        #[cfg(unix)]
        {
            let _ = Command::new("kill")
                .args(["-TERM", &spawned_pid.to_string()])
                .status();
        }
        #[cfg(windows)]
        {
            let _ = Command::new("taskkill")
                .args(["/PID", &spawned_pid.to_string(), "/T", "/F"])
                .status();
        }

        // Now verify early crash fails fast with error instead of waiting full timeout or returning Ok
        fs::write(
            &entry_js,
            r#"console.error("boot crash test"); process.exit(1);"#,
        )
        .unwrap();
        let probe_listener2 = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
        let crash_port = probe_listener2.local_addr().unwrap().port();
        drop(probe_listener2);

        let crash_start = Instant::now();
        let crash_res = spawn_local_server_on_port_with_context(
            &state,
            crash_port,
            Some(&res_dir),
            Some(&data_dir),
            Some(Path::new("/")),
            Duration::from_secs(10),
        );
        assert!(crash_res.is_err(), "early crash should return Err");
        assert!(
            crash_start.elapsed() < Duration::from_secs(5),
            "early crash should fail fast, took {:?}",
            crash_start.elapsed()
        );

        let _ = fs::remove_dir_all(&tmp);
    }

    #[test]
    fn launch_agent_plist_validation_rejects_missing_program_paths() {
        let tmp = std::env::temp_dir().join(format!("gs-plist-test-{}", std::process::id()));
        let _ = fs::remove_dir_all(&tmp);
        fs::create_dir_all(&tmp).unwrap();
        let existing_node = tmp.join("node");
        let existing_entry = tmp.join("index.js");
        fs::write(&existing_node, "").unwrap();
        fs::write(&existing_entry, "").unwrap();

        let valid_plist = format!(
            r#"<?xml version="1.0" encoding="UTF-8"?>
<plist version="1.0"><dict>
  <key>Label</key><string>com.gamestudio.server</string>
  <key>ProgramArguments</key>
  <array>
    <string>{}</string>
    <string>{}</string>
  </array>
</dict></plist>"#,
            existing_node.display(),
            existing_entry.display()
        );
        assert!(plist_program_arguments_exist(&valid_plist));

        let stale_plist = format!(
            r#"<?xml version="1.0" encoding="UTF-8"?>
<plist version="1.0"><dict>
  <key>ProgramArguments</key>
  <array>
    <string>{}</string>
    <string>{}</string>
  </array>
</dict></plist>"#,
            existing_node.display(),
            tmp.join("missing-entry.js").display()
        );
        assert!(!plist_program_arguments_exist(&stale_plist));

        let _ = fs::remove_dir_all(&tmp);
    }

    #[test]
    fn detects_stale_local_server_version_for_upgrade_and_ignores_matching_or_newer() {
        use std::io::{Read, Write};

        let listener = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
        let port = listener.local_addr().unwrap().port();
        let handle = std::thread::spawn(move || {
            if let Ok((mut stream, _)) = listener.accept() {
                let mut buf = [0u8; 512];
                let _ = stream.read(&mut buf);
                let body = r#"{"status":"ok","serverVersion":"0.4.12","webBuildId":"old123"}"#;
                let resp = format!(
                    "HTTP/1.1 200 OK\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{}",
                    body.len(),
                    body
                );
                let _ = stream.write_all(resp.as_bytes());
            }
        });

        let info = probe_local_server_info(port);
        assert_eq!(info.probe, LocalServerProbe::Healthy);
        assert_eq!(info.server_version.as_deref(), Some("0.4.12"));
        assert_eq!(info.web_build_id.as_deref(), Some("old123"));
        let _ = handle.join();

        assert!(is_server_version_older_than_app(Some("0.4.12"), "0.4.14"));
        assert!(is_server_version_older_than_app(Some("v0.4.13"), "0.4.14"));
        assert!(!is_server_version_older_than_app(Some("0.4.14"), "0.4.14"));
        assert!(!is_server_version_older_than_app(Some("0.4.15"), "0.4.14"));
        assert!(!is_server_version_older_than_app(None, "0.4.14"));
    }

    #[test]
    fn parses_windows_netstat_and_tasklist_for_daemon_lifecycle() {
        let netstat_sample = "\
Active Connections

  Proto  Local Address          Foreign Address        State           PID
  TCP    0.0.0.0:135            0.0.0.0:0              LISTENING       1120
  TCP    0.0.0.0:3900           0.0.0.0:0              LISTENING       24680
  TCP    127.0.0.1:39001        0.0.0.0:0              LISTENING       99999
  TCP    127.0.0.1:3900         127.0.0.1:51234        ESTABLISHED     24680
  TCP    [::]:3900              [::]:0                 LISTENING       35791
";
        assert_eq!(
            parse_windows_netstat_listening_pids(netstat_sample, 3900),
            vec![24680, 35791]
        );
        assert!(parse_windows_netstat_listening_pids(netstat_sample, 4000).is_empty());

        let tasklist_sample = "\"node.exe\",\"24680\",\"Console\",\"1\",\"64,120 K\"\r\n";
        assert!(parse_windows_tasklist_has_pid(tasklist_sample, 24680));
        assert!(!parse_windows_tasklist_has_pid(tasklist_sample, 2468));

        let no_tasks = "INFO: No tasks are running which match the specified criteria.\r\n";
        assert!(!parse_windows_tasklist_has_pid(no_tasks, 24680));
    }

    #[test]
    fn desktop_update_check_continues_fallback_when_earlier_source_returns_none() {
        // When LAN endpoint returns 204 (Ok(None)), updater loop must continue to Mirror/GitHub
        let outcomes = vec![
            ("http://127.0.0.1:3900/api/updates/desktop/windows/x86_64/0.4.12", None),
            (
                "https://github.com/fujisheng/GameStudio/releases/latest/download/latest.json",
                Some("0.4.14"),
            ),
        ];
        let mut up_to_date_source: Option<String> = None;
        let mut found: Option<(&str, &str)> = None;
        for (url, maybe_ver) in outcomes {
            if let Some(ver) = maybe_ver {
                found = Some((url, ver));
                break;
            }
            if should_continue_after_no_update_response() {
                up_to_date_source = Some(url.to_string());
            } else {
                break;
            }
        }
        assert_eq!(
            found,
            Some((
                "https://github.com/fujisheng/GameStudio/releases/latest/download/latest.json",
                "0.4.14"
            ))
        );
        assert_eq!(
            up_to_date_source.as_deref(),
            Some("http://127.0.0.1:3900/api/updates/desktop/windows/x86_64/0.4.12")
        );
    }

    #[test]
    fn windows_detached_server_flags_hide_console_without_conflicting_detached_flag() {
        const CREATE_NO_WINDOW: u32 = 0x0800_0000;
        const CREATE_NEW_PROCESS_GROUP: u32 = 0x0000_0200;
        const DETACHED_PROCESS: u32 = 0x0000_0008;

        let flags = windows_detached_server_creation_flags();
        assert_ne!(flags & CREATE_NO_WINDOW, 0, "must set CREATE_NO_WINDOW");
        assert_ne!(
            flags & CREATE_NEW_PROCESS_GROUP,
            0,
            "must set CREATE_NEW_PROCESS_GROUP"
        );
        assert_eq!(
            flags & DETACHED_PROCESS,
            0,
            "must NOT combine DETACHED_PROCESS with CREATE_NO_WINDOW (Win32 ignores CREATE_NO_WINDOW)"
        );
    }

    #[test]
    fn picks_highest_semver_across_all_desktop_update_endpoints_and_prefers_lan_on_tie() {
        let candidates = vec![
            DesktopUpdateCandidateMeta {
                endpoint_index: 0,
                version: "0.4.13".to_string(),
                endpoint: "http://127.0.0.1:3900/api/updates/desktop/windows/x86_64/0.4.12"
                    .to_string(),
            },
            DesktopUpdateCandidateMeta {
                endpoint_index: 1,
                version: "0.4.15".to_string(),
                endpoint: "https://github.com/fujisheng/GameStudio/releases/latest/download/latest.json"
                    .to_string(),
            },
        ];
        // GitHub 0.4.15 MUST beat stale LAN 0.4.13
        assert_eq!(pick_best_desktop_update_index(&candidates, None), Some(1));

        let tied_candidates = vec![
            DesktopUpdateCandidateMeta {
                endpoint_index: 0,
                version: "0.4.15".to_string(),
                endpoint: "http://127.0.0.1:3900/api/updates/desktop/windows/x86_64/0.4.12"
                    .to_string(),
            },
            DesktopUpdateCandidateMeta {
                endpoint_index: 1,
                version: "0.4.15".to_string(),
                endpoint: "https://github.com/fujisheng/GameStudio/releases/latest/download/latest.json"
                    .to_string(),
            },
        ];
        // When versions tie, LAN (index 0) wins unless preferred_endpoint explicitly selects index 1
        assert_eq!(pick_best_desktop_update_index(&tied_candidates, None), Some(0));
        assert_eq!(
            pick_best_desktop_update_index(
                &tied_candidates,
                Some("https://github.com/fujisheng/GameStudio/releases/latest/download/latest.json")
            ),
            Some(1)
        );
    }

    #[test]
    fn detects_server_restart_for_stale_code_migrations_build_id_or_upgrade_marker() {
        let healthy_matching = LocalServerProbeInfo {
            probe: LocalServerProbe::Healthy,
            server_version: Some("0.4.15".to_string()),
            web_build_id: Some("build-new".to_string()),
            web_built_at_ms: Some(1_700_000_000_000),
            server_code_stale: false,
            server_dist_stale: Some(false),
            server_source_ahead: false,
            pending_migrations_count: 0,
            build_mismatch: false,
        };
        let bundled_same = BundledRuntimeFingerprint {
            server_version: Some("0.4.15".to_string()),
            web_build_id: Some("build-new".to_string()),
            web_built_at_ms: Some(1_700_000_000_000),
        };
        assert!(!should_restart_local_server_for_update(
            &healthy_matching,
            "0.4.15",
            Some(&bundled_same),
            false
        ));

        // Same SemVer with strictly newer bundled webBuiltAtMs -> MUST restart server
        let bundled_hotfix = BundledRuntimeFingerprint {
            server_version: Some("0.4.15".to_string()),
            web_build_id: Some("build-hotfix-r2".to_string()),
            web_built_at_ms: Some(1_700_000_060_000),
        };
        assert!(should_restart_local_server_for_update(
            &healthy_matching,
            "0.4.15",
            Some(&bundled_hotfix),
            false
        ));

        // Same SemVer but older bundled webBuiltAtMs -> MUST NOT downgrade dev server
        let bundled_older = BundledRuntimeFingerprint {
            server_version: Some("0.4.15".to_string()),
            web_build_id: Some("build-older".to_string()),
            web_built_at_ms: Some(1_699_999_900_000),
        };
        assert!(!should_restart_local_server_for_update(
            &healthy_matching,
            "0.4.15",
            Some(&bundled_older),
            false
        ));

        // Running server has a newer SemVer than desktop app -> NEVER downgrade even with marker/mismatch
        let newer_server = LocalServerProbeInfo {
            server_version: Some("0.4.19".to_string()),
            server_code_stale: true,
            server_dist_stale: Some(true),
            ..healthy_matching.clone()
        };
        assert!(!should_restart_local_server_for_update(
            &newer_server,
            "0.4.15",
            Some(&bundled_same),
            true
        ));

        // Source edited without rebuild (server_source_ahead=true, server_dist_stale=false) -> MUST NOT restart fruitlessly
        let unbuilt_source_only = LocalServerProbeInfo {
            server_code_stale: true,
            server_dist_stale: Some(false),
            server_source_ahead: true,
            ..healthy_matching.clone()
        };
        assert!(!should_restart_local_server_for_update(
            &unbuilt_source_only,
            "0.4.15",
            Some(&bundled_same),
            false
        ));

        // Pending desktop upgrade marker -> MUST restart server
        assert!(should_restart_local_server_for_update(
            &healthy_matching,
            "0.4.15",
            Some(&bundled_same),
            true
        ));

        // Server reports compiled dist stale or pendingMigrationsCount > 0 -> MUST restart server
        let stale_code = LocalServerProbeInfo {
            server_code_stale: true,
            server_dist_stale: Some(true),
            ..healthy_matching.clone()
        };
        assert!(should_restart_local_server_for_update(
            &stale_code,
            "0.4.15",
            Some(&bundled_same),
            false
        ));

        let pending_mig = LocalServerProbeInfo {
            pending_migrations_count: 2,
            ..healthy_matching
        };
        assert!(should_restart_local_server_for_update(
            &pending_mig,
            "0.4.15",
            Some(&bundled_same),
            false
        ));

        // Pure-std ISO-8601 UTC millisecond parser sanity check
        assert_eq!(parse_iso8601_utc_ms("1970-01-01T00:00:00.000Z"), Some(0));
        assert_eq!(parse_iso8601_utc_ms("2026-12-20T03:30:00.123Z"), Some(1_797_737_400_123));
    }

    #[test]
    fn single_instance_handoff_focuses_same_version_and_replaces_older_version() {
        assert_eq!(
            decide_existing_instance_action("0.4.15", "0.4.15", false),
            ExistingInstanceAction::FocusExistingAndExit
        );
        assert_eq!(
            decide_existing_instance_action("0.4.14", "0.4.15", false),
            ExistingInstanceAction::ReplaceExisting
        );
        assert_eq!(
            decide_existing_instance_action("0.4.15", "0.4.15", true),
            ExistingInstanceAction::ReplaceExisting
        );
        assert!(should_hide_instead_of_close(false));
        assert!(!should_hide_instead_of_close(true));
        assert!(!should_attempt_server_revive_with_update(
            false,
            5,
            false,
            true,
            Some(30)
        ));

        // End-to-end loopback single-instance IPC test
        let tmp = std::env::temp_dir().join(format!("gs-single-inst-{}", std::process::id()));
        let _ = fs::remove_dir_all(&tmp);
        fs::create_dir_all(&tmp).unwrap();

        let focused = std::sync::Arc::new(AtomicBool::new(false));
        let quit_requested = std::sync::Arc::new(AtomicBool::new(false));
        let focused_cb = focused.clone();
        let quit_cb = quit_requested.clone();

        let guard = match acquire_or_handoff_single_instance(
            &tmp,
            "0.4.14",
            false,
            move || focused_cb.store(true, Ordering::SeqCst),
            move || quit_cb.store(true, Ordering::SeqCst),
        ) {
            SingleInstanceOutcome::Acquired(g) => g,
            SingleInstanceOutcome::HandedOffToExisting => panic!("first instance must acquire"),
        };

        // Second launch with same version MUST focus existing and exit
        let second = acquire_or_handoff_single_instance(&tmp, "0.4.14", false, || {}, || {});
        assert!(matches!(second, SingleInstanceOutcome::HandedOffToExisting));
        let deadline = Instant::now() + Duration::from_secs(2);
        while !focused.load(Ordering::SeqCst) && Instant::now() < deadline {
            std::thread::sleep(Duration::from_millis(20));
        }
        assert!(focused.load(Ordering::SeqCst), "existing instance must receive FOCUS");

        // Launch with newer version MUST request QUIT_FOR_UPDATE on old instance
        let sent_quit = notify_existing_instance_at(&tmp, "0.4.15", false);
        assert_eq!(sent_quit, Some(ExistingInstanceAction::ReplaceExisting));
        let deadline2 = Instant::now() + Duration::from_secs(2);
        while !quit_requested.load(Ordering::SeqCst) && Instant::now() < deadline2 {
            std::thread::sleep(Duration::from_millis(20));
        }
        assert!(
            quit_requested.load(Ordering::SeqCst),
            "older instance must receive QUIT_FOR_UPDATE"
        );

        drop(guard);
        let _ = fs::remove_dir_all(&tmp);
    }

    #[test]
    fn strips_windows_verbatim_and_unc_prefixes_while_preserving_edge_cases() {
        assert_eq!(
            strip_windows_verbatim_prefix(
                r"\\?\C:\Users\Alice\AppData\Local\GameStudio\server-runtime\apps/server/dist/index.js"
            ),
            r"C:\Users\Alice\AppData\Local\GameStudio\server-runtime\apps\server\dist\index.js"
        );
        assert_eq!(
            strip_windows_verbatim_prefix(r"\\?\d:/GameStudio/server-runtime"),
            r"d:\GameStudio\server-runtime"
        );
        assert_eq!(
            strip_windows_verbatim_prefix(
                r"\\?\UNC\fileserver\share\GameStudio\apps/server/dist/index.js"
            ),
            r"\\fileserver\share\GameStudio\apps\server\dist\index.js"
        );
        assert_eq!(
            strip_windows_verbatim_prefix("/Applications/GameStudio.app/Contents/Resources"),
            "/Applications/GameStudio.app/Contents/Resources"
        );
        // Reserved Win32 device names and >248-byte paths must keep verbatim prefix intact
        let reserved = r"\\?\C:\Users\Alice\CON\file.js";
        assert_eq!(strip_windows_verbatim_prefix(reserved), reserved);
        let long_path = format!(r"\\?\C:\{}\index.js", "a".repeat(250));
        assert_eq!(strip_windows_verbatim_prefix(&long_path), long_path);
    }

    #[test]
    fn prepares_server_launch_paths_without_verbatim_prefix_or_mixed_slashes() {
        let prepared = prepare_server_launch_paths(
            Path::new(r"\\?\C:\Users\Alice\AppData\Local\GameStudio\server-runtime"),
            Path::new(r"\\?\C:\Users\Alice\AppData\Local\GameStudio\server-runtime\bin\node.exe"),
            Path::new(r"\\?\C:\Users\Alice\.gamestudio"),
            true,
        );
        assert_eq!(
            prepared.root.to_string_lossy(),
            r"C:\Users\Alice\AppData\Local\GameStudio\server-runtime"
        );
        assert_eq!(
            prepared.node_bin.to_string_lossy(),
            r"C:\Users\Alice\AppData\Local\GameStudio\server-runtime\bin\node.exe"
        );
        assert_eq!(
            prepared.entry_js.to_string_lossy(),
            r"C:\Users\Alice\AppData\Local\GameStudio\server-runtime\apps\server\dist\index.js"
        );
        assert_eq!(
            prepared.web_dist.to_string_lossy(),
            r"C:\Users\Alice\AppData\Local\GameStudio\server-runtime\apps\web\dist"
        );
        assert_eq!(
            prepared.data_dir.to_string_lossy(),
            r"C:\Users\Alice\.gamestudio"
        );
        assert!(!prepared.entry_js.to_string_lossy().contains('/'));
        assert!(!prepared.entry_js.to_string_lossy().starts_with(r"\\?\"));
    }

    #[test]
    fn builds_enriched_path_stripping_windows_verbatim_prefix() {
        let win_path = build_enriched_path_with(
            Path::new(r"\\?\C:\Users\Alice\AppData\Local\GameStudio\server-runtime\bin\node.exe"),
            true,
            Some(r"\\?\C:\Users\Alice"),
            Some(r"C:\Users\Alice\AppData\Roaming"),
            Some(r"C:\Users\Alice\AppData\Local"),
            Some(r"C:\Windows\System32"),
        );
        assert!(!win_path.contains(r"\\?\"), "PATH must not leak verbatim prefix: {win_path}");
        let entries: Vec<&str> = win_path.split(';').collect();
        assert!(entries.contains(&r"C:\Users\Alice\AppData\Local\GameStudio\server-runtime\bin"));
        assert!(entries.contains(&r"C:\Users\Alice\.local\bin"));
    }

    #[test]
    fn extracts_launch_failure_excerpt_from_current_attempt_keeping_header_and_tail() {
        let tmp = std::env::temp_dir().join(format!("gs-log-excerpt-{}", std::process::id()));
        let _ = fs::remove_dir_all(&tmp);
        fs::create_dir_all(&tmp).unwrap();
        let log_path = tmp.join("server-daemon.log");

        let stale_prefix = "old stale boot log line 1\nold stale boot log line 2\n";
        fs::write(&log_path, stale_prefix).unwrap();
        let offset = fs::metadata(&log_path).unwrap().len();

        let new_attempt = [
            "Error: EISDIR: illegal operation on a directory, lstat 'C:\\'",
            "    at Object.realpathSync (node:fs:2744:25)",
            "    at toRealPath (node:internal/modules/helpers:61:13)",
            "    at Module._findPath (node:internal/modules/cjs/loader:746:22)",
            "    at resolveMainPath (node:internal/modules/run_main:39:23)",
            "    at Function.executeUserEntryPoint [as runMain] (node:internal/modules/run_main:163:20)",
            "    at node:internal/main/run_main_module:36:49 {",
            "  errno: -4068,",
            "  code: 'EISDIR',",
            "  syscall: 'lstat',",
            "  path: 'C:\\'",
            "}",
            "Node.js v22.24.0",
        ]
        .join("\n");
        let mut f = OpenOptions::new().append(true).open(&log_path).unwrap();
        writeln!(f, "{new_attempt}").unwrap();

        let excerpt = read_launch_failure_excerpt(&log_path, offset, 8);
        assert!(
            !excerpt.contains("old stale boot log"),
            "excerpt must ignore previous run logs: {excerpt}"
        );
        assert!(
            excerpt.contains("Error: EISDIR"),
            "excerpt must preserve top error headline: {excerpt}"
        );
        assert!(
            excerpt.contains("Node.js v22.24.0"),
            "excerpt must preserve trailing diagnostic lines: {excerpt}"
        );

        let _ = fs::remove_dir_all(&tmp);
    }

    #[cfg(windows)]
    #[test]
    fn spawn_local_server_succeeds_when_resource_dir_is_canonicalized_verbatim_path() {
        let Some(node_bin) = find_node_binary() else {
            panic!("node.exe must exist on Windows test runner");
        };

        let tmp = std::env::temp_dir().join(format!("gs-win-verbatim-{}", std::process::id()));
        let _ = fs::remove_dir_all(&tmp);
        let data_dir = tmp.join("data");
        let res_dir = tmp.join("Resources");
        let server_runtime = res_dir.join("server-runtime");
        let entry_dir = join_path_segments(&server_runtime, &["apps", "server", "dist"]);
        let web_dir = join_path_segments(&server_runtime, &["apps", "web", "dist"]);
        fs::create_dir_all(&entry_dir).unwrap();
        fs::create_dir_all(&web_dir).unwrap();
        fs::create_dir_all(server_runtime.join("bin")).unwrap();
        fs::copy(&node_bin, server_runtime.join("bin").join("node.exe")).unwrap();
        fs::write(web_dir.join("index.html"), "<html>ok</html>").unwrap();

        let entry_js = entry_dir.join("index.js");
        fs::write(
            &entry_js,
            r#"const http = require("node:http");
const port = Number(process.env.STUDIO_PORT || 0);
const badArgs = [process.argv[1], process.cwd(), process.env.STUDIO_WEB_DIST_DIR, process.env.STUDIO_DATA_DIR]
  .filter((v) => typeof v === "string" && v.startsWith("\\\\?\\"));
if (badArgs.length > 0) {
  console.error("Verbatim prefix leaked to node process:", badArgs);
  process.exit(2);
}
const srv = http.createServer((req, res) => {
  if (req.url === "/healthz") {
    res.writeHead(200, { "Content-Type": "application/json" });
    res.end(JSON.stringify({ status: "ok", port, argv1: process.argv[1] }));
    return;
  }
  res.writeHead(404);
  res.end();
});
srv.listen(port, "127.0.0.1");
"#,
        )
        .unwrap();

        // std::fs::canonicalize on Windows produces a real \\?\C:\... verbatim path,
        // matching Tauri v2's app.path().resource_dir() on Windows installations.
        let verbatim_res_dir = fs::canonicalize(&res_dir).unwrap();
        assert!(
            verbatim_res_dir.to_string_lossy().starts_with(r"\\?\"),
            "expected Windows canonicalize to return verbatim path, got {}",
            verbatim_res_dir.display()
        );

        let probe_listener = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
        let test_port = probe_listener.local_addr().unwrap().port();
        drop(probe_listener);

        let state = DesktopState::default();
        let started = spawn_local_server_on_port_with_context(
            &state,
            test_port,
            Some(&verbatim_res_dir),
            Some(&data_dir),
            Some(Path::new(r"C:\")),
            Duration::from_secs(10),
        )
        .expect("Windows verbatim resource_dir must launch node.exe cleanly without EISDIR");
        assert!(started);
        assert_eq!(probe_local_server_health(test_port), LocalServerProbe::Healthy);

        if let Some(pid) = state.daemon_pid.lock().unwrap().take() {
            let _ = Command::new("taskkill")
                .args(["/PID", &pid.to_string(), "/T", "/F"])
                .status();
        }
        let _ = fs::remove_dir_all(&tmp);
    }
}
