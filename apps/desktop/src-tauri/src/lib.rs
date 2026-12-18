use serde::Serialize;
use std::fs::{self, OpenOptions};
use std::io::{Read, Write};
use std::net::{IpAddr, Ipv4Addr, SocketAddr, TcpStream};
#[cfg(unix)]
use std::os::unix::process::CommandExt;
#[cfg(windows)]
use std::os::windows::process::CommandExt;
use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Mutex;
use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};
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

#[derive(Default)]
struct DesktopState {
    daemon_pid: Mutex<Option<u32>>,
    managed_server: Mutex<bool>,
    spawn_lock: Mutex<()>,
    user_stopped_server: AtomicBool,
    last_server_error: Mutex<Option<String>>,
    server_source: Mutex<Option<String>>,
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

pub fn should_continue_after_no_update_response() -> bool {
    true
}

pub fn probe_local_server_info(port: u16) -> LocalServerProbeInfo {
    let down = LocalServerProbeInfo {
        probe: LocalServerProbe::Down,
        server_version: None,
        web_build_id: None,
    };
    let occupied = LocalServerProbeInfo {
        probe: LocalServerProbe::PortOccupiedByOther,
        server_version: None,
        web_build_id: None,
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
            return LocalServerProbeInfo {
                probe: LocalServerProbe::Healthy,
                server_version,
                web_build_id,
            };
        }
    }
    if body_trimmed.contains("\"status\":\"ok\"") || body_trimmed.contains("\"status\": \"ok\"") {
        return LocalServerProbeInfo {
            probe: LocalServerProbe::Healthy,
            server_version: None,
            web_build_id: None,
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
    if let Some(parent) = parent_dir_str(&node_bin.to_string_lossy(), is_windows) {
        parts.push(parent);
    }

    if is_windows {
        if let Some(home) = home_dir.map(str::trim).filter(|s| !s.is_empty()) {
            parts.push(join_subpath(home, &[".opencode", "bin"], true));
            parts.push(join_subpath(home, &[".local", "bin"], true));
            parts.push(join_subpath(home, &[".antigravity", "bin"], true));
            parts.push(join_subpath(home, &[".bun", "bin"], true));
            parts.push(join_subpath(home, &["scoop", "shims"], true));
        }
        if let Some(ad) = app_data.map(str::trim).filter(|s| !s.is_empty()) {
            parts.push(join_subpath(ad, &["npm"], true));
        }
        if let Some(lad) = local_app_data.map(str::trim).filter(|s| !s.is_empty()) {
            parts.push(join_subpath(lad, &["Programs", "Antigravity", "bin"], true));
            parts.push(join_subpath(lad, &["pnpm"], true));
        }
        if let Some(existing) = existing_path {
            for raw in existing.split(';') {
                let clean = raw.trim().trim_matches('"').trim();
                if !clean.is_empty() {
                    parts.push(clean.to_string());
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
            let p = PathBuf::from(trimmed);
            if p.is_file() {
                return Some(p);
            }
        }
    }

    let bin_name = if cfg!(windows) { "node.exe" } else { "node" };
    if !studio_root.as_os_str().is_empty() {
        let bundled = studio_root.join("bin").join(bin_name);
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
    dir.join("apps/server/dist/index.js").is_file()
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
            let p = PathBuf::from(trimmed);
            if has_server_entry(&p) {
                return Some(ResolvedServerRoot {
                    root: p,
                    source: "env",
                });
            }
        }
    }

    if let Some(cwd_path) = cwd {
        for ancestor in cwd_path.ancestors().take(7) {
            if has_server_entry(ancestor) {
                return Some(ResolvedServerRoot {
                    root: ancestor.to_path_buf(),
                    source: "cwd",
                });
            }
        }
    }

    if let Some(res_dir) = resource_dir {
        for candidate in [
            res_dir.join("server-runtime"),
            res_dir.join("resources/server-runtime"),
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
        if let Some(contents_dir) = exe.parent().and_then(Path::parent) {
            let mac_bundled = contents_dir.join("Resources/server-runtime");
            if has_server_entry(&mac_bundled) {
                return Some(ResolvedServerRoot {
                    root: mac_bundled,
                    source: "bundled",
                });
            }
        }
        if let Some(exe_parent) = exe.parent() {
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
        if has_server_entry(legacy) {
            return Some(ResolvedServerRoot {
                root: legacy.to_path_buf(),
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
    let data_dir = data_dir_override
        .map(Path::to_path_buf)
        .unwrap_or_else(resolve_data_dir);
    let node_bin = find_node_binary_for_root(&resolved.root)
        .ok_or_else(|| "未找到本机或内置 Node.js 运行环境".to_string())?;
    let entry_js = resolved.root.join("apps/server/dist/index.js");
    if !entry_js.is_file() {
        return Err(format!("服务端入口不存在: {}", entry_js.display()));
    }
    let web_dist = resolved.root.join("apps/web/dist");
    let _ = fs::create_dir_all(&data_dir);
    let log_path = daemon_log_path(&data_dir);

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

    let enriched_path = build_enriched_path(&node_bin);

    let mut cmd = Command::new(&node_bin);
    cmd.arg(&entry_js)
        .current_dir(&resolved.root)
        .env("STUDIO_DATA_DIR", &data_dir)
        .env("STUDIO_HOST", "0.0.0.0")
        .env("STUDIO_PORT", port.to_string())
        .env("PATH", enriched_path)
        .stdin(Stdio::null())
        .stdout(stdout_stdio)
        .stderr(stderr_stdio);

    if web_dist.join("index.html").is_file() {
        cmd.env("STUDIO_WEB_DIST_DIR", &web_dist);
    }

    if let Ok(admin_pwd) = std::env::var("STUDIO_ADMIN_PASSWORD") {
        let trimmed = admin_pwd.trim();
        if !trimmed.is_empty() {
            cmd.env("STUDIO_ADMIN_PASSWORD", trimmed);
        }
    }

    if let Some(tmp_dir) = resolve_tmp_dir_with(
        std::env::var("TMPDIR").ok(),
        &data_dir,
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

    #[cfg(windows)]
    {
        const CREATE_NO_WINDOW: u32 = 0x0800_0000;
        const DETACHED_PROCESS: u32 = 0x0000_0008;
        cmd.creation_flags(CREATE_NO_WINDOW | DETACHED_PROCESS);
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
                let tail = read_log_tail(&log_path, 8);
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

    let tail = read_log_tail(&log_path, 8);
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
fn try_bootout_launch_agent() {
    if resolve_server_port() != DEFAULT_PORT || launch_agent_disabled_by_env() {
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

fn ensure_local_server_inner(
    state: &DesktopState,
    resource_dir: Option<&Path>,
) -> Result<bool, String> {
    let port = resolve_server_port();
    let app_version = env!("CARGO_PKG_VERSION");
    let probe_info = probe_local_server_info(port);
    if probe_info.probe == LocalServerProbe::Healthy {
        let stale_server = is_server_version_older_than_app(
            probe_info.server_version.as_deref(),
            app_version,
        ) && resolve_studio_root(resource_dir).is_some();

        if !stale_server {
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
    let data_dir = resolve_data_dir();
    let recheck = probe_local_server_info(port);
    if recheck.probe == LocalServerProbe::Healthy {
        let stale_server =
            is_server_version_older_than_app(recheck.server_version.as_deref(), app_version)
                && resolve_studio_root(resource_dir).is_some();
        if !stale_server {
            if let Ok(mut err_guard) = state.last_server_error.lock() {
                *err_guard = None;
            }
            return Ok(false);
        }
        append_desktop_launch_log(
            &data_dir,
            &format!(
                "stopping stale local server v{} on :{port} before launching v{app_version}",
                recheck.server_version.as_deref().unwrap_or("unknown")
            ),
        );
        #[cfg(target_os = "macos")]
        {
            if try_restart_via_launch_agent(port) {
                let recheck_after_restart = probe_local_server_info(port);
                if !is_server_version_older_than_app(
                    recheck_after_restart.server_version.as_deref(),
                    app_version,
                ) {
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
            }
        }
        stop_daemon_server_gracefully(state);
    }

    state.user_stopped_server.store(false, Ordering::SeqCst);

    #[cfg(target_os = "macos")]
    {
        if try_start_via_launch_agent(port) {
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
    }

    match spawn_local_server_on_port_with(state, port, resource_dir, Duration::from_secs(15)) {
        Ok(started) => {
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

#[tauri::command]
async fn install_desktop_update(
    app: AppHandle,
    endpoints: Vec<String>,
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

                #[cfg(windows)]
                {
                    // Stop bundled local server daemon before NSIS overwrites server-runtime\bin\node.exe
                    // and native .node addons to avoid ERROR_SHARING_VIOLATION file locks on Windows.
                    let state = app.state::<DesktopState>();
                    stop_daemon_server_gracefully(&state);
                }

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
                saw_up_to_date = true;
                if should_continue_after_no_update_response() {
                    continue;
                }
                return Err("当前桌面端已是最新版本".to_string());
            }
            Err(err) => {
                errors.push(format!("{url_str}: {err}"));
            }
        }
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
        state.user_stopped_server.store(false, Ordering::SeqCst);

        #[cfg(target_os = "macos")]
        {
            if try_restart_via_launch_agent(port) {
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
                let _ = app_clone.emit(
                    "local-server-recovered",
                    serde_json::json!({ "port": port }),
                );
                return Ok(build_desktop_runtime_info(&state, resource_dir.as_deref()));
            }
        }

        stop_daemon_server_gracefully(&state);
        if let Err(err) = spawn_local_server(&state, resource_dir.as_deref()) {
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
    let desktop_state = DesktopState::default();

    let app = tauri::Builder::default()
        .manage(desktop_state)
        .plugin(tauri_plugin_notification::init())
        .plugin(tauri_plugin_process::init())
        .plugin(tauri_plugin_updater::Builder::new().build())
        .setup(|app| {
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
                    let listening = is_local_server_listening(port);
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
                            let port = resolve_server_port();
                            let resource_dir = app_handle.path().resource_dir().ok();
                            let state = app_handle.state::<DesktopState>();
                            let _guard = match state.spawn_lock.lock() {
                                Ok(guard) => guard,
                                Err(_) => return,
                            };
                            state.user_stopped_server.store(false, Ordering::SeqCst);
                            #[cfg(target_os = "macos")]
                            if try_restart_via_launch_agent(port) {
                                let _ = app_handle.emit(
                                    "local-server-recovered",
                                    serde_json::json!({ "port": port }),
                                );
                                return;
                            }
                            stop_daemon_server_gracefully(&state);
                            if spawn_local_server(&state, resource_dir.as_deref()).is_ok() {
                                let _ = app_handle.emit(
                                    "local-server-recovered",
                                    serde_json::json!({ "port": port }),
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
            let nvm_bin = home_dir.join(".nvm/versions/node").join(ver).join("bin");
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
        assert_eq!(
            picked_nvm,
            home_dir
                .join(".nvm/versions/node/v24.22.2/bin")
                .join(bundled_node_name)
        );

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
}
