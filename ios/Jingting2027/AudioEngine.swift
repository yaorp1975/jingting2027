//
//  AudioEngine.swift
//  静听2027 (iOS)
//
//  原生音频引擎：AVAudioPlayer 负责真正的出声（替代 Android 版的 MediaPlayer）。
//  - 不经过 WKWebView 的 <audio>/WebAudio 管线，息屏 / 切后台 / 系统提示音不会产生电流声或杂音
//  - 事件协议与 android-bridge.js / ios-bridge.js 的播放器事件完全一致：
//      {ev: 'prepared'|'playing'|'paused'|'ended'|'pos'|'tick'|'error', pos: ms, dur: ms, code?, reason?}
//  - 所有方法都在主线程调用（WKScriptMessageHandler 与 Timer 都在主线程）
//

import Foundation
import AVFoundation

final class AudioEngine: NSObject, AVAudioPlayerDelegate {

    enum State: String {
        case idle       // 没有已加载的音源
        case prepared   // 已加载并准备好，尚未播放（或刚播完停在末尾）
        case playing    // 正在播放
        case paused     // 暂停中
    }

    private(set) var state: State = .idle
    private(set) var currentPath: String = ""
    private(set) var durationMs: Int = 0
    private(set) var volume: Float = 1.0

    private var player: AVAudioPlayer?
    private var pendingPlay = false
    private var tickTimer: Timer?

    /// 事件回调（主线程）。由 PlaybackCoordinator 接管后转发给 WKWebView。
    var onEvent: (([String: Any]) -> Void)?

    var isPlaying: Bool { state == .playing }

    var currentPosMs: Int {
        guard let p = player, state != .idle else { return 0 }
        return max(0, Int((p.currentTime * 1000).rounded()))
    }

    override init() {
        super.init()
        // 后台/锁屏继续播放需要 playback 类别；真正激活在每次 play() 时进行
        try? AVAudioSession.sharedInstance().setCategory(.playback, mode: .default, options: [])
    }

    // MARK: - JS 可调用的控制面（对应 npLoad / npPlay / npPause / npSeek / npSetVolume / npUnload）

    func load(path: String) {
        guard !path.isEmpty else {
            unload()
            return
        }

        // 同一首已经加载（正在播放 / 暂停 / 刚准备完）：不重载、不打断，只回发 prepared 让 JS 对齐进度。
        // iPhone 回到前台执行 sync 时会走这条路，从而“沿用原生进度”而不是从 0 重播。
        if path == currentPath && state != .idle, let p = player {
            let d = p.duration
            durationMs = max(durationMs, Int((d * 1000).rounded()))
            emit(["ev": "prepared", "pos": currentPosMs, "dur": durationMs])
            return
        }

        teardownPlayer()
        currentPath = path
        pendingPlay = false

        guard FileManager.default.fileExists(atPath: path) else {
            emitError(code: 4, reason: "file not found")
            return
        }
        do {
            let p = try AVAudioPlayer(contentsOf: URL(fileURLWithPath: path))
            p.delegate = self
            p.numberOfLoops = 0
            p.volume = volume
            _ = p.prepareToPlay()
            player = p
            durationMs = max(0, Int((p.duration * 1000).rounded()))
            state = .prepared
            emit(["ev": "prepared", "pos": 0, "dur": durationMs])
            if pendingPlay {
                pendingPlay = false
                play()
            }
        } catch {
            // AVAudioPlayer 不支持 OGG 等格式、或文件损坏：错误码 4 = 格式不受支持或文件不存在
            currentPath = path
            emitError(code: 4, reason: error.localizedDescription)
        }
    }

    func play() {
        guard let p = player, state != .idle else {
            if !currentPath.isEmpty { pendingPlay = true }
            return
        }
        pendingPlay = false

        // 播完后再次播放（单曲循环 / 点同一首）：从 0 开始
        if p.currentTime >= p.duration - 0.03 {
            p.currentTime = 0
        }

        if state == .playing {
            // 已经在播：重新上报一次位置（前台 sync 对齐时 JS 需要一次 playing 确认）
            emit(["ev": "playing", "pos": currentPosMs, "dur": durationMs])
            return
        }

        activateSession()
        if p.play() {
            state = .playing
            startTicker()
            emit(["ev": "playing", "pos": currentPosMs, "dur": durationMs])
        } else {
            emitError(code: 1, reason: "play failed")
        }
    }

    func pause() {
        pendingPlay = false
        guard state == .playing, let p = player else {
            // 尚未开播或已暂停：回发 paused 位置，保持 JS 状态机收敛
            if state != .idle {
                emit(["ev": "paused", "pos": currentPosMs, "dur": durationMs])
            }
            return
        }
        p.pause()
        state = .paused
        stopTicker()
        emit(["ev": "paused", "pos": currentPosMs, "dur": durationMs])
    }

    func seek(ms: Int) {
        guard let p = player, state != .idle else { return }
        let clamped = max(0, min(Double(ms) / 1000.0, p.duration))
        p.currentTime = clamped
        emit(["ev": "pos", "pos": Int((clamped * 1000).rounded()), "dur": durationMs])
    }

    func setVolume(_ v: Float) {
        let c = max(0, min(1, v))
        volume = c
        player?.volume = c
    }

    func unload() {
        pendingPlay = false
        teardownPlayer()
        currentPath = ""
        state = .idle
        durationMs = 0
        try? AVAudioSession.sharedInstance().setActive(false, options: [.notifyOthersOnDeactivation])
    }

    // MARK: - AVAudioPlayerDelegate

    func audioPlayerDidFinishPlaying(_ player: AVAudioPlayer, successfully flag: Bool) {
        guard player === self.player else { return }
        stopTicker()
        state = .paused // 停在末尾的“暂停”：再次 play() 会从头开始
        let d = max(durationMs, Int((player.duration * 1000).rounded()))
        durationMs = d
        emit(["ev": "ended", "pos": d, "dur": d])
    }

    func audioPlayerDecodeErrorDidOccur(_ player: AVAudioPlayer, error: Error?) {
        guard player === self.player else { return }
        stopTicker()
        emitError(code: 3, reason: error?.localizedDescription ?? "decode error")
    }

    // MARK: - 内部

    private func activateSession() {
        let s = AVAudioSession.sharedInstance()
        do {
            try s.setCategory(.playback, mode: .default, options: [])
            try s.setActive(true)
        } catch {
            // 忽略：极端情况下（如通话中）play() 会失败并经 error 事件上报
        }
    }

    private func teardownPlayer() {
        stopTicker()
        if let p = player {
            p.delegate = nil
            p.stop()
        }
        player = nil
        state = .idle
        durationMs = 0
    }

    private func startTicker() {
        stopTicker()
        // 每 0.4s 上报 tick：后台时 WKWebView 的 rAF / 定时器会被节流，靠原生 tick 持续给 JS 锚定进度
        let t = Timer(timeInterval: 0.4, repeats: true) { [weak self] _ in
            guard let self = self, self.state == .playing, self.player != nil else { return }
            self.emit(["ev": "tick", "pos": self.currentPosMs, "dur": self.durationMs])
        }
        RunLoop.main.add(t, forMode: .common)
        tickTimer = t
    }

    private func stopTicker() {
        tickTimer?.invalidate()
        tickTimer = nil
    }

    private func emit(_ ev: [String: Any]) {
        onEvent?(ev)
    }

    private func emitError(code: Int, reason: String) {
        if let p = player {
            p.delegate = nil
            p.stop()
        }
        player = nil
        stopTicker()
        state = .idle
        onEvent?(["ev": "error", "code": code, "reason": reason])
    }
}
