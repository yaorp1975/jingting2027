'use strict';
/* 静听2027 PAD — 平板布局与交互测试（Electron 模拟 WebView + 注入 AndroidApp 假桥）
 * 覆盖：低端机识别、默认关闭频谱、横屏两栏 grid 布局、控件触控尺寸、竖屏单栏、播放列表/歌词、
 *       文件夹弹窗居中、不溢出屏幕；并截图到 test/shots/android_pad/。
 * 运行：env -u ELECTRON_RUN_AS_NODE -u NODE_OPTIONS ./node_modules/electron/dist/electron.exe test/android_pad_layout.js
 */
const { app, BrowserWindow } = require('electron');
const http = require('http');
const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..');
const WWW = path.join(ROOT, 'android-pad', 'assets', 'www');
const SHOTS = path.join(__dirname, 'shots', 'android_pad');
require(path.join(ROOT, 'android-pad', 'sync-www.js')).sync();

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.png': 'image/png'
};

const MOCK_JS = `
(function () {
  window.__capturedErrors = 0;
  window.addEventListener('error', function (e) { window.__capturedErrors = (window.__capturedErrors || 0) + 1; window.__lastError = e.message; });
  window.addEventListener('unhandledrejection', function (e) { window.__capturedErrors = (window.__capturedErrors || 0) + 1; window.__lastError = 'rejection: ' + (e.reason && e.reason.message || e.reason); });
  /* 模拟旧平板：4 核 / 2GB 内存 → pad-bridge 应自动加 html.lowend */
  try {
    Object.defineProperty(navigator, 'hardwareConcurrency', { configurable: true, get: function () { return 4; } });
    Object.defineProperty(navigator, 'deviceMemory', { configurable: true, get: function () { return 2; } });
  } catch (e) { window.__mockPropErr = String(e); }

  var TRACKS = [
    ['夏日晚风', '测试歌手', 'MP3', 216],
    ['夜航船', '林深', 'FLAC', 241],
    ['03_pulse', '', 'WAV', 198],
    ['雨落窗台', '苏晚', 'OGG', 225],
    ['星河入梦', '陈屿', 'M4A', 259],
    ['07_future', '', 'AAC', 187],
    ['Song', 'Singer', 'AAC', 203]
  ];
  var LRC = '[00:00.00]夏日晚风 轻轻吹过\\n[00:12.50]吹动窗前的风铃\\n[00:25.00]远处的灯火闪烁\\n[00:40.00]把心事交给晚风\\n[01:00.00]静听2027 陪着你\\n';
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
      return JSON.stringify({ path: '/storage/emulated/0/Music/' + n.replace(/\.[^.]+$/, '') + '.lrc', text: LRC });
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

function serve() {
  return new Promise((resolve) => {
    const srv = http.createServer((req, res) => {
      try {
        let p = decodeURIComponent((req.url || '/').split('?')[0]);
        if (p === '/harness.html') {
          let html = fs.readFileSync(path.join(WWW, 'index.html'), 'utf8');
          const anchor = '<script src="lrc.js"></script>';
          if (!html.includes(anchor)) throw new Error('index.html anchor not found');
          html = html.replace(anchor, '<script src="/__pad_mock.js"></script>\n' + anchor);
          res.writeHead(200, { 'Content-Type': MIME['.html'] });
          res.end(html);
          return;
        }
        if (p === '/__pad_mock.js') {
          res.writeHead(200, { 'Content-Type': MIME['.js'] });
          res.end(MOCK_JS);
          return;
        }
        if (p === '/') p = '/index.html';
        const file = path.join(WWW, p.replace(/^\/+/, ''));
        if (!file.startsWith(WWW) || !fs.existsSync(file)) { res.writeHead(404); res.end('not found'); return; }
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

async function main() {
  fs.mkdirSync(SHOTS, { recursive: true });
  const { srv, port } = await serve();
  const win = new BrowserWindow({
    width: 1300, height: 860, show: true, frame: false, useContentSize: true,
    webPreferences: { offscreen: false, backgroundThrottling: false }
  });
  const wc = win.webContents;
  wc.debugger.attach('1.3');
  const cdp = (method, params) => wc.debugger.sendCommand(method, params || {});

  async function setViewport(w, h) {
    await cdp('Emulation.setDeviceMetricsOverride', {
      width: w, height: h, deviceScaleFactor: 1, mobile: false, screenWidth: w, screenHeight: h
    });
    await sleep(260);
  }
  async function ev(expr) {
    return wc.executeJavaScript(expr);
  }
  async function shot(name) {
    await sleep(220);
    wc.invalidate();
    await sleep(120);
    const img = await wc.capturePage();
    fs.writeFileSync(path.join(SHOTS, name + '.png'), img.toPNG());
  }

  await win.loadURL('http://127.0.0.1:' + port + '/harness.html');
  await sleep(700);
  /* 首次加载 localStorage 被 seed：清掉后再刷新，验证 pad-bridge 的首次默认值（频谱关闭） */
  await ev('localStorage.clear()');
  await setViewport(1280, 800);
  await win.loadURL('http://127.0.0.1:' + port + '/harness.html');
  await sleep(700);

  /* ---------------- 0. PAD 识别与旧设备流畅模式 ---------------- */
  console.log('== 0. PAD 识别 / 低端机判定 / 默认值 ==');
  check('pad-bridge 生效：__PAD__ 与 html.pad', (await ev('window.__PAD__ === true && document.documentElement.classList.contains("pad")')) === true);
  check('旧平板自动进入流畅模式（4 核 2GB → html.lowend）', (await ev('document.documentElement.classList.contains("lowend") && window.__PAD_LOWEND__ === true')) === true,
    await ev('JSON.stringify(window.__padInfo())'));
  check('横屏标记 pad-landscape', (await ev('document.documentElement.classList.contains("pad-landscape")')) === true);
  check('视口为 1280×800', (await ev('innerWidth + "x" + innerHeight')) === '1280x800');
  check('默认关闭频谱（本地存储=0、画布隐藏、按钮未激活）', (await ev('localStorage.getItem("jt.spectrum") === "0" && document.getElementById("spectrum").classList.contains("hidden") && !document.getElementById("btnSpectrum").classList.contains("active")')) === true);
  check('频谱画布已隐藏', (await ev('getComputedStyle(document.getElementById("spectrum")).display')) === 'none');
  check('舞台装饰层已移除（无光束/光晕）', (await ev('getComputedStyle(document.querySelector(".stage-bg")).display')) === 'none');
  check('低端模式关闭光盘旋转与均衡器动画', (await ev('getComputedStyle(document.getElementById("disc")).animationName')) === 'none');
  check('Android 桥与 window.api 正常', (await ev('typeof window.AndroidApp === "object" && typeof window.api.scanPaths === "function"')) === true);
  check('移动端空列表文案', (await ev('document.getElementById("plEmpty").textContent')).includes('点击「打开」'));

  /* ---------------- 1. 横屏两栏布局 ---------------- */
  console.log('== 1. 横屏两栏布局 ==');
  const layout = JSON.parse(await ev(`JSON.stringify((function () {
    var r = function (id) { var b = document.querySelector(id).getBoundingClientRect(); return { x: b.left, y: b.top, w: b.width, h: b.height, r: b.right, b: b.bottom }; };
    return {
      appDisplay: getComputedStyle(document.getElementById('app')).display,
      vw: innerWidth, vh: innerHeight,
      app: r('#app'), title: r('#titlebar'), stage: r('#stage'), progress: r('#progressRow'), controls: r('#controls'), playlist: r('#playlist'),
      btnList: getComputedStyle(document.getElementById('btnList')).display,
      scrollW: document.documentElement.scrollWidth, scrollH: document.documentElement.scrollHeight
    };
  })())`));
  check('#app 为 grid 双栏', layout.appDisplay === 'grid', layout.appDisplay);
  check('左侧舞台占左半栏', Math.abs(layout.stage.x) < 1 && layout.stage.w >= 560 && layout.stage.w <= 620 && layout.stage.w < layout.vw * 0.5, 'w=' + layout.stage.w.toFixed(1));
  check('右侧播放列表从标题栏下方通到屏幕底部', layout.playlist.x >= layout.stage.x + layout.stage.w - 1 && Math.abs(layout.playlist.r - layout.vw) <= 1 && layout.playlist.y <= layout.title.b + 1 && Math.abs(layout.playlist.b - layout.vh) <= 1,
    JSON.stringify(layout.playlist));
  check('进度条与控制栏都在左栏内（不压到列表）', layout.progress.r <= layout.playlist.x + 1 && layout.controls.r <= layout.playlist.x + 1);
  check('播放列表占右栏约 54% 宽', layout.playlist.w >= layout.vw * 0.5 && layout.playlist.w <= layout.vw * 0.58, 'w=' + layout.playlist.w.toFixed(1));
  check('横屏隐藏「列表」开关（双栏常驻）', layout.btnList === 'none', layout.btnList);
  check('页面无横向/纵向滚动溢出', layout.scrollW <= layout.vw && layout.scrollH <= layout.vh, layout.scrollW + 'x' + layout.scrollH);

  /* ---------------- 2. 触控尺寸 ---------------- */
  console.log('== 2. 触控目标尺寸 ==');
  const sizes = JSON.parse(await ev(`JSON.stringify((function () {
    var m = function (sel) { var el = document.querySelector(sel); if (!el) return null; var b = el.getBoundingClientRect(); return { w: Math.round(b.width), h: Math.round(b.height) }; };
    return {
      play: m('#btnPlay'), prev: m('#btnPrev'), next: m('#btnNext'),
      seek: m('#seekBar'), mode: m('#btnMode'), open: m('#btnOpen'), mute: m('#btnMute'), vol: m('#volBar'),
      plBtn: m('#plAdd'), rowDel: m('.pl-row .row-del')
    };
  })())`));
  check('播放键 ≥ 58px', sizes.play.w >= 58 && sizes.play.h >= 58, JSON.stringify(sizes.play));
  check('上一首/下一首 ≥ 44px', sizes.prev.w >= 44 && sizes.next.w >= 44, JSON.stringify(sizes.prev));
  check('进度条触控高度 ≥ 28px', sizes.seek.h >= 28, JSON.stringify(sizes.seek));
  check('模式/打开胶囊按钮高度 ≥ 38px', sizes.mode.h >= 38 && sizes.open.h >= 38, JSON.stringify(sizes.mode));
  check('音量按钮 ≥ 40px / 音量条 ≥ 28px', sizes.mute.w >= 40 && sizes.vol.h >= 28, JSON.stringify(sizes.vol));

  /* 真机反馈：旧 WebView（Chrome 62）里 grid + place-items:center 会把图标挤到按钮最左侧 → 全部改 flex 居中 */
  const iconPos = JSON.parse(await ev(`JSON.stringify((function () {
    function off(btn, ic) {
      var b = document.querySelector(btn), i = b && b.querySelector(ic);
      if (!b || !i) return null;
      var rb = b.getBoundingClientRect(), ri = i.getBoundingClientRect();
      return {
        dx: Math.round(((ri.left + ri.width / 2) - (rb.left + rb.width / 2)) * 10) / 10,
        dy: Math.round(((ri.top + ri.height / 2) - (rb.top + rb.height / 2)) * 10) / 10,
        disp: getComputedStyle(b).display
      };
    }
    return {
      prev: off('#btnPrev', '.ic'), play: off('#btnPlay', '.ic'), stop: off('#btnStop', '.ic'), next: off('#btnNext', '.ic'),
      mute: off('#btnMute', '.ic'), spec: off('#btnSpectrum', '.ic')
    };
  })())`));
  const worst = Object.keys(iconPos).reduce((m, k) => Math.max(m, Math.abs(iconPos[k].dx), Math.abs(iconPos[k].dy)), 0);
  check('按钮图标在按钮内水平/垂直居中（|偏移| ≤ 1.5px）', worst <= 1.5,
    Object.keys(iconPos).map((k) => k + ':' + iconPos[k].dx + ',' + iconPos[k].dy).join(' '));
  check('圆形按钮用 flex 居中（display:flex，不用 grid + place-items）',
    ['prev', 'play', 'stop', 'next', 'mute'].every((k) => iconPos[k].disp === 'flex'),
    ['prev', 'play', 'stop', 'next', 'mute'].map((k) => k + '=' + iconPos[k].disp).join(','));

  /* ---------------- 3. 播放列表 / 歌词 / 播放交互 ---------------- */
  console.log('== 3. 列表 / 歌词 / 播放 ==');
  await ev('window.__jt.addPaths(["/storage/emulated/0/Music"])');
  await sleep(600);
  let st = JSON.parse(await ev('JSON.stringify(window.__jt.state())'));
  check('扫描得到 7 首并开始播放第 1 首', st.tracks.length === 7 && st.current === 0 && st.playing === true, 'n=' + st.tracks.length + ' cur=' + st.current + ' playing=' + st.playing);
  check('当前曲标题/歌手显示正确', (await ev('document.getElementById("nowTitle").textContent + "|" + document.getElementById("nowArtist").textContent')).indexOf('夏日晚风|测试歌手') === 0,
    await ev('document.getElementById("nowTitle").textContent + "|" + document.getElementById("nowArtist").textContent'));
  check('列表右侧显示歌手与格式列', (await ev('getComputedStyle(document.querySelector(".pl-row .c-artist")).display !== "none" && getComputedStyle(document.querySelector(".pl-row .c-fmt")).display !== "none"')) === true);
  check('列表 7 行，行高 ≥ 44px', (await ev('document.querySelectorAll(".pl-row").length')) === 7 && parseFloat(await ev('getComputedStyle(document.querySelector(".pl-row")).height')) >= 44, 'h=' + await ev('getComputedStyle(document.querySelector(".pl-row")).height'));
  check('歌词已加载并高亮当前行', (await ev('document.querySelectorAll(".lyric-line").length')) >= 5 && (await ev('!!document.querySelector(".lyric-line.active")')) === true,
    'lines=' + (await ev('document.querySelectorAll(".lyric-line").length')) + ' err=' + (await ev('window.__lastError || ""')) + ' dbg=' + (await ev('JSON.stringify({lrc: window.__jt.state().lyricsText && window.__jt.state().lyricsText.slice(0, 12), lrcPath: window.__jt.state().currentLrcPath})')));
  await ev('window.__androidPlayerEvent({ ev: "pos", pos: 14000, dur: 216000 })');
  await sleep(250);
  await shot('landscape_1280x800_playing');
  check('播放键显示为暂停图标', (await ev('document.querySelector("#iconPlay use").getAttribute("href")')) === '#i-pause');
  /* 当前歌词行居中（PAD 宽屏下 CSS 行高 34px，旧实现按固定 40px 累乘会让当前行随行号上漂） */
  await sleep(400);
  const lyc = JSON.parse(await ev(`JSON.stringify((function () {
    var v = document.getElementById('lyricsView').getBoundingClientRect();
    var a = document.querySelector('#lyricsTrack .lyric-line.active');
    var rows = document.querySelectorAll('#lyricsTrack .lyric-line');
    if (!a || !rows.length) return { active: false };
    var b = a.getBoundingClientRect(), r0 = rows[0].getBoundingClientRect();
    return { active: true, idx: +a.dataset.i, rowH: Math.round(r0.height * 10) / 10, dy: Math.round(((b.top + b.bottom) / 2 - (v.top + v.bottom) / 2) * 10) / 10, fully: b.top >= v.top - 0.5 && b.bottom <= v.bottom + 0.5, viewH: Math.round(v.height) };
  })())`));
  check('当前歌词行（第 2 行）在歌词区垂直居中（±2px，按实测行高 34px 定位）', lyc.active === true && lyc.idx === 1 && Math.abs(lyc.dy) <= 2 && Math.abs(lyc.rowH - 34) <= 0.6, JSON.stringify(lyc));
  check('当前歌词行完整可见（不被顶部裁掉）', lyc.fully === true, JSON.stringify(lyc));
  await ev('document.getElementById("btnNext").click()');
  await sleep(300);
  st = JSON.parse(await ev('JSON.stringify(window.__jt.state())'));
  check('点下一首切到第 2 首', st.current === 1, 'cur=' + st.current);
  await ev('document.querySelectorAll(".pl-row")[4].click()');
  await sleep(300);
  st = JSON.parse(await ev('JSON.stringify(window.__jt.state())'));
  check('点列表第 5 行直接播放', st.current === 4, 'cur=' + st.current);
  const beforeMode = await ev('window.__jt.state().mode');
  await ev('document.getElementById("btnMode").click()');
  check('播放模式可切换', (await ev('window.__jt.state().mode')) !== beforeMode);
  await ev('document.getElementById("btnPlay").click()');
  await sleep(200);
  check('点播放/暂停可暂停', JSON.parse(await ev('JSON.stringify(window.__jt.state())')).playing === false);
  await ev('document.getElementById("btnPlay").click()');
  await sleep(250);

  /* 打开频谱：验证开启后仍在左栏内 */
  await ev('document.getElementById("btnSpectrum").click()');
  await sleep(350);
  check('手动可开启频谱（画布在左栏内）', (await ev('getComputedStyle(document.getElementById("spectrum")).display')) !== 'none' &&
    JSON.parse(await ev('JSON.stringify(document.querySelector("#spectrum").getBoundingClientRect().toJSON())')).right <= layout.playlist.x + 1);
  await ev('document.getElementById("btnSpectrum").click()');
  await sleep(120);

  /* 列表折叠状态在横屏仍保持双栏 */
  await ev('document.getElementById("playlist").classList.add("collapsed"); document.getElementById("app").classList.add("list-collapsed")');
  await sleep(150);
  const folded = JSON.parse(await ev('JSON.stringify((function(){var s=document.getElementById("stage").getBoundingClientRect();var p=document.getElementById("playlist").getBoundingClientRect();return {stageW:s.width,plW:p.width,plDisplay:getComputedStyle(document.getElementById("playlist")).display};})())'));
  check('横屏下列表折叠状态被忽略（仍双栏）', folded.plDisplay === 'flex' && folded.plW > layout.vw * 0.5 && folded.stageW < layout.vw * 0.5, JSON.stringify(folded));
  await ev('document.getElementById("playlist").classList.remove("collapsed"); document.getElementById("app").classList.remove("list-collapsed")');

  /* ---------------- 4. 文件夹弹窗（居中大面板） ---------------- */
  console.log('== 4. 文件夹选择弹窗 ==');
  await ev('document.getElementById("plAdd").click()');
  await sleep(350);
  const panel = JSON.parse(await ev(`JSON.stringify((function () {
    var p = document.querySelector('.as-panel').getBoundingClientRect();
    var rows = document.querySelectorAll('.as-row');
    var b = document.querySelector('.as-btn').getBoundingClientRect();
    return { show: document.querySelector('.as-overlay').classList.contains('show'), x: p.left, y: p.top, w: p.width, h: p.height, cx: p.left + p.width / 2, cy: p.top + p.height / 2, rows: rows.length, rowH: rows[0] ? rows[0].getBoundingClientRect().height : 0, btnH: b.height };
  })())`));
  check('点「＋ 添加」打开文件夹面板', panel.show === true);
  check('弹窗水平/垂直居中', Math.abs(panel.cx - 640) <= 24 && Math.abs(panel.cy - 400) <= 24, 'center=' + panel.cx.toFixed(0) + ',' + panel.cy.toFixed(0));
  check('弹窗尺寸适合平板（宽 ≤ 640、高度 60%~85% 屏高）', panel.w <= 640 && panel.w >= 520 && panel.h >= 480 && panel.h <= 680, panel.w.toFixed(0) + 'x' + panel.h.toFixed(0));
  check('面板行高 ≥ 50px、按钮 ≥ 46px', panel.rowH >= 50 && panel.btnH >= 46, 'row=' + panel.rowH.toFixed(0) + ' btn=' + panel.btnH.toFixed(0));
  await shot('landscape_1280x800_panel');
  /* 进入 Music 文件夹再返回 */
  await ev('(function(){var rows=document.querySelectorAll(".as-row"); for (var i=0;i<rows.length;i++){ if(rows[i].textContent.indexOf("Music")>=0){ rows[i].click(); return true; } } return false;})()');
  await sleep(250);
  check('目录可进入子文件夹（Music 下 2 首）', (await ev('document.querySelectorAll(".as-row.audio, .as-row .as-ic.audio").length')) >= 2, String(await ev('document.querySelectorAll(".as-ic.audio").length')));
  check('拦截返回键关闭面板', (await ev('window.__androidHandleBack && window.__androidHandleBack()')) === true && (await ev('document.querySelector(".as-overlay").classList.contains("show")')) === false);

  /* ---------------- 5. 竖屏单栏 ---------------- */
  console.log('== 5. 竖屏（800×1280）==');
  await setViewport(800, 1280);
  await sleep(350);
  const portrait = JSON.parse(await ev(`JSON.stringify((function () {
    var r = function (id) { var b = document.getElementById(id).getBoundingClientRect(); return { x: b.left, y: b.top, w: b.width, h: b.height, b: b.bottom }; };
    return {
      display: getComputedStyle(document.getElementById('app')).display,
      vw: innerWidth, vh: innerHeight,
      stage: r('stage'), playlist: r('playlist'), controls: r('controls'), title: r('titlebar'),
      btnList: getComputedStyle(document.getElementById('btnList')).display,
      scrollW: document.documentElement.scrollWidth, scrollH: document.documentElement.scrollHeight,
      rowH: document.querySelector('.pl-row').getBoundingClientRect().height,
      play: r('btnPlay').w
    };
  })())`));
  check('竖屏回到单栏（非 grid）', portrait.display === 'flex', portrait.display);
  check('竖屏列表在底部、占满宽度', portrait.playlist.y >= portrait.stage.b - 1 && portrait.playlist.w >= portrait.vw - 1 && portrait.playlist.b <= portrait.vh + 1, JSON.stringify(portrait.playlist));
  check('竖屏「列表」开关可用', portrait.btnList !== 'none', portrait.btnList);
  check('竖屏无溢出滚动', portrait.scrollW <= portrait.vw && portrait.scrollH <= portrait.vh, portrait.scrollW + 'x' + portrait.scrollH);
  check('竖屏触控尺寸保持大号（行高 ≥ 44、播放键 ≥ 58）', portrait.rowH >= 44 && portrait.play >= 58, 'row=' + portrait.rowH.toFixed(0) + ' play=' + portrait.play.toFixed(0));
  await shot('portrait_800x1280');

  /* 恢复横屏，检查旋转不丢播放状态 */
  await setViewport(1280, 800);
  await sleep(300);
  st = JSON.parse(await ev('JSON.stringify(window.__jt.state())'));
  check('旋转回横屏保持曲目/播放状态', st.current === 4 && st.tracks.length === 7, 'cur=' + st.current);

  const errs = await ev('window.__capturedErrors || 0');
  check('页面无未捕获脚本错误', errs === 0, String(errs));

  srv.close();
  console.log('\n汇总：PASS ' + passed + ' / FAIL ' + failed);
  win.close();
  app.exit(failed === 0 ? 0 : 1);
}

app.whenReady().then(() => main().catch((e) => { console.error(e); app.exit(2); }));
