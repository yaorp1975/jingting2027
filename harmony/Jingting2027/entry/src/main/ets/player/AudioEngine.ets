/* 静听2027 鸿蒙版 — 原生音频引擎（AVPlayer）
 *  - 真正的出声由系统 AVPlayer 接管，不经过 ArkWeb 的 <audio>/WebAudio 管线，后台/锁屏/系统提示音不会产生电流声
 *  - 事件协议与 android-bridge.js / harmony-bridge.js 的播放器事件完全一致：
 *      {ev: 'prepared'|'playing'|'paused'|'ended'|'pos'|'tick'|'error', pos: ms, dur: ms, code?, reason?}
 *  - 沙箱文件通过 fileIo.openSync -> avPlayer.url = 'fd://' + fd 播放；同一首已加载时不重载（回前台 sync 对齐不重启）
 *  - 播放中每 0.4s 主动上报 tick；AVPlayer 的 timeUpdate / seekDone 也会补发 pos
 */
import { media } from '@kit.MediaKit';
import { audio } from '@kit.AudioKit';
import { fileIo as fs } from '@kit.CoreFileKit';
import { BusinessError } from '@kit.BasicServicesKit';
import { PlayerEvent } from './Types';

enum EngineState {
  Idle = 0,
  Prepared = 1,
  Playing = 2,
  Paused = 3
}

export class AudioEngine {
  private player: media.AVPlayer | undefined = undefined;
  private file: fs.File | undefined = undefined;
  private state: EngineState = EngineState.Idle;
  private currentPath: string = '';
  private durationMs: number = 0;
  private volume: number = 1.0;
  private pendingPlay: boolean = false;
  private seq: number = 0;
  private tickTimer: number = -1;
  private wasPlayingBeforeInterrupt: boolean = false;
  private onEventCb: (ev: PlayerEvent) => void = (ev: PlayerEvent) => {};

  setOnEvent(cb: (ev: PlayerEvent) => void): void {
    this.onEventCb = cb;
  }

  isPlaying(): boolean {
    return this.state === EngineState.Playing;
  }

  getState(): string {
    if (this.state === EngineState.Playing) return 'playing';
    if (this.state === EngineState.Paused) return 'paused';
    if (this.state === EngineState.Prepared) return 'prepared';
    return 'idle';
  }

  getCurrentPath(): string {
    return this.currentPath;
  }

  getDurationMs(): number {
    return this.durationMs;
  }

  getCurrentPosMs(): number {
    let p = this.player;
    if (p === undefined || this.state === EngineState.Idle) return 0;
    try {
      let t = p.currentTime;
      if (typeof t !== 'number' || !isFinite(t) || t < 0) return 0;
      let d = this.durationMs;
      if (d > 0 && t > d) t = d;
      return Math.round(t);
    } catch (e) {
      return 0;
    }
  }

  // MARK: - JS 可调用的控制面（npLoad / npPlay / npPause / npSeek / npSetVolume / npUnload）

  load(path: string): void {
    if (path.length === 0) {
      this.unload();
      return;
    }
    // 同一首已经加载（正在播放 / 暂停 / 已准备）：不重载、不打断，只回发 prepared 让 JS 对齐进度
    if (path === this.currentPath && this.state !== EngineState.Idle && this.player !== undefined) {
      let p = this.player;
      try {
        let d = p.duration;
        if (typeof d === 'number' && d > this.durationMs) this.durationMs = Math.round(d);
      } catch (e) { /* ignore */ }
      this.emit({ ev: 'prepared', pos: this.getCurrentPosMs(), dur: this.durationMs });
      return;
    }

    this.teardown();
    this.currentPath = path;
    this.pendingPlay = false;
    let token = ++this.seq;

    if (!this.pathExists(path)) {
      this.emit({ ev: 'error', code: 4, reason: 'file not found' });
      return;
    }
    let file: fs.File;
    try {
      file = fs.openSync(path, fs.OpenMode.READ_ONLY);
    } catch (e) {
      this.emit({ ev: 'error', code: 4, reason: 'open failed' });
      return;
    }
    this.file = file;

    media.createAVPlayer().then((p: media.AVPlayer) => {
      if (token !== this.seq) {
        // 已被更新的 load 取代：释放这个没人用的播放器
        this.disposePlayer(p);
        return;
      }
      this.player = p;
      this.bindPlayer(p, token);
      p.url = 'fd://' + file.fd;
    }).catch((err: BusinessError) => {
      if (token !== this.seq) return;
      let msg = err && err.message ? err.message : 'createAVPlayer failed';
      this.fail(4, msg);
    });
  }

  play(): void {
    if (this.player === undefined || this.state === EngineState.Idle) {
      if (this.currentPath.length > 0) this.pendingPlay = true;
      return;
    }
    this.pendingPlay = false;
    let p = this.player;
    if (this.state === EngineState.Playing) {
      this.emit({ ev: 'playing', pos: this.getCurrentPosMs(), dur: this.durationMs });
      return;
    }
    // 播完后再次播放：从头开始
    if (this.state === EngineState.Paused && this.durationMs > 0) {
      let cur = 0;
      try { cur = p.currentTime; } catch (e) { cur = 0; }
      if (cur >= this.durationMs - 30) {
        this.seekPlayer(p, 0);
        this.emit({ ev: 'pos', pos: 0, dur: this.durationMs });
      }
    }
    this.playPlayer(p);
  }

  pause(): void {
    this.pendingPlay = false;
    let p = this.player;
    if (p === undefined || this.state === EngineState.Idle) return;
    if (this.state !== EngineState.Playing) {
      // 尚未开播或已暂停：回发 paused 位置，保持 JS 状态机收敛
      this.emit({ ev: 'paused', pos: this.getCurrentPosMs(), dur: this.durationMs });
      return;
    }
    this.pausePlayer(p);
  }

  seek(ms: number): void {
    let p = this.player;
    if (p === undefined || this.state === EngineState.Idle) return;
    let total = this.durationMs;
    if (total <= 0) {
      try {
        let d = p.duration;
        if (typeof d === 'number' && d > 0) total = Math.round(d);
      } catch (e) { total = 0; }
    }
    let v = ms;
    if (!isFinite(v) || v < 0) v = 0;
    if (total > 0 && v > total) v = total;
    this.seekPlayer(p, Math.round(v));
    this.emit({ ev: 'pos', pos: Math.round(v), dur: this.durationMs });
  }

  setVolume(v: number): void {
    if (!isFinite(v) || v < 0) v = 0;
    if (v > 1) v = 1;
    this.volume = v;
    let p = this.player;
    if (p !== undefined && this.state !== EngineState.Idle) {
      try { p.setVolume(this.volume); } catch (e) { /* ignore */ }
    }
  }

  unload(): void {
    this.pendingPlay = false;
    this.seq++;
    this.teardown();
    this.currentPath = '';
    this.durationMs = 0;
    this.state = EngineState.Idle;
  }

  // MARK: - AVPlayer 事件

  private bindPlayer(p: media.AVPlayer, token: number): void {
    p.on('stateChange', (state: media.AVPlayerState, reason: media.StateChangeReason) => {
      if (token !== this.seq) return;
      this.onStateChange(p, state, token);
    });
    p.on('error', (err: BusinessError) => {
      if (token !== this.seq) return;
      let msg = err && err.message ? err.message : 'player error';
      this.fail(4, msg);
    });
    p.on('durationUpdate', (duration: number) => {
      if (token !== this.seq) return;
      if (typeof duration === 'number' && duration > 0) this.durationMs = Math.round(duration);
    });
    p.on('timeUpdate', (time: number) => {
      if (token !== this.seq) return;
      if (this.state !== EngineState.Playing) return;
      this.emit({ ev: 'tick', pos: Math.round(time), dur: this.durationMs });
    });
    p.on('seekDone', (seekDoneTime: number) => {
      if (token !== this.seq) return;
      if (typeof seekDoneTime === 'number') {
        this.emit({ ev: 'pos', pos: Math.round(seekDoneTime), dur: this.durationMs });
      }
    });
    p.on('audioInterrupt', (info: audio.InterruptEvent) => {
      if (token !== this.seq) return;
      this.handleInterrupt(p, info);
    });
  }

  private onStateChange(p: media.AVPlayer, state: media.AVPlayerState, token: number): void {
    if (state === 'initialized') {
      this.preparePlayer(p, token);
    } else if (state === 'prepared') {
      this.state = EngineState.Prepared;
      let d = 0;
      try { d = p.duration; } catch (e) { d = 0; }
      if (typeof d === 'number' && d > 0) this.durationMs = Math.round(d);
      try { p.setVolume(this.volume); } catch (e) { /* ignore */ }
      this.emit({ ev: 'prepared', pos: 0, dur: this.durationMs });
      if (this.pendingPlay) {
        this.pendingPlay = false;
        this.playPlayer(p);
      }
    } else if (state === 'playing') {
      this.state = EngineState.Playing;
      this.wasPlayingBeforeInterrupt = false;
      this.startTicker();
      this.emit({ ev: 'playing', pos: this.getCurrentPosMs(), dur: this.durationMs });
    } else if (state === 'paused') {
      this.state = EngineState.Paused;
      this.stopTicker();
      this.emit({ ev: 'paused', pos: this.getCurrentPosMs(), dur: this.durationMs });
    } else if (state === 'completed') {
      this.state = EngineState.Paused; // 停在末尾：再次 play() 会从头开始
      this.stopTicker();
      let d = this.durationMs;
      if (d <= 0) {
        try {
          let pd = p.duration;
          if (typeof pd === 'number' && pd > 0) d = Math.round(pd);
        } catch (e) { d = 0; }
      }
      this.durationMs = d;
      this.emit({ ev: 'ended', pos: d, dur: d });
    } else if (state === 'error') {
      this.fail(3, 'decode error');
    }
  }

  private handleInterrupt(p: media.AVPlayer, info: audio.InterruptEvent): void {
    if (info.hintType === audio.InterruptHint.INTERRUPT_HINT_PAUSE
      || info.hintType === audio.InterruptHint.INTERRUPT_HINT_STOP) {
      if (this.state === EngineState.Playing) {
        this.wasPlayingBeforeInterrupt = true;
        this.pausePlayer(p);
      }
    } else if (info.hintType === audio.InterruptHint.INTERRUPT_HINT_RESUME) {
      if (this.wasPlayingBeforeInterrupt) {
        this.wasPlayingBeforeInterrupt = false;
        this.play();
      }
    } else if (info.hintType === audio.InterruptHint.INTERRUPT_HINT_DUCK) {
      try { p.setVolume(this.volume * 0.2); } catch (e) { /* ignore */ }
    } else if (info.hintType === audio.InterruptHint.INTERRUPT_HINT_UNDUCK) {
      try { p.setVolume(this.volume); } catch (e) { /* ignore */ }
    }
  }

  // MARK: - 异步调用封装（对 void / Promise 两种签名都兼容）

  private async preparePlayer(p: media.AVPlayer, token: number): Promise<void> {
    try {
      await p.prepare();
    } catch (err) {
      if (token !== this.seq) return;
      let e = err as BusinessError;
      this.fail(4, e && e.message ? e.message : 'prepare failed');
    }
  }

  private async playPlayer(p: media.AVPlayer): Promise<void> {
    try {
      await p.play();
    } catch (err) {
      let e = err as BusinessError;
      this.fail(1, e && e.message ? e.message : 'play failed');
    }
  }

  private async pausePlayer(p: media.AVPlayer): Promise<void> {
    try {
      await p.pause();
    } catch (err) {
      let e = err as BusinessError;
      this.fail(1, e && e.message ? e.message : 'pause failed');
    }
  }

  private async seekPlayer(p: media.AVPlayer, ms: number): Promise<void> {
    try {
      await p.seek(ms);
    } catch (err) {
      // seek 失败不致命：忽略，由后续 tick 纠正
    }
  }

  private async disposePlayer(p: media.AVPlayer): Promise<void> {
    try {
      p.off('stateChange');
      p.off('error');
      p.off('durationUpdate');
      p.off('timeUpdate');
      p.off('seekDone');
      p.off('audioInterrupt');
    } catch (e) { /* ignore */ }
    try {
      await p.reset();
    } catch (e) { /* ignore */ }
    try {
      await p.release();
    } catch (e) { /* ignore */ }
  }

  // MARK: - 内部

  private teardown(): void {
    this.stopTicker();
    let p = this.player;
    this.player = undefined;
    if (p !== undefined) this.disposePlayer(p);
    this.closeFile();
    this.state = EngineState.Idle;
    this.durationMs = 0;
  }

  private fail(code: number, reason: string): void {
    this.stopTicker();
    let p = this.player;
    this.player = undefined;
    if (p !== undefined) this.disposePlayer(p);
    this.closeFile();
    this.state = EngineState.Idle;
    this.durationMs = 0;
    this.emit({ ev: 'error', code: code, reason: reason });
  }

  private closeFile(): void {
    let f = this.file;
    this.file = undefined;
    if (f !== undefined) {
      try { fs.closeSync(f); } catch (e) { /* ignore */ }
    }
  }

  private pathExists(path: string): boolean {
    try {
      let st = fs.statSync(path);
      return !st.isDirectory();
    } catch (e) {
      return false;
    }
  }

  private startTicker(): void {
    this.stopTicker();
    this.tickTimer = setInterval(() => {
      if (this.state !== EngineState.Playing) return;
      this.emit({ ev: 'tick', pos: this.getCurrentPosMs(), dur: this.durationMs });
    }, 400);
  }

  private stopTicker(): void {
    if (this.tickTimer !== -1) {
      clearInterval(this.tickTimer);
      this.tickTimer = -1;
    }
  }

  private emit(ev: PlayerEvent): void {
    try {
      this.onEventCb(ev);
    } catch (e) { /* ignore */ }
  }
}
