/* 静听2027 — Android PAD（平板）适配桥
 * 与手机版 android-bridge.js 同协议（window.AndroidApp），面向旧平板 / 大屏优化：
 *  1. 标记 html.pad 与低性能设备 html.lowend（旧平板的低内存 / 少核判断）
 *  2. 首次启动默认关闭频谱、展开播放列表（横屏双栏常驻列表，降低 GPU 负担）
 *  3. 限制频谱画布 DPR，避免高分屏平板上的大画布重绘
 *  其余（window.api 包装、文件夹面板、原生 MediaPlayer 适配、后台播放桥接）与手机版完全一致。
 */
(function () {
  'use strict';
  if (typeof window.AndroidApp === 'undefined' || !window.AndroidApp) {
    /* 原生桥未注入（极旧 WebView / ROM 限制）：仍按平板样式渲染，点「打开」时明确提示而不是毫无反应 */
    window.__ANDROID__ = true;
    window.__PAD__ = true;
    document.documentElement.classList.add('android', 'pad');
    var bridgeMsgShown = false;
    function showBridgeError() {
      if (!bridgeMsgShown) {
        bridgeMsgShown = true;
        try {
          var d = document.createElement('div');
          d.textContent = '未连接到系统播放组件（AndroidApp），请更新系统 WebView 后重启应用';
          d.style.cssText = 'position:fixed;left:50%;top:16%;transform:translateX(-50%);z-index:9999;max-width:86vw;padding:12px 18px;background:rgba(8,30,58,.96);color:#ffe08a;font-size:14px;border-radius:12px;border:1px solid rgba(255,215,106,.5);text-align:center;line-height:1.6';
          document.body.appendChild(d);
          setTimeout(function () { try { document.body.removeChild(d); } catch (e) {} bridgeMsgShown = false; }, 4500);
        } catch (e) { /* ignore */ }
        if (window.console) console.error('[jingting] window.AndroidApp missing — native bridge not injected');
      }
      return Promise.resolve({ tracks: [], lyrics: [] });
    }
    window.api = {
      openDialog: showBridgeError,
      scanPaths: function () { return Promise.resolve({ tracks: [], lyrics: [] }); },
      lyricFor: function () { return Promise.resolve(null); },
      readLyric: function () { return Promise.resolve(null); },
      getPathForFile: function () { return ''; },
      winMinimize: function () {},
      winClose: function () {},
      winToggleTop: function () { return Promise.resolve(false); },
      getInitialFiles: function () { return Promise.resolve([]); },
      onExternalFiles: function () {}
    };
    return;
  }

  var A = window.AndroidApp;
  window.__ANDROID__ = true;
  document.documentElement.classList.add('android');

  /* __OLD_WEBVIEW_COMPAT_BEGIN__ */
  /* 旧 WebView 兼容补丁（"Android 14 / 内核 3.10.49" 这类老平板，WebView 常停留在 Chrome 5x-8x）：
   *  1. 无 PointerEvent（Chrome < 55）→ 把 pointerdown/move/up/cancel 平移为 mouse/touch 事件，
   *     进度条 / 音量条在旧 WebView 上也能拖动
   *  2. 无 flex gap（Chrome < 84）→ 检测后在 html 上加 nogap，由 CSS 用 margin 兜底间距
   *  3. CSS 的 inset 简写（Chrome < 87）与 min()/clamp()（Chrome < 79）已在样式中替换为四向属性与 vw+max-* */
  (function installPointerShim() {
    if (window.PointerEvent) return;
    var origAdd = EventTarget.prototype.addEventListener;
    var active = null;

    function pointOf(src, touch) {
      if (touch) return { x: touch.clientX, y: touch.clientY, px: touch.pageX, py: touch.pageY, sx: touch.screenX, sy: touch.screenY };
      return { x: src.clientX || 0, y: src.clientY || 0, px: src.pageX || 0, py: src.pageY || 0, sx: src.screenX || 0, sy: src.screenY || 0 };
    }
    function synth(type, el, src, touch, id) {
      var p = pointOf(src, touch);
      return {
        type: type, target: el, currentTarget: el, srcElement: el,
        pointerId: id || 1, pointerType: touch ? 'touch' : 'mouse', isPrimary: true,
        button: 0, buttons: (type === 'pointerup' || type === 'pointercancel') ? 0 : 1,
        clientX: p.x, clientY: p.y, pageX: p.px, pageY: p.py, screenX: p.sx, screenY: p.sy,
        preventDefault: function () { try { if (src && src.preventDefault) src.preventDefault(); } catch (e) {} },
        stopPropagation: function () { try { if (src && src.stopPropagation) src.stopPropagation(); } catch (e) {} },
        originalEvent: src
      };
    }
    function fire(el, type, src, touch, id) {
      var list = el.__ptr && el.__ptr[type];
      if (!list || !list.length) return;
      var ev = synth(type, el, src, touch, id);
      list = list.slice();
      for (var i = 0; i < list.length; i++) {
        try { list[i].call(el, ev); } catch (e) { if (window.console) console.error('[ptr-shim] ' + type, e); }
      }
    }
    function bind(el) {
      if (el.__ptr) return;
      el.__ptr = { pointerdown: [], pointermove: [], pointerup: [], pointercancel: [] };
      origAdd.call(el, 'mousedown', function (e) {
        if (e.button !== 0) return;
        active = { el: el, isTouch: false, id: 1 };
        fire(el, 'pointerdown', e, null, 1);
      }, false);
      var onTouchStart = function (e) {
        if (!e.changedTouches || !e.changedTouches.length) return;
        var t = e.changedTouches[0];
        active = { el: el, isTouch: true, id: t.identifier };
        fire(el, 'pointerdown', e, t, t.identifier);
      };
      try { origAdd.call(el, 'touchstart', onTouchStart, { passive: false }); }
      catch (err) { origAdd.call(el, 'touchstart', onTouchStart, false); }
    }
    function matchTouch(list, id) {
      if (!list) return null;
      for (var i = 0; i < list.length; i++) if (list[i].identifier === id) return list[i];
      return null;
    }
    origAdd.call(window, 'mousemove', function (e) {
      if (!active || active.isTouch) return;
      fire(active.el, 'pointermove', e, null, 1);
    }, false);
    origAdd.call(window, 'mouseup', function (e) {
      if (!active || active.isTouch) return;
      var a = active; active = null;
      fire(a.el, 'pointerup', e, null, 1);
    }, false);
    function onTouchMove(e) {
      if (!active || !active.isTouch) return;
      var t = matchTouch(e.touches, active.id) || matchTouch(e.changedTouches, active.id);
      if (t) fire(active.el, 'pointermove', e, t, active.id);
    }
    function onTouchEnd(e) {
      if (!active || !active.isTouch) return;
      var t = matchTouch(e.changedTouches, active.id);
      if (!t) return;
      var a = active; active = null;
      fire(a.el, 'pointerup', e, t, a.id);
    }
    function onTouchCancel(e) {
      if (!active || !active.isTouch) return;
      var a = active; active = null;
      var t = matchTouch(e.changedTouches, a.id) || { clientX: 0, clientY: 0, pageX: 0, pageY: 0, screenX: 0, screenY: 0 };
      fire(a.el, 'pointercancel', e, t, a.id);
    }
    try {
      origAdd.call(window, 'touchmove', onTouchMove, { passive: false });
      origAdd.call(window, 'touchend', onTouchEnd, { passive: false });
      origAdd.call(window, 'touchcancel', onTouchCancel, { passive: false });
    } catch (er) {
      origAdd.call(window, 'touchmove', onTouchMove, false);
      origAdd.call(window, 'touchend', onTouchEnd, false);
      origAdd.call(window, 'touchcancel', onTouchCancel, false);
    }

    EventTarget.prototype.addEventListener = function (type, fn, opts) {
      if (typeof fn === 'function' && typeof type === 'string' && type.indexOf('pointer') === 0) {
        var t = type === 'pointerdown' || type === 'pointermove' || type === 'pointerup' || type === 'pointercancel';
        if (t && this && this.nodeType === 1) {
          bind(this);
          var list = this.__ptr[type];
          if (list.indexOf(fn) < 0) list.push(fn);
          return;
        }
      }
      return origAdd.call(this, type, fn, opts);
    };
  })();

  (function detectFlexGap() {
    try {
      var box = document.createElement('div');
      box.style.cssText = 'position:absolute;left:-9999px;top:0;display:flex;visibility:hidden';
      var a = document.createElement('i');
      var b = document.createElement('i');
      a.style.cssText = 'width:10px;height:1px;flex:none';
      b.style.cssText = 'width:10px;height:1px;flex:none';
      box.appendChild(a);
      box.appendChild(b);
      box.style.columnGap = '10px';
      box.style.gap = '10px';
      if (!document.body) return;
      document.body.appendChild(box);
      var dist = b.getBoundingClientRect().left - a.getBoundingClientRect().left;
      document.body.removeChild(box);
      if (dist < 19) {
        document.documentElement.classList.add('nogap');
        window.__NO_FLEX_GAP__ = true;
      }
    } catch (e) { /* ignore */ }
  })();
  /* __OLD_WEBVIEW_COMPAT_END__ */

  /* ----------------------------- PAD 平板初始化 ----------------------------- */
  window.__PAD__ = true;
  var docEl = document.documentElement;
  docEl.classList.add('pad');
  var lowEnd = false;
  try {
    var mem = navigator.deviceMemory || 0;
    var cores = navigator.hardwareConcurrency || 0;
    lowEnd = (mem > 0 && mem <= 2) || (cores > 0 && cores <= 4) || (!mem && !cores);
  } catch (e) { lowEnd = true; }
  if (lowEnd) docEl.classList.add('lowend');
  window.__PAD_LOWEND__ = lowEnd;
  try {
    /* 频谱画布按 1.25 倍封顶，老款 GPU 绘制大画布时不再卡顿（默认关闭，仍可手动打开） */
    var realDpr = window.devicePixelRatio || 1;
    if (realDpr > 1.25) {
      Object.defineProperty(window, 'devicePixelRatio', { configurable: true, get: function () { return 1.25; } });
    }
  } catch (e) { /* ignore */ }
  try {
    if (localStorage.getItem('jt.spectrum') === null) localStorage.setItem('jt.spectrum', '0');
    if (localStorage.getItem('jt.list') === null) localStorage.setItem('jt.list', '1');
  } catch (e) { /* ignore */ }
  function syncPadOrientation() {
    try {
      var w = window.innerWidth || 0, h = window.innerHeight || 0;
      var land = w >= 720 && w > h;
      docEl.classList.toggle('pad-landscape', land);
      docEl.classList.toggle('pad-portrait', !land);
    } catch (e) { /* ignore */ }
  }
  syncPadOrientation();
  window.addEventListener('resize', syncPadOrientation);
  window.addEventListener('orientationchange', function () { setTimeout(syncPadOrientation, 80); });
  window.__padInfo = function () {
    return {
      pad: true, lowEnd: lowEnd, landscape: docEl.classList.contains('pad-landscape'),
      width: window.innerWidth, height: window.innerHeight, dpr: realDpr
    };
  };

  function parse(s, fb) {
    if (typeof s !== 'string') return fb;
    try { return JSON.parse(s); } catch (e) { return fb; }
  }
  function callJson(fn, arg, fb) {
    try { return parse(A[fn](arg), fb); } catch (e) { return fb; }
  }

  /* ----------------------------- window.api ----------------------------- */
  window.api = {
    openDialog: function () { return Promise.resolve({ tracks: [], lyrics: [] }); },
    scanPaths: function (paths) {
      var json = '[]';
      try { json = JSON.stringify(paths || []); } catch (e) { /* ignore */ }
      return Promise.resolve(parse(A.scanPaths(json), { tracks: [], lyrics: [] }));
    },
    lyricFor: function (p) { return Promise.resolve(callJson('lyricFor', String(p), null)); },
    readLyric: function (p) { return Promise.resolve(callJson('readLyric', String(p), null)); },
    getPathForFile: function () { return ''; },
    winMinimize: function () {},
    winClose: function () {},
    winToggleTop: function () { return Promise.resolve(false); },
    getInitialFiles: function () { return Promise.resolve([]); },
    onExternalFiles: function () {}
  };

  /* ----------------------------- 初始文案（去掉“拖入窗口”） ----------------------------- */
  function setText(id, txt) {
    var el = document.getElementById(id);
    if (el) el.textContent = txt;
  }
  setText('nowArtist', '点击「打开」选择音乐或文件夹');
  setText('plEmpty', '列表空空如也 —— 点击「打开」或「＋ 添加」选择音乐文件夹');
  setText('chipFormat', '');
  setText('chipSize', '');
  var leSubInit = document.getElementById('leSub');
  if (leSubInit) leSubInit.innerHTML = '把同名 <b>.lrc</b> 歌词放在歌曲同目录，即可同步显示';

  /* ----------------------------- 轻提示 ----------------------------- */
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

  /* ----------------------------- 文件夹选择面板 ----------------------------- */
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
        '<button class="as-btn" id="asClose2">取消</button>' +
        '<button class="as-btn primary" id="asScan">扫描此文件夹</button>' +
      '</div>' +
      '<div class="as-perm">' +
        '<div class="as-perm-icon">🔒</div>' +
        '<div class="as-perm-title">需要「所有文件访问权限」</div>' +
        '<div class="as-perm-text">静听2027 需要读取本机音乐与同名 .lrc 歌词文件，才能扫描文件夹并自动匹配歌词。<br>所有文件只在本机读取，不会上传。</div>' +
        '<div class="as-perm-btns">' +
          '<button class="as-btn" id="asPermCheck">重新检测</button>' +
          '<button class="as-btn primary" id="asPermGo">去开启权限</button>' +
        '</div>' +
      '</div>' +
    '</div>';
  document.body.appendChild(ov);

  var panel = ov.querySelector('#asPanel');
  var elPath = ov.querySelector('#asPath');
  var elChips = ov.querySelector('#asChips');
  var elList = ov.querySelector('#asList');
  var elScan = ov.querySelector('#asScan');

  var info = null;
  var curPath = '';
  var lastDir = '';
  var busy = false;

  function getInfo() {
    var fresh = null;
    try { fresh = parse(A.getInfo(), null); } catch (e) { fresh = null; }
    if (fresh) info = fresh;
    if (!info) info = { hasPermission: false, roots: [], quick: [] };
    return info;
  }

  function ensurePermissionUI() {
    getInfo();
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
    if (busy) return;
    var res = callJson('listDir', path || '', { error: 'exception' });
    if (res.error) {
      if (res.error === 'no_storage') jtoast('没有可用的存储空间', 2000);
      else if (path) { jtoast('无法打开该文件夹'); navigate(''); }
      else jtoast('无法读取存储目录', 2000);
      return;
    }
    curPath = res.path;
    lastDir = curPath;
    elPath.textContent = curPath;
    renderChips();
    elList.innerHTML = '';
    if (res.parent) {
      elList.appendChild(makeRow(UP_SVG, 'dir up-ic', '上级目录', '', 'up', function () { navigate(res.parent); }));
    }
    var entries = res.entries || [];
    if (!entries.length) {
      var empty = document.createElement('div');
      empty.className = 'as-empty';
      empty.textContent = '这个文件夹里没有子文件夹或音乐文件';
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
    if (!ensurePermissionUI()) return;
    busy = true;
    elPath.textContent = '正在扫描 ' + curPath + ' …';
    elScan.disabled = true;
    elScan.textContent = '扫描中…';
    setTimeout(function () {
      var before = trackCount();
      Promise.resolve(window.__jt.addPaths([curPath])).then(function () {
        busy = false;
        elScan.disabled = false;
        elScan.textContent = '扫描此文件夹';
        elPath.textContent = curPath;
        var added = trackCount() - before;
        closeSheet();
        if (added > 0) jtoast('已添加 ' + added + ' 首歌曲', 1800);
        else jtoast('未新增歌曲（文件夹为空或已在列表中）', 2000);
      }).catch(function () {
        busy = false;
        elScan.disabled = false;
        elScan.textContent = '扫描此文件夹';
        elPath.textContent = curPath;
        jtoast('扫描失败');
      });
    }, 40);
  }

  function pickStartDir() {
    if (lastDir) return lastDir;
    if (info.quick && info.quick.length) return info.quick[0].path;
    if (info.roots && info.roots.length) return info.roots[0].path;
    return '';
  }

  function openSheet() {
    if (busy) return;
    /* 先让面板可见，再做后续初始化：即使取目录信息失败，用户也能看到权限页/错误提示 */
    ov.classList.add('show');
    try { A.setSheetOpen(true); } catch (e) { /* ignore */ }
    try {
      getInfo();
      if (!ensurePermissionUI()) return;
      renderChips();
      navigate(pickStartDir());
    } catch (e) {
      jtoast('打开面板失败：' + (e && e.message ? e.message : e), 2600);
      if (window.console) console.error('[jingting] openSheet failed', e);
    }
  }

  function closeSheet() {
    ov.classList.remove('show');
    try { A.setSheetOpen(false); } catch (e) { /* ignore */ }
  }

  function refreshPermission() {
    if (!ov.classList.contains('show')) return;
    if (ensurePermissionUI()) {
      renderChips();
      navigate(pickStartDir());
    }
  }

  ov.querySelector('#asClose').addEventListener('click', closeSheet);
  ov.querySelector('#asClose2').addEventListener('click', closeSheet);
  elScan.addEventListener('click', scanCurrent);
  ov.querySelector('#asPermGo').addEventListener('click', function () {
    try { A.requestPermission(); } catch (e) { jtoast('无法打开权限设置'); }
  });
  ov.querySelector('#asPermCheck').addEventListener('click', refreshPermission);
  ov.addEventListener('click', function (e) { if (e.target === ov) closeSheet(); });

  /* ----------------------------- 后台播放桥接 ----------------------------- */
  /* 把播放状态上报给原生 PlaybackService（前台服务/通知栏/MediaSession）；
   * 同时暴露原生反向调用的钩子：__androidTick（息屏兜底推进）、__androidMedia（媒体按键） */
  var lastPosted = '';
  var notifAsked = false;

  function notifyPlayback() {
    var jt = window.__jt;
    if (!jt) return;
    var s;
    try { s = jt.state(); } catch (e) { return; }
    var t = (s.current >= 0 && s.tracks[s.current]) ? s.tracks[s.current] : null;
    var title = t ? t.title : '';
    var artist = t ? (t.artist || '') : '';
    var key = (s.playing ? '1' : '0') + '|' + title + '|' + artist;
    if (key === lastPosted) return;
    lastPosted = key;
    try { A.setPlaybackState(!!s.playing, title, artist); } catch (e) { /* ignore */ }
    try {
      if (s.playing && !notifAsked && A.hasNotificationPermission && !A.hasNotificationPermission()) {
        notifAsked = true;
        A.requestNotificationPermission();
      }
    } catch (e) { /* ignore */ }
  }

  window.__notifyPlayback = notifyPlayback;
  window.__androidRefreshPlayback = function () { lastPosted = ''; notifyPlayback(); };

  /* 原生每 500ms 调一次：页面在息屏/后台时计时器被节流，由它兜底判定播完 */
  window.__androidTick = function () {
    try { if (window.__jt && window.__jt.backgroundTick) window.__jt.backgroundTick(); } catch (e) { /* ignore */ }
  };

  /* 通知栏 / 锁屏 / 蓝牙耳机 的媒体按键 */
  window.__androidMedia = function (cmd) {
    var jt = window.__jt;
    if (!jt) return;
    var s = jt.state();
    if (cmd === 'next') jt.next();
    else if (cmd === 'prev') jt.prev();
    else if (cmd === 'stop') jt.stop();
    else if (cmd === 'play') { if (s.paused) jt.togglePlay(); }
    else if (cmd === 'pause') { if (!s.paused) jt.togglePlay(); }
    else if (cmd === 'toggle') jt.togglePlay();
  };

  /* ----------------------------- 原生音频引擎适配器 ----------------------------- */
  /* 播放交给 android.media.MediaPlayer（见 AudioEngine.java）：
   *  - 不再用 WebView 的 <audio> + WebAudio 出声，避免息屏/亮屏/界面繁忙时的电流声、爆音、断流
   *  - 本适配器对外暴露与 HTMLAudioElement 同形的最小接口（app.js 其余播放逻辑无需改动）
   *  - 原生事件通过 window.__androidPlayerEvent(ev) 推上来 */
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
      if (a._path) { try { A.npSetVolume(a._volume); } catch (e) { /* ignore */ } }
    }
    function doSeek(v) {
      v = +v;
      if (!isFinite(v) || v < 0) v = 0;
      if (a._prepared && isFinite(a._duration) && a._duration > 0 && v > a._duration) v = a._duration;
      if (a._ended && (!isFinite(a._duration) || v < a._duration)) a._ended = false;
      anchor(v, a._running);
      if (a._path) { try { A.npSeek(Math.round(v * 1000)); } catch (e) { /* ignore */ } }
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
      try {
        if (path) {
          A.npLoad(path);
          A.npSetVolume(a._volume);
        } else if (hadPath && A.npUnload) {
          A.npUnload();
        }
      } catch (e) { /* ignore */ }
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
      if (a._path) { try { A.npPlay(); } catch (e) { /* ignore */ } }
      return Promise.resolve();
    };

    a.pause = function () {
      if (a._path) { try { A.npPause(); } catch (e) { /* ignore */ } }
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

  /* 原生引擎事件（主线程 evaluateJavascript 推入；息屏/后台同样能收到） */
  window.__androidPlayerEvent = function (ev) {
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
          /* 原生进度回调对齐锚点后补发 timeupdate，保持与 HTMLAudioElement 一致的节奏（进度条/歌词不依赖 rAF 也能刷新） */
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
  };

  /* 便于排查：测试/日志可查看当前引擎状态 */
  window.__androidEngineInfo = function () {
    try { return parse(A.getEngineInfo(), {}); } catch (e) { return {}; }
  };

  /* 供 app.js / MainActivity 调用 */
  window.__androidPicker = openSheet;
  window.__androidOnResume = function () {
    refreshPermission();
    /* 启动时若尚未授权导致存档未能恢复，授权回来后再试一次 */
    try {
      if (window.__jt && window.__jt.state().tracks.length === 0 && window.__jt.restorePlaylist) window.__jt.restorePlaylist();
    } catch (e) { /* ignore */ }
  };
  window.__androidHandleBack = function () {
    if (ov.classList.contains('show')) { closeSheet(); return true; }
    return false;
  };

  /* 首次启动且未授权时的提示 */
  try {
    if (!A.hasPermission()) {
      setTimeout(function () { jtoast('首次使用：点「打开」后按提示开启文件访问权限', 3200); }, 600);
    }
  } catch (e) { /* ignore */ }

  /* 诊断：window.__padDiag() 返回 WebView 版本 / 特性支持 / 权限状态（MainActivity 把 console 打到 logcat） */
  window.__padDiag = function () {
    var ua = navigator.userAgent || '';
    var m = ua.match(/Chrome\/(\d+)/);
    var out = {
      ua: ua,
      chrome: m ? +m[1] : 0,
      screen: (window.innerWidth || 0) + 'x' + (window.innerHeight || 0),
      dpr: window.devicePixelRatio || 1,
      noFlexGap: !!window.__NO_FLEX_GAP__,
      noPointerEvent: !window.PointerEvent,
      sdk: 0,
      hasPermission: null,
      deviceMemory: navigator.deviceMemory || 0,
      cores: navigator.hardwareConcurrency || 0
    };
    try {
      var i = parse(A.getInfo(), null);
      if (i) { out.sdk = i.sdk || 0; out.hasPermission = !!i.hasPermission; }
    } catch (e) { out.infoError = String(e); }
    return out;
  };
  try {
    if (window.console) console.log('[jingting] pad diag ' + JSON.stringify(window.__padDiag()));
  } catch (e) { /* ignore */ }
})();
