use serde::Serialize;
use std::fs::{self, OpenOptions};
use std::net::{IpAddr, Ipv4Addr, SocketAddr, TcpStream};
#[cfg(unix)]
use std::os::unix::process::CommandExt;
use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Mutex;
use std::time::{Duration, Instant};
use tauri::menu::{Menu, MenuItem};
use tauri::tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent};
use tauri::window::Color;
use tauri::{AppHandle, Emitter, Manager, RunEvent, Theme, WindowEvent};
use tauri_plugin_notification::NotificationExt;
use tauri_plugin_updater::UpdaterExt;
use url::Url;

const DEFAULT_PORT: u16 = 3900;
#[cfg(target_os = "macos")]
const LAUNCH_AGENT_LABEL: &str = "com.gamestudio.server";
const LEGACY_LOCAL_STUDIO_ROOT: &str = "/Volumes/FData/GameStudio";
const LEGACY_LOCAL_DATA_DIR: &str = "/Volumes/FData/MacStorage/GameStudioData";

struct DesktopState {
    daemon_pid: Mutex<Option<u32>>,
    managed_server: Mutex<bool>,
    spawn_lock: Mutex<()>,
    user_stopped_server: AtomicBool,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct DesktopRuntimeInfo {
    server_url: String,
    managed_server: bool,
    app_version: String,
    local_server_available: bool,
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

fn is_local_server_listening(port: u16) -> bool {
    let addr = SocketAddr::from(([127, 0, 0, 1], port));
    TcpStream::connect_timeout(&addr, Duration::from_millis(250)).is_ok()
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

fn resolve_data_dir() -> PathBuf {
    let explicit = std::env::var("STUDIO_DATA_DIR").ok();
    let home = std::env::var("HOME").ok().map(PathBuf::from);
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

fn is_pid_alive(pid: u32) -> bool {
    if pid == 0 {
        return false;
    }
    Command::new("kill")
        .args(["-0", &pid.to_string()])
        .stdout(Stdio::null())
        .stderr(Stdio::null())
        .status()
        .map(|s| s.success())
        .unwrap_or(false)
}

fn read_daemon_pid(data_dir: &Path) -> Option<u32> {
    let path = pid_file_path(data_dir);
    let raw = fs::read_to_string(path).ok()?;
    let trimmed = raw.trim();
    if trimmed.is_empty() {
        return None;
    }
    let pid_opt = if trimmed.starts_with('{') {
        serde_json::from_str::<serde_json::Value>(trimmed)
            .ok()
            .and_then(|v| v.get("pid").and_then(|p| p.as_u64()))
            .and_then(|n| u32::try_from(n).ok())
    } else {
        trimmed.parse::<u32>().ok()
    };
    pid_opt.filter(|&pid| is_pid_alive(pid))
}

fn is_gamestudio_pid(pid: u32) -> bool {
    if pid == 0 {
        return false;
    }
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

fn find_listening_gamestudio_pid(port: u16) -> Option<u32> {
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

fn build_enriched_path(node_bin: &Path) -> String {
    let mut parts: Vec<PathBuf> = Vec::new();
    if let Some(parent) = node_bin.parent() {
        parts.push(parent.to_path_buf());
    }
    if let Ok(home) = std::env::var("HOME") {
        let local_bin = PathBuf::from(home).join(".local/bin");
        parts.push(local_bin);
    }
    parts.push(PathBuf::from("/opt/homebrew/bin"));
    parts.push(PathBuf::from("/usr/local/bin"));
    if let Ok(existing) = std::env::var("PATH") {
        for p in std::env::split_paths(&existing) {
            parts.push(p);
        }
    }
    for sys in ["/usr/bin", "/bin", "/usr/sbin", "/sbin"] {
        parts.push(PathBuf::from(sys));
    }

    let mut deduped: Vec<PathBuf> = Vec::new();
    for p in parts {
        if !p.as_os_str().is_empty() && !deduped.contains(&p) {
            deduped.push(p);
        }
    }
    std::env::join_paths(deduped)
        .map(|s| s.to_string_lossy().into_owned())
        .unwrap_or_else(|_| "/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin".to_string())
}

fn find_node_binary() -> Option<PathBuf> {
    if let Ok(explicit) = std::env::var("GAMESTUDIO_NODE_BIN") {
        let p = PathBuf::from(explicit);
        if p.is_file() {
            return Some(p);
        }
    }
    if let Ok(path_env) = std::env::var("PATH") {
        let bin_name = if cfg!(windows) { "node.exe" } else { "node" };
        for dir in std::env::split_paths(&path_env) {
            let candidate = dir.join(bin_name);
            if candidate.is_file() {
                return Some(candidate);
            }
        }
    }
    for static_candidate in ["/opt/homebrew/bin/node", "/usr/local/bin/node"] {
        let p = PathBuf::from(static_candidate);
        if p.is_file() {
            return Some(p);
        }
    }
    if let Ok(home) = std::env::var("HOME") {
        let nvm_dir = PathBuf::from(home).join(".nvm/versions/node");
        if let Ok(entries) = fs::read_dir(nvm_dir) {
            let mut versions: Vec<PathBuf> = entries
                .filter_map(|e| e.ok().map(|item| item.path()))
                .collect();
            versions.sort();
            versions.reverse();
            for v in versions {
                let candidate = v.join("bin/node");
                if candidate.is_file() {
                    return Some(candidate);
                }
            }
        }
    }
    None
}

/// Phase 3 去硬编码：按 `GAMESTUDIO_ROOT` → 当前工作目录 → 本机既有开发盘（若存在）动态查找本地服务端目录。
/// 面向外部 GitHub 分发用户时允许返回 `None`，桌面端正常启动并引导连接本机/Docker/远程控制面。
fn resolve_studio_root() -> Option<PathBuf> {
    if let Ok(explicit) = std::env::var("GAMESTUDIO_ROOT") {
        let p = PathBuf::from(explicit.trim());
        if p.join("apps/server/dist/index.js").is_file() {
            return Some(p);
        }
    }
    if let Ok(cwd) = std::env::current_dir() {
        if cwd.join("apps/server/dist/index.js").is_file() {
            return Some(cwd);
        }
    }
    let legacy = PathBuf::from(LEGACY_LOCAL_STUDIO_ROOT);
    if legacy.join("apps/server/dist/index.js").is_file() {
        return Some(legacy);
    }
    None
}

fn current_app_bundle_path() -> Option<PathBuf> {
    let exe = std::env::current_exe().ok()?;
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

fn spawn_local_server(state: &DesktopState) -> Result<(), String> {
    spawn_local_server_on_port(state, DEFAULT_PORT)
}

fn spawn_local_server_on_port(state: &DesktopState, port: u16) -> Result<(), String> {
    // 先检测本地控制面端口；已在监听时通过 lsof/ps 获取 PID，避免启动期同步读取外置盘触发 macOS TCC 阻塞。
    if is_local_server_listening(port) {
        let existing_pid = find_listening_gamestudio_pid(port);
        if let Ok(mut pid_guard) = state.daemon_pid.lock() {
            *pid_guard = existing_pid;
        }
        if let Ok(mut managed) = state.managed_server.lock() {
            *managed = false;
        }
        return Ok(());
    }

    let Some(studio_root) = resolve_studio_root() else {
        // Standalone client mode (GitHub public distribution): connect to user-configured or Docker server.
        return Ok(());
    };
    let data_dir = resolve_data_dir();
    let node_bin =
        find_node_binary().ok_or_else(|| "未找到本机 node 运行环境".to_string())?;
    let entry_js = studio_root.join("apps/server/dist/index.js");
    if !entry_js.is_file() {
        return Err(format!("服务端入口不存在: {}", entry_js.display()));
    }
    let web_dist = studio_root.join("apps/web/dist");
    let _ = fs::create_dir_all(&data_dir);

    let (stdout_stdio, stderr_stdio) = match OpenOptions::new()
        .create(true)
        .append(true)
        .open(daemon_log_path(&data_dir))
    {
        Ok(file) => match file.try_clone() {
            Ok(cloned) => (Stdio::from(file), Stdio::from(cloned)),
            Err(_) => (Stdio::from(file), Stdio::null()),
        },
        Err(_) => (Stdio::null(), Stdio::null()),
    };

    let enriched_path = build_enriched_path(&node_bin);

    let mut cmd = Command::new(&node_bin);
    cmd.arg(&entry_js)
        .current_dir(&studio_root)
        .env("STUDIO_DATA_DIR", &data_dir)
        .env("STUDIO_HOST", "0.0.0.0")
        .env("STUDIO_PORT", DEFAULT_PORT.to_string())
        .env("STUDIO_WEB_DIST_DIR", &web_dist)
        .env("PATH", enriched_path)
        .stdin(Stdio::null())
        .stdout(stdout_stdio)
        .stderr(stderr_stdio);

    if let Ok(admin_pwd) = std::env::var("STUDIO_ADMIN_PASSWORD") {
        let trimmed = admin_pwd.trim();
        if !trimmed.is_empty() {
            cmd.env("STUDIO_ADMIN_PASSWORD", trimmed);
        }
    }

    if let Some(tmp_dir) = resolve_tmp_dir_with(
        std::env::var("TMPDIR").ok(),
        &resolve_data_dir(),
        Path::new(LEGACY_LOCAL_DATA_DIR).exists(),
    ) {
        let _ = fs::create_dir_all(&tmp_dir);
        cmd.env("TMPDIR", tmp_dir);
    }

    #[cfg(unix)]
    {
        // Detach server daemon into its own process group so desktop UI quits/reinstalls/updates
        // never terminate active background workers (Orca-style decoupled daemon model).
        cmd.process_group(0);
    }

    let child = cmd
        .spawn()
        .map_err(|err| format!("启动本机 GameStudio Server 失败: {err}"))?;
    let pid = child.id();

    if let Ok(mut pid_guard) = state.daemon_pid.lock() {
        *pid_guard = Some(pid);
    }
    if let Ok(mut managed) = state.managed_server.lock() {
        *managed = true;
    }

    let deadline = Instant::now() + Duration::from_secs(6);
    while Instant::now() < deadline {
        if is_local_server_listening(DEFAULT_PORT) {
            break;
        }
        std::thread::sleep(Duration::from_millis(120));
    }
    Ok(())
}

fn stop_daemon_server_gracefully(state: &DesktopState) {
    let target_pid = find_listening_gamestudio_pid(DEFAULT_PORT)
        .or_else(|| state.daemon_pid.lock().ok().and_then(|g| *g))
        .or_else(|| read_daemon_pid(&resolve_data_dir()));

    if let Some(pid) = target_pid.filter(|&p| p > 0) {
        let pid_str = pid.to_string();
        let _ = Command::new("kill")
            .args(["-TERM", &pid_str])
            .stdout(Stdio::null())
            .stderr(Stdio::null())
            .status();

        let deadline = Instant::now() + Duration::from_secs(8);
        while Instant::now() < deadline {
            if !is_pid_alive(pid) && !is_local_server_listening(DEFAULT_PORT) {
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

#[cfg(target_os = "macos")]
fn try_start_via_launch_agent(port: u16) -> bool {
    let Some(plist_path) = launch_agent_plist_path().filter(|p| p.is_file()) else {
        return false;
    };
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

    let _ = Command::new("launchctl")
        .args(["kickstart", &service])
        .stdout(Stdio::null())
        .stderr(Stdio::null())
        .status();

    wait_for_local_server_listening(port, Duration::from_secs(6))
}

#[cfg(target_os = "macos")]
fn try_restart_via_launch_agent(port: u16) -> bool {
    let Some(plist_path) = launch_agent_plist_path().filter(|p| p.is_file()) else {
        return false;
    };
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
        if kicked && wait_for_local_server_listening(port, Duration::from_secs(8)) {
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
    let _ = Command::new("launchctl")
        .args(["kickstart", "-k", &service])
        .stdout(Stdio::null())
        .stderr(Stdio::null())
        .status();

    wait_for_local_server_listening(port, Duration::from_secs(8))
}

#[cfg(target_os = "macos")]
fn try_bootout_launch_agent() {
    let Some(uid) = current_uid_string() else {
        return;
    };
    let service = format!("gui/{uid}/{LAUNCH_AGENT_LABEL}");
    let _ = Command::new("launchctl")
        .args(["bootout", &service])
        .stdout(Stdio::null())
        .stderr(Stdio::null())
        .status();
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
    if is_listening || user_stopped || consecutive_down < 2 {
        return false;
    }
    match secs_since_last_attempt {
        Some(secs) => secs >= 15,
        None => true,
    }
}

fn ensure_local_server_inner(state: &DesktopState) -> Result<bool, String> {
    if is_local_server_listening(DEFAULT_PORT) {
        if state.daemon_pid.lock().map(|g| g.is_none()).unwrap_or(false) {
            if let Some(pid) = find_listening_gamestudio_pid(DEFAULT_PORT) {
                if let Ok(mut pid_guard) = state.daemon_pid.lock() {
                    *pid_guard = Some(pid);
                }
            }
        }
        return Ok(false);
    }

    let _guard = state
        .spawn_lock
        .lock()
        .map_err(|_| "服务启动锁异常".to_string())?;
    if is_local_server_listening(DEFAULT_PORT) {
        return Ok(false);
    }

    state.user_stopped_server.store(false, Ordering::SeqCst);

    #[cfg(target_os = "macos")]
    {
        if try_start_via_launch_agent(DEFAULT_PORT) {
            let pid = find_listening_gamestudio_pid(DEFAULT_PORT);
            if let Ok(mut pid_guard) = state.daemon_pid.lock() {
                *pid_guard = pid;
            }
            if let Ok(mut managed) = state.managed_server.lock() {
                *managed = false;
            }
            return Ok(true);
        }
    }

    spawn_local_server_on_port(state, DEFAULT_PORT)?;
    Ok(is_local_server_listening(DEFAULT_PORT))
}

fn build_desktop_runtime_info(state: &DesktopState) -> DesktopRuntimeInfo {
    let managed = state
        .managed_server
        .lock()
        .map(|g| *g)
        .unwrap_or(false);
    let bundle_path = current_app_bundle_path();
    DesktopRuntimeInfo {
        server_url: format!("http://127.0.0.1:{DEFAULT_PORT}"),
        managed_server: managed,
        app_version: env!("CARGO_PKG_VERSION").to_string(),
        local_server_available: is_local_server_listening(DEFAULT_PORT)
            || resolve_studio_root().is_some(),
        install_dir_writable: is_install_dir_writable(),
        install_bundle_path: bundle_path.map(|p| p.to_string_lossy().into_owned()),
    }
}

#[tauri::command]
fn get_desktop_runtime_info(state: tauri::State<'_, DesktopState>) -> DesktopRuntimeInfo {
    build_desktop_runtime_info(&state)
}

#[tauri::command]
async fn ensure_local_server(app: AppHandle) -> Result<DesktopRuntimeInfo, String> {
    let app_clone = app.clone();
    tauri::async_runtime::spawn_blocking(move || {
        let state = app_clone.state::<DesktopState>();
        let _ = ensure_local_server_inner(&state)?;
        Ok(build_desktop_runtime_info(&state))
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

    for raw in endpoints {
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

        let builder = app
            .updater_builder()
            .timeout(Duration::from_secs(12))
            .endpoints(vec![url])
            .map_err(|e| format!("配置更新源失败: {e}"))?;

        match builder.build() {
            Ok(updater) => match updater.check().await {
                Ok(Some(update)) => {
                    // V1 defense-in-depth: also validate the manifest-provided download_url
                    if let Err(dl_err) = classify_update_endpoint(update.download_url.as_str()) {
                        errors.push(format!("{url_str} (download_url): {dl_err}"));
                        continue;
                    }
                    return Ok(DesktopUpdateCheckResult {
                        available: true,
                        current_version,
                        version: Some(update.version),
                        notes: update.body,
                        pub_date: update.date.map(|d| d.to_string()),
                        source_endpoint: Some(url_str),
                        checked_endpoints,
                        errors,
                        install_dir_writable: writable,
                    });
                }
                Ok(None) => {
                    // This reachable source confirmed we are up-to-date; continue checking fallback only if needed?
                    // Return up-to-date immediately when highest-priority reachable source responds cleanly.
                    return Ok(DesktopUpdateCheckResult {
                        available: false,
                        current_version,
                        version: None,
                        notes: None,
                        pub_date: None,
                        source_endpoint: Some(url_str),
                        checked_endpoints,
                        errors,
                        install_dir_writable: writable,
                    });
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

    Ok(DesktopUpdateCheckResult {
        available: false,
        current_version,
        version: None,
        notes: None,
        pub_date: None,
        source_endpoint: None,
        checked_endpoints,
        errors,
        install_dir_writable: writable,
    })
}

#[tauri::command]
async fn install_desktop_update(
    app: AppHandle,
    endpoints: Vec<String>,
    relaunch: Option<bool>,
) -> Result<String, String> {
    if !is_install_dir_writable() {
        return Err(
            "当前 GameStudio.app 所在目录不可写，无法原地覆盖更新。请先将 GameStudio.app 移至 ~/Applications/ 后重试。"
                .to_string(),
        );
    }

    let mut errors = Vec::new();
    for raw in endpoints {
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

        let builder = app
            .updater_builder()
            .timeout(Duration::from_secs(60))
            .endpoints(vec![url])
            .map_err(|e| format!("配置更新源失败: {e}"))?;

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
                let target_version = update.version.clone();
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

                update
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
                                    message: Some("Minisign 验签通过，正在替换应用包...".to_string()),
                                },
                            );
                        },
                    )
                    .await
                    .map_err(|e| format!("桌面端更新下载或验签安装失败（当前版本未受损）: {e}"))?;

                let _ = app.emit(
                    "desktop-update-progress",
                    DesktopUpdateProgressEvent {
                        phase: "installed".to_string(),
                        downloaded_bytes: 0,
                        total_bytes: None,
                        version: Some(target_version.clone()),
                        message: Some(format!("v{target_version} 安装完成，即将重启桌面端（后台服务保持运行）")),
                    },
                );

                if relaunch.unwrap_or(true) {
                    // Background apps/server lives in detached process_group(0) and survives restart seamlessly.
                    app.restart();
                }
                return Ok(target_version);
            }
            Ok(None) => {
                return Err("当前桌面端已是最新版本".to_string());
            }
            Err(err) => {
                errors.push(format!("{url_str}: {err}"));
            }
        }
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

#[tauri::command]
async fn restart_local_server(app: AppHandle) -> Result<DesktopRuntimeInfo, String> {
    let app_clone = app.clone();
    tauri::async_runtime::spawn_blocking(move || {
        let state = app_clone.state::<DesktopState>();
        let _guard = state
            .spawn_lock
            .lock()
            .map_err(|_| "服务启动锁异常".to_string())?;
        state.user_stopped_server.store(false, Ordering::SeqCst);

        #[cfg(target_os = "macos")]
        {
            if try_restart_via_launch_agent(DEFAULT_PORT) {
                let pid = find_listening_gamestudio_pid(DEFAULT_PORT);
                if let Ok(mut pid_guard) = state.daemon_pid.lock() {
                    *pid_guard = pid;
                }
                if let Ok(mut managed) = state.managed_server.lock() {
                    *managed = false;
                }
                let _ = app_clone.emit(
                    "local-server-recovered",
                    serde_json::json!({ "port": DEFAULT_PORT }),
                );
                return Ok(build_desktop_runtime_info(&state));
            }
        }

        stop_daemon_server_gracefully(&state);
        spawn_local_server(&state)?;
        let _ = app_clone.emit(
            "local-server-recovered",
            serde_json::json!({ "port": DEFAULT_PORT }),
        );
        Ok(build_desktop_runtime_info(&state))
    })
    .await
    .map_err(|e| format!("重启本地服务任务异常: {e}"))?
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
        let _ = win.show();
        let _ = win.set_focus();
    }
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let desktop_state = DesktopState {
        daemon_pid: Mutex::new(None),
        managed_server: Mutex::new(false),
        spawn_lock: Mutex::new(()),
        user_stopped_server: AtomicBool::new(false),
    };

    let app = tauri::Builder::default()
        .manage(desktop_state)
        .plugin(tauri_plugin_notification::init())
        .plugin(tauri_plugin_process::init())
        .plugin(tauri_plugin_updater::Builder::new().build())
        .setup(|app| {
            let app_handle_for_server = app.handle().clone();
            std::thread::spawn(move || {
                let state = app_handle_for_server.state::<DesktopState>();
                let _ = ensure_local_server_inner(&state);
            });
            let app_handle_for_watchdog = app.handle().clone();
            std::thread::spawn(move || {
                let mut consecutive_down: u32 = 0;
                let mut last_revive_attempt: Option<Instant> = None;
                loop {
                    std::thread::sleep(Duration::from_secs(5));
                    let state = app_handle_for_watchdog.state::<DesktopState>();
                    let user_stopped = state.user_stopped_server.load(Ordering::SeqCst);
                    let listening = is_local_server_listening(DEFAULT_PORT);
                    if listening {
                        consecutive_down = 0;
                        continue;
                    }
                    consecutive_down = consecutive_down.saturating_add(1);
                    let secs_since_last = last_revive_attempt.map(|t| t.elapsed().as_secs());
                    if should_attempt_server_revive(
                        listening,
                        consecutive_down,
                        user_stopped,
                        secs_since_last,
                    ) {
                        last_revive_attempt = Some(Instant::now());
                        if let Ok(true) = ensure_local_server_inner(&state) {
                            consecutive_down = 0;
                            let _ = app_handle_for_watchdog.emit(
                                "local-server-recovered",
                                serde_json::json!({ "port": DEFAULT_PORT }),
                            );
                        }
                    }
                }
            });
            let open_item =
                MenuItem::with_id(app, "open", "打开 GameStudio", true, None::<&str>)?;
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
                &[&open_item, &restart_item, &quit_item, &quit_all_item],
            )?;

            let mut tray_builder = TrayIconBuilder::with_id("main-tray")
                .menu(&menu)
                .tooltip("GameStudio 个人游戏创作台")
                .on_menu_event(|app, event| match event.id.as_ref() {
                    "open" => focus_main_window(app),
                    "restart" => {
                        let app_handle = app.clone();
                        std::thread::spawn(move || {
                            let state = app_handle.state::<DesktopState>();
                            let _guard = match state.spawn_lock.lock() {
                                Ok(guard) => guard,
                                Err(_) => return,
                            };
                            state.user_stopped_server.store(false, Ordering::SeqCst);
                            #[cfg(target_os = "macos")]
                            if try_restart_via_launch_agent(DEFAULT_PORT) {
                                let _ = app_handle.emit(
                                    "local-server-recovered",
                                    serde_json::json!({ "port": DEFAULT_PORT }),
                                );
                                return;
                            }
                            stop_daemon_server_gracefully(&state);
                            if spawn_local_server(&state).is_ok() {
                                let _ = app_handle.emit(
                                    "local-server-recovered",
                                    serde_json::json!({ "port": DEFAULT_PORT }),
                                );
                            }
                        });
                    }
                    "quit" => {
                        app.exit(0);
                    }
                    "quit_all" => {
                        let state = app.state::<DesktopState>();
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
            if let WindowEvent::CloseRequested { api, .. } = event {
                let _ = window.hide();
                api.prevent_close();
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
            set_window_appearance,
        ])
        .build(tauri::generate_context!())
        .expect("error while building GameStudio desktop application");

    app.run(|_app_handle, event| {
        if let RunEvent::Exit = event {
            // Intentionally keep the detached background daemon running across desktop app
            // quits, reinstalls, and upgrades; users can stop it via tray "退出并停止后台服务".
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
        let listener = std::net::TcpListener::bind("127.0.0.1:0").expect("bind ephemeral port");
        let port = listener.local_addr().expect("local addr").port();
        let state = DesktopState {
            daemon_pid: Mutex::new(None),
            managed_server: Mutex::new(true),
            spawn_lock: Mutex::new(()),
            user_stopped_server: AtomicBool::new(false),
        };
        assert!(spawn_local_server_on_port(&state, port).is_ok());
        assert!(!*state.managed_server.lock().unwrap());
        drop(listener);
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
}
