import Foundation
import Capacitor
import Network
import UIKit

private struct DiscoveredLanServer {
    var instanceId: String
    var serverName: String
    var httpPort: Int
    var version: String
    var lanUrls: [String]

    mutating func appendUniqueUrl(_ rawUrl: String) {
        let trimmed = rawUrl.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !trimmed.isEmpty, !lanUrls.contains(trimmed) else { return }
        lanUrls.append(trimmed)
    }

    func toDictionary() -> [String: Any] {
        return [
            "proto": "gamestudio-lan-v1",
            "instanceId": instanceId,
            "serverName": serverName,
            "httpPort": httpPort,
            "version": version,
            "pairingRequired": true,
            "lanUrls": lanUrls
        ]
    }
}

private final class BonjourServiceResolver: NSObject, NetServiceDelegate {
    private static let expectedProto = "gamestudio-lan-v1"
    private static let txtKeys = ["proto", "instanceId", "instance_id", "id", "ver", "version", "httpPort", "port"]

    private let lock = NSLock()
    private let resolveTimeoutSec: TimeInterval
    private var txtByService: [String: [String: String]] = [:]
    private var activeServices: [String: NetService] = [:]
    private var discoveredByKey: [String: DiscoveredLanServer] = [:]
    private var serviceToKey: [String: String] = [:]
    private var errors: [String] = []
    private var finished = false

    init(timeoutMs: Int) {
        self.resolveTimeoutSec = Double(timeoutMs) / 1000.0
    }

    private static func normalizeServiceKey(name: String, type: String, domain: String) -> String {
        let cleanType = type.trimmingCharacters(in: CharacterSet(charactersIn: "."))
        let cleanDomain = domain.trimmingCharacters(in: CharacterSet(charactersIn: "."))
        return "\(name)|\(cleanType)|\(cleanDomain)"
    }

    private static func firstNonEmpty(_ dict: [String: String], keys: [String]) -> String {
        for key in keys {
            if let value = dict[key]?.trimmingCharacters(in: .whitespacesAndNewlines), !value.isEmpty {
                return value
            }
        }
        return ""
    }

    private static func parseTxtRecord(from metadata: NWBrowser.Result.Metadata) -> [String: String] {
        var parsed: [String: String] = [:]
        if case let .bonjour(record) = metadata {
            for key in txtKeys {
                if let value = record[key]?.trimmingCharacters(in: .whitespacesAndNewlines), !value.isEmpty {
                    parsed[key] = value
                }
            }
        }
        return parsed
    }

    private static func parseTxtRecord(from data: Data?) -> [String: String] {
        guard let data = data, !data.isEmpty else { return [:] }
        let raw = NetService.dictionary(fromTXTRecord: data)
        var parsed: [String: String] = [:]
        for (key, valueData) in raw {
            if let str = String(data: valueData, encoding: .utf8)?
                .trimmingCharacters(in: .whitespacesAndNewlines), !str.isEmpty {
                parsed[key] = str
            }
        }
        return parsed
    }

    private static func extractIpv4Addresses(from addresses: [Data]?) -> [String] {
        guard let addresses = addresses else { return [] }
        var result: [String] = []
        for data in addresses {
            guard data.count >= MemoryLayout<sockaddr_in>.size else { continue }
            var addr = sockaddr_in()
            let copied = withUnsafeMutableBytes(of: &addr) { dst in
                data.copyBytes(to: dst, count: MemoryLayout<sockaddr_in>.size)
            }
            guard copied == MemoryLayout<sockaddr_in>.size,
                  addr.sin_family == sa_family_t(AF_INET) else {
                continue
            }
            var ipBuf = [CChar](repeating: 0, count: Int(INET_ADDRSTRLEN))
            let ipPtr = withUnsafePointer(to: &addr.sin_addr) { ptr in
                inet_ntop(AF_INET, ptr, &ipBuf, socklen_t(INET_ADDRSTRLEN))
            }
            guard ipPtr != nil else { continue }
            let ip = String(cString: ipBuf)
            if ip.isEmpty || ip == "0.0.0.0" || ip.hasPrefix("127.") || ip.hasPrefix("169.254.") {
                continue
            }
            if !result.contains(ip) {
                result.append(ip)
            }
        }
        return result
    }

    func recordError(_ message: String) {
        lock.lock()
        defer { lock.unlock() }
        if !finished {
            errors.append(message)
        }
    }

    func handleBrowseResults(_ results: Set<NWBrowser.Result>) {
        var servicesToStart: [(String, NetService)] = []
        lock.lock()
        guard !finished else {
            lock.unlock()
            return
        }
        for result in results {
            guard case let .service(name, type, domain, _) = result.endpoint else { continue }
            let svcKey = Self.normalizeServiceKey(name: name, type: type, domain: domain)
            let txt = Self.parseTxtRecord(from: result.metadata)
            if !txt.isEmpty {
                var merged = txtByService[svcKey] ?? [:]
                for (key, value) in txt {
                    merged[key] = value
                }
                txtByService[svcKey] = merged
            }
            if activeServices[svcKey] == nil {
                let netService = NetService(domain: domain, type: type, name: name)
                netService.delegate = self
                activeServices[svcKey] = netService
                servicesToStart.append((svcKey, netService))
            }
        }
        lock.unlock()

        if !servicesToStart.isEmpty {
            DispatchQueue.main.async {
                for (svcKey, netService) in servicesToStart {
                    self.lock.lock()
                    let shouldStart = !self.finished && self.activeServices[svcKey] === netService
                    self.lock.unlock()
                    guard shouldStart else { continue }
                    netService.schedule(in: .main, forMode: .common)
                    netService.resolve(withTimeout: self.resolveTimeoutSec)
                }
            }
        }
    }

    func netServiceDidResolveAddress(_ sender: NetService) {
        let svcKey = Self.normalizeServiceKey(name: sender.name, type: sender.type, domain: sender.domain)
        let serviceTxt = Self.parseTxtRecord(from: sender.txtRecordData())

        lock.lock()
        guard !finished else {
            lock.unlock()
            return
        }
        var mergedTxt = txtByService[svcKey] ?? [:]
        for (key, value) in serviceTxt {
            mergedTxt[key] = value
        }
        txtByService[svcKey] = mergedTxt

        let proto = Self.firstNonEmpty(mergedTxt, keys: ["proto"])
        if !proto.isEmpty && proto != Self.expectedProto {
            lock.unlock()
            return
        }

        let portFromSrv = sender.port
        let portFromTxt = Int(Self.firstNonEmpty(mergedTxt, keys: ["httpPort", "port"])) ?? 0
        let resolvedPort: Int
        if (1...65535).contains(portFromSrv) {
            resolvedPort = portFromSrv
        } else if (1...65535).contains(portFromTxt) {
            resolvedPort = portFromTxt
        } else {
            lock.unlock()
            return
        }

        let version = Self.firstNonEmpty(mergedTxt, keys: ["ver", "version"])
        let txtInstanceId = Self.firstNonEmpty(mergedTxt, keys: ["instanceId", "instance_id", "id"])
        let canonicalKey = txtInstanceId.isEmpty ? "name:\(sender.name.lowercased())" : "id:\(txtInstanceId)"
        let resolvedInstanceId = txtInstanceId.isEmpty ? "mdns:\(sender.name)" : txtInstanceId

        var candidateUrls: [String] = []
        for ip in Self.extractIpv4Addresses(from: sender.addresses) {
            candidateUrls.append("http://\(ip):\(resolvedPort)")
        }
        if let rawHost = sender.hostName?
            .trimmingCharacters(in: .whitespacesAndNewlines)
            .trimmingCharacters(in: CharacterSet(charactersIn: ".")),
           !rawHost.isEmpty {
            let lowerHost = rawHost.lowercased()
            if lowerHost != "localhost" && !lowerHost.hasPrefix("127.") {
                candidateUrls.append("http://\(rawHost):\(resolvedPort)")
            }
        }
        guard !candidateUrls.isEmpty else {
            lock.unlock()
            return
        }

        var entry = discoveredByKey[canonicalKey] ?? DiscoveredLanServer(
            instanceId: resolvedInstanceId,
            serverName: sender.name,
            httpPort: resolvedPort,
            version: version,
            lanUrls: []
        )
        if let previousKey = serviceToKey[svcKey],
           previousKey != canonicalKey,
           let previous = discoveredByKey.removeValue(forKey: previousKey) {
            for url in previous.lanUrls {
                entry.appendUniqueUrl(url)
            }
            if entry.version.isEmpty && !previous.version.isEmpty {
                entry.version = previous.version
            }
        }
        entry.instanceId = resolvedInstanceId
        entry.serverName = sender.name
        entry.httpPort = resolvedPort
        if !version.isEmpty {
            entry.version = version
        }
        for url in candidateUrls {
            entry.appendUniqueUrl(url)
        }
        discoveredByKey[canonicalKey] = entry
        serviceToKey[svcKey] = canonicalKey
        lock.unlock()
    }

    func netService(_ sender: NetService, didNotResolve errorDict: [String: NSNumber]) {
        let svcKey = Self.normalizeServiceKey(name: sender.name, type: sender.type, domain: sender.domain)
        lock.lock()
        activeServices.removeValue(forKey: svcKey)
        if !finished {
            let code = errorDict[NetService.errorCode]?.intValue ?? -1
            errors.append("Bonjour 服务解析失败 (\(sender.name), code=\(code))")
        }
        lock.unlock()
    }

    func finish() -> (servers: [[String: Any]], errors: [String])? {
        lock.lock()
        guard !finished else {
            lock.unlock()
            return nil
        }
        finished = true
        let services = Array(activeServices.values)
        activeServices.removeAll()
        let snapshot = discoveredByKey.values.map { $0.toDictionary() }
        let errorSnapshot = errors
        lock.unlock()

        DispatchQueue.main.async {
            for service in services {
                service.delegate = nil
                service.stop()
                service.remove(from: .main, forMode: .common)
            }
        }
        return (servers: snapshot, errors: errorSnapshot)
    }
}

@objc(LanDiscoveryPlugin)
public class LanDiscoveryPlugin: CAPPlugin, CAPBridgedPlugin {
    public let identifier = "LanDiscoveryPlugin"
    public let jsName = "LanDiscovery"
    public let pluginMethods: [CAPPluginMethod] = [
        CAPPluginMethod(name: "scan", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "getDeviceInfo", returnType: CAPPluginReturnPromise)
    ]

    @objc func getDeviceInfo(_ call: CAPPluginCall) {
        DispatchQueue.main.async {
            let device = UIDevice.current
            let version = Bundle.main.infoDictionary?["CFBundleShortVersionString"] as? String ?? ""
            call.resolve([
                "platform": "ios",
                "model": device.model,
                "deviceName": "\(device.name) (iOS \(device.systemVersion))",
                "osVersion": device.systemVersion,
                "appVersion": version
            ])
        }
    }

    @objc func scan(_ call: CAPPluginCall) {
        let timeoutMs = max(600, min(call.getInt("timeoutMs") ?? 1800, 4000))
        let queue = DispatchQueue(label: "com.gamestudio.lan-discovery")
        let params = NWParameters.tcp
        params.includePeerToPeer = true
        let browser = NWBrowser(
            for: .bonjourWithTXTRecord(type: "_gamestudio._tcp", domain: "local."),
            using: params
        )
        let resolver = BonjourServiceResolver(timeoutMs: timeoutMs)

        browser.stateUpdateHandler = { state in
            if case let .failed(error) = state {
                resolver.recordError("Bonjour 浏览失败: \(error.localizedDescription)")
            }
        }

        browser.browseResultsChangedHandler = { results, _ in
            resolver.handleBrowseResults(results)
        }

        browser.start(queue: queue)
        queue.asyncAfter(deadline: .now() + .milliseconds(timeoutMs)) {
            browser.cancel()
            guard let outcome = resolver.finish() else { return }
            call.resolve([
                "servers": outcome.servers,
                "diagnostics": [
                    "wifiConnected": true,
                    "udpSentCount": 0,
                    "mdnsFoundCount": outcome.servers.count,
                    "interfacesCount": 1,
                    "errors": outcome.errors
                ]
            ])
        }
    }
}
