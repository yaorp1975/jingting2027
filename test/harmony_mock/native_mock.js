/* 静听2027 — 鸿蒙桥接测试用的“假原生”（在页面里模拟 ArkWeb 注入的 HarmonyApp 与原生 AVPlayer 引擎）
 * 只用于 test/harmony_bridge_e2e.js；不进入任何安装包。
 * 协议与 harmony/Jingting2027/entry/src/main/ets/player/*.ets 的鸿蒙实现保持一致（RPC/事件与 iOS、安卓同协议）。
 */
(function () {
  'use strict';

  var ROOT = '/mock/files';
  var DIRS = [ROOT, ROOT + '/Music', ROOT + '/extra'];
  var AUDIO_RE = /\.(mp3|wav|flac|ogg|m4a|aac)$/i;

  var LRC = {};
  var FILES = {};

  function baseOf(p) { return p.slice(p.lastIndexOf('/') + 1); }
  function parentOf(p) { var i = p.lastIndexOf('/'); return i <= 0 ? '' : p.slice(0, i); }
  function extOf(p) { var n = baseOf(p), i = n.lastIndexOf('.'); return i > 0 ? n.slice(i) : ''; }
  function isDir(p) { return DIRS.indexOf(p) >= 0; }
  function underRoot(p) { return p === ROOT || p.indexOf(ROOT + '/') === 0; }

  function addTrack(p, meta, lyrics) {
    FILES[p] = { size: 1234567 + p.length * 13 };
    Object.keys(meta).forEach(function (k) { FILES[p][k] = meta[k]; });
    if (lyrics != null) LRC[p.replace(/\.[^.]+$/, '.lrc')] = lyrics;
  }

  addTrack(ROOT + '/Music/01 夏日晚风.mp3', { title: '夏日晚风', artist: '林晚', album: '夏日', dur: 36 },
    '[00:00.00]夏日晚风\n[00:01.00]微风拂过耳边\n[00:02.50]晚霞染红天边\n[00:04.00]慢慢走回家\n');
  addTrack(ROOT + '/Music/02 夜航船.flac', { title: '夜航船', artist: '顾川', album: '夜航', dur: 35 },
    '[00:00.00]夜航船\n[00:01.20]月光落在甲板上\n[00:03.00]桨声推开星河\n');
  addTrack(ROOT + '/Music/03 电子脉冲.wav', { title: '电子脉冲', artist: '', album: '', dur: 30 }, null);
  addTrack(ROOT + '/Music/04 雨落窗台.ogg', { title: '雨落窗台', artist: '苏禾', album: '雨季', dur: 33 },
    '[00:00.00]雨落窗台\n[00:01.00]雨滴落在窗台边\n[00:02.50]晕开一圈想念\n');
  addTrack(ROOT + '/Music/05 星河入梦.m4a', { title: '星河入梦', artist: '白露', album: '星夜', dur: 36 },
    '[00:00.00]星河入梦\n[00:01.00]星河滚烫\n[00:02.00]你是人间理想\n[00:03.00]晚安\n');
  addTrack(ROOT + '/extra/07 未来.aac', { title: '未来', artist: '李想', album: '未来', dur: 32 },
    '[00:00.00]未来\n[00:01.00]未来的路还很长\n[00:02.50]别回头望\n[00:04.00]向前走\n');

  /* 自定义扩展：window.__harmonyMock.importMode = 'ok' | 'reject' | 'cancel' */
  var M = { importMode: 'ok', calls: [], queue: null, lastState: null, syncAcks: [], hook: null };
  window.__harmonyMock = M;

  /* ----------------------------- 数据库模拟 ----------------------------- */
  function childrenOf(dir) {
    var dirs = [], files = [];
    DIRS.forEach(function (d) { if (d !== ROOT && parentOf(d) === dir) dirs.push(d); });
    Object.keys(FILES).forEach(function (p) {
      if (parentOf(p) === dir && AUDIO_RE.test(baseOf(p))) files.push(p);
    });
    function ci(a, b) {
      var x = baseOf(a).toLowerCase(), y = baseOf(b).toLowerCase();
      return x < y ? -1 : x > y ? 1 : 0;
    }
    dirs.sort(ci);
    files.sort(ci);
    return { dirs: dirs, files: files };
  }

  function quickDirs() {
    var out = [];
    DIRS.forEach(function (d) {
      if (d === ROOT) return;
      if (childrenOf(d).files.length) out.push({ name: baseOf(d), path: d });
    });
    out.sort(function (a, b) { return a.name.toLowerCase() < b.name.toLowerCase() ? -1 : 1; });
    return out.slice(0, 6);
  }

  function getInfo() {
    return {
      hasPermission: true,
      roots: [{ name: '静听2027', path: ROOT, primary: true }],
      quick: quickDirs(),
      version: '1.0.0',
      platform: 'harmony'
    };
  }

  function listDir(path) {
    var dir = path || ROOT;
    if (!underRoot(dir)) return { error: 'denied' };
    if (!isDir(dir)) return { error: 'not_found' };
    var ch = childrenOf(dir);
    var entries = [];
    ch.dirs.forEach(function (d) { entries.push({ name: baseOf(d), path: d, type: 'dir' }); });
    ch.files.forEach(function (p) {
      entries.push({ name: baseOf(p), path: p, type: 'audio', format: extOf(p).slice(1).toUpperCase(), size: FILES[p].size });
    });
    var res = { path: dir, name: baseOf(dir), parent: dir === ROOT ? null : parentOf(dir), entries: entries };
    return res;
  }

  function buildTrack(p) {
    var f = FILES[p];
    if (!f) return null;
    var name = baseOf(p), i = name.lastIndexOf('.'), base = i > 0 ? name.slice(0, i) : name, ext = extOf(p);
    var t = {
      path: p,
      url: 'http://127.0.0.1:47831/media?p=' + encodeURIComponent(p),
      dir: parentOf(p),
      name: base,
      ext: ext,
      format: ext.slice(1).toUpperCase(),
      size: f.size,
      title: f.title || base,
      artist: f.artist || '',
      album: f.album || ''
    };
    if (f.dur > 0) t.duration = f.dur; else t.duration = null;
    return t;
  }

  function scanPaths(paths) {
    var tracks = [], lyrics = [], seen = {};
    function addAudio(p) {
      if (seen[p]) return;
      seen[p] = 1;
      var t = buildTrack(p);
      if (t) tracks.push(t);
    }
    function collect(dir, depth) {
      if (depth > 8) return;
      var ch = childrenOf(dir);
      ch.dirs.forEach(function (d) { collect(d, depth + 1); });
      ch.files.forEach(function (p) { addAudio(p); });
    }
    (paths || []).forEach(function (p) {
      if (!p) return;
      if (isDir(p)) collect(p, 0);
      else if (/\.lrc$/i.test(p)) { if (lyrics.indexOf(p) < 0) lyrics.push(p); }
      else if (FILES[p] && AUDIO_RE.test(p)) addAudio(p);
    });
    return { tracks: tracks, lyrics: lyrics };
  }

  function lyricFor(audioPath) {
    if (!audioPath) return null;
    var dir = parentOf(audioPath), n = baseOf(audioPath);
    var base = n.replace(/\.[^.]+$/, '').toLowerCase();
    var keys = Object.keys(LRC);
    for (var i = 0; i < keys.length; i++) {
      var k = keys[i];
      if (parentOf(k) === dir && baseOf(k).toLowerCase() === base + '.lrc') return { path: k, text: LRC[k] };
    }
    return null;
  }

  function readLyric(lrcPath) {
    if (!lrcPath) return null;
    if (LRC[lrcPath] != null) return { path: lrcPath, text: LRC[lrcPath] };
    var keys = Object.keys(LRC);
    for (var i = 0; i < keys.length; i++) {
      if (keys[i].toLowerCase() === String(lrcPath).toLowerCase()) return { path: keys[i], text: LRC[keys[i]] };
    }
    return null;
  }

  function doImport(id) {
    setTimeout(function () {
      if (M.importMode === 'reject') { reply(id, { imported: [], rejected: 2, cancelled: false }); return; }
      if (M.importMode === 'cancel') { reply(id, { imported: [], rejected: 0, cancelled: true }); return; }
      var mp3 = ROOT + '/09 新歌.mp3', lrc = ROOT + '/09 新歌.lrc';
      if (!FILES[mp3]) {
        FILES[mp3] = { size: 2345678, title: '新歌', artist: '陈新', album: '新专辑', dur: 31 };
        LRC[lrc] = '[00:00.00]新歌\n[00:01.50]第一句歌词\n[00:03.00]第二句歌词\n';
      }
      reply(id, { imported: [mp3, lrc], rejected: 0, cancelled: false });
    }, 12);
  }

  /* ----------------------------- 原生音频引擎（AVAudioPlayer 模拟） ----------------------------- */
  var E = { path: '', state: 'idle', dur: 0, pos: 0, basePos: 0, startedAt: 0, volume: 1, timer: null, pendingPlay: false, seq: 0 };

  function engPos() {
    if (E.state === 'started') {
      var p = E.basePos + (Date.now() - E.startedAt);
      if (E.dur > 0 && p > E.dur) p = E.dur;
      return p;
    }
    return E.pos;
  }
  function stopTimer() { if (E.timer) { clearInterval(E.timer); E.timer = null; } }
  function emitEv(ev) {
    var payload = JSON.stringify(ev);
    setTimeout(function () { if (window.__hmEvent) window.__hmEvent('player', payload); }, 0);
  }
  function finishEnd() {
    stopTimer();
    E.pos = E.dur; E.state = 'completed'; E.pendingPlay = false;
    emitEv({ ev: 'ended', pos: E.dur, dur: E.dur });
  }
  function startTimer() {
    stopTimer();
    E.timer = setInterval(function () {
      if (E.state !== 'started') { stopTimer(); return; }
      var p = engPos();
      emitEv({ ev: 'tick', pos: Math.round(p), dur: E.dur });
      if (E.dur > 0 && p >= E.dur) finishEnd();
    }, 250);
  }
  function startPlay() {
    if (E.state !== 'paused' && E.state !== 'prepared' && E.state !== 'completed') return;
    if (E.state === 'completed') E.pos = 0;
    E.state = 'started';
    E.basePos = E.pos; E.startedAt = Date.now();
    emitEv({ ev: 'playing', pos: Math.round(E.pos), dur: E.dur });
    startTimer();
  }
  function engineLoad(path) {
    /* 与 Swift AudioEngine 一致：同一首正在播放/暂停时忽略重载（回到前台 sync 重连不重启） */
    if (path && path === E.path && (E.state === 'started' || E.state === 'paused' || E.state === 'prepared')) {
      emitEv({ ev: 'prepared', pos: Math.round(engPos()), dur: E.dur });
      return;
    }
    var token = ++E.seq;
    stopTimer();
    var f = FILES[path];
    E.pendingPlay = false;
    E.path = path;
    E.dur = f ? Math.round(f.dur * 1000) : 0;
    E.pos = 0; E.basePos = 0; E.state = 'preparing';
    setTimeout(function () {
      if (token !== E.seq) return;
      if (!f || /\.ogg$/i.test(path)) {
        E.state = 'error';
        emitEv({ ev: 'error', code: 4 });
        return;
      }
      E.state = 'prepared';
      emitEv({ ev: 'prepared', pos: 0, dur: E.dur });
      if (E.pendingPlay) { E.pendingPlay = false; startPlay(); }
    }, 25);
  }
  function enginePlay() {
    if (E.state === 'preparing') { E.pendingPlay = true; return; }
    if (E.state === 'error') { emitEv({ ev: 'paused', pos: 0, dur: E.dur, reason: 'error' }); return; }
    if (E.state === 'started') { emitEv({ ev: 'playing', pos: Math.round(engPos()), dur: E.dur }); return; }
    startPlay();
  }
  function enginePause() {
    if (E.state === 'started') {
      E.pos = engPos(); stopTimer(); E.state = 'paused';
    }
    emitEv({ ev: 'paused', pos: Math.round(engPos()), dur: E.dur, reason: 'user' });
  }
  function engineSeek(ms) {
    if (!(ms >= 0)) ms = 0;
    if (E.dur > 0 && ms > E.dur) ms = E.dur;
    if (E.state === 'started') { E.basePos = ms; E.startedAt = Date.now(); E.pos = ms; }
    else {
      E.pos = ms;
      if (E.state === 'completed' && (E.dur === 0 || ms < E.dur)) E.state = 'paused';
    }
    emitEv({ ev: 'pos', pos: Math.round(engPos()), dur: E.dur });
  }

  /* ----------------------------- 消息收发 ----------------------------- */
  function reply(id, obj) {
    if (id == null) return;
    var payload = JSON.stringify(obj === undefined ? null : obj);
    setTimeout(function () {
      if (window.__hmBridgeResolve) window.__hmBridgeResolve(id, payload);
    }, 2);
  }

  function handle(msg) {
    if (!msg || !msg.name) return;
    var name = msg.name, args = msg.args || [], id = msg.id;
    M.calls.push({ name: name, args: args });
    if (typeof M.hook === 'function') { try { M.hook(name, args); } catch (e) { /* ignore */ } }
    switch (name) {
      case 'getInfo': reply(id, getInfo()); break;
      case 'listDir': reply(id, listDir(String(args[0] || ''))); break;
      case 'scanPaths': reply(id, scanPaths(args[0] || [])); break;
      case 'lyricFor': reply(id, lyricFor(String(args[0] || ''))); break;
      case 'readLyric': reply(id, readLyric(String(args[0] || ''))); break;
      case 'openImport': doImport(id); break;
      case 'setSheetOpen': reply(id, { ok: true }); break;
      case 'requestPermission': reply(id, { ok: true }); break;
      case 'setPlaybackState':
        M.lastState = { playing: !!args[0], title: String(args[1] || ''), artist: String(args[2] || '') };
        break;
      case 'setQueue':
        M.queue = {
          tracks: (args[0] || []).map(function (t) { return { path: t.path, title: t.title, artist: t.artist }; }),
          current: args[1],
          mode: args[2]
        };
        break;
      case 'syncAck': M.syncAcks.push(args[0]); break;
      case 'npLoad': engineLoad(String(args[0] || '')); break;
      case 'npPlay': enginePlay(); break;
      case 'npPause': enginePause(); break;
      case 'npSeek': engineSeek(Number(args[0]) || 0); break;
      case 'npSetVolume': E.volume = Number(args[0]); break;
      case 'npUnload': stopTimer(); E.seq++; E.path = ''; E.state = 'idle'; E.pos = 0; E.dur = 0; break;
      default: reply(id, null); break;
    }
  }

  /* 模拟 ArkWeb javaScriptProxy 注入的 window.HarmonyApp.postMessage(jsonString) */
  window.HarmonyApp = {
    postMessage: function (raw) {
      var msg = null;
      try { msg = JSON.parse(raw); } catch (e) { msg = null; }
      handle(msg);
    }
  };

  /* ----------------------------- 测试辅助 ----------------------------- */
  M.snapshot = function () {
    return {
      engine: { path: E.path, state: E.state, pos: Math.round(engPos()), dur: E.dur, volume: E.volume },
      queue: M.queue,
      lastState: M.lastState,
      calls: M.calls.slice(-12),
      count: M.calls.length
    };
  };
  M.callCount = function (name) {
    var n = 0;
    M.calls.forEach(function (c) { if (c.name === name) n++; });
    return n;
  };
  M.lastCall = function (name) {
    for (var i = M.calls.length - 1; i >= 0; i--) {
      if (M.calls[i].name === name) return M.calls[i];
    }
    return null;
  };
  M.finish = function () {
    if (E.state === 'started') finishEnd();
  };
  /* 模拟播控中心/耳机按键（原生 AVSession → JS） */
  M.remote = function (cmd) {
    if (window.__hmEvent) window.__hmEvent('media', String(cmd));
  };
  /* 模拟锁屏进度条拖动（原生 changePlaybackPosition → JS） */
  M.remoteSeek = function (sec) {
    if (window.__hmEvent) window.__hmEvent('seek', String(sec));
  };
  /* 模拟“锁屏/后台后 JS 被挂起、原生兜底切到 index”：原生引擎直接播放该曲目并推送 sync 事件 */
  M.nativeTakeOver = function (index) {
    var tr = M.queue && M.queue.tracks && M.queue.tracks[index];
    if (!tr) return false;
    var f = FILES[tr.path];
    if (!f) return false;
    stopTimer();
    E.seq++;
    E.path = tr.path;
    E.dur = Math.round(f.dur * 1000);
    E.pos = 5000; E.basePos = 5000; E.startedAt = Date.now();
    E.state = 'started';
    emitEv({ ev: 'playing', pos: 5000, dur: E.dur });
    startTimer();
    if (window.__hmEvent) window.__hmEvent('sync', JSON.stringify({ index: index, playing: true }));
    return true;
  };
})();
