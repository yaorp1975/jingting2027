/* 静听2027 — 渲染进程主逻辑 */
(function () {
  'use strict';

  var $ = function (sel) { return document.querySelector(sel); };
  var Lrc = window.LrcParser;
  var IS_ANDROID = !!window.__ANDROID__;
  var ROW_H = 40;         // 歌词行高兜底值；实际行高随端/横竖屏变化（40 / 46 / 42 / 34 / 32），由 rowHeight() 实测
  var BAR_COUNT = 56;
  var SEEK_STEP = 5;      // 秒
  var VOL_STEP = 0.05;    // 5%
  var PLAYLIST_KEY = 'jt.playlist.v1';   // 播放列表持久化（重启后自动恢复）

  var MODES = [
    { key: 'list', label: '列表循环', icon: '#i-repeat' },
    { key: 'one', label: '单曲循环', icon: '#i-repeat1' },
    { key: 'shuffle', label: '随机播放', icon: '#i-shuffle' },
    { key: 'order', label: '顺序播放', icon: '#i-order' }
  ];

  var ERR_MSG = {
    1: '（播放被中止）',
    2: '（读取文件失败）',
    3: '（解码失败，文件可能已损坏）',
    4: '（格式不受支持或文件不存在）'
  };

  /* ----------------------------- DOM ----------------------------- */
  /* Android 端使用原生 MediaPlayer 适配器（android-bridge.js 注入），桌面端仍是 <audio> */
  var audio = (IS_ANDROID && typeof window.__createNativeAudio === 'function')
    ? window.__createNativeAudio()
    : $('#audio');
  var els = {
    app: $('#app'),
    titleTrack: $('#titleTrack'),
    btnPin: $('#btnPin'), btnMin: $('#btnMin'), btnClose: $('#btnClose'),
    disc: $('#disc'),
    nowTitle: $('#nowTitle'), nowArtist: $('#nowArtist'),
    chipFormat: $('#chipFormat'), chipSize: $('#chipSize'),
    lyricsWrap: $('#lyricsWrap'), lyricsView: $('#lyricsView'), lyricsTrack: $('#lyricsTrack'),
    lyricsEmpty: $('#lyricsEmpty'), leTitle: $('#leTitle'), leSub: $('#leSub'),
    spectrum: $('#spectrum'),
    timeCur: $('#timeCur'), timeTotal: $('#timeTotal'),
    seekBar: $('#seekBar'), seekBuffer: $('#seekBuffer'), seekFill: $('#seekFill'), seekKnob: $('#seekKnob'),
    btnSpectrum: $('#btnSpectrum'),
    btnPrev: $('#btnPrev'), btnPlay: $('#btnPlay'), btnStop: $('#btnStop'), btnNext: $('#btnNext'),
    iconPlay: $('#iconPlay'),
    btnMode: $('#btnMode'), modeIconUse: $('#modeIconUse'), modeText: $('#modeText'),
    btnOpen: $('#btnOpen'),
    btnMute: $('#btnMute'), iconVol: $('#iconVol'), volBar: $('#volBar'), volFill: $('#volFill'), volKnob: $('#volKnob'), volVal: $('#volVal'),
    btnList: $('#btnList'),
    playlist: $('#playlist'), plCount: $('#plCount'), plBody: $('#plBody'), plRows: $('#plRows'), plEmpty: $('#plEmpty'),
    plAdd: $('#plAdd'), plDel: $('#plDel'), plClear: $('#plClear'),
    toast: $('#toast'), dropMask: $('#dropMask')
  };
  var sctx = els.spectrum.getContext('2d');

  /* ----------------------------- state ----------------------------- */
  var state = {
    tracks: [], current: -1, selected: -1,
    playing: false, mode: 0,
    volume: 0.8, muted: false, lastVol: 0.8,
    spectrumOn: true, listOpen: true, pinned: false,
    lyrics: null, lyricsText: null, currentLrcPath: null,
    pendingLyrics: new Map(),
    errorStreak: 0, uid: 1
  };
  var lyricNodes = [];

  /* ----------------------------- utils ----------------------------- */
  function clamp(v, a, b) { return v < a ? a : (v > b ? b : v); }

  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }

  function fmtTime(sec, round) {
    if (!isFinite(sec) || sec < 0) sec = 0;
    var t = round ? Math.round(sec) : Math.floor(sec + 1e-6);
    var h = Math.floor(t / 3600), m = Math.floor((t % 3600) / 60), s = t % 60;
    var mm = (m < 10 ? '0' : '') + m, ss = (s < 10 ? '0' : '') + s;
    return h > 0 ? h + ':' + mm + ':' + ss : mm + ':' + ss;
  }

  function fmtSize(bytes) {
    if (!bytes || bytes <= 0) return '—';
    if (bytes >= 1048576) return (bytes / 1048576).toFixed(1) + ' MB';
    return Math.max(1, Math.round(bytes / 1024)) + ' KB';
  }

  function baseName(p) {
    var s = String(p).replace(/\\/g, '/');
    return s.substring(s.lastIndexOf('/') + 1);
  }
  function dirName(p) {
    var s = String(p).replace(/\\/g, '/');
    var i = s.lastIndexOf('/');
    return i >= 0 ? s.substring(0, i) : '';
  }

  var toastTimer = 0;
  function toast(msg, ms) {
    els.toast.textContent = msg;
    els.toast.classList.add('show');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(function () { els.toast.classList.remove('show'); }, ms || 1600);
  }

  function hasCurrent() { return state.current >= 0 && state.current < state.tracks.length; }
  function currentTrack() { return hasCurrent() ? state.tracks[state.current] : null; }

  /* ----------------------------- 播放列表 ----------------------------- */
  function renderPlaylist() {
    var html = '';
    for (var i = 0; i < state.tracks.length; i++) {
      var t = state.tracks[i];
      var cls = 'pl-row';
      if (i === state.current) cls += ' playing';
      if (i === state.selected) cls += ' selected';
      var fmtCls = 'fmt-tag fmt-' + String(t.format).toLowerCase();
      html += '<div class="' + cls + '" data-i="' + i + '" data-id="' + t.id + '">' +
        '<span class="c-idx">' + (i === state.current ? '<span class="eq"><i></i><i></i><i></i></span>' : (i + 1)) + '</span>' +
        '<span class="c-title" title="' + esc(t.path) + '">' + esc(t.title) + '</span>' +
        '<span class="c-artist" title="' + esc(t.artist) + '">' + esc(t.artist || '—') + '</span>' +
        '<span class="c-fmt"><span class="' + fmtCls + '">' + esc(t.format) + '</span></span>' +
        '<span class="c-dur">' + (t.duration ? fmtTime(t.duration, true) : '--:--') + '</span>' +
        '<span class="c-del"><button class="row-del" title="移除" data-act="del" data-i="' + i + '"><svg class="ic"><use href="#i-close"></use></svg></button></span>' +
        '</div>';
    }
    els.plRows.innerHTML = html;
    els.plEmpty.style.display = state.tracks.length ? 'none' : '';
    els.plCount.textContent = state.tracks.length ? '共 ' + state.tracks.length + ' 首' : '共 0 首';
  }

  function updateSelection() {
    var rows = els.plRows.children;
    for (var i = 0; i < rows.length; i++) {
      rows[i].classList.toggle('selected', +rows[i].dataset.i === state.selected);
    }
  }

  function scrollCurrentIntoView() {
    if (state.current < 0) return;
    var row = els.plRows.querySelector('.pl-row[data-i="' + state.current + '"]');
    if (row && row.scrollIntoView) row.scrollIntoView({ block: 'nearest' });
  }

  function updateRowDuration(t) {
    var el = els.plRows.querySelector('.pl-row[data-id="' + t.id + '"] .c-dur');
    if (el) el.textContent = fmtTime(t.duration, true);
  }

  function loadDuration(t) {
    return new Promise(function (resolve) {
      if (t.duration != null || t._bad) { resolve(); return; }
      t._loading = true;
      var a = new Audio();
      a.preload = 'metadata';
      var done = false;
      var finish = function (dur, bad) {
        if (done) return;
        done = true;
        clearTimeout(timer);
        t._loading = false;
        if (bad) t._bad = true;
        else if (isFinite(dur) && dur > 0) { t.duration = dur; updateRowDuration(t); }
        a.removeAttribute('src');
        try { a.load(); } catch (e) { /* ignore */ }
        resolve();
      };
      var timer = setTimeout(function () { finish(NaN, false); }, 8000);
      a.addEventListener('loadedmetadata', function () { finish(a.duration, false); });
      a.addEventListener('error', function () { finish(NaN, true); });
      a.src = t.url;
    });
  }

  var prefetchRunning = false;
  function prefetchDurations() {
    if (prefetchRunning) return;
    prefetchRunning = true;
    (function loop() {
      var cur = currentTrack();
      var batch = state.tracks.filter(function (t) {
        return t.duration == null && !t._loading && !t._bad && t !== cur;
      }).slice(0, 2);
      if (!batch.length) { prefetchRunning = false; return; }
      Promise.all(batch.map(loadDuration)).then(loop, loop);
    })();
  }

  /* ----------------------------- 播放列表持久化 ----------------------------- */
  /* 只保存稳定的 path 与展示用元数据；url 在 Android/iOS 上带端口或容器路径，恢复时由 scanPaths 重新生成。
   * 恢复走各端原生 scanPaths：文件还在就重建曲目（标签/时长刷新、歌词按需重新匹配），被删掉的文件自动跳过。 */
  function savePlaylist() {
    try {
      if (!state.tracks.length) {
        localStorage.removeItem(PLAYLIST_KEY);
        return;
      }
      var list = state.tracks.map(function (t) {
        return {
          path: t.path, title: t.title, artist: t.artist, album: t.album,
          format: t.format, ext: t.ext, size: t.size, duration: t.duration
        };
      });
      localStorage.setItem(PLAYLIST_KEY, JSON.stringify({ v: 1, current: state.current, tracks: list }));
    } catch (err) { /* 隐私模式 / 配额不足时忽略 */ }
  }

  function readSavedPlaylist() {
    try {
      var raw = localStorage.getItem(PLAYLIST_KEY);
      if (!raw) return null;
      var data = JSON.parse(raw);
      if (!data || !Array.isArray(data.tracks)) return null;
      var tracks = data.tracks.filter(function (x) { return x && typeof x.path === 'string' && x.path; });
      if (!tracks.length) return null;
      return { current: typeof data.current === 'number' ? data.current : -1, tracks: tracks };
    } catch (err) { return null; }
  }

  function makeTrack(raw) {
    return Object.assign({
      id: state.uid++, duration: null, lrcText: null, lrcPath: null, _loading: false, _bad: false
    }, raw);
  }

  var restorePromise = null;
  function restorePlaylist() {
    if (restorePromise) return restorePromise;
    if (state.tracks.length || !window.api || typeof window.api.scanPaths !== 'function') return Promise.resolve(false);
    var saved = readSavedPlaylist();
    if (!saved) return Promise.resolve(false);
    var savedTracks = saved.tracks;
    var savedCurrentPath = (saved.current >= 0 && savedTracks[saved.current]) ? savedTracks[saved.current].path : null;
    var paths = savedTracks.map(function (t) { return t.path; });
    restorePromise = window.api.scanPaths(paths).then(function (res) {
      restorePromise = null;
      var list = (res && res.tracks) || [];
      if (!list.length) return false;   // 文件暂不可读（如安卓权限被收回）：保留存档，下次再试
      var byPath = {};
      for (var i = 0; i < list.length; i++) byPath[list[i].path] = list[i];
      /* 恢复期间用户已经添加了新歌：把存档里缺少的补到末尾，不打断当前播放 */
      if (state.tracks.length) {
        var known = {};
        for (var k = 0; k < state.tracks.length; k++) known[state.tracks[k].path] = true;
        for (var m = 0; m < savedTracks.length; m++) {
          var sp = savedTracks[m].path;
          if (!known[sp] && byPath[sp]) { state.tracks.push(makeTrack(byPath[sp])); known[sp] = true; }
        }
        renderPlaylist();
        savePlaylist();
        return true;
      }
      var restored = [];
      var newCurrent = -1;
      var missing = 0;
      for (var j = 0; j < savedTracks.length; j++) {
        var path = savedTracks[j].path;
        var raw = byPath[path];
        if (!raw) { missing++; continue; }
        if (path === savedCurrentPath) newCurrent = restored.length;
        restored.push(makeTrack(raw));
      }
      if (!restored.length) return false;
      state.tracks = restored;
      if (newCurrent < 0) newCurrent = 0;
      loadTrack(newCurrent, false);
      prefetchDurations();
      if (missing) savePlaylist();
      return true;
    }).catch(function () {
      restorePromise = null;
      return false;
    });
    return restorePromise;
  }

  /* ----------------------------- 添加歌曲 / 歌词 ----------------------------- */
  function ingestLyricText(lrcPath, text) {
    var base = baseName(lrcPath).replace(/\.lrc$/i, '');
    var lower = base.toLowerCase();
    var dir = dirName(lrcPath).toLowerCase();
    var match = null;
    for (var i = 0; i < state.tracks.length; i++) {
      var tr = state.tracks[i];
      if (tr.name.toLowerCase() === lower && tr.dir.toLowerCase() === dir) { match = tr; break; }
    }
    if (!match) {
      for (var j = 0; j < state.tracks.length; j++) {
        if (state.tracks[j].name.toLowerCase() === lower) { match = state.tracks[j]; break; }
      }
    }
    if (match) {
      match.lrcText = text;
      match.lrcPath = lrcPath;
      if (match === currentTrack()) applyLyrics(text, lrcPath);
      toast('已载入歌词 ' + base + '.lrc → 《' + match.title + '》', 1800);
    } else {
      state.pendingLyrics.set(lower, { path: lrcPath, text: text });
      toast('已载入歌词 ' + base + '.lrc，等待同名歌曲', 2000);
    }
  }

  function ingestLyricFile(lrcPath) {
    return window.api.readLyric(lrcPath).then(function (res) {
      if (!res || typeof res.text !== 'string') { toast('歌词文件读取失败：' + baseName(lrcPath)); return; }
      ingestLyricText(res.path || lrcPath, res.text);
    }).catch(function () { toast('歌词文件读取失败：' + baseName(lrcPath)); });
  }

  function addScanResult(res) {
    var list = (res && res.tracks) || [];
    var firstNew = -1;
    for (var i = 0; i < list.length; i++) {
      var raw = list[i];
      var dup = false;
      for (var k = 0; k < state.tracks.length; k++) {
        if (state.tracks[k].path === raw.path) { dup = true; break; }
      }
      if (dup) continue;
      var t = makeTrack(raw);
      var pend = state.pendingLyrics.get(t.name.toLowerCase());
      if (pend) {
        t.lrcText = pend.text; t.lrcPath = pend.path;
        state.pendingLyrics.delete(t.name.toLowerCase());
      }
      if (firstNew < 0) firstNew = state.tracks.length;
      state.tracks.push(t);
    }
    var lrcList = (res && res.lyrics) || [];
    var chain = Promise.resolve();
    lrcList.forEach(function (lp) { chain = chain.then(function () { return ingestLyricFile(lp); }); });
    return chain.then(function () {
      if (state.tracks.length) { renderPlaylist(); prefetchDurations(); }
      if (firstNew >= 0 && state.current < 0) {
        loadTrack(firstNew, true);
      }
      if (!list.length && !lrcList.length) {
        toast('未识别到可播放的文件（支持 MP3 / WAV / FLAC / OGG / M4A / AAC 及 .lrc 歌词）', 2200);
      }
      savePlaylist();
      return firstNew;
    });
  }

  function addPaths(paths) {
    if (!paths || !paths.length) return Promise.resolve(-1);
    return window.api.scanPaths(paths).then(addScanResult).catch(function () {
      toast('读取文件失败');
      return -1;
    });
  }

  function openFiles() {
    if (IS_ANDROID && window.__androidPicker) {
      window.__androidPicker();
      return Promise.resolve();
    }
    return window.api.openDialog().then(function (res) {
      if (!res || (!res.tracks.length && !res.lyrics.length)) return;
      return addScanResult(res);
    }).catch(function () { toast('打开文件失败'); });
  }

  /* ----------------------------- 歌词显示 ----------------------------- */
  function applyLyrics(text, lrcPath) {
    state.lyricsText = text || null;
    state.currentLrcPath = lrcPath || null;
    state.lyrics = text ? Lrc.parseLrc(text) : null;
    if (state.lyrics && !state.lyrics.lines.length) state.lyrics = null;
    renderLyricsDOM();
  }

  function renderLyricsDOM() {
    var trackEl = els.lyricsTrack, viewEl = els.lyricsView;
    trackEl.innerHTML = '';
    trackEl.style.transform = '';
    lyricNodes = [];
    var ly = state.lyrics;

    if (!ly) {
      trackEl.classList.remove('plain');
      viewEl.classList.remove('plain-mode');
      els.lyricsEmpty.classList.remove('hidden');
      if (state.lyricsText && state.lyricsText.trim()) {
        els.leTitle.textContent = '歌词内容无法识别';
        els.leSub.innerHTML = IS_ANDROID
          ? '请检查 <b>.lrc</b> 文件格式后替换同名歌词文件'
          : '请检查 <b>.lrc</b> 文件格式后重新拖入';
      } else {
        els.leTitle.textContent = '暂无歌词';
        els.leSub.innerHTML = IS_ANDROID
          ? '把同名 <b>.lrc</b> 歌词放在歌曲同目录，即可同步显示'
          : '将同名 <b>.lrc</b> 歌词文件拖入窗口，即可同步显示';
      }
      return;
    }

    els.lyricsEmpty.classList.add('hidden');
    var frag = document.createDocumentFragment();

    if (ly.synced) {
      trackEl.classList.remove('plain');
      viewEl.classList.remove('plain-mode');
      for (var i = 0; i < ly.lines.length; i++) {
        (function (idx) {
          var ln = ly.lines[idx];
          var row = document.createElement('div');
          row.className = 'lyric-line clickable';
          row.dataset.i = String(idx);
          var inner = document.createElement('span');
          inner.className = 'ly-inner';
          var base = document.createElement('span');
          base.className = 'ly-base';
          var fill = document.createElement('span');
          fill.className = 'ly-fill';
          fill.setAttribute('aria-hidden', 'true');
          var txt = ln.text || '♪';
          base.textContent = txt;
          fill.textContent = txt;
          inner.appendChild(base);
          inner.appendChild(fill);
          row.appendChild(inner);
          frag.appendChild(row);
          lyricNodes.push({ row: row, fill: fill });
        })(i);
      }
    } else {
      trackEl.classList.add('plain');
      viewEl.classList.add('plain-mode');
      for (var j = 0; j < ly.lines.length; j++) {
        var prow = document.createElement('div');
        prow.className = 'lyric-line';
        prow.textContent = ly.lines[j].text || '♪';
        frag.appendChild(prow);
      }
    }
    trackEl.appendChild(frag);
    ly.activeIdx = -2;
    viewEl.scrollTop = 0;
  }

  /* 当前实际歌词行高：横竖屏 / PAD / 手机各端 CSS 会改行高（--row-h 或媒体查询直接覆盖），
     必须按渲染结果实时测量；若沿用固定 40px，translateY 会随当前行号累积偏移，
     曲目后段当前行会被顶出可视区（横屏手机上就是「当前歌词跑到顶部看不见」）。
     行高为整数 px 且 .lyric-line 固定 height，测第一行即为所有行高。 */
  function rowHeight() {
    var first = lyricNodes[0];
    if (first && first.row) {
      var h = first.row.getBoundingClientRect().height;
      if (h > 1) return h;
    }
    try {
      var v = parseFloat(getComputedStyle(els.lyricsTrack).getPropertyValue('--row-h'));
      if (v > 1) return v;
    } catch (err) { /* ignore */ }
    return ROW_H;
  }

  function centerOffset() {
    var h = rowHeight();
    return els.lyricsView.clientHeight / 2 - h / 2;
  }

  function positionLyricTrack(activeIdx) {
    var ly = state.lyrics;
    if (!ly || !ly.synced) return;
    var n = ly.lines.length;
    var idx = clamp(activeIdx, 0, n - 1);
    var h = rowHeight();
    var y = Math.round(els.lyricsView.clientHeight / 2 - h / 2 - idx * h);
    els.lyricsTrack.style.transform = 'translate3d(0, ' + y + 'px, 0)';
  }

  function updateKaraoke(force) {
    var ly = state.lyrics;
    if (!ly || !ly.synced) return;
    var t = hasCurrent() ? audio.currentTime : 0;
    var idx = Lrc.findLineIndex(ly.lines, t);
    if (idx !== ly.activeIdx || force) {
      var prev = ly.activeIdx;
      if (prev >= 0 && lyricNodes[prev]) lyricNodes[prev].row.classList.remove('active');
      if (idx >= 0 && lyricNodes[idx]) lyricNodes[idx].row.classList.add('active');
      ly.activeIdx = idx;
      if (prev !== idx || force || !els.lyricsTrack.style.transform) positionLyricTrack(idx);
    }
    if (idx >= 0 && lyricNodes[idx]) {
      var cur = ly.lines[idx];
      var next = ly.lines[idx + 1];
      var end = next ? next.time : ((isFinite(audio.duration) && audio.duration > cur.time) ? audio.duration : cur.time + 6);
      var span = end - cur.time;
      if (span <= 0.1) span = 0.1;
      var p = clamp((t - cur.time) / span, 0, 1);
      if (!next) p = Math.min(p, 0.985);
      var clip = 'inset(0 ' + ((1 - p) * 100).toFixed(1) + '% 0 0)';
      var fillEl = lyricNodes[idx].fill;
      if (fillEl._clip !== clip) { fillEl.style.clipPath = clip; fillEl._clip = clip; }
    }
  }

  function loadLyricsForTrack(t) {
    state.lyrics = null;
    state.lyricsText = null;
    state.currentLrcPath = null;
    state.lyrics = null;
    if (t.lrcText != null) {
      applyLyrics(t.lrcText, t.lrcPath || null);
      return;
    }
    renderLyricsDOM();
    window.api.lyricFor(t.path).then(function (res) {
      if (currentTrack() !== t) return;
      if (res && typeof res.text === 'string') {
        t.lrcText = res.text;
        t.lrcPath = res.path;
        applyLyrics(res.text, res.path);
      } else {
        applyLyrics(null, null);
      }
    }).catch(function () {
      if (currentTrack() === t) applyLyrics(null, null);
    });
  }

  /* ----------------------------- 播放控制 ----------------------------- */
  var audioCtx = null, analyser = null, freqData = null;

  function ensureAudioGraph() {
    if (IS_ANDROID) return; // 安卓端由原生 MediaPlayer 出声，不经过 WebAudio，杜绝 WebView 音频管线的爆音/断流
    try {
      if (!audioCtx) {
        var AC = window.AudioContext || window.webkitAudioContext;
        if (!AC) return;
        audioCtx = new AC();
        var src = audioCtx.createMediaElementSource(audio);
        analyser = audioCtx.createAnalyser();
        analyser.fftSize = 256;
        analyser.smoothingTimeConstant = 0.8;
        src.connect(analyser);
        analyser.connect(audioCtx.destination);
        freqData = new Uint8Array(analyser.frequencyBinCount);
      }
      if (audioCtx.state === 'suspended') audioCtx.resume().catch(function () {});
    } catch (err) {
      audioCtx = null; analyser = null; freqData = null;
    }
  }

  function notifyNativePlayback() {
    if (window.__notifyPlayback) {
      try { window.__notifyPlayback(); } catch (err) { /* ignore */ }
    }
  }

  function updatePlayUI() {
    var playing = state.playing;
    var use = els.iconPlay.querySelector('use');
    use.setAttribute('href', playing ? '#i-pause' : '#i-play');
    els.btnPlay.title = playing ? '暂停（空格）' : '播放（空格）';
    els.disc.classList.toggle('playing', playing);
    els.playlist.classList.toggle('paused', !playing);
    notifyNativePlayback();
  }

  function updateNow(t) {
    if (!t) {
      els.nowTitle.textContent = '静听2027';
      els.nowArtist.textContent = window.__emptyArtist || (IS_ANDROID ? '点击「打开」选择音乐或文件夹' : '把音乐文件拖进窗口，开始播放');
      els.chipFormat.textContent = IS_ANDROID ? '' : '—';
      els.chipSize.textContent = IS_ANDROID ? '' : '—';
      els.titleTrack.textContent = '静听2027 · 让音乐静下来';
      document.title = '静听2027';
      els.disc.classList.remove('playing');
      notifyNativePlayback();
      return;
    }
    var full = t.artist ? t.title + ' - ' + t.artist : t.title;
    els.nowTitle.textContent = t.title;
    els.nowTitle.title = full;
    els.nowArtist.textContent = (t.artist || '未知歌手') + (t.album ? ' · ' + t.album : '');
    els.nowArtist.title = els.nowArtist.textContent;
    els.chipFormat.textContent = t.format;
    els.chipSize.textContent = fmtSize(t.size);
    els.titleTrack.textContent = full;
    document.title = full + ' - 静听2027';
    try {
      if (!IS_ANDROID && 'mediaSession' in navigator) {
        navigator.mediaSession.metadata = new MediaMetadata({ title: t.title, artist: t.artist || '', album: t.album || '静听2027' });
      }
    } catch (err) { /* ignore */ }
    notifyNativePlayback();
  }

  function updateProgress() {
    var t = currentTrack();
    if (seekDrag) return;
    var dur = audio.duration;
    var hasDur = !!t && isFinite(dur) && dur > 0;
    els.timeCur.textContent = t ? fmtTime(audio.currentTime) : '00:00';
    els.timeTotal.textContent = hasDur ? fmtTime(dur, true) : '00:00';
    var ratio = hasDur ? clamp(audio.currentTime / dur, 0, 1) : 0;
    els.seekFill.style.width = (ratio * 100).toFixed(2) + '%';
    els.seekKnob.style.left = (ratio * 100).toFixed(2) + '%';
    var buf = 0;
    if (hasDur && audio.buffered && audio.buffered.length) {
      for (var i = 0; i < audio.buffered.length; i++) {
        if (audio.buffered.start(i) <= audio.currentTime + 0.6) buf = Math.max(buf, audio.buffered.end(i));
      }
    }
    els.seekBuffer.style.width = hasDur ? (clamp(buf / dur, 0, 1) * 100).toFixed(2) + '%' : '0%';
  }

  function loadTrack(index, autoplay) {
    var t = state.tracks[index];
    if (!t) return;
    state.current = index;
    audio.src = t.url;
    audio.load();
    updateNow(t);
    loadLyricsForTrack(t);
    renderPlaylist();
    scrollCurrentIntoView();
    updateProgress();
    savePlaylist();
    if (autoplay) playAudio();
  }

  function playAudio() {
    ensureAudioGraph();
    var p = audio.play();
    if (p && typeof p.catch === 'function') {
      p.catch(function (err) {
        if (err && err.name === 'AbortError') return;
        if (err && err.name === 'NotAllowedError') toast('请点击播放按钮开始播放');
      });
    }
  }

  function togglePlay() {
    if (!state.tracks.length) {
      toast(IS_ANDROID ? '请先点击「打开」添加音乐' : '请先把音乐文件拖入窗口，或点击「打开」');
      return null;
    }
    if (!hasCurrent()) { loadTrack(0, true); return true; }
    if (audio.paused) {
      if (audio.ended) audio.currentTime = 0;
      playAudio();
      return true;
    }
    audio.pause();
    return false;
  }

  function stopPlayback() {
    if (!hasCurrent()) return;
    audio.pause();
    try { audio.currentTime = 0; } catch (err) { /* ignore */ }
    updateProgress();
    updateKaraoke(true);
  }

  function randomOther(cur, n) {
    if (n <= 1) return cur;
    var idx = cur, guard = 0;
    while (idx === cur && guard++ < 30) idx = Math.floor(Math.random() * n);
    return idx;
  }

  function finishPlayback() {
    audio.pause();
    try { audio.currentTime = 0; } catch (err) { /* ignore */ }
    updateProgress();
  }

  function replayCurrent() {
    try { audio.currentTime = 0; } catch (err) { /* ignore */ }
    playAudio();
  }

  function nextTrack(auto) {
    var n = state.tracks.length;
    if (!n) return;
    if (state.current < 0) { loadTrack(0, true); return; }
    var mode = MODES[state.mode].key;
    if (auto && mode === 'one') { replayCurrent(); return; }
    if (mode === 'shuffle' && n > 1) { loadTrack(randomOther(state.current, n), true); return; }
    if (auto && mode === 'order' && state.current === n - 1) { finishPlayback(); return; }
    loadTrack((state.current + 1) % n, true);
  }

  function prevTrack() {
    var n = state.tracks.length;
    if (!n) return;
    if (state.current < 0) { loadTrack(0, true); return; }
    if (!audio.paused && audio.currentTime > 3) {
      audio.currentTime = 0;
      updateProgress();
      return;
    }
    var mode = MODES[state.mode].key;
    var idx;
    if (mode === 'shuffle' && n > 1) idx = randomOther(state.current, n);
    else idx = (state.current - 1 + n) % n;
    loadTrack(idx, true);
  }

  var pendingErrorAdvance = null;
  function runPendingErrorAdvance() {
    var p = pendingErrorAdvance;
    if (!p) return;
    pendingErrorAdvance = null;
    if (currentTrack() !== p.t) return;
    advanceAfterError();
  }

  /* 原生侧（PlaybackService）每 500ms 调一次：息屏/后台时页面计时器被节流，
   * 由原生把 JS 叫醒，兜底处理已播完但 ended 事件还没送达的情况 */
  function backgroundTick() {
    if (pendingErrorAdvance && Date.now() >= pendingErrorAdvance.at) runPendingErrorAdvance();
    if (state.tracks.length && audio.ended) {
      state.playing = false;
      updatePlayUI();
      onTrackEnded();
    }
  }

  function advanceAfterError() {
    var n = state.tracks.length;
    if (!n) return;
    state.errorStreak++;
    if (state.errorStreak > n) {
      state.errorStreak = 0;
      state.playing = false;
      updatePlayUI();
      toast('播放列表中没有可播放的音频文件', 2200);
      return;
    }
    var idx = (state.current + 1) % n;
    if (idx === state.current) {
      state.playing = false;
      updatePlayUI();
      return;
    }
    loadTrack(idx, true);
  }

  function seekBy(deltaSec) {
    if (!hasCurrent()) return;
    var dur = audio.duration;
    if (!isFinite(dur) || dur <= 0) return;
    var t = clamp(audio.currentTime + deltaSec, 0, Math.max(0, dur - 0.05));
    audio.currentTime = t;
    updateProgress();
    updateKaraoke(true);
    toast((deltaSec > 0 ? '快进  ' : '快退  ') + fmtTime(t) + ' / ' + fmtTime(dur, true), 900);
  }

  function onTrackEnded() {
    var n = state.tracks.length;
    if (!n) return;
    var mode = MODES[state.mode].key;
    if (mode === 'one') { replayCurrent(); return; }
    if (mode === 'order' && state.current === n - 1) { finishPlayback(); return; }
    nextTrack(true);
  }

  /* ----------------------------- 进度条拖动 ----------------------------- */
  var seekDrag = false;
  function barRatio(barEl, e) {
    var r = barEl.getBoundingClientRect();
    return clamp((e.clientX - r.left) / r.width, 0, 1);
  }
  function seekPreview(e) {
    var dur = audio.duration;
    if (!isFinite(dur) || dur <= 0) return;
    var ratio = barRatio(els.seekBar, e);
    els.seekFill.style.width = (ratio * 100).toFixed(2) + '%';
    els.seekKnob.style.left = (ratio * 100).toFixed(2) + '%';
    els.timeCur.textContent = fmtTime(ratio * dur);
  }
  function seekCommit(e) {
    var dur = audio.duration;
    if (!isFinite(dur) || dur <= 0) return;
    audio.currentTime = barRatio(els.seekBar, e) * dur;
    updateProgress();
    updateKaraoke(true);
  }

  /* ----------------------------- 音量 ----------------------------- */
  function applyVolume() {
    var eff = state.muted ? 0 : state.volume;
    audio.volume = eff;
    els.volFill.style.width = (eff * 100).toFixed(1) + '%';
    els.volKnob.style.left = (eff * 100).toFixed(1) + '%';
    els.volVal.textContent = Math.round(eff * 100) + '%';
    els.btnMute.classList.toggle('muted', state.muted || state.volume === 0);
    els.iconVol.querySelector('use').setAttribute('href', (state.muted || state.volume === 0) ? '#i-mute' : '#i-volume');
    els.btnMute.title = state.muted ? '取消静音' : '静音';
  }

  function setVolume(v, persist) {
    v = clamp(v, 0, 1);
    state.volume = v;
    if (v > 0) {
      state.muted = false;
      state.lastVol = v;
    } else {
      state.muted = true;
    }
    applyVolume();
    if (persist !== false) {
      try { localStorage.setItem('jt.volume', String(v)); } catch (err) { /* ignore */ }
    }
  }

  function volumeBy(delta) {
    if (state.muted) {
      state.muted = false;
      state.volume = state.lastVol || 0.8;
    }
    setVolume(state.volume + delta);
    toast('音量  ' + Math.round(state.volume * 100) + '%', 900);
  }

  var volDrag = false;
  function volFromEvent(e) {
    var r = barRatio(els.volBar, e);
    if (r < 0.01) r = 0;
    setVolume(r);
  }

  /* ----------------------------- 频谱 ----------------------------- */
  var canvasW = 0, canvasH = 0;
  var bars = new Float32Array(BAR_COUNT);
  var peaks = new Float32Array(BAR_COUNT);
  var tickId = 0, idleFrames = 0, lastProgAt = 0;

  function resizeCanvas() {
    var c = els.spectrum;
    if (c.classList.contains('hidden')) return;
    var rect = c.getBoundingClientRect();
    if (rect.width < 2 || rect.height < 2) return;
    var dpr = window.devicePixelRatio || 1;
    c.width = Math.round(rect.width * dpr);
    c.height = Math.round(rect.height * dpr);
    canvasW = rect.width;
    canvasH = rect.height;
    sctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    drawSpectrum();
  }

  function drawSpectrum() {
    if (!canvasW || !canvasH) return;
    var ctx = sctx;
    ctx.clearRect(0, 0, canvasW, canvasH);
    var data = null;
    if (state.playing && analyser && freqData) {
      analyser.getByteFrequencyData(freqData);
      data = freqData;
    }
    var padX = 20, gap = 2;
    var bw = Math.max(2, (canvasW - padX * 2 - gap * (BAR_COUNT - 1)) / BAR_COUNT);
    var baseY = canvasH - 2;
    var maxH = canvasH - 9;
    var grad = ctx.createLinearGradient(0, baseY, 0, baseY - maxH);
    grad.addColorStop(0, 'rgba(40, 138, 214, 0.45)');
    grad.addColorStop(0.45, 'rgba(98, 208, 248, 0.88)');
    grad.addColorStop(1, 'rgba(255, 226, 138, 0.96)');

    for (var i = 0; i < BAR_COUNT; i++) {
      var target = 0;
      if (data) {
        var bins = data.length;
        var f0 = 1 + Math.pow(i / BAR_COUNT, 1.65) * (bins * 0.74);
        var f1 = 1 + Math.pow((i + 1) / BAR_COUNT, 1.65) * (bins * 0.74);
        var b0 = Math.floor(f0);
        var b1 = Math.max(b0, Math.floor(f1 - 0.0001));
        if (b1 >= bins) b1 = bins - 1;
        if (b0 >= bins) b0 = bins - 1;
        var s = 0, cnt = 0;
        for (var b = b0; b <= b1; b++) { s += data[b]; cnt++; }
        var avg = (s / (cnt || 1)) / 255;
        target = Math.pow(avg, 1.35) * 1.28;
        var edge = Math.sin(Math.PI * (i + 0.5) / BAR_COUNT);
        target *= 0.5 + 0.5 * Math.pow(edge, 0.5);
        target = Math.min(1, target);
      }
      if (target > bars[i]) bars[i] += (target - bars[i]) * 0.55;
      else bars[i] += (target - bars[i]) * 0.15;
      if (bars[i] < 0.004) bars[i] = 0;
      peaks[i] = Math.max(peaks[i] - 0.014, bars[i]);

      var h = Math.max(bars[i] * maxH, 1.2);
      var x = padX + i * (bw + gap);
      var y = baseY - h;
      ctx.fillStyle = grad;
      ctx.beginPath();
      var r = Math.min(2.2, bw / 2, h / 2);
      ctx.roundRect(x, y, bw, h, [r, r, 0, 0]);
      ctx.fill();
      var py = baseY - Math.max(peaks[i] * maxH, 1.2) - 2.4;
      if (peaks[i] > 0.02) {
        ctx.fillStyle = 'rgba(214, 246, 255, 0.85)';
        ctx.fillRect(x, py, bw, 1.4);
      }
    }
    var lg = ctx.createLinearGradient(padX, 0, canvasW - padX, 0);
    lg.addColorStop(0, 'rgba(120, 200, 255, 0)');
    lg.addColorStop(0.5, 'rgba(150, 224, 255, 0.38)');
    lg.addColorStop(1, 'rgba(120, 200, 255, 0)');
    ctx.fillStyle = lg;
    ctx.fillRect(padX, baseY + 0.5, canvasW - padX * 2, 1);
  }

  function tick() {
    tickId = 0;
    /* 安卓端音频在原生层，WebAudio 分析器不存在：频谱画布保持静态，不做无意义的逐帧重绘 */
    var canDraw = state.spectrumOn && !(IS_ANDROID && !analyser);
    if (state.playing) {
      idleFrames = 0;
      updateKaraoke(false);
      if (IS_ANDROID) {
        /* 移动端出声在原生引擎，没有 <audio> 的 timeupdate：由 rAF 读适配器锚点时间刷新进度条（约 10Hz） */
        var nowMs = (window.performance && performance.now) ? performance.now() : Date.now();
        if (nowMs - lastProgAt >= 100) { lastProgAt = nowMs; updateProgress(); }
      }
      if (canDraw) drawSpectrum();
      tickId = requestAnimationFrame(tick);
    } else if (canDraw) {
      var any = false;
      for (var i = 0; i < BAR_COUNT; i++) { if (bars[i] > 0.004) { any = true; break; } }
      drawSpectrum();
      if (any && idleFrames < 70) { idleFrames++; tickId = requestAnimationFrame(tick); }
    }
  }
  function startTick() {
    if (!tickId) tickId = requestAnimationFrame(tick);
  }

  /* ----------------------------- 界面开关 ----------------------------- */
  function applyMode() {
    var m = MODES[state.mode];
    els.modeText.textContent = m.label;
    els.modeIconUse.setAttribute('href', m.icon);
    els.btnMode.title = '播放模式：' + m.label + '（点击切换）';
  }

  function applySpectrum() {
    els.spectrum.classList.toggle('hidden', !state.spectrumOn);
    els.btnSpectrum.classList.toggle('active', state.spectrumOn);
    requestAnimationFrame(function () {
      resizeCanvas();
      if (state.spectrumOn) startIdleDecay();
      if (state.lyrics && state.lyrics.synced) positionLyricTrack(state.lyrics.activeIdx);
    });
  }

  function startIdleDecay() {
    if (!state.playing && state.spectrumOn) { idleFrames = 0; startTick(); }
  }

  function applyListToggle() {
    els.playlist.classList.toggle('collapsed', !state.listOpen);
    els.btnList.classList.toggle('active', state.listOpen);
    els.app.classList.toggle('list-collapsed', !state.listOpen);
    requestAnimationFrame(onResize);
  }

  function onResize() {
    resizeCanvas();
    if (state.lyrics && state.lyrics.synced) positionLyricTrack(state.lyrics.activeIdx);
  }

  function resetPlayer() {
    try { audio.pause(); } catch (err) { /* ignore */ }
    audio.removeAttribute('src');
    try { audio.load(); } catch (err) { /* ignore */ }
    state.current = -1;
    state.playing = false;
    state.lyrics = null;
    state.lyricsText = null;
    state.currentLrcPath = null;
    state.errorStreak = 0;
    renderLyricsDOM();
    updateNow(null);
    updateProgress();
    updatePlayUI();
  }

  function removeTrack(i) {
    if (i < 0 || i >= state.tracks.length) return;
    var wasCurrent = i === state.current;
    var wasPlaying = state.playing;
    state.tracks.splice(i, 1);
    if (state.selected === i) state.selected = -1;
    else if (state.selected > i) state.selected--;
    if (wasCurrent) {
      if (!state.tracks.length) {
        resetPlayer();
      } else {
        var nextIdx = Math.min(i, state.tracks.length - 1);
        state.current = -1;
        loadTrack(nextIdx, wasPlaying);
      }
    } else if (i < state.current) {
      state.current--;
    }
    renderPlaylist();
    scrollCurrentIntoView();
    savePlaylist();
  }

  function clearPlaylist() {
    if (!state.tracks.length) { toast('播放列表已经是空的', 1000); return; }
    resetPlayer();
    state.tracks = [];
    state.selected = -1;
    renderPlaylist();
    savePlaylist();
    toast('播放列表已清空', 1200);
  }

  /* ----------------------------- 事件绑定 ----------------------------- */
  function bindEvents() {
    /* 播放器事件 */
    audio.addEventListener('play', function () {
      state.playing = true;
      updatePlayUI();
      startTick();
    });
    audio.addEventListener('playing', function () {
      state.errorStreak = 0;
      state.playing = true;
      updatePlayUI();
      startTick();
    });
    audio.addEventListener('pause', function () {
      state.playing = false;
      updatePlayUI();
      updateKaraoke(true);
      startIdleDecay();
    });
    audio.addEventListener('ended', function () {
      // 息屏/后台时 ended 可能晚到：若已被 backgroundTick 兜底推进（audio.ended 已复位），忽略之
      if (!audio.ended) return;
      state.playing = false;
      updatePlayUI();
      onTrackEnded();
    });
    audio.addEventListener('loadedmetadata', function () {
      var t = currentTrack();
      if (t && isFinite(audio.duration) && audio.duration > 0) {
        t.duration = audio.duration;
        updateRowDuration(t);
      }
      updateProgress();
      updateKaraoke(true);
    });
    audio.addEventListener('durationchange', updateProgress);
    audio.addEventListener('timeupdate', function () {
      updateProgress();
      updateKaraoke(false);
    });
    audio.addEventListener('error', function () {
      var t = currentTrack();
      if (!t) return;
      if (!audio.error) return;
      t._bad = true;
      state.playing = false;
      updatePlayUI();
      var msg = ERR_MSG[audio.error.code] || '';
      toast('无法播放《' + t.title + '》' + msg, 2000);
      pendingErrorAdvance = { t: t, at: Date.now() + 350 };
      setTimeout(runPendingErrorAdvance, 350);
    });

    /* 标题栏按钮 */
    els.btnMin.addEventListener('click', function () { window.api.winMinimize(); });
    els.btnClose.addEventListener('click', function () { window.api.winClose(); });
    els.btnPin.addEventListener('click', function () {
      window.api.winToggleTop().then(function (on) {
        state.pinned = !!on;
        els.btnPin.classList.toggle('active', state.pinned);
        toast(state.pinned ? '窗口已置顶' : '已取消置顶', 900);
      }).catch(function () {});
    });

    /* 控制按钮 */
    els.btnPlay.addEventListener('click', togglePlay);
    els.btnStop.addEventListener('click', stopPlayback);
    els.btnNext.addEventListener('click', function () { nextTrack(false); });
    els.btnPrev.addEventListener('click', prevTrack);
    els.btnOpen.addEventListener('click', openFiles);
    els.plAdd.addEventListener('click', openFiles);
    els.btnMute.addEventListener('click', function () {
      state.muted = !state.muted;
      if (!state.muted && state.volume === 0) state.volume = state.lastVol || 0.8;
      applyVolume();
      toast(state.muted ? '已静音' : '音量  ' + Math.round(state.volume * 100) + '%', 800);
    });
    els.btnMode.addEventListener('click', function () {
      state.mode = (state.mode + 1) % MODES.length;
      applyMode();
      try { localStorage.setItem('jt.mode', String(state.mode)); } catch (err) { /* ignore */ }
      toast('播放模式：' + MODES[state.mode].label, 1100);
    });
    els.btnSpectrum.addEventListener('click', function () {
      state.spectrumOn = !state.spectrumOn;
      try { localStorage.setItem('jt.spectrum', state.spectrumOn ? '1' : '0'); } catch (err) { /* ignore */ }
      applySpectrum();
    });
    els.btnList.addEventListener('click', function () {
      state.listOpen = !state.listOpen;
      try { localStorage.setItem('jt.list', state.listOpen ? '1' : '0'); } catch (err) { /* ignore */ }
      applyListToggle();
    });
    els.plDel.addEventListener('click', function () {
      if (state.selected < 0) { toast('请先在列表中选择要删除的歌曲', 1100); return; }
      removeTrack(state.selected);
    });
    els.plClear.addEventListener('click', clearPlaylist);

    /* 进度条拖动 */
    els.seekBar.addEventListener('pointerdown', function (e) {
      if (e.button !== 0) return;
      if (!hasCurrent()) return;
      var dur = audio.duration;
      if (!isFinite(dur) || dur <= 0) return;
      seekDrag = true;
      els.seekBar.classList.add('dragging');
      try { els.seekBar.setPointerCapture(e.pointerId); } catch (err) { /* ignore */ }
      seekPreview(e);
      e.preventDefault();
    });
    els.seekBar.addEventListener('pointermove', function (e) { if (seekDrag) seekPreview(e); });
    els.seekBar.addEventListener('pointerup', function (e) {
      if (!seekDrag) return;
      seekDrag = false;
      els.seekBar.classList.remove('dragging');
      try { els.seekBar.releasePointerCapture(e.pointerId); } catch (err) { /* ignore */ }
      seekCommit(e);
    });
    els.seekBar.addEventListener('pointercancel', function () {
      seekDrag = false;
      els.seekBar.classList.remove('dragging');
      updateProgress();
    });

    /* 音量条拖动 */
    els.volBar.addEventListener('pointerdown', function (e) {
      if (e.button !== 0) return;
      volDrag = true;
      els.volBar.classList.add('dragging');
      try { els.volBar.setPointerCapture(e.pointerId); } catch (err) { /* ignore */ }
      volFromEvent(e);
      e.preventDefault();
    });
    els.volBar.addEventListener('pointermove', function (e) { if (volDrag) volFromEvent(e); });
    els.volBar.addEventListener('pointerup', function (e) {
      if (!volDrag) return;
      volDrag = false;
      els.volBar.classList.remove('dragging');
      try { els.volBar.releasePointerCapture(e.pointerId); } catch (err) { /* ignore */ }
    });
    els.volBar.addEventListener('pointercancel', function () { volDrag = false; els.volBar.classList.remove('dragging'); });

    /* 播放列表交互 */
    els.plRows.addEventListener('click', function (e) {
      var delBtn = e.target.closest('.row-del');
      if (delBtn) {
        e.stopPropagation();
        removeTrack(+delBtn.dataset.i);
        return;
      }
      var row = e.target.closest('.pl-row');
      if (row) {
        var ri = +row.dataset.i;
        state.selected = ri;
        updateSelection();
        if (IS_ANDROID) {
          /* 手机端单击即播放：点当前曲目恢复/暂停不了时至少能重新播放，点其他曲目直接切歌 */
          if (ri !== state.current) {
            loadTrack(ri, true);
          } else if (audio.paused) {
            if (audio.ended) audio.currentTime = 0;
            playAudio();
          }
        }
      }
    });
    els.plRows.addEventListener('dblclick', function (e) {
      if (IS_ANDROID) return;
      if (e.target.closest('.row-del')) return;
      var row = e.target.closest('.pl-row');
      if (!row) return;
      var i = +row.dataset.i;
      state.selected = i;
      updateSelection();
      if (i === state.current) {
        if (audio.paused) { if (audio.ended) audio.currentTime = 0; playAudio(); }
      } else {
        loadTrack(i, true);
      }
    });

    /* 歌词点击跳转 */
    els.lyricsTrack.addEventListener('click', function (e) {
      var row = e.target.closest('.lyric-line.clickable');
      if (!row || !state.lyrics || !state.lyrics.synced) return;
      var ln = state.lyrics.lines[+row.dataset.i];
      if (!ln) return;
      var dur = audio.duration;
      if (!hasCurrent() || !isFinite(dur) || dur <= 0) return;
      audio.currentTime = Math.min(ln.time + 0.02, Math.max(0, dur - 0.1));
      updateProgress();
      updateKaraoke(true);
    });

    /* 拖放文件 */
    var dragTimer = 0;
    function showDropMask() {
      els.dropMask.classList.add('show');
      clearTimeout(dragTimer);
      dragTimer = setTimeout(hideDropMask, 260);
    }
    function hideDropMask() {
      clearTimeout(dragTimer);
      els.dropMask.classList.remove('show');
    }
    window.addEventListener('dragover', function (e) {
      e.preventDefault();
      if (e.dataTransfer) {
        e.dataTransfer.dropEffect = 'copy';
        var types = e.dataTransfer.types;
        var hasFiles = false;
        if (types) { for (var i = 0; i < types.length; i++) { if (types[i] === 'Files') { hasFiles = true; break; } } }
        if (hasFiles) showDropMask();
      }
    });
    window.addEventListener('dragleave', function (e) {
      if (!e.relatedTarget) hideDropMask();
    });
    window.addEventListener('drop', function (e) {
      e.preventDefault();
      hideDropMask();
      var files = e.dataTransfer ? Array.from(e.dataTransfer.files || []) : [];
      var paths = [];
      for (var i = 0; i < files.length; i++) {
        var p = window.api.getPathForFile(files[i]);
        if (p) paths.push(p);
      }
      if (paths.length) addPaths(paths);
    });

    /* 快捷键 */
    window.addEventListener('keydown', function (e) {
      if (e.isComposing) return;
      var ctrl = e.ctrlKey || e.metaKey;
      if (ctrl && !e.altKey && (e.key === 'o' || e.key === 'O')) {
        e.preventDefault();
        openFiles();
        return;
      }
      if (ctrl || e.altKey) return;
      switch (e.code) {
        case 'Space':
          e.preventDefault();
          e.stopPropagation();
          if (!e.repeat) {
            var nowPlaying = togglePlay();
            if (nowPlaying === true) toast('▶ 播放', 750);
            else if (nowPlaying === false) toast('⏸ 暂停', 750);
          }
          break;
        case 'ArrowLeft':
          e.preventDefault();
          e.stopPropagation();
          seekBy(-SEEK_STEP);
          break;
        case 'ArrowRight':
          e.preventDefault();
          e.stopPropagation();
          seekBy(SEEK_STEP);
          break;
        case 'ArrowUp':
          e.preventDefault();
          e.stopPropagation();
          volumeBy(VOL_STEP);
          break;
        case 'ArrowDown':
          e.preventDefault();
          e.stopPropagation();
          volumeBy(-VOL_STEP);
          break;
        case 'Delete':
          if (state.selected >= 0) removeTrack(state.selected);
          break;
        default:
          break;
      }
    }, true);
    window.addEventListener('keyup', function (e) {
      if (e.code === 'Space' && !e.ctrlKey && !e.altKey && !e.metaKey) {
        e.preventDefault();
        e.stopPropagation();
      }
    }, true);

    /* 首次交互时恢复音频上下文 */
    var wake = function () { if (audioCtx && audioCtx.state === 'suspended') audioCtx.resume().catch(function () {}); };
    window.addEventListener('pointerdown', wake, true);
    window.addEventListener('keydown', wake, true);

    /* 外部传入文件（命令行 / 第二实例） */
    window.api.onExternalFiles(function (paths) { addPaths(paths); });

    /* MediaSession（桌面端由 Chromium 接管；安卓端由 PlaybackService 的原生 MediaSession 接管） */
    try {
      if (!IS_ANDROID && 'mediaSession' in navigator) {
        navigator.mediaSession.setActionHandler('play', function () { playAudio(); });
        navigator.mediaSession.setActionHandler('pause', function () { audio.pause(); });
        navigator.mediaSession.setActionHandler('previoustrack', prevTrack);
        navigator.mediaSession.setActionHandler('nexttrack', function () { nextTrack(false); });
        navigator.mediaSession.setActionHandler('seekto', function (d) {
          if (d && typeof d.seekTime === 'number') { audio.currentTime = d.seekTime; updateProgress(); }
        });
      }
    } catch (err) { /* ignore */ }
  }

  /* ----------------------------- 初始化 ----------------------------- */
  function loadSettings() {
    try {
      var sv = parseFloat(localStorage.getItem('jt.volume'));
      state.volume = isFinite(sv) ? clamp(sv, 0, 1) : 0.8;
      state.lastVol = state.volume || 0.8;
      var sm = parseInt(localStorage.getItem('jt.mode'), 10);
      state.mode = (sm >= 0 && sm < MODES.length) ? sm : 0;
      state.spectrumOn = localStorage.getItem('jt.spectrum') !== '0';
      state.listOpen = localStorage.getItem('jt.list') !== '0';
    } catch (err) { /* ignore */ }
  }

  function init() {
    loadSettings();
    applyVolume();
    applyMode();
    bindEvents();
    renderPlaylist();
    renderLyricsDOM();
    updatePlayUI();
    updateProgress();
    els.spectrum.classList.toggle('hidden', !state.spectrumOn);
    els.btnSpectrum.classList.toggle('active', state.spectrumOn);
    els.playlist.classList.toggle('collapsed', !state.listOpen);
    els.btnList.classList.toggle('active', state.listOpen);
    els.app.classList.toggle('list-collapsed', !state.listOpen);

    if (window.ResizeObserver) {
      var ro = new ResizeObserver(function () { onResize(); });
      ro.observe(els.lyricsView);
      ro.observe(els.spectrum);
    }
    window.addEventListener('resize', onResize);
    setTimeout(onResize, 30);

    /* 先恢复上次的播放列表，再处理命令行/第二实例传入的文件（新文件优先播放） */
    var initialP = (window.api && typeof window.api.getInitialFiles === 'function')
      ? window.api.getInitialFiles().catch(function () { return []; })
      : Promise.resolve([]);
    restorePlaylist().then(function () {
      return initialP;
    }).then(function (paths) {
      if (!paths || !paths.length) return null;
      var hadCurrent = state.current >= 0;
      return addPaths(paths).then(function (firstNew) {
        if (firstNew >= 0 && hadCurrent && state.current !== firstNew) loadTrack(firstNew, true);
      });
    }).catch(function () {});
  }

  /* 测试钩子 */
  window.__jt = {
    addPaths: addPaths,
    restorePlaylist: restorePlaylist,
    savePlaylist: savePlaylist,
    backgroundTick: backgroundTick,
    ingestLyric: ingestLyricFile,
    togglePlay: togglePlay,
    next: function () { nextTrack(false); },
    prev: prevTrack,
    stop: stopPlayback,
    openFiles: openFiles,
    seekTo: function (t) {
      if (!hasCurrent()) return;
      audio.currentTime = t;
      updateProgress();
      updateKaraoke(true);
    },
    state: function () {
      var t = currentTrack();
      return {
        tracks: state.tracks.map(function (x) {
          return { path: x.path, title: x.title, artist: x.artist, format: x.format, duration: x.duration, lrc: !!x.lrcText, bad: !!x._bad };
        }),
        current: state.current,
        currentTitle: t ? t.title : null,
        playing: state.playing,
        paused: audio.paused,
        currentTime: audio.currentTime,
        duration: audio.duration,
        volume: state.volume,
        volEffective: audio.volume,
        muted: state.muted,
        mode: MODES[state.mode].key,
        lyricActive: state.lyrics ? state.lyrics.activeIdx : -1,
        lyricSynced: !!(state.lyrics && state.lyrics.synced),
        lyricLines: state.lyrics ? state.lyrics.lines.length : 0,
        lyricSource: state.currentLrcPath,
        audioError: audio.error ? audio.error.code : null,
        readyState: audio.readyState,
        networkState: audio.networkState
      };
    }
  };

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
  else init();
})();
