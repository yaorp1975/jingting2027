'use strict';
/* 静听2027 手机版（Android / iOS / 鸿蒙共用 style.css + android.css）— 横屏两栏布局测试
 * 用 Electron 模拟手机 WebView + 注入 AndroidApp 假桥，直接加载 src/renderer：
 *   - 横屏（≥580px，如 780×360 / 844×390 / 640×360）：「正在播放+歌词+进度+控制」在左、
 *     「播放列表」通栏常驻在右，与 PAD 版横屏布局一致；控件不溢出到右栏、页面无滚动
 *   - 小横屏（<580px，如 568×320）：退回单栏紧凑布局
 *   - 竖屏（390×844 / 360×800）：保持上下单栏，列表在底部、可用「列表」按钮折叠
 *   - 旋转不丢播放状态；横屏下列表折叠状态被忽略；旧 WebView（nogap）下控制键仍有间距
 *   - 跨端同步校验：android / android-pad / ios / harmony 四份 www 的 android.css 与源码一致
 * 运行：env -u ELECTRON_RUN_AS_NODE -u NODE_OPTIONS ./node_modules/electron/dist/electron.exe test/mobile_landscape_layout.js
 * 注意：先执行 android-pad/sync-www.js、ios/sync-www.js、harmony/sync-www.js 与 android/build.sh（同步 www）
 */
const { app, BrowserWindow } = require('electron');
const http = require('http');
const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..');
const SRC = path.join(ROOT, 'src', 'renderer');
const SHOTS = path.join(__dirname, 'shots', 'mobile_landscape');

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.png': 'image/png'
};

/* AndroidApp 假桥（与手机版 android-bridge.js 对接的接口形状一致） */
const MOCK_JS = `
(function () {
  window.__capturedErrors = 0;
  window.addEventListener('error', function (e) { window.__capturedErrors = (window.__capturedErrors || 0) + 1; window.__lastError = e.message; });
  window.addEventListener('unhandledrejection', function (e) { window.__capturedErrors = (window.__capturedErrors || 0) + 1; window.__lastError = 'rejection: ' + (e.reason && e.reason.message || e.reason); });

  var TRACKS = [
    ['夏日晚风', '测试歌手', 'MP3', 216],
    ['夜航船', '林深', 'FLAC', 241],
    ['03_pulse', '', 'WAV', 198],
    ['雨落窗台', '苏晚', 'OGG', 225],
    ['星河入梦', '陈屿', 'M4A', 259],
    ['07_future', '', 'AAC', 187],
    ['Song', 'Singer', 'AAC', 203]
  ];
  /* 24 行、5 秒一行（0~115s）：行数足够多，才能暴露「行高算错导致当前行随行号累积漂移」 */
  var LRC = (function () {
    var head = ['夏日晚风 轻轻吹过', '吹动窗前的风铃', '远处的灯火闪烁', '把心事交给晚风', '静听2027 陪着你'];
    var out = [];
    for (var i = 0; i < 24; i++) {
      var s = i * 5, mm = Math.floor(s / 60), ss = s % 60;
      out.push('[' + (mm < 10 ? '0' : '') + mm + ':' + (ss < 10 ? '0' : '') + ss + '.00]' + (head[i] || ('第 ' + (i + 1) + ' 行歌词')));
    }
    return out.join('\\n');
  })();
  var curPath = '', playing = false, timer = null;

  function fire(ev) {
    setTimeout(function () { try { window.__androidPlayerEvent && window.__androidPlayerEvent(ev); } catch (e) {} }, 12);
  }

  window.AndroidApp = {
    hasPermission: function () { return true; },
    getInfo: function () {
      return JSON.stringify({
        sdk: 34, hasPermission: true, version: '1.0.0',
        roots: [{ name: '内部存储', path: '/storage/emulated/0', primary: true }],
        quick: [
          { name: 'Music', path: '/storage/emulated/0/Music' },
          { name: 'Download', path: '/storage/emulated/0/Download' }
        ]
      });
    },
    listDir: function (p) {
      p = p || '/storage/emulated/0';
      if (p === '/storage/emulated/0') {
        return JSON.stringify({
          path: p, name: '内部存储',
          entries: [
            { type: 'dir', name: 'Music', path: '/storage/emulated/0/Music' },
            { type: 'dir', name: 'Download', path: '/storage/emulated/0/Download' },
            { type: 'audio', name: 'demo.mp3', path: '/storage/emulated/0/demo.mp3', format: 'MP3' }
          ]
        });
      }
      if (p === '/storage/emulated/0/Music') {
        return JSON.stringify({
          path: p, name: 'Music', parent: '/storage/emulated/0',
          entries: [
            { type: 'audio', name: '夏日晚风.mp3', path: '/storage/emulated/0/Music/夏日晚风.mp3', format: 'MP3' },
            { type: 'audio', name: '夜航船.flac', path: '/storage/emulated/0/Music/夜航船.flac', format: 'FLAC' }
          ]
        });
      }
      return JSON.stringify({ error: 'not_found' });
    },
    scanPaths: function (json) {
      var list = [];
      for (var i = 0; i < TRACKS.length; i++) {
        var t = TRACKS[i];
        var base = t[0];
        var ext = t[2].toLowerCase();
        list.push({
          path: '/storage/emulated/0/Music/' + base + '.' + ext,
          url: 'http://127.0.0.1/media?p=' + encodeURIComponent('/storage/emulated/0/Music/' + base + '.' + ext),
          dir: '/storage/emulated/0/Music', name: base, ext: ext, format: t[2], size: 5242880,
          title: t[0], artist: t[1], album: '', duration: t[3]
        });
      }
      return JSON.stringify({ tracks: list, lyrics: [] });
    },
    lyricFor: function (p) {
      var n = decodeURIComponent((p || '').split('/').pop() || '');
      if (n.indexOf('03_') === 0 || n.indexOf('07_') === 0 || n.indexOf('Song') === 0) return 'null';
      return JSON.stringify({ path: '/storage/emulated/0/Music/' + n.replace(/\\.[^.]+$/, '') + '.lrc', text: LRC });
    },
    readLyric: function (p) { return JSON.stringify({ path: p, text: LRC }); },
    requestPermission: function () {},
    setSheetOpen: function (open) { window.__mockSheet = !!open; },
    setPlaybackState: function (playing, title, artist) { window.__mockPosted = { playing: playing, title: title, artist: artist }; },
    hasNotificationPermission: function () { return true; },
    requestNotificationPermission: function () {},
    getEngineInfo: function () { return '{}'; },
    npLoad: function (p) {
      curPath = p;
      if (timer) { clearTimeout(timer); timer = null; }
      playing = false;
      fire({ ev: 'prepared', pos: 0, dur: 216000 });
    },
    npPlay: function () {
      playing = true;
      fire({ ev: 'playing', pos: 0, dur: 216000 });
    },
    npPause: function () { playing = false; fire({ ev: 'paused', pos: 0, dur: 216000 }); },
    npSeek: function (ms) { fire({ ev: 'pos', pos: Math.round(ms), dur: 216000 }); },
    npSetVolume: function (v) { window.__mockVolume = v; },
    npUnload: function () { curPath = ''; }
  };
})();
`;

/* harness.html：在 lrc.js 之前插入同源模拟桥（CSP script-src 'self' 不允许内联脚本） */
function serve() {
  return new Promise((resolve) => {
    const srv = http.createServer((req, res) => {
      try {
        let p = decodeURIComponent((req.url || '/').split('?')[0]);
        if (p === '/harness.html') {
          let html = fs.readFileSync(path.join(SRC, 'index.html'), 'utf8');
          const anchor = '<script src="lrc.js"></script>';
          if (!html.includes(anchor)) throw new Error('index.html anchor not found');
          html = html.replace(anchor, '<script src="/__mock.js"></script>\n' + anchor);
          res.writeHead(200, { 'Content-Type': MIME['.html'] });
          res.end(html);
          return;
        }
        if (p === '/__mock.js') {
          res.writeHead(200, { 'Content-Type': MIME['.js'] });
          res.end(MOCK_JS);
          return;
        }
        if (p === '/') p = '/index.html';
        const file = path.join(SRC, p.replace(/^\/+/, ''));
        if (!file.startsWith(SRC) || !fs.existsSync(file)) { res.writeHead(404); res.end('not found'); return; }
        res.writeHead(200, { 'Content-Type': MIME[path.extname(file)] || 'application/octet-stream' });
        res.end(fs.readFileSync(file));
      } catch (e) {
        res.writeHead(500); res.end(String(e));
      }
    });
    srv.listen(0, '127.0.0.1', () => resolve({ srv, port: srv.address().port }));
  });
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let passed = 0, failed = 0;
function check(name, ok, detail) {
  if (ok) passed++; else failed++;
  console.log((ok ? 'PASS ' : 'FAIL ') + name + (detail !== undefined && detail !== '' ? ' [' + detail + ']' : ''));
}

/* 页面内测量：所有区块 + 控件几何 */
const MEASURE = `JSON.stringify((function () {
  var r = function (s) { var e = document.querySelector(s); if (!e) return null; var b = e.getBoundingClientRect(); return { x: Math.round(b.left * 10) / 10, y: Math.round(b.top * 10) / 10, w: Math.round(b.width * 10) / 10, h: Math.round(b.height * 10) / 10, r: Math.round(b.right * 10) / 10, b: Math.round(b.bottom * 10) / 10 }; };
  var cs = function (s) { var e = document.querySelector(s); return e ? getComputedStyle(e) : null; };
  var artistEl = document.querySelector('.pl-row .c-artist') || document.querySelector('.pl-cols .c-artist');
  var fmtEl = document.querySelector('.pl-row .c-fmt') || document.querySelector('.pl-cols .c-fmt');
  return {
    vw: innerWidth, vh: innerHeight,
    htmlCls: document.documentElement.className,
    androidFlag: !!window.__ANDROID__, padFlag: !!window.__PAD__,
    display: getComputedStyle(document.getElementById('app')).display,
    title: r('#titlebar'), stage: r('#stage'), progress: r('#progressRow'), controls: r('#controls'), playlist: r('#playlist'),
    lyrics: r('#lyricsWrap'), plBody: r('.pl-body'), plHead: r('.pl-head'), plActions: r('.pl-actions'), plCount: cs('#plCount') ? cs('#plCount').display : null,
    ctrlLeft: r('.ctrl-left'), ctrlMid: r('.ctrl-mid'), ctrlRight: r('.ctrl-right'),
    btnPrev: r('#btnPrev'), btnPlay: r('#btnPlay'), btnStop: r('#btnStop'), btnNext: r('#btnNext'),
    btnMode: r('#btnMode'), btnOpen: r('#btnOpen'), btnMute: r('#btnMute'), vol: r('#volBar'),
    btnList: cs('#btnList') ? cs('#btnList').display : null,
    plDisplay: getComputedStyle(document.getElementById('playlist')).display,
    artistDisplay: artistEl ? getComputedStyle(artistEl).display : null,
    fmtDisplay: fmtEl ? getComputedStyle(fmtEl).display : null,
    rowH: (function () { var e = document.querySelector('.pl-row'); return e ? Math.round(e.getBoundingClientRect().height * 10) / 10 : 0; })(),
    rows: document.querySelectorAll('.pl-row').length,
    scrollW: document.documentElement.scrollWidth, scrollH: document.documentElement.scrollHeight,
    nogap: document.documentElement.classList.contains('nogap')
  };
})())`;

/* 当前歌词行几何：相对 #lyricsView 是否垂直居中、是否完整在可视区内 */
const LYRIC_CENTER = `JSON.stringify((function () {
  var viewEl = document.getElementById('lyricsView');
  var view = viewEl.getBoundingClientRect();
  var act = document.querySelector('#lyricsTrack .lyric-line.active');
  var rows = document.querySelectorAll('#lyricsTrack .lyric-line');
  if (!act || !rows.length) return { active: false, rows: rows.length };
  var a = act.getBoundingClientRect();
  var r0 = rows[0].getBoundingClientRect();
  var vc = (view.top + view.bottom) / 2, ac = (a.top + a.bottom) / 2;
  return {
    active: true, idx: +act.dataset.i, rows: rows.length,
    rowH: Math.round(r0.height * 10) / 10,
    cssRowH: parseFloat(getComputedStyle(rows[0]).height),
    viewH: Math.round(view.height * 10) / 10,
    viewTop: Math.round(view.top * 10) / 10, viewBottom: Math.round(view.bottom * 10) / 10,
    actTop: Math.round(a.top * 10) / 10, actBottom: Math.round(a.bottom * 10) / 10,
    actCenter: Math.round(ac * 10) / 10, viewCenter: Math.round(vc * 10) / 10,
    dy: Math.round((ac - vc) * 10) / 10,
    fully: a.top >= view.top - 0.5 && a.bottom <= view.bottom + 0.5
  };
})())`;

async function main() {
  fs.mkdirSync(SHOTS, { recursive: true });
  const { srv, port } = await serve();
  const win = new BrowserWindow({
    width: 1000, height: 900, show: true, frame: false, useContentSize: true,
    webPreferences: { offscreen: false, backgroundThrottling: false }
  });
  const wc = win.webContents;
  wc.debugger.attach('1.3');
  const cdp = (method, params) => wc.debugger.sendCommand(method, params || {});
  const ev = (expr) => wc.executeJavaScript(expr);
  async function setViewport(w, h) {
    await cdp('Emulation.setDeviceMetricsOverride', {
      width: w, height: h, deviceScaleFactor: 1, mobile: false, screenWidth: w, screenHeight: h
    });
    await sleep(280);
  }
  async function shot(name) {
    await sleep(220);
    wc.invalidate();
    await sleep(120);
    const img = await wc.capturePage();
    fs.writeFileSync(path.join(SHOTS, name + '.png'), img.toPNG());
  }
  const measure = async () => JSON.parse(await ev(MEASURE));

  /* 先加载一次再覆盖视口（CDP setDeviceMetricsOverride 需页面已存在，否则 Electron 主进程会异常退出） */
  await win.loadURL('http://127.0.0.1:' + port + '/harness.html');
  await sleep(500);
  await ev('localStorage.clear()');
  await setViewport(390, 844);
  await win.loadURL('http://127.0.0.1:' + port + '/harness.html');
  await sleep(700);

  /* ---------------- 0. 手机版基线（竖屏 390×844） ---------------- */
  console.log('== 0. 手机版基线（竖屏 390×844） ==');
  let m = await measure();
  check('手机桥生效：html.android、无 pad 类、非 PAD 桥', /(^|\s)android(\s|$)/.test(m.htmlCls) && !/(^|\s)pad(\s|$)/.test(m.htmlCls) && m.androidFlag === true && m.padFlag === false, m.htmlCls);
  check('竖屏单栏（#app 为 flex）', m.display === 'flex', m.display);
  check('竖屏列表在控制栏下方、占满宽度', m.playlist.y >= m.controls.b - 1 && m.playlist.w >= m.vw - 1, JSON.stringify(m.playlist));
  check('竖屏「列表」开关可见', m.btnList !== 'none' && m.btnList !== null, String(m.btnList));
  check('竖屏隐藏歌手/格式列（手机紧凑列）', m.artistDisplay === 'none' && m.fmtDisplay === 'none', m.artistDisplay + '/' + m.fmtDisplay);
  check('竖屏默认展开列表可见', m.plDisplay === 'flex', m.plDisplay);
  check('竖屏无滚动溢出', m.scrollW <= m.vw && m.scrollH <= m.vh, m.scrollW + 'x' + m.scrollH);
  check('现代内核不加 nogap', m.nogap === false);

  /* 折叠测试（竖屏，验证后续横屏强制常驻） */
  await ev('document.getElementById("btnList").click()');
  await sleep(200);
  check('竖屏点「列表」可折叠播放列表', (await ev('document.getElementById("playlist").classList.contains("collapsed") && getComputedStyle(document.getElementById("playlist")).display')) === 'none');
  await ev('document.getElementById("btnList").click()');
  await sleep(200);

  /* 添加曲目（后续各尺寸复用同一播放状态） */
  await ev('window.__jt.addPaths(["/storage/emulated/0/Music"])');
  await sleep(600);
  const st0 = JSON.parse(await ev('JSON.stringify(window.__jt.state())'));
  check('扫描得到 7 首并开始播放第 1 首', st0.tracks.length === 7 && st0.current === 0 && st0.playing === true, 'n=' + st0.tracks.length + ' cur=' + st0.current + ' playing=' + st0.playing);

  /* 竖屏歌词居中基线：跳到第 13 行（01:00），旧实现按固定 40px 累乘会随行号漂移 */
  await ev('window.__androidPlayerEvent({ ev: "pos", pos: 61000, dur: 216000 })');
  await sleep(750);
  let lc = JSON.parse(await ev(LYRIC_CENTER));
  check('竖屏：24 行歌词已渲染、当前行为第 13 行（01:00）', lc.active === true && lc.rows === 24 && lc.idx === 12, JSON.stringify({ active: lc.active, rows: lc.rows, idx: lc.idx }));
  check('竖屏：当前歌词行在歌词区垂直居中（±2px）', Math.abs(lc.dy) <= 2, 'dy=' + lc.dy + ' rowH=' + lc.rowH + ' viewH=' + lc.viewH);
  check('竖屏：当前歌词行完整可见（不被顶部/底部裁掉）', lc.fully === true, 'act=' + lc.actTop + '..' + lc.actBottom + ' view=' + lc.viewTop + '..' + lc.viewBottom);

  /* ---------------- 1. 横屏两栏（780×360 / 844×390 / 640×360） ---------------- */
  for (const [w, h, label] of [[780, 360, 'Android 20:9'], [844, 390, 'iPhone 12/13/14'], [640, 360, '16:9 窄横屏']]) {
    console.log('== 1. 横屏两栏 ' + w + '×' + h + '（' + label + '） ==');
    await setViewport(w, h);
    await sleep(350);
    m = await measure();
    /* 当前歌词行（第 13 行，01:00）：横屏行高变 32px，必须按实测行高定位才能停在歌词区正中 */
    await ev('window.__androidPlayerEvent({ ev: "pos", pos: 61000, dur: 216000 })');
    await sleep(750);
    const llc = JSON.parse(await ev(LYRIC_CENTER));
    check('横屏 ' + w + '×' + h + '：当前歌词行（第 13 行）在歌词区垂直居中（±2px）', llc.active === true && llc.idx === 12 && Math.abs(llc.dy) <= 2,
      JSON.stringify({ idx: llc.idx, dy: llc.dy, rowH: llc.rowH, viewH: llc.viewH }));
    check('横屏 ' + w + '×' + h + '：当前歌词行完整可见（不被顶部裁掉）', llc.fully === true,
      'act=' + llc.actTop + '..' + llc.actBottom + ' view=' + llc.viewTop + '..' + llc.viewBottom);
    check('横屏 ' + w + '×' + h + '：歌词行高随 CSS 为 32px 且定位按实测行高', Math.abs(llc.rowH - 32) <= 0.6 && Math.abs(llc.rowH - llc.cssRowH) <= 0.6,
      'rowH=' + llc.rowH + ' css=' + llc.cssRowH);
    check('横屏 #app 为 grid 双栏', m.display === 'grid', m.display);
    check('标题栏横跨两栏', m.title.x <= 1 && Math.abs(m.title.w - m.vw) <= 1, JSON.stringify(m.title));
    check('左侧舞台占左栏约 46%（x≈0）', m.stage.x <= 1 && Math.abs(m.stage.w - m.vw * 0.46) <= 2.5, 'stage=' + m.stage.w + ' expect≈' + (m.vw * 0.46).toFixed(1));
    check('右侧播放列表通栏：标题栏下 → 屏幕底、贴右边', m.playlist.x >= m.stage.r - 1 && Math.abs(m.playlist.y - m.title.b) <= 1 && Math.abs(m.playlist.b - m.vh) <= 1 && Math.abs(m.playlist.r - m.vw) <= 1,
      JSON.stringify(m.playlist) + ' title.b=' + m.title.b);
    check('播放列表占右栏约 54% 宽', Math.abs(m.playlist.w - m.vw * 0.54) <= 2.5, 'pl=' + m.playlist.w + ' expect≈' + (m.vw * 0.54).toFixed(1));
    check('进度条与控制栏都在左栏内（不压到列表）', m.progress.r <= m.playlist.x + 1 && m.controls.r <= m.playlist.x + 1, 'progress.r=' + m.progress.r + ' controls.r=' + m.controls.r + ' pl.x=' + m.playlist.x);
    check('横屏隐藏「列表」开关（列表右侧常驻）', m.btnList === 'none', String(m.btnList));
    check('横屏列表常驻显示（未折叠）', m.plDisplay === 'flex', m.plDisplay);
    check('页面无横向/纵向滚动溢出', m.scrollW <= m.vw && m.scrollH <= m.vh, m.scrollW + 'x' + m.scrollH);
    /* 左栏控制区：主控制一行居中，模式/打开 + 音量一行，且全部在左栏内 */
    check('主控制 4 键都在左栏内且不重叠', m.ctrlLeft.x >= 0 && m.ctrlLeft.r <= m.playlist.x + 1 &&
      m.btnPrev.r <= m.btnPlay.x && m.btnPlay.r <= m.btnStop.x && m.btnStop.r <= m.btnNext.x,
      JSON.stringify({ prev: m.btnPrev, play: m.btnPlay, stop: m.btnStop, next: m.btnNext }));
    check('主控制行在左栏水平居中（±2px）', Math.abs((m.ctrlLeft.x + m.ctrlLeft.w / 2) - m.stage.w / 2) <= 2,
      'rowCenter=' + (m.ctrlLeft.x + m.ctrlLeft.w / 2).toFixed(1) + ' colCenter=' + (m.stage.w / 2).toFixed(1));
    check('控制栏分两行（主控制在上，模式/音量在下）', m.ctrlLeft.b <= m.ctrlMid.y + 1 && m.ctrlMid.b <= m.controls.b + 1, 'left.b=' + m.ctrlLeft.b + ' mid.y=' + m.ctrlMid.y);
    check('第二行（模式/打开 + 音量）都在左栏内且不重叠', m.ctrlMid.x >= 0 && m.ctrlMid.r <= m.ctrlRight.x + 1 && m.ctrlRight.x >= 0 && m.ctrlRight.r <= m.playlist.x + 1,
      JSON.stringify({ mid: m.ctrlMid, right: m.ctrlRight }));
    check('第二行左右两组同一水平线', Math.abs((m.ctrlMid.y + m.ctrlMid.h / 2) - (m.ctrlRight.y + m.ctrlRight.h / 2)) <= 2,
      'mid.c=' + (m.ctrlMid.y + m.ctrlMid.h / 2).toFixed(1) + ' right.c=' + (m.ctrlRight.y + m.ctrlRight.h / 2).toFixed(1));
    check('歌词区仍可用（高度 ≥ 90px）', m.lyrics.h >= 90, 'lyricsH=' + m.lyrics.h);
    check('右栏列表头完整落在列表内（含 添加/删除/清空）', m.plHead.x >= m.playlist.x - 1 && m.plActions.r <= m.playlist.r + 1 && m.plActions.x >= m.plHead.x,
      'head=' + JSON.stringify(m.plHead) + ' actions=' + JSON.stringify(m.plActions));
    check('横屏列表显示歌手列、隐藏格式列', m.artistDisplay !== 'none' && m.fmtDisplay === 'none', m.artistDisplay + '/' + m.fmtDisplay);
    check('横屏列表行数 7、行高 ≈ 42', m.rows === 7 && Math.abs(m.rowH - 42) <= 1.5, 'rows=' + m.rows + ' rowH=' + m.rowH);
    check('列表滚动区在列表内部（不超出屏幕）', m.plBody.b <= m.playlist.b + 1, 'body.b=' + m.plBody.b + ' pl.b=' + m.playlist.b);
    if (w <= 700) check('窄横屏（≤700）隐藏「共 N 首」计数以留出空间', m.plCount === 'none', String(m.plCount));
    else check('宽横屏（>700）保留「共 N 首」计数', m.plCount !== 'none', String(m.plCount));
    await shot('landscape_' + w + 'x' + h);
  }

  /* ---------------- 1b. 旋转后歌词重新居中（不切歌、不换行，只靠 resize 重定位） ---------------- */
  console.log('== 1b. 歌词居中：旋转重定位 ==');
  await ev('window.__androidPlayerEvent({ ev: "pos", pos: 61000, dur: 216000 })');
  await setViewport(390, 844);
  await sleep(800);
  lc = JSON.parse(await ev(LYRIC_CENTER));
  check('横屏转竖屏后当前歌词行重新居中（±2px，行高回到 40px）', lc.active === true && lc.idx === 12 && Math.abs(lc.dy) <= 2 && Math.abs(lc.rowH - 40) <= 0.6,
    JSON.stringify({ idx: lc.idx, dy: lc.dy, rowH: lc.rowH }));
  check('横屏转竖屏后当前歌词行仍完整可见', lc.fully === true, 'act=' + lc.actTop + '..' + lc.actBottom + ' view=' + lc.viewTop + '..' + lc.viewBottom);
  await ev('window.__androidPlayerEvent({ ev: "pos", pos: 61000, dur: 216000 })');
  await setViewport(780, 360);
  await sleep(800);
  lc = JSON.parse(await ev(LYRIC_CENTER));
  check('竖屏转回横屏后当前歌词行重新居中（±2px，行高回到 32px）', lc.active === true && lc.idx === 12 && Math.abs(lc.dy) <= 2 && Math.abs(lc.rowH - 32) <= 0.6,
    JSON.stringify({ idx: lc.idx, dy: lc.dy, rowH: lc.rowH }));
  check('竖屏转回横屏后当前歌词行完整可见', lc.fully === true, 'act=' + lc.actTop + '..' + lc.actBottom + ' view=' + lc.viewTop + '..' + lc.viewBottom);
  await shot('landscape_780x360_lyric_center');

  /* ---------------- 2. 横屏交互与状态 ---------------- */
  console.log('== 2. 横屏交互（780×360） ==');
  await setViewport(780, 360);
  await sleep(300);
  await ev('document.querySelectorAll(".pl-row")[4].click()');
  await sleep(300);
  let st = JSON.parse(await ev('JSON.stringify(window.__jt.state())'));
  check('横屏点列表第 5 行直接播放', st.current === 4, 'cur=' + st.current);
  await ev('document.getElementById("btnNext").click()');
  await sleep(300);
  st = JSON.parse(await ev('JSON.stringify(window.__jt.state())'));
  check('横屏点下一首切歌', st.current === 5, 'cur=' + st.current);
  await ev('window.__androidPlayerEvent({ ev: "pos", pos: 14000, dur: 216000 })');
  await sleep(250);
  check('横屏播放键显示为暂停图标', (await ev('document.querySelector("#iconPlay use").getAttribute("href")')) === '#i-pause');
  /* 列表折叠态在横屏被忽略 */
  await ev('document.getElementById("playlist").classList.add("collapsed"); document.getElementById("app").classList.add("list-collapsed");');
  await sleep(200);
  const folded = JSON.parse(await ev(`JSON.stringify((function () {
    var s = document.getElementById('stage').getBoundingClientRect(), p = document.getElementById('playlist').getBoundingClientRect();
    return { plDisplay: getComputedStyle(document.getElementById('playlist')).display, plW: Math.round(p.width), stageW: Math.round(s.width), plX: Math.round(p.left) };
  })())`));
  check('横屏下列表折叠状态被忽略（仍双栏常驻）', folded.plDisplay === 'flex' && folded.plW > 780 * 0.5 && folded.stageW < 780 * 0.5, JSON.stringify(folded));
  await shot('landscape_780x360_collapsed_ignored');
  await ev('document.getElementById("playlist").classList.remove("collapsed"); document.getElementById("app").classList.remove("list-collapsed");');

  /* iOS / 鸿蒙在 html 上额外加 ios / harmony 类，横屏两栏选择器只看 .android:not(.pad)，三者一致 */
  await ev('document.documentElement.classList.add("ios")');
  await sleep(150);
  m = await measure();
  check('iOS 类组合（android + ios）同样命中横屏两栏', m.display === 'grid' && Math.abs(m.playlist.w - m.vw * 0.54) <= 2.5 && m.artistDisplay !== 'none',
    m.display + ' plW=' + m.playlist.w + ' artist=' + m.artistDisplay);
  await ev('document.documentElement.classList.remove("ios"); document.documentElement.classList.add("harmony")');
  await sleep(150);
  m = await measure();
  check('鸿蒙类组合（android + harmony）同样命中横屏两栏', m.display === 'grid' && Math.abs(m.playlist.w - m.vw * 0.54) <= 2.5 && m.artistDisplay !== 'none',
    m.display + ' plW=' + m.playlist.w + ' artist=' + m.artistDisplay);
  await ev('document.documentElement.classList.remove("harmony")');
  await sleep(150);

  /* ---------------- 3. 竖屏恢复 + 旋转不丢状态 ---------------- */
  console.log('== 3. 竖屏恢复 + 旋转 ==');
  await setViewport(360, 800);
  await sleep(350);
  m = await measure();
  check('转回竖屏恢复单栏（flex）', m.display === 'flex', m.display);
  check('竖屏列表回到控制栏下方、占满宽度', m.playlist.y >= m.controls.b - 1 && m.playlist.w >= m.vw - 1, JSON.stringify(m.playlist));
  check('竖屏「列表」开关恢复显示', m.btnList !== 'none', String(m.btnList));
  check('竖屏列表显示在底部区域（高度 30vh 量级）', Math.abs(m.playlist.h - Math.min(300, Math.max(150, m.vh * 0.3))) <= 3, 'plH=' + m.playlist.h);
  check('竖屏无滚动溢出', m.scrollW <= m.vw && m.scrollH <= m.vh, m.scrollW + 'x' + m.scrollH);
  st = JSON.parse(await ev('JSON.stringify(window.__jt.state())'));
  check('旋转后保持曲目与播放状态', st.current === 5 && st.tracks.length === 7, 'cur=' + st.current + ' n=' + st.tracks.length);
  await ev('document.getElementById("btnList").click()');
  await sleep(200);
  check('竖屏仍可折叠列表', (await ev('getComputedStyle(document.getElementById("playlist")).display')) === 'none');
  await ev('document.getElementById("btnList").click()');
  await sleep(200);
  await shot('portrait_360x800');

  /* ---------------- 4. 小横屏（568×320）：不够宽，退回单栏紧凑 ---------------- */
  console.log('== 4. 小横屏 568×320（<580 单栏兜底） ==');
  await setViewport(568, 320);
  await sleep(350);
  m = await measure();
  check('小于 580 宽保持单栏（flex）', m.display === 'flex', m.display);
  check('列表仍位于控制栏下方、占满宽度', m.playlist.y >= m.controls.b - 1 && m.playlist.w >= m.vw - 1, JSON.stringify(m.playlist));
  check('小横屏无滚动溢出', m.scrollW <= m.vw && m.scrollH <= m.vh, m.scrollW + 'x' + m.scrollH);
  await shot('small_568x320');

  /* ---------------- 5. 旧 WebView nogap 兜底（横屏两栏） ---------------- */
  console.log('== 5. 旧 WebView nogap（780×360） ==');
  await setViewport(780, 360);
  await sleep(300);
  await ev('document.documentElement.classList.add("nogap")');
  await sleep(250);
  m = await measure();
  check('nogap：主控制 4 键仍有间距且不重叠（≥12px）', (m.btnPlay.x - m.btnPrev.r) >= 12 && (m.btnStop.x - m.btnPlay.r) >= 12 && (m.btnNext.x - m.btnStop.r) >= 12,
    [m.btnPlay.x - m.btnPrev.r, m.btnStop.x - m.btnPlay.r, m.btnNext.x - m.btnStop.r].map((n) => n.toFixed(1)).join('/'));
  check('nogap：模式/打开 之间有间距且不重叠（≥5px）', (m.btnOpen.x - m.btnMode.r) >= 5, (m.btnOpen.x - m.btnMode.r).toFixed(1));
  check('nogap：第二行两组不重叠、仍在左栏内', m.ctrlMid.r <= m.ctrlRight.x + 1 && m.ctrlRight.r <= m.playlist.x + 1, JSON.stringify({ mid: m.ctrlMid, right: m.ctrlRight }));
  check('nogap：控制栏两行不重叠', m.ctrlLeft.b <= m.ctrlMid.y + 1, 'left.b=' + m.ctrlLeft.b + ' mid.y=' + m.ctrlMid.y);
  check('nogap：主控制行仍居中', Math.abs((m.ctrlLeft.x + m.ctrlLeft.w / 2) - m.stage.w / 2) <= 2, 'center=' + (m.ctrlLeft.x + m.ctrlLeft.w / 2).toFixed(1));
  await shot('landscape_780x360_nogap');
  await ev('document.documentElement.classList.remove("nogap")');

  const errs = await ev('window.__capturedErrors || 0');
  check('页面无未捕获脚本错误', errs === 0, String(errs) + ' ' + (await ev('window.__lastError || ""')));

  srv.close();

  /* ---------------- 6. 静态 / 跨端同步校验 ---------------- */
  console.log('== 6. 静态与跨端同步 ==');
  const acss = fs.readFileSync(path.join(SRC, 'android.css'), 'utf8');
  const noComment = acss.replace(/\/\*[\s\S]*?\*\//g, '');
  check('android.css 含手机横屏两栏媒体查询（orientation: landscape + min-width: 580px）', /@media \(orientation: landscape\) and \(min-width: 580px\)/.test(noComment));
  check('横屏两栏规则均以 html.android:not(.pad) 限定（不影响 PAD 版）',
    /html\.android:not\(\.pad\) #app \{\s*display: grid;/.test(noComment) &&
    /html\.android:not\(\.pad\) #playlist \{\s*grid-column: 2;\s*grid-row: 2 \/ 5;/.test(noComment) &&
    /html\.android:not\(\.pad\) #playlist\.collapsed \{ display: flex; \}/.test(noComment) &&
    /html\.android:not\(\.pad\) #btnList \{ display: none; \}/.test(noComment));
  check('横屏两栏沿用 PAD 版 46%/54% 分栏与四行网格', /grid-template-columns: minmax\(0, 46%\) minmax\(0, 54%\)/.test(noComment) && /grid-template-rows: auto minmax\(0, 1fr\) auto auto/.test(noComment));
  check('横屏显示歌手列（.c-artist display:block）', /html\.android:not\(\.pad\) \.c-artist \{ display: block; \}/.test(noComment));
  check('手机版 nogap 兜底（html.android.nogap:not(.pad)）', /html\.android\.nogap:not\(\.pad\) \.ctrl-left > \* \+ \*/.test(noComment) && /html\.android\.nogap:not\(\.pad\) #controls > \*/.test(noComment));
  check('android.css 不用 inset 简写 / clamp() / min() / place-items（旧 WebView 兼容）',
    !/\binset\s*:/.test(noComment) && !/\bclamp\(/.test(noComment) && !/\bmin\(/.test(noComment) && !/place-items/.test(noComment));
  const appjs = fs.readFileSync(path.join(SRC, 'app.js'), 'utf8');
  check('歌词定位按实测行高计算（rowHeight() 读 getBoundingClientRect，不再用固定 40px 累乘）',
    /function rowHeight\(\)\s*\{[\s\S]*?getBoundingClientRect\(\)\.height/.test(appjs) &&
    /var h = rowHeight\(\);\s*var y = Math\.round\(els\.lyricsView\.clientHeight \/ 2 - h \/ 2 - idx \* h\);/.test(appjs) &&
    !/centerOffset\(\) - idx \* ROW_H/.test(appjs));
  check('定位兜底读取 --row-h 并保留 40px 默认值', /getPropertyValue\('--row-h'\)/.test(appjs) && /return ROW_H;/.test(appjs));
  const appCopies = {
    android: path.join(ROOT, 'android', 'assets', 'www', 'app.js'),
    'android-pad': path.join(ROOT, 'android-pad', 'assets', 'www', 'app.js'),
    ios: path.join(ROOT, 'ios', 'Jingting2027', 'www', 'app.js'),
    harmony: path.join(ROOT, 'harmony', 'Jingting2027', 'entry', 'src', 'main', 'resources', 'rawfile', 'www', 'app.js')
  };
  for (const [name, file] of Object.entries(appCopies)) {
    check(name + ' 包内 app.js 与源码一致（含实测行高修复）', fs.existsSync(file) && fs.readFileSync(file, 'utf8') === appjs, fs.existsSync(file) ? '' : 'missing');
  }
  const iosBridge = fs.readFileSync(path.join(SRC, 'ios-bridge.js'), 'utf8');
  const hmBridge = fs.readFileSync(path.join(SRC, 'harmony-bridge.js'), 'utf8');
  check('iOS / 鸿蒙桥都加 android 类（共用 android.css 横屏两栏规则）',
    /classList\.add\('android', 'ios'\)/.test(iosBridge) && /classList\.add\('android', 'harmony'\)/.test(hmBridge));
  const copies = {
    android: path.join(ROOT, 'android', 'assets', 'www', 'android.css'),
    'android-pad': path.join(ROOT, 'android-pad', 'assets', 'www', 'android.css'),
    ios: path.join(ROOT, 'ios', 'Jingting2027', 'www', 'android.css'),
    harmony: path.join(ROOT, 'harmony', 'Jingting2027', 'entry', 'src', 'main', 'resources', 'rawfile', 'www', 'android.css')
  };
  for (const [name, file] of Object.entries(copies)) {
    check(name + ' 包内 android.css 与源码一致（已同步）', fs.existsSync(file) && fs.readFileSync(file, 'utf8') === acss, fs.existsSync(file) ? '' : 'missing');
  }
  check('iOS / 鸿蒙包内 android.css 均含手机横屏两栏规则',
    ['ios', 'harmony'].every((k) => fs.readFileSync(copies[k], 'utf8').includes('html.android:not(.pad) #playlist')));
  for (const [name, idx] of [
    ['ios', path.join(ROOT, 'ios', 'Jingting2027', 'www', 'index.html')],
    ['harmony', path.join(ROOT, 'harmony', 'Jingting2027', 'entry', 'src', 'main', 'resources', 'rawfile', 'www', 'index.html')]
  ]) {
    check(name + ' 包内 index.html 仍引用 android.css', fs.existsSync(idx) && fs.readFileSync(idx, 'utf8').includes('href="android.css"'));
  }

  console.log('\n汇总：PASS ' + passed + ' / FAIL ' + failed);
  win.close();
  app.exit(failed === 0 ? 0 : 1);
}

app.whenReady().then(() => main().catch((e) => { console.error(e); app.exit(2); }));
