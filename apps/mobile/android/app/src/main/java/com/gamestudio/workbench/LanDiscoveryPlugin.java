package com.gamestudio.workbench;

import android.content.Context;
import android.content.pm.PackageInfo;
import android.net.ConnectivityManager;
import android.net.Network;
import android.net.NetworkCapabilities;
import android.net.nsd.NsdManager;
import android.net.nsd.NsdServiceInfo;
import android.net.wifi.WifiManager;
import android.os.Build;
import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import java.net.DatagramPacket;
import java.net.DatagramSocket;
import java.net.Inet4Address;
import java.net.InetAddress;
import java.net.InterfaceAddress;
import java.net.NetworkInterface;
import java.net.SocketTimeoutException;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.Collections;
import java.util.Enumeration;
import java.util.LinkedHashMap;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.UUID;
import java.util.concurrent.atomic.AtomicInteger;
import org.json.JSONArray;
import org.json.JSONObject;

/**
 * GameStudio 移动端局域网自发现原生插件（Android）：
 * - 双通道并发探测：UDP 局域网广播（255.255.255.255 + 各活跃网卡子网定向广播）+ Android NsdManager（mDNS/Bonjour _gamestudio._tcp）
 * - 自动采集本机设备型号与系统版本供桌面授权确认卡片展示
 */
@CapacitorPlugin(name = "LanDiscovery")
public class LanDiscoveryPlugin extends Plugin {
    private static final String PROTO = "gamestudio-lan-v1";
    private static final String MDNS_SERVICE_TYPE = "_gamestudio._tcp.";
    private static final int DEFAULT_UDP_PORT = 39010;
    private static final int DEFAULT_TIMEOUT_MS = 1800;

    @PluginMethod
    public void getDeviceInfo(PluginCall call) {
        JSObject result = new JSObject();
        String manufacturer = Build.MANUFACTURER != null ? Build.MANUFACTURER.trim() : "";
        String model = Build.MODEL != null ? Build.MODEL.trim() : "Android";
        String combinedModel = model.toLowerCase().startsWith(manufacturer.toLowerCase())
            ? model
            : (manufacturer.isEmpty() ? model : manufacturer + " " + model);
        String osVersion = Build.VERSION.RELEASE != null ? Build.VERSION.RELEASE : "";

        String appVersion = "0.1.0";
        try {
            Context ctx = getContext();
            if (ctx != null) {
                PackageInfo info = ctx.getPackageManager().getPackageInfo(ctx.getPackageName(), 0);
                if (info != null && info.versionName != null && !info.versionName.isEmpty()) {
                    appVersion = info.versionName;
                }
            }
        } catch (Exception ignored) {
            // 保持默认版本号
        }

        result.put("platform", "android");
        result.put("model", combinedModel);
        result.put("deviceName", combinedModel + (osVersion.isEmpty() ? "" : " (Android " + osVersion + ")"));
        result.put("osVersion", osVersion);
        result.put("appVersion", appVersion);
        call.resolve(result);
    }

    @PluginMethod
    public void scan(PluginCall call) {
        int udpPort = call.getInt("udpPort", DEFAULT_UDP_PORT);
        int rawTimeout = call.getInt("timeoutMs", DEFAULT_TIMEOUT_MS);
        int timeoutMs = Math.max(600, Math.min(rawTimeout, 4000));

        Thread worker = new Thread(() -> runLanScan(call, udpPort, timeoutMs), "gs-lan-discovery");
        worker.start();
    }

    private void runLanScan(PluginCall call, int udpPort, int timeoutMs) {
        Context context = getContext();
        List<String> errors = Collections.synchronizedList(new ArrayList<>());
        Map<String, DiscoveredRecord> discovered = Collections.synchronizedMap(new LinkedHashMap<>());
        AtomicInteger mdnsFoundCount = new AtomicInteger(0);
        int udpSentCount = 0;
        int interfacesCount = 0;
        boolean wifiConnected = isWifiOrLanConnected(context);

        WifiManager.MulticastLock multicastLock = null;
        NsdManager nsdManager = null;
        NsdManager.DiscoveryListener nsdListener = null;

        try {
            if (context != null) {
                WifiManager wifiManager = (WifiManager) context.getApplicationContext()
                    .getSystemService(Context.WIFI_SERVICE);
                if (wifiManager != null) {
                    multicastLock = wifiManager.createMulticastLock("gamestudio-lan-discovery");
                    multicastLock.setReferenceCounted(false);
                    try {
                        multicastLock.acquire();
                    } catch (Exception e) {
                        errors.add("MulticastLock 申请失败: " + e.getMessage());
                    }
                }

                nsdManager = (NsdManager) context.getSystemService(Context.NSD_SERVICE);
                if (nsdManager != null) {
                    final NsdManager finalNsdManager = nsdManager;
                    nsdListener = new NsdManager.DiscoveryListener() {
                        @Override
                        public void onDiscoveryStarted(String regType) {}

                        @Override
                        public void onServiceFound(NsdServiceInfo serviceInfo) {
                            if (serviceInfo == null) return;
                            try {
                                finalNsdManager.resolveService(serviceInfo, new NsdManager.ResolveListener() {
                                    @Override
                                    public void onResolveFailed(NsdServiceInfo info, int errorCode) {}

                                    @Override
                                    public void onServiceResolved(NsdServiceInfo resolved) {
                                        InetAddress host = resolved.getHost();
                                        int port = resolved.getPort();
                                        if (host == null || port <= 0) return;
                                        String ip = host.getHostAddress();
                                        if (ip == null || ip.isEmpty() || ip.contains(":")) return;
                                        String url = "http://" + ip + ":" + port;
                                        String serviceName = resolved.getServiceName() != null
                                            ? resolved.getServiceName()
                                            : "GameStudio Desktop";
                                        String key = "mdns:" + ip + ":" + port;
                                        mergeDiscovered(discovered, key, serviceName, port, url, "0.1.0");
                                        mdnsFoundCount.incrementAndGet();
                                    }
                                });
                            } catch (Exception ignored) {
                                // 并发 resolve 限制时忽略，UDP 通道同时兜底
                            }
                        }

                        @Override
                        public void onServiceLost(NsdServiceInfo serviceInfo) {}

                        @Override
                        public void onDiscoveryStopped(String serviceType) {}

                        @Override
                        public void onStartDiscoveryFailed(String serviceType, int errorCode) {
                            errors.add("NSD 启动失败 (code=" + errorCode + ")");
                        }

                        @Override
                        public void onStopDiscoveryFailed(String serviceType, int errorCode) {}
                    };
                    try {
                        nsdManager.discoverServices(MDNS_SERVICE_TYPE, NsdManager.PROTOCOL_DNS_SD, nsdListener);
                    } catch (Exception e) {
                        errors.add("NSD 扫描异常: " + e.getMessage());
                        nsdListener = null;
                    }
                }
            }

            // 收集所有活跃 IPv4 网卡的子网定向广播地址 + 全局受限广播 255.255.255.255
            Set<InetAddress> broadcastTargets = new LinkedHashSet<>();
            try {
                broadcastTargets.add(InetAddress.getByName("255.255.255.255"));
                Enumeration<NetworkInterface> ifaces = NetworkInterface.getNetworkInterfaces();
                if (ifaces != null) {
                    while (ifaces.hasMoreElements()) {
                        NetworkInterface nif = ifaces.nextElement();
                        if (nif.isLoopback() || !nif.isUp()) continue;
                        boolean hasIpv4 = false;
                        for (InterfaceAddress ia : nif.getInterfaceAddresses()) {
                            if (ia.getAddress() instanceof Inet4Address) {
                                hasIpv4 = true;
                                InetAddress bcast = ia.getBroadcast();
                                if (bcast != null) {
                                    broadcastTargets.add(bcast);
                                }
                            }
                        }
                        if (hasIpv4) {
                            interfacesCount += 1;
                        }
                    }
                }
            } catch (Exception e) {
                errors.add("网卡枚举异常: " + e.getMessage());
            }

            try (DatagramSocket socket = new DatagramSocket()) {
                socket.setBroadcast(true);
                socket.setSoTimeout(250);

                String nonce = UUID.randomUUID().toString().replace("-", "").substring(0, 12);
                JSONObject probe = new JSONObject();
                probe.put("proto", PROTO);
                probe.put("kind", "probe");
                probe.put("nonce", nonce);
                byte[] probeBytes = probe.toString().getBytes(StandardCharsets.UTF_8);

                long startMs = System.currentTimeMillis();
                long deadlineMs = startMs + timeoutMs;
                long secondBurstAt = startMs + Math.min(600, timeoutMs / 3);
                boolean secondBurstSent = false;

                udpSentCount += sendBroadcastBurst(socket, probeBytes, broadcastTargets, udpPort);

                byte[] recvBuf = new byte[4096];
                while (System.currentTimeMillis() < deadlineMs) {
                    if (!secondBurstSent && System.currentTimeMillis() >= secondBurstAt) {
                        udpSentCount += sendBroadcastBurst(socket, probeBytes, broadcastTargets, udpPort);
                        secondBurstSent = true;
                    }
                    try {
                        DatagramPacket packet = new DatagramPacket(recvBuf, recvBuf.length);
                        socket.receive(packet);
                        String raw = new String(
                            packet.getData(),
                            packet.getOffset(),
                            packet.getLength(),
                            StandardCharsets.UTF_8
                        );
                        JSONObject json = new JSONObject(raw);
                        if (!PROTO.equals(json.optString("proto"))) continue;
                        if (!"announce".equals(json.optString("kind"))) continue;

                        String instanceId = json.optString("instanceId", "").trim();
                        String serverName = json.optString("serverName", "GameStudio Desktop").trim();
                        int httpPort = json.optInt("httpPort", 3900);
                        String version = json.optString("version", "0.1.0").trim();
                        if (instanceId.isEmpty() || httpPort <= 0) continue;

                        String senderIp = packet.getAddress() != null
                            ? packet.getAddress().getHostAddress()
                            : null;
                        if (senderIp != null && !senderIp.isEmpty() && !senderIp.contains(":")) {
                            mergeDiscovered(
                                discovered,
                                instanceId,
                                serverName,
                                httpPort,
                                "http://" + senderIp + ":" + httpPort,
                                version
                            );
                        }
                        JSONArray urlsArr = json.optJSONArray("lanUrls");
                        if (urlsArr != null) {
                            for (int i = 0; i < urlsArr.length(); i++) {
                                String u = urlsArr.optString(i, "").trim();
                                if (!u.isEmpty()) {
                                    mergeDiscovered(discovered, instanceId, serverName, httpPort, u, version);
                                }
                            }
                        }
                    } catch (SocketTimeoutException ignored) {
                        // 继续等待至扫描窗口结束
                    } catch (Exception ignored) {
                        // 忽略非法 UDP 响应包
                    }
                }
            } catch (Exception e) {
                errors.add("UDP 局域网扫描失败: " + e.getMessage());
            }
        } finally {
            if (nsdManager != null && nsdListener != null) {
                try {
                    nsdManager.stopServiceDiscovery(nsdListener);
                } catch (Exception ignored) {
                    // ignore
                }
            }
            if (multicastLock != null && multicastLock.isHeld()) {
                try {
                    multicastLock.release();
                } catch (Exception ignored) {
                    // ignore
                }
            }
        }

        JSArray serversArr = new JSArray();
        synchronized (discovered) {
            for (DiscoveredRecord rec : discovered.values()) {
                JSObject item = new JSObject();
                item.put("proto", PROTO);
                item.put("instanceId", rec.instanceId);
                item.put("serverName", rec.serverName);
                item.put("httpPort", rec.httpPort);
                item.put("version", rec.version);
                item.put("pairingRequired", true);
                JSArray urls = new JSArray();
                for (String u : rec.lanUrls) {
                    urls.put(u);
                }
                item.put("lanUrls", urls);
                serversArr.put(item);
            }
        }

        JSObject diagnostics = new JSObject();
        diagnostics.put("wifiConnected", wifiConnected);
        diagnostics.put("udpSentCount", udpSentCount);
        diagnostics.put("mdnsFoundCount", mdnsFoundCount.get());
        diagnostics.put("interfacesCount", interfacesCount);
        JSArray errArr = new JSArray();
        synchronized (errors) {
            for (String err : errors) {
                errArr.put(err);
            }
        }
        diagnostics.put("errors", errArr);

        JSObject result = new JSObject();
        result.put("servers", serversArr);
        result.put("diagnostics", diagnostics);
        call.resolve(result);
    }

    private int sendBroadcastBurst(
        DatagramSocket socket,
        byte[] payload,
        Set<InetAddress> targets,
        int port
    ) {
        int sent = 0;
        for (InetAddress target : targets) {
            try {
                DatagramPacket packet = new DatagramPacket(payload, payload.length, target, port);
                socket.send(packet);
                sent += 1;
            } catch (Exception ignored) {
                // 个别网卡可能禁止广播，继续尝试其他目标
            }
        }
        return sent;
    }

    private boolean isWifiOrLanConnected(Context context) {
        if (context == null) return true;
        try {
            ConnectivityManager cm = (ConnectivityManager) context.getSystemService(Context.CONNECTIVITY_SERVICE);
            if (cm == null) return true;
            Network active = cm.getActiveNetwork();
            if (active == null) return false;
            NetworkCapabilities caps = cm.getNetworkCapabilities(active);
            if (caps == null) return false;
            return caps.hasTransport(NetworkCapabilities.TRANSPORT_WIFI)
                || caps.hasTransport(NetworkCapabilities.TRANSPORT_ETHERNET);
        } catch (Exception ignored) {
            return true;
        }
    }

    private static void mergeDiscovered(
        Map<String, DiscoveredRecord> map,
        String key,
        String serverName,
        int httpPort,
        String url,
        String version
    ) {
        synchronized (map) {
            DiscoveredRecord rec = map.get(key);
            if (rec == null) {
                rec = new DiscoveredRecord(key, serverName, httpPort, version);
                map.put(key, rec);
            }
            rec.lanUrls.add(url);
        }
    }

    private static final class DiscoveredRecord {
        final String instanceId;
        final String serverName;
        final int httpPort;
        final String version;
        final Set<String> lanUrls = new LinkedHashSet<>();

        DiscoveredRecord(String instanceId, String serverName, int httpPort, String version) {
            this.instanceId = instanceId;
            this.serverName = serverName;
            this.httpPort = httpPort;
            this.version = version;
        }
    }
}
