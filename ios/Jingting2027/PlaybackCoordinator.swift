//
//  PlaybackCoordinator.swift
//  静听2027 (iOS)
//
//  负责把 AudioEngine 与 iOS 系统媒体能力接起来：
//  - 锁屏 / 控制中心 / 耳机按键：MPRemoteCommandCenter → 转发给页面（window.__iosEvent('media'|'seek')）
//  - 锁屏 / 控制中心「正在播放」：MPNowPlayingInfoCenter（标题、歌手、进度、时长）
//  - 队列快照：页面通过 setQueue 上报播放列表/当前曲/模式；页面在后台被挂起时由原生按同样的规则兜底切歌
//  - 回到前台：若原生兜底接管过，发 sync 让页面把列表/歌词/进度对齐到原生当前曲（不重启进度）
//  - 音频中断（来电等）与拔耳机自动暂停
//

import Foundation
import UIKit
import AVFoundation
import MediaPlayer

final class PlaybackCoordinator: NSObject {

    struct QueueTrack {
        let path: String
        let title: String
        let artist: String
    }

    let engine = AudioEngine()

    /// 转发给页面的事件出口（由 Bridge 注入，最终调用 window.__iosEvent）
    var onPlayerEvent: (([String: Any]) -> Void)?
    var onMediaCommand: ((String) -> Void)?
    var onSeekRequest: ((Double) -> Void)?
    var onSync: ((Int, Bool) -> Void)?

    private var queue: [QueueTrack] = []
    private var queueMode: String = "list"
    private var nativeIndex: Int = -1        // 原生引擎当前对应的队列下标
    private var diverged: Bool = false       // 原生兜底接管后与页面状态分叉，回前台需 sync
    private var nowTitle: String = ""
    private var nowArtist: String = ""
    private var fallbackWork: DispatchWorkItem?
    private var lastNowPlayingUpdate: TimeInterval = 0

    override init() {
        super.init()
        try? AVAudioSession.sharedInstance().setCategory(.playback, mode: .default, options: [])
        engine.onEvent = { [weak self] ev in self?.handleEngineEvent(ev) }
        setupRemoteCommands()
        setupNotifications()
    }

    deinit {
        NotificationCenter.default.removeObserver(self)
    }

    // MARK: - 页面命令

    func setPlaybackState(playing: Bool, title: String, artist: String) {
        nowTitle = title
        nowArtist = artist
        updateNowPlaying(force: true)
    }

    func setQueue(raw: Any, current: Int, mode: String) {
        var list: [QueueTrack] = []
        if let arr = raw as? [Any] {
            for item in arr {
                guard let o = item as? [String: Any] else { continue }
                let p = o["path"] as? String ?? ""
                if p.isEmpty { continue }
                list.append(QueueTrack(
                    path: p,
                    title: o["title"] as? String ?? "",
                    artist: o["artist"] as? String ?? ""
                ))
            }
        }
        queue = list
        queueMode = mode.isEmpty ? "list" : mode
        if list.isEmpty {
            nativeIndex = -1
            diverged = false
            cancelFallback()
        } else if !diverged {
            if let idx = list.firstIndex(where: { $0.path == engine.currentPath }) {
                nativeIndex = idx
            }
        }
        updateNowPlaying(force: true)
    }

    func load(path: String) {
        cancelFallback()
        diverged = false
        if let idx = queue.firstIndex(where: { $0.path == path }) {
            nativeIndex = idx
        }
        engine.load(path: path)
    }

    func play() {
        cancelFallback()
        diverged = false
        engine.play()
    }

    func pause() {
        cancelFallback()
        diverged = false
        engine.pause()
    }

    func seek(ms: Double) {
        diverged = false
        engine.seek(ms: Int(ms.rounded()))
    }

    func setVolume(_ v: Double) {
        engine.setVolume(Float(v))
    }

    func unload() {
        cancelFallback()
        diverged = false
        nativeIndex = -1
        engine.unload()
        updateNowPlaying(force: true)
    }

    func syncAck(_ index: Int) {
        if index == nativeIndex {
            diverged = false
        }
    }

    // MARK: - 引擎事件

    private func handleEngineEvent(_ ev: [String: Any]) {
        let type = ev["ev"] as? String ?? ""
        // 先转发给页面，让页面照常驱动 UI（歌词、列表、标题）
        onPlayerEvent?(ev)
        switch type {
        case "prepared":
            lastNowPlayingUpdate = 0
            updateNowPlaying(force: true)
        case "playing":
            updateNowPlaying(force: true)
        case "paused":
            updateNowPlaying(force: true)
        case "ended":
            updateNowPlaying(force: true)
            scheduleFallbackAdvance()
        case "tick":
            updateNowPlaying(force: false)
        case "error":
            cancelFallback()
        default:
            break
        }
    }

    // MARK: - 原生兜底自动切歌（页面在后台被系统挂起时）

    private func scheduleFallbackAdvance() {
        fallbackWork?.cancel()
        guard !queue.isEmpty else { return }
        let work = DispatchWorkItem { [weak self] in self?.fallbackAdvanceIfNeeded() }
        fallbackWork = work
        // 1.15s 宽限：正常情况下页面会立刻收到 ended 并在几十毫秒内 loadTrack(下一首)
        DispatchQueue.main.asyncAfter(deadline: .now() + 1.15, execute: work)
    }

    private func fallbackAdvanceIfNeeded() {
        guard !queue.isEmpty, !engine.isPlaying else { return }
        guard nativeIndex >= 0, nativeIndex < queue.count else { return }
        guard let next = stepIndex(from: nativeIndex, dir: 1) else { return }
        takeOver(index: next)
    }

    private func stepIndex(from idx: Int, dir: Int) -> Int? {
        let n = queue.count
        guard n > 0 else { return nil }
        switch queueMode {
        case "one":
            // 单曲循环：同一首重播由页面负责；页面挂起时原生重播当前曲
            return (idx >= 0 && idx < n) ? idx : 0
        case "shuffle":
            if n == 1 { return 0 }
            var r = Int.random(in: 0..<n)
            if r == idx { r = (r + 1) % n }
            return r
        case "order":
            let nxt = idx + dir
            if nxt < 0 || nxt >= n { return nil }
            return nxt
        default: // list：列表循环
            return ((idx + dir) % n + n) % n
        }
    }

    private func takeOver(index: Int) {
        guard index >= 0, index < queue.count else { return }
        let t = queue[index]
        nativeIndex = index
        diverged = true
        nowTitle = t.title
        nowArtist = t.artist
        engine.load(path: t.path)
        engine.play()
        updateNowPlaying(force: true)
    }

    private func cancelFallback() {
        fallbackWork?.cancel()
        fallbackWork = nil
    }

    // MARK: - 正在播放信息（锁屏 / 控制中心）

    private func updateNowPlaying(force: Bool) {
        let center = MPNowPlayingInfoCenter.default()
        let cleared = nowTitle.isEmpty && nowArtist.isEmpty && !engine.isPlaying && nativeIndex < 0
        if cleared {
            if center.nowPlayingInfo != nil {
                center.nowPlayingInfo = nil
            }
            return
        }
        let now = Date().timeIntervalSince1970
        if !force && now - lastNowPlayingUpdate < 0.9 { return }
        lastNowPlayingUpdate = now

        var info: [String: Any] = [:]
        info[MPMediaItemPropertyTitle] = nowTitle
        info[MPMediaItemPropertyArtist] = nowArtist.isEmpty ? "静听2027" : nowArtist
        info[MPMediaItemPropertyPlaybackDuration] = Double(engine.durationMs) / 1000.0
        info[MPNowPlayingInfoPropertyElapsedPlaybackTime] = Double(engine.currentPosMs) / 1000.0
        info[MPNowPlayingInfoPropertyPlaybackRate] = engine.isPlaying ? 1.0 : 0.0
        info[MPNowPlayingInfoPropertyMediaType] = MPNowPlayingInfoMediaType.audio.rawValue
        center.nowPlayingInfo = info
    }

    // MARK: - 锁屏 / 耳机 媒体按键

    private func setupRemoteCommands() {
        let cc = MPRemoteCommandCenter.shared()

        cc.playCommand.isEnabled = true
        cc.playCommand.addTarget { [weak self] _ in
            self?.remote("play")
            return .success
        }
        cc.pauseCommand.isEnabled = true
        cc.pauseCommand.addTarget { [weak self] _ in
            self?.remote("pause")
            return .success
        }
        cc.togglePlayPauseCommand.isEnabled = true
        cc.togglePlayPauseCommand.addTarget { [weak self] _ in
            self?.remote("toggle")
            return .success
        }
        cc.stopCommand.isEnabled = true
        cc.stopCommand.addTarget { [weak self] _ in
            self?.remote("stop")
            return .success
        }
        cc.nextTrackCommand.isEnabled = true
        cc.nextTrackCommand.addTarget { [weak self] _ in
            self?.remote("next")
            return .success
        }
        cc.previousTrackCommand.isEnabled = true
        cc.previousTrackCommand.addTarget { [weak self] _ in
            self?.remote("prev")
            return .success
        }
        cc.changePlaybackPositionCommand.isEnabled = true
        cc.changePlaybackPositionCommand.addTarget { [weak self] event in
            guard let self = self, let ev = event as? MPChangePlaybackPositionCommandEvent else {
                return .commandFailed
            }
            let sec = max(0, ev.positionTime)
            DispatchQueue.main.async { self.remoteSeek(sec) }
            return .success
        }
    }

    private func remote(_ cmd: String) {
        DispatchQueue.main.async {
            if self.diverged {
                self.handleNativeRemote(cmd)
            } else {
                self.onMediaCommand?(cmd)
            }
        }
    }

    private func handleNativeRemote(_ cmd: String) {
        switch cmd {
        case "play":
            engine.play()
        case "pause":
            if engine.isPlaying { engine.pause() }
            updateNowPlaying(force: true)
        case "toggle":
            if engine.isPlaying { engine.pause() } else { engine.play() }
            updateNowPlaying(force: true)
        case "next":
            if let next = stepIndex(from: nativeIndex, dir: 1) { takeOver(index: next) }
        case "prev":
            if engine.currentPosMs > 3000 {
                engine.seek(ms: 0)
                updateNowPlaying(force: true)
            } else if let prev = stepIndex(from: nativeIndex, dir: -1) {
                takeOver(index: prev)
            }
        case "stop":
            engine.pause()
            cancelFallback()
            updateNowPlaying(force: true)
        default:
            break
        }
    }

    private func remoteSeek(_ sec: Double) {
        if diverged {
            engine.seek(ms: Int(sec * 1000))
            updateNowPlaying(force: true)
        } else {
            onSeekRequest?(sec)
        }
    }

    // MARK: - 系统通知（中断 / 拔耳机 / 回前台）

    private func setupNotifications() {
        let nc = NotificationCenter.default
        nc.addObserver(self, selector: #selector(onInterruption(_:)), name: AVAudioSession.interruptionNotification, object: nil)
        nc.addObserver(self, selector: #selector(onRouteChange(_:)), name: AVAudioSession.routeChangeNotification, object: nil)
        nc.addObserver(self, selector: #selector(onForeground), name: UIApplication.willEnterForegroundNotification, object: nil)
    }

    @objc private func onInterruption(_ note: Notification) {
        guard let info = note.userInfo,
              let raw = info[AVAudioSessionInterruptionTypeKey] as? UInt,
              let type = AVAudioSession.InterruptionType(rawValue: raw) else { return }
        DispatchQueue.main.async {
            if type == .began {
                if self.engine.isPlaying { self.engine.pause() }
            } else if type == .ended {
                let optRaw = info[AVAudioSessionInterruptionOptionKey] as? UInt ?? 0
                let opts = AVAudioSession.InterruptionOptions(rawValue: optRaw)
                if opts.contains(.shouldResume), self.nativeIndex >= 0 {
                    self.engine.play()
                }
            }
        }
    }

    @objc private func onRouteChange(_ note: Notification) {
        guard let info = note.userInfo,
              let raw = info[AVAudioSessionRouteChangeReasonKey] as? UInt,
              let reason = AVAudioSession.RouteChangeReason(rawValue: raw),
              reason == .oldDeviceUnavailable else { return }
        DispatchQueue.main.async {
            if self.engine.isPlaying { self.engine.pause() }
        }
    }

    @objc private func onForeground() {
        DispatchQueue.main.async {
            guard self.diverged, self.nativeIndex >= 0 else { return }
            self.onSync?(self.nativeIndex, self.engine.isPlaying)
        }
    }
}
