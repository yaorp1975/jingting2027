/* 静听2027 — 鸿蒙适配桥（HarmonyOS NEXT ArkWeb）
 * 仅在鸿蒙原生壳（注入了 window.HarmonyApp.postMessage）中生效；桌面 Electron / Android WebView / iOS WKWebView 首行即返回。
 * 职责：
 *  1. 原生 RPC：HarmonyApp.postMessage(json) → 原生回调 window.__hmBridgeResolve(id, jsonString)
 *  2. 原生事件：原生调用 window.__hmEvent(kind, payload)（player=音频引擎事件 / media=播控中心按键 / seek / sync）
 *  3. window.api：与 Electron preload 同形的 Promise 接口（openDialog/scanPaths/lyricFor/readLyric/…）
 *  4. 底部面板「添加到播放列表」：从「文件管理」导入（DocumentViewPicker）/ 目录浏览 / 单曲添加 / 扫描当前文件夹
 *  5. 原生 AVPlayer 适配器 window.__createNativeAudio()（与 HTMLAudioElement 同形，事件协议与 android-bridge.js 一致）
 *  6. 队列快照上报（setQueue）：后台/锁屏时原生兜底自动切歌，回到前台由 sync 对齐
 */
(function () {
  'use strict';
  var H = window.HarmonyApp;
  if (!H || typeof H.postMessage !== 'function') return;

  window.__HARMONY__ = true;
  // app.js 的移动端分支用 __ANDROID__ 作为「原生壳」开关（历史命名）；鸿蒙同步置位以复用移动端布局与行为
  window.__ANDROID__ = true;
  document.documentElement.classList.add('android', 'harmony');

  /* 让 CSS env(safe-area-inset-*) 在 ArkWeb 生效（刘海/挖孔/底部手势条避让） */
  try {
    var vp = document.querySelector('meta[name="viewport"]');
    if (vp) {
      var vc = vp.getAttribute('content') || '';
      if (vc.indexOf('viewport-fit') < 0) vp.setAttribute('content', vc + ', viewport-fit=cover');
    }
  } catch (e) { /* ignore */ }

  /* ---------------- 鸿蒙专属小样式（页面 CSP 允许 inline style） ---------------- */
  (function injectStyle() {
    var st = document.createElement('style');
    st.id = 'harmony-style';
    st.textContent = [
      'html.harmony body{-webkit-user-select:none;user-select:none;}',
      'html.harmony #app{padding-top:env(safe-area-inset-top,0px);padding-right:env(safe-area-inset-right,0px);padding-bottom:env(safe-area-inset-bottom,0px);padding-left:env(safe-area-inset-left,0px);}',
      'html.harmony .as-overlay{padding-bottom:env(safe-area-inset-bottom,0px);padding-left:env(safe-area-inset-left,0px);padding-right:env(safe-area-inset-right,0px);}',
      '.as-foot{gap:8px;}',
      '.as-foot .as-btn{height:42px;font-size:13.5px;flex:1 1 0;min-width:0;padding:0 4px;white-space:nowrap;}',
      '.as-foot .as-btn.primary{flex:1.5 1 0;}',
      '.as-perm-text{font-size:12.5px;line-height:1.8;color:#a9d6f7;}'
    ].join('');
    (document.head || document.documentElement).appendChild(st);
  })();

  /* ---------------- 原生 RPC ---------------- */
  var seq = 0;
  var pending = {};
  function post(msg) {
    try { H.postMessage(JSON.stringify(msg)); } catch (e) { /* ignore */ }
  }
  function send(name, args) { post({ name: name, args: args || [] }); }
  function call(name, args) {
    return new Promise(function (resolve) {
      var id = ++seq;
      pending[id] = resolve;
      post({ id: id, name: name, args: args || [] });
    });
  }
  window.__hmBridgeResolve = function (id, payload) {
    var fn = pending[id];
    if (!fn) return;
    delete pending[id];
    var val = null;
    if (typeof payload === 'string' && payload.length) {
      try { val = JSON.parse(payload); } catch (e) { val = null; }
    }
    try { fn(val); } catch (e) { if (window.console) console.error('[harmony-bridge] resolve handler error', e); }
  };

  window.__hmEvent = function (kind, payload) {
    if (kind === 'player') {
      var ev = null;
      try { ev = JSON.parse(payload); } catch (e) { ev = null; }
      if (ev && window.__androidPlayerEvent) window.__androidPlayerEvent(ev);
    } else if (kind === 'media') {
      if (window.__androidMedia) window.__androidMedia(String(payload));
    } else if (kind === 'seek') {
      var sec = Number(payload);
      if (isFinite(sec) && window.__jt && window.__jt.seekTo) {
        try { window.__jt.seekTo(sec); } catch (e) { /* ignore */ }
      }
    } else if (kind === 'sync') {
      handleSync(payload);
    }
  };

  /* ---------------- window.api ---------------- */
  window.api = {
    openDialog: function () { return Promise.resolve({ tracks: [], lyrics: [] }); },
    scanPaths: function (paths) {
      return call('scanPaths', [paths || []]).then(function (r) {
        return (r && r.tracks) ? r : { tracks: [], lyrics: [] };
      });
    },
    lyricFor: function (p) { return call('lyricFor', [String(p)]).then(function (r) { return r || null; }); },
    readLyric: function (p) { return call('readLyric', [String(p)]).then(function (r) { return r || null; }); },
    getPathForFile: function () { return ''; },
    winMinimize: function () {},
    winClose: function () {},
    winToggleTop: function () { return Promise.resolve(false); },
    getInitialFiles: function () { return Promise.resolve([]); },
    onExternalFiles: function () {}
  };

  /* ---------------- 初始文案 ---------------- */
  function setText(id, txt) {
    var el = document.getElementById(id);
    if (el) el.textContent = txt;
  }
  window.__emptyArtist = '点击「打开」从「文件管理」导入音乐，或浏览文件夹';
  setText('nowArtist', window.__emptyArtist);
  setText('plEmpty', '列表为空 —— 点「打开」从「文件管理」导入，或在系统文件管理里找到「静听2027」文件夹放入音乐');
  setText('chipFormat', '');
  setText('chipSize', '');
  var leSubInit = document.getElementById('leSub');
  if (leSubInit) leSubInit.innerHTML = '把同名 <b>.lrc</b> 歌词放在歌曲同目录（或一起导入），即可同步显示';

  /* ---------------- 轻提示 ---------------- */
  var asToast = document.createElement('div');
  asToast.className = 'as-toast';
  document.body.appendChild(asToast);
  var asToastTimer = 0;
  function jtoast(msg, ms) {
    asToast.textContent = msg;
    asToast.classList.add('show');
    clearTimeout(asToastTimer);
    asToastTimer = setTimeout(function () { asToast.classList.remove('show'); }, ms || 1600);
  }

  /* ============================================================
     底部面板：添加到播放列表
     ============================================================ */
  var FOLDER_SVG = '<svg viewBox="0 0 24 24" width="17" height="17" fill="currentColor"><path d="M3 6.5A1.5 1.5 0 0 1 4.5 5h4.2c.4 0 .78.16 1.06.44L11.3 7h8.2A1.5 1.5 0 0 1 21 8.5v9A1.5 1.5 0 0 1 19.5 19h-15A1.5 1.5 0 0 1 3 17.5v-11z"/></svg>';
  var UP_SVG = '<svg viewBox="0 0 24 24" width="17" height="17" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 19V5M5.5 11.5 12 5l6.5 6.5"/></svg>';

  var ov = document.createElement('div');
  ov.className = 'as-overlay';
  ov.innerHTML =
    '<div class="as-panel" id="asPanel">' +
      '<div class="as-grip"></div>' +
      '<div class="as-head">' +
        '<div class="as-title">添加到播放列表</div>' +
        '<button class="as-close" id="asClose" title="关闭">✕</button>' +
      '</div>' +
      '<div class="as-path" id="asPath"></div>' +
      '<div class="as-chips" id="asChips"></div>' +
      '<div class="as-list" id="asList"></div>' +
      '<div class="as-foot">' +
        '<button class="as-btn" id="asImport">从文件导入</button>' +
        '<button class="as-btn" id="asClose2">取消</button>' +
        '<button class="as-btn primary" id="asScan">扫描此文件夹</button>' +
      '</div>' +
      '<div class="as-perm">' +
        '<div class="as-perm-icon">🔒</div>' +
        '<div class="as-perm-title">无法读取音乐文件夹</div>' +
        '<div class="as-perm-text">请重新打开应用，或在系统「设置 › 静听2027」中检查文件访问后重试。</div>' +
        '<div class="as-perm-btns">' +
          '<button class="as-btn" id="asPermCheck">重新检测</button>' +
        '</div>' +
      '</div>' +
    '</div>';
  document.body.appendChild(ov);

  var panel = ov.querySelector('#asPanel');
  var elPath = ov.querySelector('#asPath');
  var elChips = ov.querySelector('#asChips');
  var elList = ov.querySelector('#asList');
  var elScan = ov.querySelector('#asScan');
  var elImport = ov.querySelector('#asImport');
  var elClose = ov.querySelector('#asClose');
  var elClose2 = ov.querySelector('#asClose2');
  var elPermCheck = ov.querySelector('#asPermCheck');

  var info = { hasPermission: true, roots: [], quick: [] };
  var curPath = '';
  var lastDir = '';
  var busy = false;
  var opening = false;
  var navSeq = 0;

  function displayPath(p) {
    var root = (info.roots && info.roots[0] && info.roots[0].path) || '';
    if (root && p && p.indexOf(root) === 0) {
      var rest = p.slice(root.length).replace(/^\/+/, '');
      return '静听2027' + (rest ? ' › ' + rest.split('/').join(' › ') : '');
    }
    return p || '';
  }

  function refreshInfo() {
    return call('getInfo', []).then(function (fresh) {
      if (fresh && typeof fresh === 'object') info = fresh;
      if (!info.roots) info.roots = [];
      if (!info.quick) info.quick = [];
      if (typeof info.hasPermission !== 'boolean') info.hasPermission = true;
      return info;
    });
  }

  function applyInfoUI() {
    if (info.hasPermission) {
      panel.classList.remove('noperm');
      return true;
    }
    panel.classList.add('noperm');
    return false;
  }

  function renderChips() {
    elChips.innerHTML = '';
    var chips = [];
    (info.roots || []).forEach(function (r) { chips.push({ name: r.name, path: r.path }); });
    (info.quick || []).forEach(function (q) {
      if (!chips.some(function (c) { return c.path === q.path; })) chips.push({ name: q.name, path: q.path });
    });
    chips.forEach(function (c) {
      var b = document.createElement('button');
      b.className = 'as-chip' + (c.path === curPath ? ' on' : '');
      b.textContent = c.name;
      b.addEventListener('click', function () { navigate(c.path); });
      elChips.appendChild(b);
    });
  }

  function makeRow(iconHtml, iconCls, name, sub, extraCls, onClick) {
    var el = document.createElement('div');
    el.className = 'as-row' + (extraCls ? ' ' + extraCls : '');
    var ic = document.createElement('span');
    ic.className = 'as-ic ' + iconCls;
    ic.innerHTML = iconHtml;
    var nm = document.createElement('span');
    nm.className = 'as-name';
    nm.textContent = name;
    el.appendChild(ic);
    el.appendChild(nm);
    if (sub) {
      var sb = document.createElement('span');
      sb.className = 'as-sub';
      sb.textContent = sub;
      el.appendChild(sb);
    }
    if (onClick) el.addEventListener('click', onClick);
    return el;
  }

  function navigate(path) {
    var seq = ++navSeq;
    elPath.textContent = '正在读取…';
    call('listDir', [path || '']).then(function (res) {
      if (seq !== navSeq) return;
      res = res || { error: 'exception' };
      if (res.error) {
        if (res.error === 'no_storage') jtoast('没有可用的音乐文件夹', 2000);
        else if (path) { jtoast('无法打开该文件夹'); navigate(''); }
        else jtoast('无法读取音乐文件夹', 2000);
        return;
      }
      curPath = res.path;
      lastDir = curPath;
      elPath.textContent = displayPath(curPath);
      renderChips();
      elList.innerHTML = '';
      if (res.parent) {
        elList.appendChild(makeRow(UP_SVG, 'dir up-ic', '上级目录', '', 'up', function () { navigate(res.parent); }));
      }
      var entries = res.entries || [];
      if (!entries.length) {
        var empty = document.createElement('div');
        empty.className = 'as-empty';
        empty.textContent = '这个文件夹里没有子文件夹或音乐文件。点「从文件导入」可从「文件管理」选择歌曲和 .lrc 歌词。';
        elList.appendChild(empty);
      }
      entries.forEach(function (en) {
        if (en.type === 'dir') {
          elList.appendChild(makeRow(FOLDER_SVG, 'dir', en.name, '', '', function () { navigate(en.path); }));
        } else if (en.type === 'audio') {
          elList.appendChild(makeRow(en.format || '♪', 'audio', en.name, '', '', function () { addSingle(en); }));
        }
      });
      elList.scrollTop = 0;
    }).catch(function () {
      if (seq !== navSeq) return;
      elPath.textContent = displayPath(curPath || path);
      jtoast('无法读取音乐文件夹', 2000);
    });
  }

  function trackCount() {
    try { return window.__jt.state().tracks.length; } catch (e) { return 0; }
  }

  function addSingle(en) {
    if (busy) return;
    busy = true;
    var before = trackCount();
    Promise.resolve(window.__jt.addPaths([en.path])).then(function () {
      busy = false;
      jtoast(trackCount() > before ? '已添加：' + en.name : '已在列表中：' + en.name);
    }).catch(function () {
      busy = false;
      jtoast('添加失败');
    });
  }

  function scanCurrent() {
    if (busy || !curPath) return;
    if (!applyInfoUI()) return;
    busy = true;
    var scanPath = curPath;
    elPath.textContent = '正在扫描 ' + displayPath(scanPath) + ' …';
    elScan.disabled = true;
    elScan.textContent = '扫描中…';
    var before = trackCount();
    Promise.resolve(window.__jt.addPaths([scanPath])).then(function () {
      busy = false;
      elScan.disabled = false;
      elScan.textContent = '扫描此文件夹';
      elPath.textContent = displayPath(scanPath);
      var added = trackCount() - before;
      closeSheet();
      if (added > 0) jtoast('已添加 ' + added + ' 首歌曲', 1800);
      else jtoast('未新增歌曲（文件夹为空或已在列表中）', 2000);
    }).catch(function () {
      busy = false;
      elScan.disabled = false;
      elScan.textContent = '扫描此文件夹';
      elPath.textContent = displayPath(scanPath);
      jtoast('扫描失败');
    });
  }

  function importFiles() {
    if (busy) return;
    busy = true;
    elImport.disabled = true;
    var label = elImport.textContent;
    elImport.textContent = '导入中…';
    call('openImport', []).then(function (res) {
      busy = false;
      elImport.disabled = false;
      elImport.textContent = label;
      res = res || {};
      var n = (res.imported || []).length;
      if (n > 0) {
        jtoast('已从「文件管理」导入 ' + n + ' 个文件', 1800);
        refreshInfo().then(function () {
          if (!ov.classList.contains('show')) return;
          lastDir = '';
          renderChips();
          /* 原生把文件复制到 静听2027 根目录，这里回到根目录让新导入的文件立即可见 */
          navigate((info.roots && info.roots[0] && info.roots[0].path) || '');
        }).catch(function () { /* ignore */ });
      } else if (res.cancelled) {
        /* 用户取消：不提示 */
      } else if (res.rejected) {
        jtoast('已忽略 ' + res.rejected + ' 个不支持的文件（仅音频与 .lrc）', 2200);
      } else {
        jtoast('没有导入任何文件', 1600);
      }
    }).catch(function () {
      busy = false;
      elImport.disabled = false;
      elImport.textContent = label;
      jtoast('导入失败');
    });
  }

  function pickStartDir() {
    if (lastDir) return lastDir;
    if (info.quick && info.quick.length) return info.quick[0].path;
    if (info.roots && info.roots.length) return info.roots[0].path;
    return '';
  }

  function openSheet() {
    if (opening) return;
    opening = true;
    ov.classList.add('show');
    send('setSheetOpen', [true]);
    refreshInfo().then(function () {
      opening = false;
      if (!ov.classList.contains('show')) return;
      if (!applyInfoUI()) return;
      renderChips();
      navigate(pickStartDir());
    }).catch(function () {
      opening = false;
      if (!ov.classList.contains('show')) return;
      applyInfoUI();
      renderChips();
      navigate(pickStartDir());
    });
  }

  function closeSheet() {
    navSeq++;
    ov.classList.remove('show');
    send('setSheetOpen', [false]);
  }

  elClose.addEventListener('click', closeSheet);
  elClose2.addEventListener('click', closeSheet);
  elScan.addEventListener('click', scanCurrent);
  elImport.addEventListener('click', importFiles);
  elPermCheck.addEventListener('click', function () {
    refreshInfo().then(function () {
      if (applyInfoUI()) { renderChips(); navigate(pickStartDir()); }
    }).catch(function () { /* ignore */ });
  });
  ov.addEventListener('click', function (e) { if (e.target === ov) closeSheet(); });

  /* ============================================================
     后台播放桥接：状态上报 + 媒体按键
     ============================================================ */
  var lastPosted = '';
  function notifyPlayback() {
    var jt = window.__jt;
    if (!jt) return;
    var s;
    try { s = jt.state(); } catch (e) { return; }
    var t = (s.current >= 0 && s.tracks[s.current]) ? s.tracks[s.current] : null;
    var title = t ? t.title : '';
    var artist = t ? (t.artist || '') : '';
    var key = (s.playing ? '1' : '0') + '|' + title + '|' + artist;
    if (key !== lastPosted) {
      lastPosted = key;
      send('setPlaybackState', [!!s.playing, title, artist]);
    }
    pushQueue(true);
  }
  window.__notifyPlayback = notifyPlayback;

  window.__androidTick = function () {
    try { if (window.__jt && window.__jt.backgroundTick) window.__jt.backgroundTick(); } catch (e) { /* ignore */ }
  };

  /* 锁屏 / 播控中心 / 耳机 的媒体按键（原生 AVSession → 这里 → app.js 控制） */
  window.__androidMedia = function (cmd) {
    var jt = window.__jt;
    if (!jt) return;
    var s;
    try { s = jt.state(); } catch (e) { return; }
    if (cmd === 'next') jt.next();
    else if (cmd === 'prev') jt.prev();
    else if (cmd === 'stop') jt.stop();
    else if (cmd === 'play') { if (s.paused) jt.togglePlay(); }
    else if (cmd === 'pause') { if (!s.paused) jt.togglePlay(); }
    else if (cmd === 'toggle') jt.togglePlay();
  };

  /* ============================================================
     队列快照：让原生在锁屏/后台 JS 被挂起时也能自动切下一首
     ============================================================ */
  var lastQueueKey = '';
  function pushQueue(force) {
    var jt = window.__jt;
    if (!jt) return;
    var s;
    try { s = jt.state(); } catch (e) { return; }
    if (!s || !s.tracks) return;
    var tracks = s.tracks.map(function (x) {
      return { path: x.path || '', title: x.title || '', artist: x.artist || '' };
    });
    var key = String(s.current) + '|' + String(s.mode) + '|' + tracks.map(function (t) { return t.path; }).join('\n');
    if (!force && key === lastQueueKey) return;
    lastQueueKey = key;
    send('setQueue', [tracks, s.current, s.mode]);
  }

  function handleSync(payload) {
    var info = null;
    try { info = JSON.parse(payload); } catch (e) { info = null; }
    var jt = window.__jt;
    var idx = (info && typeof info.index === 'number') ? info.index : -1;
    var playing = !!(info && info.playing);
    if (jt && idx >= 0) {
      var s = null;
      try { s = jt.state(); } catch (e) { s = null; }
      if (s) {
        if (s.current !== idx) {
          var row = document.querySelector('.pl-row[data-i="' + idx + '"]');
          if (row) { try { row.click(); } catch (e) { /* ignore */ } }
        } else if (!s.playing && playing) {
          try { jt.togglePlay(); } catch (e) { /* ignore */ }
        }
      }
    }
    send('syncAck', [idx]);
  }

  setInterval(function () { pushQueue(false); }, 400);

  /* ============================================================
     原生音频引擎适配器（AVPlayer，见 harmony/Jingting2027/entry/src/main/ets/player/AudioEngine.ets）
     - 对外暴露与 HTMLAudioElement 同形的最小接口，app.js 的播放逻辑无需改动
     - 原生事件由 window.__hmEvent('player', json) → __androidPlayerEvent(ev) 送入
     ============================================================ */
  function npLoad(path) { send('npLoad', [path]); }
  function npPlay() { send('npPlay', []); }
  function npPause() { send('npPause', []); }
  function npSeek(ms) { send('npSeek', [Math.round(ms)]); }
  function npSetVolume(v) { send('npSetVolume', [v]); }
  function npUnload() { send('npUnload', []); }

  var nowMs = (window.performance && performance.now)
    ? function () { return performance.now(); }
    : function () { return Date.now(); };
  var EMPTY_BUFFERED = { length: 0, start: function () { return 0; }, end: function () { return 0; } };

  function pathFromSrc(url) {
    if (!url) return '';
    var i = url.indexOf('p=');
    if (i < 0) return '';
    var q = url.slice(i + 2);
    var amp = q.indexOf('&');
    if (amp >= 0) q = q.slice(0, amp);
    try { return decodeURIComponent(q.replace(/\+/g, ' ')); } catch (e) { return ''; }
  }

  var activeAudio = null;

  function createNativeAudio() {
    var handlers = {};
    var a = {
      kind: 'native',
      _src: '', _path: '', _prepared: false, _paused: true, _ended: false, _running: false,
      _duration: NaN, _anchorPos: 0, _anchorAt: 0, _volume: 1, _readyState: 0, _error: null,
      _buffered: EMPTY_BUFFERED
    };

    function fire(type, extra) {
      var list = handlers[type];
      if (!list || !list.length) return;
      var ev = { type: type, target: a };
      if (extra) for (var k in extra) { if (!(k in ev)) ev[k] = extra[k]; }
      list = list.slice();
      for (var i = 0; i < list.length; i++) {
        try { list[i].call(a, ev); } catch (e) { if (window.console) console.error('[native-audio] ' + type + ' handler error', e); }
      }
    }
    function clamp01(v) { v = +v; if (!isFinite(v) || v < 0) return 0; return v > 1 ? 1 : v; }
    function position() {
      if (!a._prepared) return 0;
      var p = a._anchorPos;
      if (a._running) p += (nowMs() - a._anchorAt) / 1000;
      if (isFinite(a._duration) && a._duration > 0 && p > a._duration) p = a._duration;
      return p < 0 ? 0 : p;
    }
    function anchor(sec, running) {
      a._anchorPos = Math.max(0, +sec || 0);
      a._anchorAt = nowMs();
      a._running = !!running;
    }
    function setVolume(v) {
      a._volume = clamp01(v);
      if (a._path) npSetVolume(a._volume);
    }
    function doSeek(v) {
      v = +v;
      if (!isFinite(v) || v < 0) v = 0;
      if (a._prepared && isFinite(a._duration) && a._duration > 0 && v > a._duration) v = a._duration;
      if (a._ended && (!isFinite(a._duration) || v < a._duration)) a._ended = false;
      anchor(v, a._running);
      if (a._path) npSeek(v * 1000);
    }

    Object.defineProperty(a, 'src', {
      get: function () { return a._src; },
      set: function (v) { a._src = v == null ? '' : String(v); }
    });
    Object.defineProperty(a, 'paused', { get: function () { return a._paused; } });
    Object.defineProperty(a, 'ended', { get: function () { return a._ended; } });
    Object.defineProperty(a, 'duration', { get: function () { return a._duration; } });
    Object.defineProperty(a, 'currentTime', {
      get: function () { return position(); },
      set: function (v) { doSeek(v); }
    });
    Object.defineProperty(a, 'volume', {
      get: function () { return a._volume; },
      set: function (v) { setVolume(v); }
    });
    Object.defineProperty(a, 'buffered', { get: function () { return a._buffered; } });
    Object.defineProperty(a, 'error', { get: function () { return a._error; } });
    Object.defineProperty(a, 'readyState', { get: function () { return a._readyState; } });
    Object.defineProperty(a, 'networkState', { get: function () { return 1; } });

    a.addEventListener = function (type, fn) {
      if (typeof fn !== 'function') return;
      var list = handlers[type] || (handlers[type] = []);
      if (list.indexOf(fn) < 0) list.push(fn);
    };
    a.removeEventListener = function (type, fn) {
      var list = handlers[type];
      if (!list) return;
      var i = list.indexOf(fn);
      if (i >= 0) list.splice(i, 1);
    };
    a.removeAttribute = function (name) { if (name === 'src') a._src = ''; };

    a.load = function () {
      var hadPath = !!a._path;
      a._error = null;
      a._prepared = false; a._duration = NaN; a._ended = false; a._paused = true;
      a._running = false; a._anchorPos = 0; a._anchorAt = nowMs();
      a._readyState = 0; a._buffered = EMPTY_BUFFERED;
      var path = pathFromSrc(a._src);
      a._path = path;
      if (path) {
        npLoad(path);
        npSetVolume(a._volume);
      } else if (hadPath) {
        npUnload();
      }
    };

    a.play = function () {
      if (!a._src) {
        var err = new Error('没有可播放的音源');
        err.name = 'NotSupportedError';
        return Promise.reject(err);
      }
      a._error = null;
      var wasPaused = a._paused;
      a._paused = false;
      if (a._ended) { a._ended = false; anchor(0, true); }
      else if (a._prepared && !a._running) anchor(position(), true);
      if (wasPaused) fire('play');
      if (a._path) npPlay();
      return Promise.resolve();
    };

    a.pause = function () {
      if (a._path) npPause();
      if (a._paused) { anchor(position(), false); return; }
      anchor(position(), false);
      a._paused = true;
      fire('pause');
    };

    a._fire = fire;
    a._anchor = anchor;
    a._pos = position;
    activeAudio = a;
    return a;
  }

  window.__createNativeAudio = createNativeAudio;

  /* 原生引擎事件（AVPlayer 状态机 → 事件协议与 Android AudioEngine 一致） */
  function onPlayerEvent(ev) {
    var a = activeAudio;
    if (!a || !ev || !ev.ev) return;
    switch (ev.ev) {
      case 'prepared': {
        a._prepared = true;
        a._readyState = 4;
        a._duration = ev.dur > 0 ? ev.dur / 1000 : NaN;
        a._ended = false;
        a._buffered = isFinite(a._duration)
          ? { length: 1, start: function () { return 0; }, end: function () { return a._duration; } }
          : EMPTY_BUFFERED;
        a._anchor((ev.pos || 0) / 1000, false);
        a._fire('loadedmetadata');
        a._fire('durationchange');
        break;
      }
      case 'playing': {
        var wasPaused = a._paused;
        a._paused = false;
        a._ended = false;
        a._readyState = 4;
        a._anchor((ev.pos || 0) / 1000, true);
        if (wasPaused) a._fire('play');
        a._fire('playing');
        break;
      }
      case 'paused': {
        a._anchor((ev.pos || 0) / 1000, false);
        a._running = false;
        if (!a._paused) {
          a._paused = true;
          a._fire('pause');
        }
        break;
      }
      case 'ended': {
        a._ended = true;
        a._paused = true;
        a._anchor(isFinite(a._duration) ? a._duration : (ev.pos || 0) / 1000, false);
        a._fire('ended');
        break;
      }
      case 'pos':
      case 'tick': {
        if (ev.dur > 0 && !isFinite(a._duration)) a._duration = ev.dur / 1000;
        if (a._prepared && !a._ended) {
          var wasRunning = a._running;
          a._anchor((ev.pos || 0) / 1000, wasRunning);
          a._fire('timeupdate');
        }
        break;
      }
      case 'error': {
        a._error = { code: ev.code || 3 };
        a._paused = true;
        a._running = false;
        a._readyState = 0;
        a._ended = false;
        a._fire('error');
        break;
      }
      default:
        break;
    }
  }
  window.__androidPlayerEvent = onPlayerEvent;

  /* 供 app.js / 原生调用 */
  window.__androidPicker = openSheet;
  window.__nativePicker = openSheet;
  window.__androidOnResume = function () {
    /* 启动时若列表为空（存档未恢复），回前台再试一次；与安卓桥接保持同一收口语义 */
    try {
      if (window.__jt && window.__jt.state().tracks.length === 0 && window.__jt.restorePlaylist) window.__jt.restorePlaylist();
    } catch (e) { /* ignore */ }
  };

  /* 首次启动提示：说明两种把音乐放进来的方式 */
  try {
    if (!localStorage.getItem('jt.harmonyTip')) {
      localStorage.setItem('jt.harmonyTip', '1');
      setTimeout(function () {
        jtoast('点「打开」可从「文件管理」把歌曲导入「静听2027」，或浏览文件夹', 3800);
      }, 700);
    }
  } catch (e) { /* ignore */ }
})();
