//
//  Bridge.swift
//  静听2027 (iOS)
//
//  WKWebView ↔ Swift 的桥（script message handler 名：jt），协议与 src/renderer/ios-bridge.js 对应：
//   JS → Native：WK.postMessage({ id?, name, args })
//   Native → JS：window.__iosBridgeResolve(id, jsonString)          RPC 回调
//                window.__iosEvent('player'|'media'|'seek'|'sync', payload)  事件
//

import Foundation
import UIKit
import WebKit

final class Bridge: NSObject, WKScriptMessageHandler {

    weak var webView: WKWebView?
    weak var presenter: UIViewController?

    let library = Library()
    let coordinator = PlaybackCoordinator()

    override init() {
        super.init()
        coordinator.onPlayerEvent = { [weak self] ev in self?.emitPlayer(ev) }
        coordinator.onMediaCommand = { [weak self] cmd in self?.emitMedia(cmd) }
        coordinator.onSeekRequest = { [weak self] sec in self?.emitSeek(sec) }
        coordinator.onSync = { [weak self] idx, playing in self?.emitSync(index: idx, playing: playing) }
    }

    // MARK: - WKScriptMessageHandler

    func userContentController(_ userContentController: WKUserContentController, didReceive message: WKScriptMessage) {
        guard message.name == "jt",
              let body = message.body as? [String: Any],
              let name = body["name"] as? String else { return }
        let id = (body["id"] as? NSNumber)?.intValue
        let args = body["args"] as? [Any] ?? []
        if Thread.isMainThread {
            handle(name: name, args: args, id: id)
        } else {
            DispatchQueue.main.async { [weak self] in self?.handle(name: name, args: args, id: id) }
        }
    }

    // MARK: - RPC 分发

    private func handle(name: String, args: [Any], id: Int?) {
        switch name {
        case "getInfo":
            resolve(id, library.getInfo())

        case "listDir":
            resolve(id, library.listDir(path: str(args, 0)))

        case "scanPaths":
            resolve(id, library.scanPaths(strings(args, 0)))

        case "lyricFor":
            if let r = library.lyricFor(str(args, 0)) {
                resolve(id, r)
            } else {
                resolve(id, nil)
            }

        case "readLyric":
            if let r = library.readLyric(str(args, 0)) {
                resolve(id, r)
            } else {
                resolve(id, nil)
            }

        case "openImport":
            let host = presenter
            library.presentImport(from: host) { [weak self] imported, rejected, cancelled in
                let res: [String: Any] = [
                    "imported": imported,
                    "rejected": rejected,
                    "cancelled": cancelled
                ]
                self?.resolve(id, res)
            }

        case "setSheetOpen":
            // 面板是否展开只影响页面自己；原生无需处理
            break

        case "setPlaybackState":
            coordinator.setPlaybackState(playing: boolean(args, 0), title: str(args, 1), artist: str(args, 2))

        case "setQueue":
            let rawQueue: Any = args.count > 0 ? args[0] : [Any]()
            coordinator.setQueue(raw: rawQueue, current: int(args, 1), mode: str(args, 2))

        case "npLoad":
            coordinator.load(path: str(args, 0))

        case "npPlay":
            coordinator.play()

        case "npPause":
            coordinator.pause()

        case "npSeek":
            coordinator.seek(ms: num(args, 0))

        case "npSetVolume":
            coordinator.setVolume(num(args, 0))

        case "npUnload":
            coordinator.unload()

        case "syncAck":
            coordinator.syncAck(int(args, 0))

        default:
            break
        }
    }

    // MARK: - 参数取值（WK 传过来的是 NSString / NSNumber / NSArray / NSDictionary / NSNull）

    private func str(_ args: [Any], _ i: Int) -> String {
        guard i < args.count, let s = args[i] as? String else { return "" }
        return s
    }

    private func num(_ args: [Any], _ i: Int) -> Double {
        guard i < args.count else { return 0 }
        if let n = args[i] as? NSNumber { return n.doubleValue }
        if let s = args[i] as? String { return Double(s) ?? 0 }
        return 0
    }

    private func int(_ args: [Any], _ i: Int) -> Int {
        guard i < args.count else { return 0 }
        if let n = args[i] as? NSNumber { return n.intValue }
        if let s = args[i] as? String { return Int(s) ?? 0 }
        return 0
    }

    private func boolean(_ args: [Any], _ i: Int) -> Bool {
        guard i < args.count else { return false }
        if let n = args[i] as? NSNumber { return n.boolValue }
        if let s = args[i] as? String { return s == "true" || s == "1" }
        return false
    }

    private func strings(_ args: [Any], _ i: Int) -> [String] {
        guard i < args.count, let arr = args[i] as? [Any] else { return [] }
        return arr.compactMap { $0 as? String }
    }

    // MARK: - RPC 响应 / 事件下发

    private func resolve(_ id: Int?, _ obj: Any?) {
        guard let id = id else { return }
        let json = Bridge.jsonString(obj) ?? "null"
        eval("window.__iosBridgeResolve(\(id), \(Bridge.jsLiteral(json)))")
    }

    private func emitPlayer(_ ev: [String: Any]) {
        guard let json = Bridge.jsonString(ev) else { return }
        eval("window.__iosEvent('player', \(Bridge.jsLiteral(json)))")
    }

    private func emitMedia(_ cmd: String) {
        eval("window.__iosEvent('media', \(Bridge.jsLiteral(cmd)))")
    }

    private func emitSeek(_ sec: Double) {
        eval("window.__iosEvent('seek', \(Bridge.jsLiteral(String(format: "%.3f", sec))))")
    }

    private func emitSync(index: Int, playing: Bool) {
        let obj: [String: Any] = ["index": index, "playing": playing]
        guard let json = Bridge.jsonString(obj) else { return }
        eval("window.__iosEvent('sync', \(Bridge.jsLiteral(json)))")
    }

    private func eval(_ script: String) {
        let run: () -> Void = { [weak self] in
            guard let wv = self?.webView else { return }
            wv.evaluateJavaScript(script, completionHandler: nil)
        }
        if Thread.isMainThread { run() } else { DispatchQueue.main.async(execute: run) }
    }

    // MARK: - JSON / JS 字符串字面量

    static func jsonString(_ obj: Any?) -> String? {
        guard let o = obj else { return nil }
        if o is NSNull { return "null" }
        guard JSONSerialization.isValidJSONObject(o) else { return nil }
        guard let data = try? JSONSerialization.data(withJSONObject: o, options: [.fragmentsAllowed]) else { return nil }
        return String(data: data, encoding: .utf8)
    }

    /// 把任意 Swift 字符串编码成可安全嵌入 <script> 的 JS 字符串字面量（含引号）
    static func jsLiteral(_ s: String) -> String {
        guard let data = try? JSONSerialization.data(withJSONObject: [s], options: []),
              var arr = String(data: data, encoding: .utf8),
              arr.hasPrefix("["), arr.hasSuffix("]") else {
            return "\"\""
        }
        arr.removeFirst()
        arr.removeLast()
        return arr
    }
}
