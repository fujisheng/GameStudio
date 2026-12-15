import Foundation
import Capacitor
import Network
import UIKit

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
            let version = Bundle.main.infoDictionary?["CFBundleShortVersionString"] as? String ?? "0.1.0"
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
        let browser = NWBrowser(for: .bonjour(type: "_gamestudio._tcp", domain: "local."), using: .tcp)
        var discovered: [[String: Any]] = []
        let lock = NSLock()

        browser.browseResultsChangedHandler = { results, _ in
            for result in results {
                if case let .service(name, type, domain, _) = result.endpoint {
                    let hostCandidate = "\(name).\(domain)".replacingOccurrences(of: "..", with: ".")
                    lock.lock()
                    discovered.append([
                        "proto": "gamestudio-lan-v1",
                        "instanceId": "mdns:\(name)",
                        "serverName": name,
                        "httpPort": 3900,
                        "version": "0.1.0",
                        "pairingRequired": true,
                        "lanUrls": ["http://\(hostCandidate):3900"]
                    ])
                    lock.unlock()
                    _ = type
                }
            }
        }

        browser.start(queue: queue)
        queue.asyncAfter(deadline: .now() + .milliseconds(timeoutMs)) {
            browser.cancel()
            lock.lock()
            let snapshot = discovered
            lock.unlock()
            call.resolve([
                "servers": snapshot,
                "diagnostics": [
                    "wifiConnected": true,
                    "udpSentCount": 0,
                    "mdnsFoundCount": snapshot.count,
                    "interfacesCount": 1,
                    "errors": []
                ]
            ])
        }
    }
}
