/* 静听2027 鸿蒙版 — 播放协调器
 *  - 锁屏 / 播控中心 / 耳机按键：AVSession → 转发给页面（window.__hmEvent('media'|'seek')）
 *  - 播控中心「正在播放」：AVSession setAVMetadata / setAVPlaybackState（标题、歌手、进度、时长）
 *  - 后台播放长时任务：backgroundTaskManager AUDIO_PLAYBACK（播放时申请，暂停时取消）
 *  - 队列快照：页面通过 setQueue 上报播放列表/当前曲/模式；页面在后台不活跃时由原生按同样规则兜底切歌
 *  - 回到前台：若原生兜底接管过，发 sync 让页面把列表/歌词/进度对齐到原生当前曲（不重启进度）
 */
import { avSession } from '@kit.AVSessionKit';
import { backgroundTaskManager } from '@kit.BackgroundTasksKit';
import { wantAgent } from '@kit.AbilityKit';
import { common } from '@kit.AbilityKit';
import { BusinessError } from '@kit.BasicServicesKit';
import { AudioEngine } from './AudioEngine';
import { PlayerEvent, QueueTrack } from './Types';

export class PlaybackCoordinator {
  private engine: AudioEngine = new AudioEngine();
  private emitCb: (kind: string, payload: string) => void = (kind: string, payload: string) => {};
  private context: common.UIAbilityContext | undefined = undefined;

  private queue: QueueTrack[] = [];
  private queueMode: string = 'list';
  private nativeIndex: number = -1;   // 原生引擎当前对应的队列下标
  private diverged: boolean = false;  // 原生兜底接管后与页面状态分叉，回前台需 sync
  private nowTitle: string = '';
  private nowArtist: string = '';
  private fallbackTimer: number = -1;
  private lastSessionUpdate: number = 0;
  private lastMetaKey: string = '';

  private session: avSession.AVSession | undefined = undefined;
  private sessionActive: boolean = false;
  private continuousRunning: boolean = false;

  init(context: common.UIAbilityContext, emit: (kind: string, payload: string) => void): void {
    this.context = context;
    this.emitCb = emit;
    this.engine.setOnEvent((ev: PlayerEvent) => { this.handleEngineEvent(ev); });
    this.setupSession(context);
  }

  // MARK: - 页面命令

  setPlaybackState(playing: boolean, title: string, artist: string): void {
    this.nowTitle = title;
    this.nowArtist = artist;
    this.updateSession(true);
  }

  setQueue(raw: Object, current: number, mode: string): void {
    let list: QueueTrack[] = [];
    if (Array.isArray(raw)) {
      let arr = raw as Object[];
      for (let i = 0; i < arr.length; i++) {
        let item = arr[i];
        if (item === null || typeof item !== 'object') continue;
        let o = item as QueueTrack;
        let p = typeof o.path === 'string' ? o.path : '';
        if (p.length === 0) continue;
        let t: QueueTrack = {
          path: p,
          title: typeof o.title === 'string' ? o.title : '',
          artist: typeof o.artist === 'string' ? o.artist : ''
        };
        list.push(t);
      }
    }
    this.queue = list;
    this.queueMode = mode.length > 0 ? mode : 'list';
    if (list.length === 0) {
      this.nativeIndex = -1;
      this.diverged = false;
      this.cancelFallback();
    } else if (!this.diverged) {
      let cur = this.engine.getCurrentPath();
      for (let i = 0; i < list.length; i++) {
        if (list[i].path === cur) {
          this.nativeIndex = i;
          break;
        }
      }
    }
    this.updateSession(true);
  }

  load(path: string): void {
    this.cancelFallback();
    this.diverged = false;
    for (let i = 0; i < this.queue.length; i++) {
      if (this.queue[i].path === path) {
        this.nativeIndex = i;
        break;
      }
    }
    this.engine.load(path);
  }

  play(): void {
    this.cancelFallback();
    this.diverged = false;
    this.engine.play();
  }

  pause(): void {
    this.cancelFallback();
    this.diverged = false;
    this.engine.pause();
  }

  seek(ms: number): void {
    this.diverged = false;
    this.engine.seek(ms);
  }

  setVolume(v: number): void {
    this.engine.setVolume(v);
  }

  unload(): void {
    this.cancelFallback();
    this.diverged = false;
    this.nativeIndex = -1;
    this.engine.unload();
    this.updateSession(true);
    this.stopContinuous();
  }

  syncAck(index: number): void {
    if (index === this.nativeIndex) {
      this.diverged = false;
    }
  }

  onAppForeground(): void {
    if (this.diverged && this.nativeIndex >= 0) {
      this.emitCb('sync', JSON.stringify({ index: this.nativeIndex, playing: this.engine.isPlaying() }));
    }
  }

  // MARK: - 引擎事件

  private handleEngineEvent(ev: PlayerEvent): void {
    let type = ev.ev;
    // 先转发给页面，让页面照常驱动 UI（歌词、列表、标题）
    this.emitCb('player', JSON.stringify(ev));
    if (type === 'prepared') {
      this.lastSessionUpdate = 0;
      this.updateSession(true);
    } else if (type === 'playing') {
      this.updateSession(true);
      this.ensureContinuous();
    } else if (type === 'paused') {
      this.updateSession(true);
      this.stopContinuous();
    } else if (type === 'ended') {
      this.updateSession(true);
      this.scheduleFallback();
    } else if (type === 'tick') {
      this.updateSession(false);
    } else if (type === 'error') {
      this.cancelFallback();
      this.stopContinuous();
    }
  }

  // MARK: - 原生兜底自动切歌（页面在后台不活跃时）

  private scheduleFallback(): void {
    this.cancelFallback();
    if (this.queue.length === 0) return;
    // 1.15s 宽限：正常情况下页面会立刻收到 ended 并在几十毫秒内 loadTrack(下一首)
    this.fallbackTimer = setTimeout(() => {
      this.fallbackTimer = -1;
      this.fallbackAdvanceIfNeeded();
    }, 1150);
  }

  private fallbackAdvanceIfNeeded(): void {
    if (this.queue.length === 0 || this.engine.isPlaying()) return;
    if (this.nativeIndex < 0 || this.nativeIndex >= this.queue.length) return;
    let next = this.stepIndex(this.nativeIndex, 1);
    if (next !== undefined) this.takeOver(next);
  }

  private stepIndex(idx: number, dir: number): number | undefined {
    let n = this.queue.length;
    if (n <= 0) return undefined;
    if (this.queueMode === 'one') {
      // 单曲循环：页面存活时由页面重播同一首；页面不活跃时原生重播当前曲
      return (idx >= 0 && idx < n) ? idx : 0;
    }
    if (this.queueMode === 'shuffle') {
      if (n === 1) return 0;
      let r = Math.floor(Math.random() * n);
      if (r === idx) r = (r + 1) % n;
      return r;
    }
    if (this.queueMode === 'order') {
      let nxt = idx + dir;
      if (nxt < 0 || nxt >= n) return undefined;
      return nxt;
    }
    // list：列表循环
    return ((idx + dir) % n + n) % n;
  }

  private takeOver(index: number): void {
    if (index < 0 || index >= this.queue.length) return;
    let t = this.queue[index];
    this.nativeIndex = index;
    this.diverged = true;
    this.nowTitle = t.title;
    this.nowArtist = t.artist;
    this.engine.load(t.path);
    this.engine.play();
    this.updateSession(true);
    this.ensureContinuous();
  }

  private cancelFallback(): void {
    if (this.fallbackTimer !== -1) {
      clearTimeout(this.fallbackTimer);
      this.fallbackTimer = -1;
    }
  }

  // MARK: - AVSession（锁屏 / 播控中心）

  private setupSession(context: common.UIAbilityContext): void {
    avSession.createAVSession(context, 'Jingting2027', 'audio').then((s: avSession.AVSession) => {
      this.session = s;
      s.on('play', () => { this.remote('play'); });
      s.on('pause', () => { this.remote('pause'); });
      s.on('stop', () => { this.remote('stop'); });
      s.on('playNext', () => { this.remote('next'); });
      s.on('playPrevious', () => { this.remote('prev'); });
      s.on('seek', (timeMs: number) => { this.remoteSeek(timeMs / 1000); });
      this.updateSession(true);
    }).catch((err: BusinessError) => {
      console.error('[Jingting2027] createAVSession failed: ' + (err && err.message ? err.message : ''));
    });
  }

  private updateSession(force: boolean): void {
    let s = this.session;
    if (s === undefined) return;
    let cleared = this.nowTitle.length === 0 && this.nowArtist.length === 0 && !this.engine.isPlaying() && this.nativeIndex < 0;
    if (cleared) {
      if (this.sessionActive) {
        this.sessionActive = false;
        try { s.deactivate().catch((err: BusinessError) => { /* ignore */ }); } catch (e) { /* ignore */ }
      }
      return;
    }
    let now = Date.now();
    if (!force && now - this.lastSessionUpdate < 900) return;
    this.lastSessionUpdate = now;

    let path = this.engine.getCurrentPath();
    let dur = this.engine.getDurationMs();
    let metaKey = this.nowTitle + '|' + this.nowArtist + '|' + path + '|' + dur;
    if (force || metaKey !== this.lastMetaKey) {
      this.lastMetaKey = metaKey;
      let meta: avSession.AVMetadata = {
        assetId: path.length > 0 ? path : 'jingting-2027',
        title: this.nowTitle.length > 0 ? this.nowTitle : '静听2027',
        artist: this.nowArtist.length > 0 ? this.nowArtist : '静听2027',
        duration: dur
      };
      try { s.setAVMetadata(meta).catch((err: BusinessError) => { /* ignore */ }); } catch (e) { /* ignore */ }
    }

    let playing = this.engine.isPlaying();
    let state: avSession.AVPlaybackState = {
      state: playing ? avSession.PlaybackState.PLAYBACK_STATE_PLAY : avSession.PlaybackState.PLAYBACK_STATE_PAUSE,
      speed: playing ? 1.0 : 0.0,
      position: {
        elapsedTime: this.engine.getCurrentPosMs(),
        updateTime: now
      }
    };
    try { s.setAVPlaybackState(state).catch((err: BusinessError) => { /* ignore */ }); } catch (e) { /* ignore */ }

    if (!this.sessionActive) {
      this.sessionActive = true;
      try { s.activate().catch((err: BusinessError) => { /* ignore */ }); } catch (e) { /* ignore */ }
    }
  }

  private remote(cmd: string): void {
    if (this.diverged) {
      this.handleNativeRemote(cmd);
    } else {
      this.emitCb('media', cmd);
    }
  }

  private handleNativeRemote(cmd: string): void {
    if (cmd === 'play') {
      this.engine.play();
    } else if (cmd === 'pause') {
      if (this.engine.isPlaying()) this.engine.pause();
      this.updateSession(true);
    } else if (cmd === 'toggle') {
      if (this.engine.isPlaying()) this.engine.pause(); else this.engine.play();
      this.updateSession(true);
    } else if (cmd === 'next') {
      let next = this.stepIndex(this.nativeIndex, 1);
      if (next !== undefined) this.takeOver(next);
    } else if (cmd === 'prev') {
      if (this.engine.getCurrentPosMs() > 3000) {
        this.engine.seek(0);
        this.updateSession(true);
      } else {
        let prev = this.stepIndex(this.nativeIndex, -1);
        if (prev !== undefined) this.takeOver(prev);
      }
    } else if (cmd === 'stop') {
      this.engine.pause();
      this.cancelFallback();
      this.updateSession(true);
    }
  }

  private remoteSeek(sec: number): void {
    if (this.diverged) {
      this.engine.seek(Math.round(sec * 1000));
      this.updateSession(true);
    } else {
      this.emitCb('seek', String(sec));
    }
  }

  // MARK: - 后台播放长时任务（AUDIO_PLAYBACK）

  private async ensureContinuous(): Promise<void> {
    let ctx = this.context;
    if (this.continuousRunning || ctx === undefined) return;
    this.continuousRunning = true;
    try {
      let bundleName = ctx.abilityInfo.bundleName;
      let abilityName = ctx.abilityInfo.name;
      let info: wantAgent.WantAgentInfo = {
        wants: [{
          bundleName: bundleName,
          abilityName: abilityName
        }],
        actionType: wantAgent.OperationType.START_ABILITY,
        requestCode: 0
      };
      let agent: wantAgent.WantAgent = await wantAgent.getWantAgent(info);
      await backgroundTaskManager.startBackgroundRunning(ctx, backgroundTaskManager.BackgroundMode.AUDIO_PLAYBACK, agent);
    } catch (err) {
      this.continuousRunning = false;
      let e = err as BusinessError;
      console.error('[Jingting2027] startBackgroundRunning failed: ' + (e ? e.code + ' ' + e.message : ''));
    }
  }

  private async stopContinuous(): Promise<void> {
    if (!this.continuousRunning) return;
    let ctx = this.context;
    if (ctx === undefined) {
      this.continuousRunning = false;
      return;
    }
    this.continuousRunning = false;
    try {
      await backgroundTaskManager.stopBackgroundRunning(ctx);
    } catch (err) {
      // ignore
    }
  }
}
