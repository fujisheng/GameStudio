import {
  LAN_DISCOVERY_UDP_PORT,
  LanServerInfoSchema,
  isSafeLanDiscoveryUrl,
  type DevicePlatform,
  type LanServerInfo,
} from "@gamestudio/protocol";
import {
  clearRelayConnectionConfig,
  getRelayAccessToken,
  getRelayConnectionMeta,
  getServerBaseUrl,
  isCapacitorRuntime,
  isDesktopRuntime,
  normalizeServerUrl,
  setRelayConnectionConfig,
  setServerBaseUrl,
} from "./runtime";

const DEVICE_ID_STORAGE_KEY = "gamestudio_mobile_device_id";
const SAVED_LAN_PROFILE_KEY = "gamestudio_saved_lan_profile";
const SAVED_RELAY_BACKUP_KEY = "gamestudio_saved_relay_backup";
const ACTIVE_CHANNEL_KEY = "gamestudio_active_connection_channel";

export type ConnectionChannel = "lan_direct" | "relay" | "local";

export interface SavedLanProfile {
  instanceId: string;
  serverName: string;
  url: string;
  lanUrls: string[];
  deviceRecordId?: string;
  pairedAt?: number;
}

export interface SavedRelayBackup {
  relayUrl: string;
  nodeId: string;
  relayToken: string;
  nodeName?: string;
  allowInsecureLan: boolean;
}

export interface DiscoveredLanServer extends LanServerInfo {
  reachableUrl: string;
  latencyMs: number;
}

export interface LanDiscoveryDiagnostics {
  nativeScanAvailable: boolean;
  wifiConnected: boolean | null;
  udpSentCount: number;
  mdnsFoundCount: number;
  interfacesCount: number;
  probedUrlsCount: number;
  errors: string[];
  hint: string | null;
}

export interface LanDiscoveryResult {
  servers: DiscoveredLanServer[];
  diagnostics: LanDiscoveryDiagnostics;
}

interface NativeLanDiscoveryPlugin {
  scan?: (options?: {
    udpPort?: number;
    timeoutMs?: number;
  }) => Promise<{
    servers?: Array<{
      instanceId?: string;
      serverName?: string;
      httpPort?: number;
      lanUrls?: string[];
      version?: string;
    }>;
    diagnostics?: {
      wifiConnected?: boolean;
      udpSentCount?: number;
      mdnsFoundCount?: number;
      interfacesCount?: number;
      errors?: string[];
    };
  }>;
  getDeviceInfo?: () => Promise<{
    platform?: string;
    model?: string;
    deviceName?: string;
    osVersion?: string;
    appVersion?: string;
  }>;
}

function getNativeLanDiscoveryPlugin(): NativeLanDiscoveryPlugin | null {
  if (typeof window === "undefined") {
    return null;
  }
  const cap = (
    window as unknown as {
      Capacitor?: {
        isNativePlatform?: () => boolean;
        Plugins?: { LanDiscovery?: NativeLanDiscoveryPlugin };
      };
    }
  ).Capacitor;
  if (!cap?.isNativePlatform?.()) {
    return null;
  }
  return cap.Plugins?.LanDiscovery ?? null;
}

function generateRandomId(): string {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
    return crypto.randomUUID();
  }
  return `gsdev-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 12)}`;
}

export function getOrCreateMobileDeviceId(): string {
  if (typeof window === "undefined") {
    return "server-render-device";
  }
  try {
    const existing = window.localStorage.getItem(DEVICE_ID_STORAGE_KEY)?.trim();
    if (existing && existing.length >= 4) {
      return existing;
    }
    const created = `gsdev-${generateRandomId()}`;
    window.localStorage.setItem(DEVICE_ID_STORAGE_KEY, created);
    return created;
  } catch {
    return `gsdev-${generateRandomId()}`;
  }
}

export async function getClientDeviceMetadata(): Promise<{
  deviceId: string;
  deviceName: string;
  devicePlatform: DevicePlatform;
  deviceModel: string;
  appVersion: string;
}> {
  const deviceId = getOrCreateMobileDeviceId();
  const nativePlugin = getNativeLanDiscoveryPlugin();
  if (nativePlugin?.getDeviceInfo) {
    try {
      const info = await nativePlugin.getDeviceInfo();
      const platformRaw = (info?.platform ?? "").toLowerCase();
      const devicePlatform: DevicePlatform =
        platformRaw === "android"
          ? "android"
          : platformRaw === "ios"
            ? "ios"
            : "web";
      const model = (info?.model ?? "").trim();
      const osVersion = (info?.osVersion ?? "").trim();
      const deviceName =
        (info?.deviceName ?? "").trim() ||
        (model ? `${model}${osVersion ? ` (${platformRaw === "ios" ? "iOS" : "Android"} ${osVersion})` : ""}` : "GameStudio 手机端");
      return {
        deviceId,
        deviceName: deviceName.slice(0, 80),
        devicePlatform,
        deviceModel: model.slice(0, 120),
        appVersion: (info?.appVersion ?? "0.1.0").trim().slice(0, 32),
      };
    } catch {
      // 回退到浏览器 User-Agent 检测
    }
  }

  const ua = typeof navigator !== "undefined" ? navigator.userAgent : "";
  const isAndroid = /android/i.test(ua);
  const isIos = /iphone|ipad|ipod/i.test(ua);
  const devicePlatform: DevicePlatform = isDesktopRuntime()
    ? "desktop"
    : isAndroid
      ? "android"
      : isIos
        ? "ios"
        : "web";
  const deviceName = isAndroid
    ? "Android 手机"
    : isIos
      ? "iPhone / iPad"
      : isDesktopRuntime()
        ? "GameStudio 桌面端"
        : "移动浏览器";

  return {
    deviceId,
    deviceName,
    devicePlatform,
    deviceModel: ua.slice(0, 120),
    appVersion: "0.1.0",
  };
}

export function getSavedLanProfile(): SavedLanProfile | null {
  if (typeof window === "undefined") {
    return null;
  }
  try {
    const raw = window.localStorage.getItem(SAVED_LAN_PROFILE_KEY);
    if (!raw) {
      return null;
    }
    const parsed = JSON.parse(raw) as Partial<SavedLanProfile>;
    if (!parsed.instanceId || !parsed.url) {
      return null;
    }
    return {
      instanceId: parsed.instanceId,
      serverName: parsed.serverName || "GameStudio Desktop",
      url: normalizeServerUrl(parsed.url),
      lanUrls: Array.isArray(parsed.lanUrls)
        ? parsed.lanUrls.map(normalizeServerUrl).filter(isSafeLanDiscoveryUrl)
        : [normalizeServerUrl(parsed.url)],
      ...(parsed.deviceRecordId ? { deviceRecordId: parsed.deviceRecordId } : {}),
      ...(typeof parsed.pairedAt === "number" ? { pairedAt: parsed.pairedAt } : {}),
    };
  } catch {
    return null;
  }
}

export function saveLanProfile(profile: SavedLanProfile): void {
  if (typeof window === "undefined") {
    return;
  }
  try {
    const cleanUrl = normalizeServerUrl(profile.url);
    const cleanUrls = Array.from(
      new Set(
        [cleanUrl, ...(profile.lanUrls ?? []).map(normalizeServerUrl)].filter(
          isSafeLanDiscoveryUrl,
        ),
      ),
    );
    window.localStorage.setItem(
      SAVED_LAN_PROFILE_KEY,
      JSON.stringify({
        ...profile,
        url: cleanUrl,
        lanUrls: cleanUrls,
        pairedAt: profile.pairedAt ?? Date.now(),
      }),
    );
  } catch {
    // ignore storage errors
  }
}

export function clearSavedLanProfile(): void {
  if (typeof window === "undefined") {
    return;
  }
  try {
    window.localStorage.removeItem(SAVED_LAN_PROFILE_KEY);
  } catch {
    // ignore
  }
}

export function getSavedRelayBackup(): SavedRelayBackup | null {
  if (typeof window === "undefined") {
    return null;
  }
  try {
    const raw = window.localStorage.getItem(SAVED_RELAY_BACKUP_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as Partial<SavedRelayBackup>;
      if (parsed.relayUrl && parsed.nodeId && parsed.relayToken) {
        return {
          relayUrl: parsed.relayUrl,
          nodeId: parsed.nodeId,
          relayToken: parsed.relayToken,
          ...(parsed.nodeName ? { nodeName: parsed.nodeName } : {}),
          allowInsecureLan: Boolean(parsed.allowInsecureLan),
        };
      }
    }
  } catch {
    // fallback to active relay config
  }

  const activeMeta = getRelayConnectionMeta();
  const activeToken = getRelayAccessToken();
  if (activeMeta && activeToken) {
    return {
      relayUrl: activeMeta.relayUrl,
      nodeId: activeMeta.nodeId,
      relayToken: activeToken,
      ...(activeMeta.nodeName ? { nodeName: activeMeta.nodeName } : {}),
      allowInsecureLan: activeMeta.allowInsecureLan,
    };
  }
  return null;
}

export function saveRelayBackup(backup: SavedRelayBackup): void {
  if (typeof window === "undefined") {
    return;
  }
  try {
    window.localStorage.setItem(SAVED_RELAY_BACKUP_KEY, JSON.stringify(backup));
  } catch {
    // ignore
  }
}

export function clearSavedRelayBackup(): void {
  if (typeof window === "undefined") {
    return;
  }
  try {
    window.localStorage.removeItem(SAVED_RELAY_BACKUP_KEY);
  } catch {
    // ignore
  }
}

export function getActiveConnectionChannel(): ConnectionChannel {
  if (typeof window === "undefined") {
    return "local";
  }
  if (getRelayConnectionMeta() && getRelayAccessToken()) {
    return "relay";
  }
  try {
    const stored = window.localStorage.getItem(ACTIVE_CHANNEL_KEY);
    if (stored === "lan_direct" || stored === "relay" || stored === "local") {
      return stored;
    }
  } catch {
    // ignore
  }
  const base = getServerBaseUrl();
  if (base && isSafeLanDiscoveryUrl(base) && !base.includes("127.0.0.1") && !base.includes("localhost")) {
    return "lan_direct";
  }
  return "local";
}

export function setActiveConnectionChannel(channel: ConnectionChannel): void {
  if (typeof window === "undefined") {
    return;
  }
  try {
    window.localStorage.setItem(ACTIVE_CHANNEL_KEY, channel);
  } catch {
    // ignore
  }
}

/** 激活局域网直连通道（自动备份已配置的外网中转信息，避免切换回内网时丢失中转配置） */
export function activateLanDirectChannel(
  url: string,
  profile?: Partial<SavedLanProfile>,
): string {
  const existingRelay = getSavedRelayBackup();
  if (existingRelay) {
    saveRelayBackup(existingRelay);
  }
  clearRelayConnectionConfig();
  const normalized = setServerBaseUrl(url);
  setActiveConnectionChannel("lan_direct");

  const currentProfile = getSavedLanProfile();
  if (profile?.instanceId || currentProfile?.instanceId) {
    saveLanProfile({
      instanceId: profile?.instanceId ?? currentProfile!.instanceId,
      serverName:
        profile?.serverName ?? currentProfile?.serverName ?? "GameStudio Desktop",
      url: normalized,
      lanUrls: profile?.lanUrls ?? currentProfile?.lanUrls ?? [normalized],
      deviceRecordId: profile?.deviceRecordId ?? currentProfile?.deviceRecordId,
      pairedAt: profile?.pairedAt ?? currentProfile?.pairedAt,
    });
  }
  return normalized;
}

/** 激活外网中转通道（保留已记住的内网直连档案以便回到局域网时自动切回直连） */
export function activateRelayChannel(config?: SavedRelayBackup): boolean {
  const target = config ?? getSavedRelayBackup();
  if (!target) {
    return false;
  }
  saveRelayBackup(target);
  setRelayConnectionConfig({
    relayUrl: target.relayUrl,
    nodeId: target.nodeId,
    relayToken: target.relayToken,
    nodeName: target.nodeName,
    allowInsecureLan: target.allowInsecureLan,
  });
  setActiveConnectionChannel("relay");
  return true;
}

/** 探测单个候选局域网地址的 `/api/lan/discover` 可达性与延迟 */
export async function probeLanServerUrl(
  rawUrl: string,
  timeoutMs = 1400,
): Promise<DiscoveredLanServer | null> {
  const normalized = normalizeServerUrl(rawUrl);
  if (!isSafeLanDiscoveryUrl(normalized)) {
    return null;
  }

  const controller = new AbortController();
  const startedAt = Date.now();
  const timer = setTimeout(() => controller.abort(), timeoutMs);

  try {
    const res = await fetch(`${normalized}/api/lan/discover`, {
      method: "GET",
      headers: { Accept: "application/json" },
      signal: controller.signal,
    });
    if (!res.ok) {
      return null;
    }
    const raw = await res.json();
    const parsed = LanServerInfoSchema.safeParse(raw);
    if (!parsed.success) {
      return null;
    }
    return {
      ...parsed.data,
      reachableUrl: normalized,
      latencyMs: Math.max(1, Date.now() - startedAt),
    };
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

/**
 * 执行局域网自发现：
 * 1. 若运行于 Capacitor 原生 App，优先调用原生插件 `LanDiscovery.scan`（UDP 广播 + mDNS/Bonjour 双通道）；
 * 2. 合并本地记住的候选局域网地址（及手动补充候选）；
 * 3. 并行通过 `GET /api/lan/discover` 校验可达性与最小服务标识，按 `instanceId` 去重并按延迟升序返回。
 */
export async function discoverLanServers(options?: {
  timeoutMs?: number;
  extraCandidateUrls?: string[];
}): Promise<LanDiscoveryResult> {
  const timeoutMs = options?.timeoutMs ?? 1800;
  const candidateUrls = new Set<string>();
  const errors: string[] = [];

  let nativeScanAvailable = false;
  let wifiConnected: boolean | null = null;
  let udpSentCount = 0;
  let mdnsFoundCount = 0;
  let interfacesCount = 0;

  const savedLan = getSavedLanProfile();
  if (savedLan) {
    if (isSafeLanDiscoveryUrl(savedLan.url)) {
      candidateUrls.add(normalizeServerUrl(savedLan.url));
    }
    for (const u of savedLan.lanUrls) {
      if (isSafeLanDiscoveryUrl(u)) {
        candidateUrls.add(normalizeServerUrl(u));
      }
    }
  }

  const currentBase = getServerBaseUrl();
  if (
    currentBase &&
    !getRelayAccessToken() &&
    isSafeLanDiscoveryUrl(currentBase)
  ) {
    candidateUrls.add(normalizeServerUrl(currentBase));
  }

  for (const extra of options?.extraCandidateUrls ?? []) {
    const norm = normalizeServerUrl(extra);
    if (isSafeLanDiscoveryUrl(norm)) {
      candidateUrls.add(norm);
    }
  }

  const nativePlugin = getNativeLanDiscoveryPlugin();
  if (nativePlugin?.scan) {
    nativeScanAvailable = true;
    try {
      const scanRes = await nativePlugin.scan({
        udpPort: LAN_DISCOVERY_UDP_PORT,
        timeoutMs,
      });
      if (scanRes?.diagnostics) {
        wifiConnected =
          typeof scanRes.diagnostics.wifiConnected === "boolean"
            ? scanRes.diagnostics.wifiConnected
            : null;
        udpSentCount = scanRes.diagnostics.udpSentCount ?? 0;
        mdnsFoundCount = scanRes.diagnostics.mdnsFoundCount ?? 0;
        interfacesCount = scanRes.diagnostics.interfacesCount ?? 0;
        if (Array.isArray(scanRes.diagnostics.errors)) {
          errors.push(...scanRes.diagnostics.errors);
        }
      }
      for (const srv of scanRes?.servers ?? []) {
        for (const rawUrl of srv.lanUrls ?? []) {
          const norm = normalizeServerUrl(rawUrl);
          if (isSafeLanDiscoveryUrl(norm)) {
            candidateUrls.add(norm);
          }
        }
      }
    } catch (err) {
      errors.push(
        err instanceof Error ? err.message : "原生局域网扫描调用失败",
      );
    }
  }

  // 纯网页 PWA 场景下，如果当前页面已运行在私有局域网地址，则也将当前 origin 列入候选
  if (
    !isCapacitorRuntime() &&
    !isDesktopRuntime() &&
    typeof window !== "undefined" &&
    window.location?.origin &&
    isSafeLanDiscoveryUrl(window.location.origin)
  ) {
    candidateUrls.add(normalizeServerUrl(window.location.origin));
  }

  const urlsToProbe = Array.from(candidateUrls);
  const probeResults = await Promise.all(
    urlsToProbe.map((url) => probeLanServerUrl(url, Math.min(timeoutMs, 1500))),
  );

  const byInstance = new Map<string, DiscoveredLanServer>();
  for (const found of probeResults) {
    if (!found) {
      continue;
    }
    const existing = byInstance.get(found.instanceId);
    if (!existing || found.latencyMs < existing.latencyMs) {
      byInstance.set(found.instanceId, found);
    }
  }

  const servers = Array.from(byInstance.values()).sort(
    (a, b) => a.latencyMs - b.latencyMs,
  );

  let hint: string | null = null;
  if (servers.length === 0) {
    if (wifiConnected === false) {
      hint = "当前未连接 Wi-Fi，请切换至与电脑相同的局域网或改用「外网中转」连接。";
    } else if (nativeScanAvailable) {
      hint =
        "未在局域网内发现 GameStudio 服务端：请确认电脑端服务已启动、处于同一 Wi-Fi，且 macOS 防火墙未拦截局域网 UDP 39010 / TCP 3900 端口；也可点击重试或展开手动兜底入口。";
    } else {
      hint =
        "浏览器环境无法直接发送局域网 UDP 广播；请使用 GameStudio 手机 App 自动发现，或展开下方手动填写局域网地址 / 外网中转。";
    }
  }

  return {
    servers,
    diagnostics: {
      nativeScanAvailable,
      wifiConnected,
      udpSentCount,
      mdnsFoundCount,
      interfacesCount,
      probedUrlsCount: urlsToProbe.length,
      errors,
      hint,
    },
  };
}

export interface ConnectionResolution {
  channel: ConnectionChannel;
  serverUrl: string;
  serverName?: string;
  switched: boolean;
  discoveredServers: DiscoveredLanServer[];
  diagnostics?: LanDiscoveryDiagnostics;
}

/**
 * 智能连接通道择优（内网自发现直连优先 -> 外网中转自动兜底）：
 * 1. 先探测已记住的局域网地址；若不可达且处于原生端，再执行 UDP/mDNS 自发现以应对桌面端 DHCP 换 IP；
 * 2. 若内网可达（优先匹配已配对的 instanceId），立即启用「内网直连」并保留外网中转备份；
 * 3. 若内网不可达且已配置外网中转，自动切换至「外网中转」通道。
 */
export async function resolvePreferredConnection(options?: {
  timeoutMs?: number;
  forceNativeScan?: boolean;
}): Promise<ConnectionResolution> {
  const prevChannel = getActiveConnectionChannel();
  const savedLan = getSavedLanProfile();
  const savedRelay = getSavedRelayBackup();
  const timeoutMs = options?.timeoutMs ?? 1400;

  // Step 1: 快速探测已记住的局域网直连地址
  const fastCandidates = savedLan
    ? Array.from(
        new Set(
          [savedLan.url, ...savedLan.lanUrls].filter(isSafeLanDiscoveryUrl),
        ),
      )
    : [];

  let discovered: DiscoveredLanServer[] = [];
  let diagnostics: LanDiscoveryDiagnostics | undefined;

  if (fastCandidates.length > 0 && !options?.forceNativeScan) {
    const fastHits = (
      await Promise.all(
        fastCandidates.map((url) => probeLanServerUrl(url, timeoutMs)),
      )
    ).filter((item): item is DiscoveredLanServer => item !== null);
    if (fastHits.length > 0) {
      discovered = fastHits.sort((a, b) => a.latencyMs - b.latencyMs);
    }
  }

  // Step 2: 若快速探测未命中或显式要求原生扫描，则执行完整 UDP + mDNS 自发现
  if (discovered.length === 0 && (isCapacitorRuntime() || options?.forceNativeScan)) {
    const scanRes = await discoverLanServers({ timeoutMs });
    discovered = scanRes.servers;
    diagnostics = scanRes.diagnostics;
  }

  if (discovered.length > 0) {
    const matched =
      (savedLan
        ? discovered.find((s) => s.instanceId === savedLan.instanceId)
        : undefined) ?? discovered[0]!;

    activateLanDirectChannel(matched.reachableUrl, {
      instanceId: matched.instanceId,
      serverName: matched.serverName,
      url: matched.reachableUrl,
      lanUrls: matched.lanUrls,
      deviceRecordId: savedLan?.deviceRecordId,
    });

    return {
      channel: "lan_direct",
      serverUrl: matched.reachableUrl,
      serverName: matched.serverName,
      switched: prevChannel !== "lan_direct",
      discoveredServers: discovered,
      diagnostics,
    };
  }

  // Step 3: 内网不可达时，如已配置外网中转，无缝回落至 Relay 通道
  if (savedRelay && activateRelayChannel(savedRelay)) {
    return {
      channel: "relay",
      serverUrl: getServerBaseUrl(),
      serverName: savedRelay.nodeName || savedRelay.nodeId,
      switched: prevChannel !== "relay",
      discoveredServers: [],
      diagnostics,
    };
  }

  return {
    channel: getActiveConnectionChannel(),
    serverUrl: getServerBaseUrl(),
    switched: false,
    discoveredServers: [],
    diagnostics,
  };
}
