import { spawn, type ChildProcess } from "node:child_process";
import dgram from "node:dgram";
import os from "node:os";
import {
  LAN_DISCOVERY_MDNS_TYPE,
  LAN_DISCOVERY_PROTOCOL,
  LAN_DISCOVERY_UDP_PORT,
  LanDiscoveryBeaconSchema,
  LanDiscoveryProbePacketSchema,
  type LanDiscoveryBeacon,
} from "@gamestudio/protocol";

const VIRTUAL_IFACE_PATTERN =
  /^(utun|tun|tap|docker|br-|veth|vmnet|vboxnet|bridge|awdl|llw|anpi|lo)/i;
const PREFERRED_IFACE_PATTERN = /^(en|eth|wlan|wi-fi|wlp|enp)/i;

function scoreLanCandidate(ifaceName: string, address: string): number {
  let score = 0;
  if (PREFERRED_IFACE_PATTERN.test(ifaceName)) {
    score += 50;
  }
  if (VIRTUAL_IFACE_PATTERN.test(ifaceName)) {
    score -= 80;
  }
  if (address.startsWith("192.168.")) {
    score += 30;
  } else if (address.startsWith("10.")) {
    score += 20;
  } else if (/^172\.(1[6-9]|2\d|3[0-1])\./.test(address)) {
    score += 15;
  } else if (address.startsWith("169.254.")) {
    score -= 100;
  }
  return score;
}

/**
 * 汇总并排序本机局域网 IPv4 HTTP 访问地址：
 * - 优先物理局域网网卡（en0 / wlan0 等）及常见家用/办公私网段（192.168.x.x / 10.x.x.x）
 * - 自动过滤内部回环、链路本地（169.254.x.x）并将 VPN/虚拟网卡降权，避免多网卡下连错地址
 */
export function rankLanInterfaces(
  nets: NodeJS.Dict<os.NetworkInterfaceInfo[]>,
  port: number,
): string[] {
  const candidates: Array<{ url: string; score: number; ifaceName: string }> = [];
  const seen = new Set<string>();

  for (const [ifaceName, ifaceList] of Object.entries(nets)) {
    if (!ifaceList) {
      continue;
    }
    for (const iface of ifaceList) {
      if (iface.family !== "IPv4" || iface.internal || !iface.address) {
        continue;
      }
      if (iface.address.startsWith("169.254.")) {
        continue;
      }
      const url = `http://${iface.address}:${port}`;
      if (seen.has(url)) {
        continue;
      }
      seen.add(url);
      candidates.push({
        url,
        score: scoreLanCandidate(ifaceName, iface.address),
        ifaceName,
      });
    }
  }

  candidates.sort((a, b) => {
    if (b.score !== a.score) {
      return b.score - a.score;
    }
    return a.ifaceName.localeCompare(b.ifaceName);
  });

  return candidates.map((item) => item.url);
}

export function collectLanUrls(port: number): string[] {
  return rankLanInterfaces(os.networkInterfaces(), port);
}

export interface LanDiscoveryResponderOptions {
  udpPort?: number;
  enableMdns?: boolean;
  getBeacon: () => LanDiscoveryBeacon;
}

/**
 * 桌面服务端局域网自发现应答器（双通道）：
 * 1. UDP 广播探测应答（默认端口 39010）：收到合法 `gamestudio-lan-v1` probe 包后单播返回最小服务标识；
 * 2. macOS Bonjour/mDNS 广播（`dns-sd -R ... _gamestudio._tcp local <port>`）：供 iOS/Android NSD 协同发现。
 * 两者均仅广播无敏感字段，且在防火墙/端口占用时优雅降级不阻断主 HTTP 服务启动。
 */
export class LanDiscoveryResponder {
  private readonly requestedUdpPort: number;
  private readonly enableMdns: boolean;
  private readonly getBeacon: () => LanDiscoveryBeacon;
  private socket: dgram.Socket | null = null;
  private boundUdpPort = 0;
  private mdnsProcess: ChildProcess | null = null;
  private mdnsActive = false;
  private started = false;

  constructor(options: LanDiscoveryResponderOptions) {
    this.requestedUdpPort = options.udpPort ?? LAN_DISCOVERY_UDP_PORT;
    this.enableMdns = options.enableMdns ?? process.platform === "darwin";
    this.getBeacon = options.getBeacon;
  }

  isRunning(): boolean {
    return this.started && this.socket !== null;
  }

  getUdpPort(): number {
    return this.boundUdpPort;
  }

  isMdnsActive(): boolean {
    return this.mdnsActive;
  }

  async start(): Promise<void> {
    if (this.started) {
      return;
    }
    this.started = true;

    await this.startUdpSocket();
    if (this.enableMdns) {
      this.startMdnsAdvertisement();
    }
  }

  private async startUdpSocket(): Promise<void> {
    const sock = dgram.createSocket({ type: "udp4", reuseAddr: true });

    sock.on("error", () => {
      // 端口占用或网卡切换时优雅降级，避免崩溃主进程
    });

    sock.on("message", (msg, rinfo) => {
      if (msg.length === 0 || msg.length > 2048) {
        return;
      }
      let raw: unknown;
      try {
        raw = JSON.parse(msg.toString("utf8"));
      } catch {
        return;
      }
      const parsedProbe = LanDiscoveryProbePacketSchema.safeParse(raw);
      if (!parsedProbe.success) {
        return;
      }

      const beaconResult = LanDiscoveryBeaconSchema.safeParse(this.getBeacon());
      if (!beaconResult.success) {
        return;
      }
      const payload = Buffer.from(JSON.stringify(beaconResult.data), "utf8");
      try {
        sock.send(payload, rinfo.port, rinfo.address);
      } catch {
        // 忽略瞬时发送失败
      }
    });

    try {
      await new Promise<void>((resolve, reject) => {
        const onError = (err: Error) => {
          sock.off("listening", onListening);
          reject(err);
        };
        const onListening = () => {
          sock.off("error", onError);
          resolve();
        };
        sock.once("error", onError);
        sock.once("listening", onListening);
        sock.bind(this.requestedUdpPort, "0.0.0.0");
      });

      const address = sock.address();
      this.boundUdpPort =
        typeof address === "object" && address ? address.port : this.requestedUdpPort;
      try {
        sock.setBroadcast(true);
      } catch {
        // 某些受限网络环境不支持 setBroadcast，单播回复仍可工作
      }
      this.socket = sock;
    } catch {
      try {
        sock.close();
      } catch {
        // ignore
      }
      this.socket = null;
      this.boundUdpPort = 0;
    }
  }

  private startMdnsAdvertisement(): void {
    if (process.platform !== "darwin") {
      return;
    }
    const beacon = this.getBeacon();
    if (!beacon.httpPort || beacon.httpPort <= 0) {
      return;
    }
    const serviceName = (beacon.serverName || "GameStudio")
      .replace(/[\r\n\t]+/g, " ")
      .slice(0, 60);
    try {
      const child = spawn(
        "dns-sd",
        [
          "-R",
          serviceName,
          LAN_DISCOVERY_MDNS_TYPE,
          "local",
          String(beacon.httpPort),
          `proto=${LAN_DISCOVERY_PROTOCOL}`,
          `instanceId=${beacon.instanceId}`,
          `ver=${beacon.version}`,
        ],
        {
          stdio: "ignore",
          detached: false,
        },
      );
      child.once("error", () => {
        this.mdnsActive = false;
        this.mdnsProcess = null;
      });
      child.once("exit", () => {
        this.mdnsActive = false;
        if (this.mdnsProcess === child) {
          this.mdnsProcess = null;
        }
      });
      this.mdnsProcess = child;
      this.mdnsActive = true;
    } catch {
      this.mdnsActive = false;
      this.mdnsProcess = null;
    }
  }

  async close(): Promise<void> {
    this.started = false;
    this.mdnsActive = false;
    if (this.mdnsProcess) {
      const proc = this.mdnsProcess;
      this.mdnsProcess = null;
      try {
        proc.kill("SIGTERM");
      } catch {
        // ignore
      }
    }
    if (this.socket) {
      const sock = this.socket;
      this.socket = null;
      this.boundUdpPort = 0;
      await new Promise<void>((resolve) => {
        try {
          sock.close(() => resolve());
        } catch {
          resolve();
        }
      });
    }
  }
}
