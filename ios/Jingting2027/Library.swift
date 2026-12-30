//
//  Library.swift
//  静听2027 (iOS)
//
//  文件库：应用沙盒「文稿」目录（在系统「文件」App 里显示为 静听2027 文件夹，开启 UIFileSharingEnabled）。
//  - getInfo：根目录与快捷子文件夹（含音乐的二级文件夹）
//  - listDir：目录浏览（子文件夹 + 音频）
//  - scanPaths：递归扫描音频与 .lrc（深度 ≤ 8，最多 600 首），读取标签与时长
//  - lyricFor / readLyric：同名 .lrc 匹配与编码识别（BOM / UTF-8 / GBK）
//  - presentImport：UIDocumentPickerViewController 从「文件」App（iCloud 云盘、我的 iPhone…）复制音乐与歌词进来
//

import Foundation
import CoreFoundation
import UIKit
import AVFoundation
import UniformTypeIdentifiers

final class Library: NSObject, UIDocumentPickerDelegate {

    static let audioExts: Set<String> = ["mp3", "wav", "flac", "ogg", "m4a", "aac"]
    static let maxFiles = 600
    static let maxDepth = 8
    static let maxLyricBytes = 2 * 1024 * 1024

    private let fm = FileManager.default
    private var importCompletion: (([String], Int, Bool) -> Void)?

    // MARK: - 根目录

    var docsURL: URL {
        if let u = fm.urls(for: .documentDirectory, in: .userDomainMask).first { return u }
        let p = NSSearchPathForDirectoriesInDomains(.documentDirectory, .userDomainMask, true).first ?? ""
        return URL(fileURLWithPath: p)
    }

    private var rootPath: String {
        docsURL.standardizedFileURL.path
    }

    private func ensureRoot() {
        var isDir: ObjCBool = false
        if !fm.fileExists(atPath: docsURL.path, isDirectory: &isDir) {
            try? fm.createDirectory(at: docsURL, withIntermediateDirectories: true, attributes: nil)
        }
    }

    private func isAllowed(_ path: String) -> Bool {
        let p = URL(fileURLWithPath: path).standardizedFileURL.path
        let r = rootPath
        return p == r || p.hasPrefix(r.hasSuffix("/") ? r : r + "/")
    }

    private func relativeName(_ u: URL) -> String {
        let root = rootPath
        var p = u.standardizedFileURL.path
        if p == root { return "静听2027" }
        if p.hasPrefix(root + "/") { p = String(p.dropFirst(root.count + 1)) }
        return p
    }

    private func fileSize(_ path: String) -> Int64 {
        if let attrs = try? fm.attributesOfItem(atPath: path), let n = attrs[.size] as? NSNumber {
            return n.int64Value
        }
        return 0
    }

    // MARK: - getInfo

    func getInfo() -> [String: Any] {
        ensureRoot()
        let root = docsURL
        var quick: [[String: Any]] = []
        if let items = try? fm.contentsOfDirectory(at: root, includingPropertiesForKeys: [.isDirectoryKey], options: [.skipsHiddenFiles]) {
            var dirs: [URL] = []
            for u in items where u.lastPathComponent.hasPrefix(".") == false {
                var isDir: ObjCBool = false
                if fm.fileExists(atPath: u.path, isDirectory: &isDir), isDir.boolValue {
                    dirs.append(u)
                }
            }
            dirs.sort { $0.lastPathComponent.compare($1.lastPathComponent, options: .caseInsensitive) == .orderedAscending }
            for d in dirs {
                if containsAudio(d, depth: 1, budget: 64) {
                    quick.append(["name": relativeName(d), "path": d.path])
                    if quick.count >= 6 { break }
                }
            }
        }
        return [
            "hasPermission": true,
            "platform": "ios",
            "sdk": "iOS " + UIDevice.current.systemVersion,
            "version": "1.0.0",
            "roots": [[
                "name": "静听2027",
                "path": root.path,
                "primary": true
            ]],
            "quick": quick
        ]
    }

    private func containsAudio(_ dir: URL, depth: Int, budget: Int) -> Bool {
        if depth > 3 || budget <= 0 { return false }
        guard let items = try? fm.contentsOfDirectory(at: dir, includingPropertiesForKeys: [.isDirectoryKey], options: [.skipsHiddenFiles]) else { return false }
        var left = budget
        for u in items {
            if u.lastPathComponent.hasPrefix(".") { continue }
            var isDir: ObjCBool = false
            if fm.fileExists(atPath: u.path, isDirectory: &isDir), isDir.boolValue {
                left -= 1
                if containsAudio(u, depth: depth + 1, budget: left) { return true }
            } else if Library.audioExts.contains(u.pathExtension.lowercased()) {
                return true
            }
        }
        return false
    }

    // MARK: - listDir

    func listDir(path: String) -> [String: Any] {
        ensureRoot()
        let target: URL
        if path.isEmpty {
            target = docsURL
        } else {
            target = URL(fileURLWithPath: path)
        }
        let std = target.standardizedFileURL
        var isDir: ObjCBool = false
        guard fm.fileExists(atPath: std.path, isDirectory: &isDir), isDir.boolValue else {
            return ["error": "not_found"]
        }
        guard isAllowed(std.path) else {
            return ["error": "denied"]
        }

        var dirs: [URL] = []
        var files: [URL] = []
        if let items = try? fm.contentsOfDirectory(at: std, includingPropertiesForKeys: nil, options: [.skipsHiddenFiles]) {
            for u in items {
                let n = u.lastPathComponent
                if n.hasPrefix(".") { continue }
                var d: ObjCBool = false
                if fm.fileExists(atPath: u.path, isDirectory: &d), d.boolValue {
                    dirs.append(u)
                } else if Library.audioExts.contains(u.pathExtension.lowercased()) {
                    files.append(u)
                }
            }
        }
        dirs.sort { $0.lastPathComponent.compare($1.lastPathComponent, options: .caseInsensitive) == .orderedAscending }
        files.sort { $0.lastPathComponent.compare($1.lastPathComponent, options: .caseInsensitive) == .orderedAscending }

        var entries: [[String: Any]] = []
        for u in dirs {
            entries.append(["name": u.lastPathComponent, "path": u.path, "type": "dir"])
        }
        for u in files {
            let ext = u.pathExtension.lowercased()
            let size = fileSize(u.path)
            entries.append([
                "name": u.lastPathComponent,
                "path": u.path,
                "type": "audio",
                "format": ext.uppercased(),
                "size": size
            ])
        }

        var res: [String: Any] = [
            "path": std.path,
            "name": std.lastPathComponent,
            "entries": entries
        ]
        let parent = std.deletingLastPathComponent()
        if parent.path != std.path && isAllowed(parent.path) {
            res["parent"] = parent.path
        } else {
            res["parent"] = NSNull()
        }
        return res
    }

    // MARK: - scanPaths

    func scanPaths(_ paths: [String]) -> [String: Any] {
        ensureRoot()
        var audioFiles: [URL] = []
        var seen = Set<String>()
        var lrcFiles: [String] = []
        var lrcSeen = Set<String>()

        func visitFile(_ u: URL) {
            let ext = u.pathExtension.lowercased()
            if ext == "lrc" {
                if !lrcSeen.contains(u.path) {
                    lrcSeen.insert(u.path)
                    lrcFiles.append(u.path)
                }
            } else if Library.audioExts.contains(ext) {
                if !seen.contains(u.path) && audioFiles.count < Library.maxFiles {
                    seen.insert(u.path)
                    audioFiles.append(u)
                }
            }
        }

        var stack: [(URL, Int)] = []
        for p in paths where !p.isEmpty {
            let u = URL(fileURLWithPath: p).standardizedFileURL
            if isAllowed(u.path) {
                stack.append((u, 0))
            }
        }

        while let (u, depth) = stack.popLast() {
            if audioFiles.count >= Library.maxFiles { break }
            if depth > Library.maxDepth { continue }
            var isDir: ObjCBool = false
            guard fm.fileExists(atPath: u.path, isDirectory: &isDir) else { continue }
            if !isDir.boolValue {
                visitFile(u)
                continue
            }
            guard let items = try? fm.contentsOfDirectory(at: u, includingPropertiesForKeys: nil, options: [.skipsHiddenFiles]) else { continue }
            var dirs: [URL] = []
            var files: [URL] = []
            for it in items {
                if it.lastPathComponent.hasPrefix(".") { continue }
                var d: ObjCBool = false
                if fm.fileExists(atPath: it.path, isDirectory: &d), d.boolValue {
                    dirs.append(it)
                } else {
                    files.append(it)
                }
            }
            dirs.sort { $0.lastPathComponent.compare($1.lastPathComponent, options: .caseInsensitive) == .orderedAscending }
            files.sort { $0.lastPathComponent.compare($1.lastPathComponent, options: .caseInsensitive) == .orderedAscending }
            for f in files { visitFile(f) }
            // 逆序压栈，保证按名称升序深度优先访问子文件夹
            for d in dirs.reversed() {
                stack.append((d, depth + 1))
            }
        }

        var tracks: [[String: Any]] = []
        for f in audioFiles {
            tracks.append(buildTrack(f))
        }
        return ["tracks": tracks, "lyrics": lrcFiles]
    }

    private func buildTrack(_ f: URL) -> [String: Any] {
        let fileName = f.lastPathComponent
        let ns = fileName as NSString
        let base = ns.deletingPathExtension
        let ext = f.pathExtension.lowercased()

        var title = ""
        var artist = ""
        var album = ""
        var duration: Double = 0

        // 标签与时长：AVURLAsset（OGG 等 iOS 不支持的格式读不到，回退文件名）
        let asset = AVURLAsset(url: f)
        for item in asset.commonMetadata {
            guard let key = item.commonKey?.rawValue else { continue }
            let raw = (item.value as? String) ?? item.stringValue ?? ""
            let v = raw.replacingOccurrences(of: "\u{0}", with: "").trimmingCharacters(in: .whitespacesAndNewlines)
            if v.isEmpty { continue }
            switch key {
            case AVMetadataCommonKeyTitle.rawValue:
                if title.isEmpty { title = v }
            case AVMetadataCommonKeyArtist.rawValue:
                if artist.isEmpty { artist = v }
            case AVMetadataCommonKeyAlbumName.rawValue:
                if album.isEmpty { album = v }
            default:
                break
            }
        }
        let seconds = asset.duration.seconds
        if seconds.isFinite && seconds > 0 {
            duration = (seconds * 1000).rounded() / 1000.0
        }

        // 文件名兜底：与 Android 版一致，先匹配「歌手 - 歌名」，否则整个文件名作标题
        if title.isEmpty {
            if let regex = try? NSRegularExpression(pattern: "^(.+?)\\s*[-–—]\\s*(.+)$") {
                let nsBase = base as NSString
                let full = NSRange(location: 0, length: nsBase.length)
                if let m = regex.firstMatch(in: base, options: [], range: full), m.numberOfRanges >= 3 {
                    let a = nsBase.substring(with: m.range(at: 1)).trimmingCharacters(in: .whitespaces)
                    let t = nsBase.substring(with: m.range(at: 2)).trimmingCharacters(in: .whitespaces)
                    if artist.isEmpty && !a.isEmpty { artist = a }
                    if !t.isEmpty { title = t }
                }
            }
            if title.isEmpty { title = base }
        }

        let size = fileSize(f.path)
        let encoded = f.path.addingPercentEncoding(withAllowedCharacters: .alphanumerics) ?? f.path

        var t: [String: Any] = [
            "path": f.path,
            "url": "jingting-audio://track?p=" + encoded,
            "dir": f.deletingLastPathComponent().path,
            "name": base,
            "ext": ext.isEmpty ? "" : "." + ext,
            "format": ext.isEmpty ? "" : ext.uppercased(),
            "size": size,
            "title": title,
            "artist": artist,
            "album": album
        ]
        if duration > 0 {
            t["duration"] = duration
        } else {
            t["duration"] = NSNull()
        }
        return t
    }

    // MARK: - 歌词

    func lyricFor(_ audioPath: String) -> [String: Any]? {
        guard !audioPath.isEmpty else { return nil }
        let u = URL(fileURLWithPath: audioPath)
        let dir = u.deletingLastPathComponent()
        let want = u.deletingPathExtension().lastPathComponent.lowercased() + ".lrc"
        guard let items = try? fm.contentsOfDirectory(atPath: dir.path) else { return nil }
        for n in items where n.lowercased() == want {
            if let r = readLyric(dir.appendingPathComponent(n).path) { return r }
        }
        return nil
    }

    func readLyric(_ lrcPath: String) -> [String: Any]? {
        guard !lrcPath.isEmpty else { return nil }
        let u = URL(fileURLWithPath: lrcPath)
        guard isAllowed(u.path) else { return nil }
        var isDir: ObjCBool = false
        guard fm.fileExists(atPath: u.path, isDirectory: &isDir), !isDir.boolValue else { return nil }
        let size = fileSize(u.path)
        guard size > 0, size <= Int64(Library.maxLyricBytes) else { return nil }
        guard let data = try? Data(contentsOf: u), !data.isEmpty, data.count <= Library.maxLyricBytes else { return nil }
        return ["path": u.path, "text": decodeText(data)]
    }

    /// BOM 优先（UTF-8 / UTF-16LE / UTF-16BE）→ 严格 UTF-8 → GBK(GB18030) → 宽松 UTF-8
    private func decodeText(_ d: Data) -> String {
        let head = [UInt8](d.prefix(3))
        if head.count >= 3 && head[0] == 0xEF && head[1] == 0xBB && head[2] == 0xBF {
            return String(data: d.dropFirst(3), encoding: .utf8) ?? ""
        }
        if head.count >= 2 && head[0] == 0xFF && head[1] == 0xFE {
            return String(data: d.dropFirst(2), encoding: .utf16LittleEndian) ?? ""
        }
        if head.count >= 2 && head[0] == 0xFE && head[1] == 0xFF {
            return String(data: d.dropFirst(2), encoding: .utf16BigEndian) ?? ""
        }
        if let s = String(data: d, encoding: .utf8) { return s }
        let gbRaw = CFStringConvertEncodingToNSStringEncoding(CFStringEncoding(CFStringEncodings.GB_18030_2000.rawValue))
        if let s = String(data: d, encoding: String.Encoding(rawValue: gbRaw)) { return s }
        return String(decoding: d, as: UTF8.self)
    }

    // MARK: - 从「文件」导入（UIDocumentPickerViewController）

    func presentImport(from presenter: UIViewController?, completion: @escaping ([String], Int, Bool) -> Void) {
        guard let presenter = presenter else {
            completion([], 0, true)
            return
        }
        importCompletion = completion
        var types: [UTType] = [.audio, .data]
        if let lrc = UTType(filenameExtension: "lrc") {
            types.insert(lrc, at: 0)
        }
        let picker = UIDocumentPickerViewController(forOpeningContentTypes: types, asCopy: true)
        picker.allowsMultipleSelection = true
        picker.delegate = self
        presenter.present(picker, animated: true, completion: nil)
    }

    func documentPicker(_ controller: UIDocumentPickerViewController, didPickDocumentsAt urls: [URL]) {
        let done = importCompletion
        importCompletion = nil
        guard let done = done else { return }
        let docs = docsURL
        DispatchQueue.global(qos: .userInitiated).async { [weak self] in
            guard let self = self else { return }
            var imported: [String] = []
            var rejected = 0
            let fm = FileManager.default
            for u in urls {
                let scoped = u.startAccessingSecurityScopedResource()
                defer { if scoped { u.stopAccessingSecurityScopedResource() } }
                let ext = u.pathExtension.lowercased()
                guard Library.audioExts.contains(ext) || ext == "lrc" else {
                    rejected += 1
                    continue
                }
                let dest = self.uniqueDestination(in: docs, name: u.lastPathComponent, fm: fm)
                do {
                    try fm.copyItem(at: u, to: dest)
                    imported.append(dest.path)
                } catch {
                    // 复制失败（空间不足等）：按不支持计入，页面提示「已忽略 N 个」
                    rejected += 1
                }
            }
            DispatchQueue.main.async { done(imported, rejected, false) }
        }
    }

    func documentPickerWasCancelled(_ controller: UIDocumentPickerViewController) {
        let done = importCompletion
        importCompletion = nil
        done?([], 0, true)
    }

    private func uniqueDestination(in dir: URL, name: String, fm: FileManager) -> URL {
        let ns = name as NSString
        let base = ns.deletingPathExtension
        let ext = ns.pathExtension
        var candidate = dir.appendingPathComponent(name)
        var i = 2
        while fm.fileExists(atPath: candidate.path) {
            let n = ext.isEmpty ? "\(base) \(i)" : "\(base) \(i).\(ext)"
            candidate = dir.appendingPathComponent(n)
            i += 1
        }
        return candidate
    }
}
