'use strict';
/* 静听2027 鸿蒙桥接层 E2E（在 Electron 里模拟 ArkWeb 注入对象 HarmonyApp + 原生桥 + AVPlayer）
 * 运行：env -u ELECTRON_RUN_AS_NODE -u NODE_OPTIONS ./node_modules/electron/dist/electron.exe test/harmony_bridge_e2e.js
 * 验证的是会随 HAP 一起发布的前端逻辑（harmony-bridge.js + app.js）与原生协议是否对齐：
 *   window.api / 面板（异步 listDir/scan/import） / 原生音频适配器事件 / 锁屏媒体按键 / setQueue / sync 重连 / OGG 不支持自动跳曲
 */
const { app, BrowserWindow } = require('electron');
const http = require('http');
const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..');
const WWW = path.join(ROOT, 'harmony', 'Jingting2027', 'entry', 'src', 'main', 'resources', 'rawfile', 'www');
const MOCK_FILE = path.join(__dirname, 'harmony_mock', 'native_mock.js');
require(path.join(ROOT, 'harmony', 'sync-www.js')).sync();

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.png': 'image/png'
};

function serve() {
  return new Promise((resolve) => {
    const srv = http.createServer((req, res) => {
      try {
        let p = decodeURIComponent((req.url || '/').split('?')[0]);
        if (p === '/harness.html') {
          let html = fs.readFileSync(path.join(WWW, 'index.html'), 'utf8');
          const anchor = '<script src="lrc.js"></script>';
          if (!html.includes(anchor)) throw new Error('index.html anchor not found');
          html = html.replace(anchor, '<script src="/__harmony_mock.js"></script>\n' + anchor);
          res.writeHead(200, { 'Content-Type': MIME['.html'] });
          res.end(html);
          return;
        }
        if (p === '/__harmony_mock.js') {
          res.writeHead(200, { 'Content-Type': MIME['.js'] });
          res.end(fs.readFileSync(MOCK_FILE));
          return;
        }
        if (p === '/') p = '/index.html';
        const file = path.join(WWW, p.replace(/^\/+/, ''));
        if (!file.startsWith(WWW) || !fs.existsSync(file)) { res.writeHead(404); res.end('not found'); return; }
        res.writeHead(200, { 'Content-Type': MIME[path.extname(file)] || 'application/octet-stream' });
        res.end(fs.readFileSync(file));
      } catch (e) {
        res.writeHead(500);
        res.end(String(e));
      }
    });
    srv.listen(0, '127.0.0.1', () => resolve({ srv, port: srv.address().port }));
  });
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let passed = 0, failed = 0;
function check(name, ok, detail) {
  if (ok) passed++; else failed++;
  console.log((ok ? 'PASS ' : 'FAIL ') + name + (detail !== undefined && detail !== '' ? ' — ' + detail : ''));
}

let win = null;
function js(code) { return win.webContents.executeJavaScript(code, true); }

async function run() {
  const { srv, port } = await serve();
  win = new BrowserWindow({
    show: false,
    width: 390,
    height: 844,
    webPreferences: { contextIsolation: true, nodeIntegration: false, backgroundThrottling: false }
  });
  const pageErrors = [];
  win.webContents.on('console-message', (...args) => {
    const ev = args[0];
    let level = args[1], message = args[2];
    if (ev && typeof ev === 'object' && ev.message !== undefined) { level = ev.level; message = ev.message; }
    if (level === 3 || level === 'error' || level === 2) pageErrors.push(String(message));
  });
  await win.loadURL('http://127.0.0.1:' + port + '/harness.html');
  await sleep(400);

  await js(`
    window.__T = {
      qa: function (s) { return Array.prototype.slice.call(document.querySelectorAll(s)); },
      rowTexts: function () { return this.qa('#asList .as-row').map(function (x) { return x.textContent; }); },
      clickRow: function (text) {
        var r = this.qa('#asList .as-row').filter(function (x) { return x.textContent.indexOf(text) >= 0; })[0];
        if (!r) return false; r.click(); return true;
      },
      appToast: function () { var t = document.getElementById('toast'); return t ? t.textContent : ''; },
      panelToast: function () { var t = document.querySelector('.as-toast'); return t ? t.textContent : ''; },
      panelOpen: function () { var o = document.querySelector('.as-overlay'); return o ? o.classList.contains('show') : false; }
    };
    true;
  `);

  /* ==================== 0. 初始化 ==================== */
  console.log('== 0. 初始化与桥接注入 ==');
  let r = await js(`(function () {
    var a = window.api || {};
    var de = document.documentElement;
    var audio = document.getElementById('audio');
    return {
      hasApi: typeof a.scanPaths === 'function' && typeof a.lyricFor === 'function' && typeof a.readLyric === 'function' && typeof a.getInitialFiles === 'function',
      harmony: de.classList.contains('harmony'), androidCls: de.classList.contains('android'),
      flag: !!window.__HARMONY__, andFlag: !!window.__ANDROID__,
      picker: typeof window.__androidPicker === 'function',
      adapter: typeof window.__createNativeAudio === 'function',
      audioSrc: audio ? audio.getAttribute('src') || '' : 'missing',
      nowArtist: document.getElementById('nowArtist').textContent,
      plEmpty: document.getElementById('plEmpty').textContent,
      style: !!document.getElementById('harmony-style'),
      viewport: (document.querySelector('meta[name="viewport"]') || {}).getAttribute ? document.querySelector('meta[name="viewport"]').getAttribute('content') : '',
      tracks: window.__jt.state().tracks.length,
      hasApiWindow: !!window.HarmonyApp && typeof window.HarmonyApp.postMessage === 'function'
    };
  })()`);
  check('桥接注入：window.api / harmony 标记 / 原生面板入口 / 音频适配器', r.hasApi && r.harmony && r.androidCls && r.flag && r.andFlag && r.picker && r.adapter && r.hasApiWindow, JSON.stringify({ api: r.hasApi, harmony: r.harmony, picker: r.picker, adapter: r.adapter }));
  check('DOM <audio> 不参与播放（无 src，声音只走原生引擎）', r.audioSrc === '', 'src=' + r.audioSrc);
  check('鸿蒙初始文案与专属样式（含 viewport-fit=cover）', r.nowArtist.indexOf('从「文件管理」导入') >= 0 && r.plEmpty.indexOf('静听2027') >= 0 && r.style === true && r.viewport.indexOf('viewport-fit=cover') >= 0, r.nowArtist + ' | ' + r.viewport);
  check('初始播放列表为空', r.tracks === 0, 'tracks=' + r.tracks);

  r = await js(`(function () { document.getElementById('btnPlay').click(); return window.__T.appToast(); })()`);
  check('空列表点播放：提示先添加音乐', r.indexOf('请先点击「打开」添加音乐') >= 0, r);

  /* ==================== 1. 打开面板 / 目录浏览 ==================== */
  console.log('== 1. 打开面板与异步目录浏览 ==');
  r = await js(`(async function () {
    document.getElementById('btnOpen').click();
    await new Promise(function (res) { setTimeout(res, 260); });
    return {
      show: window.__T.panelOpen(), noperm: document.getElementById('asPanel').classList.contains('noperm'),
      path: document.getElementById('asPath').textContent,
      chips: window.__T.qa('#asChips .as-chip').map(function (c) { return c.textContent; }),
      rows: window.__T.rowTexts()
    };
  })()`);
  check('点「打开」弹出底部面板（无权限引导）', r.show === true && r.noperm === false, 'show=' + r.show);
  check('面板 chips = 静听2027 + Music + extra', r.chips.length === 3 && r.chips.indexOf('静听2027') >= 0 && r.chips.indexOf('Music') >= 0 && r.chips.indexOf('extra') >= 0, r.chips.join(' / '));
  check('默认进入 quick[0]=extra（上级 + 07 未来.aac）', r.path === '静听2027 › extra' && r.rows.length === 2 && r.rows[0].indexOf('上级目录') >= 0 && r.rows[1].indexOf('07 未来.aac') >= 0, r.path + ' rows=' + r.rows.join('|'));

  r = await js(`(async function () {
    window.__T.qa('#asChips .as-chip').filter(function (c) { return c.textContent === 'Music'; })[0].click();
    await new Promise(function (res) { setTimeout(res, 220); });
    return { path: document.getElementById('asPath').textContent, rows: window.__T.rowTexts() };
  })()`);
  check('点 chip 切到 Music：上级 + 5 首', r.path === '静听2027 › Music' && r.rows.length === 6 && r.rows[0].indexOf('上级目录') >= 0 && r.rows[1].indexOf('01 夏日晚风.mp3') >= 0, r.path + ' n=' + r.rows.length);

  /* ==================== 2. 点单曲 / 扫描 / 自动播放 ==================== */
  console.log('== 2. 单曲添加、首曲自动播放、扫描去重 ==');
  r = await js(`(async function () {
    window.__T.clickRow('上级目录');
    await new Promise(function (res) { setTimeout(res, 200); });
    var rootRows = window.__T.rowTexts();
    window.__T.clickRow('extra');
    await new Promise(function (res) { setTimeout(res, 200); });
    window.__T.clickRow('07 未来.aac');
    await new Promise(function (res) { setTimeout(res, 950); });
    var s = window.__jt.state(); var snap = window.__harmonyMock.snapshot();
    return {
      rootRows: rootRows, path: document.getElementById('asPath').textContent,
      added: s.tracks.length, cur: s.current, title: s.currentTitle, playing: s.playing, t: s.currentTime, dur: s.duration,
      toast: window.__T.panelToast(), panelOpen: window.__T.panelOpen(), engine: snap.engine, lastState: snap.lastState,
      lines: document.querySelectorAll('#lyricsTrack .lyric-line').length
    };
  })()`);
  check('根目录列表：2 个文件夹（Music、extra）', r.rootRows.length === 2 && r.rootRows.some((x) => x.indexOf('Music') >= 0) && r.rootRows.some((x) => x.indexOf('extra') >= 0), r.rootRows.join(' | '));
  check('点单曲「07 未来.aac」立即加入（面板保持打开）', r.added === 1 && r.cur === 0 && r.title === '未来' && r.panelOpen === true && r.toast.indexOf('已添加：07 未来.aac') >= 0, 'added=' + r.added + ' title=' + r.title + ' toast=' + r.toast);
  check('首曲加入后自动播放（原生引擎 playing）', r.playing === true && r.engine.state === 'started' && r.engine.path.indexOf('extra/07 未来.aac') >= 0 && r.t > 0.3 && r.dur === 32, JSON.stringify({ playing: r.playing, st: r.engine.state, t: +r.t.toFixed(2), dur: r.dur }));
  check('播放状态上报原生（锁屏标题/歌手）', r.lastState && r.lastState.playing === true && r.lastState.title === '未来' && r.lastState.artist === '李想', JSON.stringify(r.lastState));
  check('同名歌词自动匹配（未来 4 行）', r.lines === 4, 'lines=' + r.lines);

  r = await js(`(async function () {
    window.__T.clickRow('上级目录');
    await new Promise(function (res) { setTimeout(res, 220); });
    document.getElementById('asScan').click();
    await new Promise(function (res) { setTimeout(res, 950); });
    var s = window.__jt.state(); var snap = window.__harmonyMock.snapshot();
    return {
      tracks: s.tracks.length, titles: s.tracks.map(function (t) { return t.title; }), cur: s.current, title: s.currentTitle, playing: s.playing,
      toast: window.__T.panelToast(), panelOpen: window.__T.panelOpen(), queue: snap.queue
    };
  })()`);
  check('扫描根目录：新增 5 首（共 6 首，已添加的不重复）', r.tracks === 6 && r.titles[0] === '未来' && r.titles.indexOf('夏日晚风') > 0 && r.titles.indexOf('星河入梦') > 0, r.titles.join(','));
  check('扫描完成提示并自动关闭面板', r.toast.indexOf('已添加 5 首歌曲') >= 0 && r.panelOpen === false, r.toast);
  check('添加/扫描不打断当前播放', r.cur === 0 && r.playing === true && r.title === '未来', 'cur=' + r.cur + ' playing=' + r.playing);
  check('setQueue 队列快照（6 首，current=0，mode=list）', !!r.queue && r.queue.tracks.length === 6 && r.queue.current === 0 && r.queue.mode === 'list', r.queue ? ('n=' + r.queue.tracks.length + ' cur=' + r.queue.current + ' mode=' + r.queue.mode) : 'null');

  /* ==================== 3. 播放控制 ==================== */
  console.log('== 3. 下一首 / 暂停继续 / 跳转 / 音量 ==');
  r = await js(`(async function () {
    document.getElementById('btnNext').click();
    await new Promise(function (res) { setTimeout(res, 950); });
    var s = window.__jt.state(); var snap = window.__harmonyMock.snapshot();
    return {
      cur: s.current, title: s.currentTitle, playing: s.playing, t: s.currentTime, dur: s.duration,
      enginePath: snap.engine.path, engineState: snap.engine.state,
      lines: document.querySelectorAll('#lyricsTrack .lyric-line').length,
      lyricText: document.getElementById('lyricsTrack').textContent.slice(0, 60),
      nowTitle: document.getElementById('nowTitle').textContent, nowArtist: document.getElementById('nowArtist').textContent,
      chipFormat: document.getElementById('chipFormat').textContent
    };
  })()`);
  check('下一首：切到《夏日晚风》且原生引擎播放', r.cur === 1 && r.title === '夏日晚风' && r.playing === true && r.engineState === 'started' && r.enginePath.indexOf('01 夏日晚风.mp3') >= 0, 'cur=' + r.cur + ' ' + r.enginePath);
  check('切歌后歌词同步（4 行 + 内容）', r.lines === 4 && r.lyricText.indexOf('微风拂过耳边') >= 0, 'lines=' + r.lines);
  check('界面 now-bar 更新（歌名/歌手+专辑/格式）', r.nowTitle === '夏日晚风' && r.nowArtist === '林晚 · 夏日' && r.chipFormat === 'MP3', r.nowTitle + ' / ' + r.nowArtist + ' / ' + r.chipFormat);

  /* 进度条/时间随播放推进（原生引擎没有 <audio> 的 timeupdate，必须由 rAF 锚点 + timeupdate 桥接驱动） */
  r = await js(`(async function () {
    var fill = document.getElementById('seekFill'), knob = document.getElementById('seekKnob'), cur = document.getElementById('timeCur');
    var w0 = parseFloat(fill.style.width) || 0;
    var t0 = cur.textContent;
    await new Promise(function (res) { setTimeout(res, 1400); });
    var s = window.__jt.state();
    var w1 = parseFloat(fill.style.width) || 0, k1 = parseFloat(knob.style.left) || 0;
    return { w0: w0, w1: w1, k1: k1, t0: t0, t1: cur.textContent, t: s.currentTime, dur: s.duration, playing: s.playing };
  })()`);
  check('播放中进度条随进度推进（填充宽度增长）', r.w1 > r.w0 + 1.5 && r.w1 > 2, JSON.stringify({ w0: r.w0, w1: r.w1, t: +r.t.toFixed(2) }));
  check('进度条位置与当前时间一致（误差 < 2.5%）', Math.abs(r.w1 - Math.min(100, r.t / r.dur * 100)) < 2.5 && Math.abs(r.k1 - r.w1) < 0.5, JSON.stringify({ w1: r.w1, expect: +(r.t / r.dur * 100).toFixed(2), k1: r.k1 }));
  check('时间显示随播放推进（不再停在 00:00）', r.t1 !== '00:00' && r.t1 !== r.t0.length + 'x' && /^00:0[1-9]$/.test(r.t1), r.t0 + ' → ' + r.t1);

  r = await js(`(async function () {
    document.getElementById('btnPlay').click();
    await new Promise(function (res) { setTimeout(res, 350); });
    var s1 = window.__jt.state(); var e1 = window.__harmonyMock.snapshot();
    var tPaused = s1.currentTime;
    await new Promise(function (res) { setTimeout(res, 320); });
    var s2 = window.__jt.state();
    document.getElementById('btnPlay').click();
    await new Promise(function (res) { setTimeout(res, 520); });
    var s3 = window.__jt.state(); var e3 = window.__harmonyMock.snapshot();
    return {
      paused: s1.playing === false && s1.paused === true, eState1: e1.engine.state, last1: e1.lastState,
      drift: Math.abs(s2.currentTime - tPaused),
      resumed: s3.playing === true && s3.currentTime > tPaused + 0.25, eState3: e3.engine.state, last3: e3.lastState
    };
  })()`);
  check('暂停：原生引擎 paused、锁屏状态 paused', r.paused && r.eState1 === 'paused' && r.last1 && r.last1.playing === false, JSON.stringify({ paused: r.paused, st: r.eState1, last: r.last1 && r.last1.playing }));
  check('暂停期间进度不前进', r.drift < 0.05, 'drift=' + r.drift);
  check('继续播放：原生引擎恢复、进度前进、锁屏恢复', r.resumed && r.eState3 === 'started' && r.last3 && r.last3.playing === true, JSON.stringify({ resumed: r.resumed, st: r.eState3 }));

  r = await js(`(async function () {
    window.__jt.seekTo(10);
    await new Promise(function (res) { setTimeout(res, 320); });
    var s = window.__jt.state(); var e = window.__harmonyMock.snapshot();
    return { t: s.currentTime, engPos: e.engine.pos, engState: e.engine.state, playing: s.playing };
  })()`);
  check('拖动进度：原生引擎 seek 到 10s 附近并继续播放', r.engPos >= 9800 && r.engPos <= 10900 && r.t >= 9.9 && r.t <= 10.9 && r.engState === 'started' && r.playing === true, 'engPos=' + r.engPos + ' t=' + (+r.t).toFixed(2));

  r = await js(`(async function () {
    var v0 = window.__jt.state().volume;
    for (var i = 0; i < 3; i++) window.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', code: 'ArrowDown', bubbles: true }));
    await new Promise(function (res) { setTimeout(res, 220); });
    var s = window.__jt.state(); var e = window.__harmonyMock.snapshot();
    return { v0: v0, v: s.volume, engVol: e.engine.volume };
  })()`);
  check('音量键：状态音量 -15% 且同步到原生引擎', Math.abs(r.v - (r.v0 - 0.15)) < 0.011 && Math.abs(r.engVol - r.v) < 0.02, JSON.stringify({ v0: r.v0, v: r.v, engVol: r.engVol }));

  r = await js(`(async function () {
    document.getElementById('btnMute').click();
    await new Promise(function (res) { setTimeout(res, 220); });
    var s1 = window.__jt.state(); var e1 = window.__harmonyMock.snapshot();
    document.getElementById('btnMute').click();
    await new Promise(function (res) { setTimeout(res, 220); });
    var s2 = window.__jt.state(); var e2 = window.__harmonyMock.snapshot();
    return { muted: s1.muted, vol1: s1.volEffective, eng1: e1.engine.volume, muted2: s2.muted, vol2: s2.volEffective, eng2: e2.engine.volume };
  })()`);
  check('静音：原生引擎音量归零；取消静音恢复', r.muted === true && r.vol1 === 0 && r.eng1 === 0 && r.muted2 === false && r.eng2 > 0.1 && Math.abs(r.eng2 - r.vol2) < 0.02, JSON.stringify({ e1: r.eng1, e2: r.eng2 }));

  /* ==================== 4. 锁屏 / 控制中心 媒体按键 ==================== */
  console.log('== 4. 锁屏/耳机 媒体按键 ==');
  r = await js(`(async function () {
    window.__harmonyMock.remote('next');
    await new Promise(function (res) { setTimeout(res, 850); });
    var s1 = window.__jt.state();
    window.__harmonyMock.remote('toggle');
    await new Promise(function (res) { setTimeout(res, 350); });
    var s2 = window.__jt.state(); var e2 = window.__harmonyMock.snapshot();
    window.__harmonyMock.remote('toggle');
    await new Promise(function (res) { setTimeout(res, 480); });
    var s3 = window.__jt.state();
    window.__harmonyMock.remoteSeek(8);
    await new Promise(function (res) { setTimeout(res, 320); });
    var s4 = window.__jt.state(); var e4 = window.__harmonyMock.snapshot();
    window.__harmonyMock.remote('prev');
    await new Promise(function (res) { setTimeout(res, 650); });
    var s5 = window.__jt.state();
    window.__harmonyMock.remote('prev');
    await new Promise(function (res) { setTimeout(res, 850); });
    var s6 = window.__jt.state();
    return {
      cur1: s1.current, title1: s1.currentTitle, play1: s1.playing,
      pause2: s2.playing === false && e2.engine.state === 'paused',
      play3: s3.playing === true,
      t4: s4.currentTime, eng4: e4.engine.pos, engState4: e4.engine.state,
      cur5: s5.current, t5: s5.currentTime, cur6: s6.current, title6: s6.currentTitle, play6: s6.playing
    };
  })()`);
  check('锁屏「下一首」：切到《夜航船》并播放', r.cur1 === 2 && r.title1 === '夜航船' && r.play1 === true, 'cur=' + r.cur1 + ' ' + r.title1);
  check('锁屏「暂停」：原生引擎暂停', r.pause2 === true);
  check('锁屏「播放」：恢复播放', r.play3 === true);
  check('锁屏拖动进度：跳到 8s 附近', r.t4 >= 7.9 && r.t4 <= 8.9 && r.eng4 >= 7900 && r.eng4 <= 8900 && r.engState4 === 'started', 't=' + (+r.t4).toFixed(2) + ' eng=' + r.eng4);
  check('锁屏「上一首」：播放超过 3s 时先回到本曲开头', r.cur5 === 2 && r.t5 < 1.5, 'cur=' + r.cur5 + ' t=' + (+r.t5).toFixed(2));
  check('锁屏「上一首」（开头时）：切到《夏日晚风》并播放', r.cur6 === 1 && r.title6 === '夏日晚风' && r.play6 === true, 'cur=' + r.cur6 + ' ' + r.title6);

  /* ==================== 5. 播放模式 + setQueue ==================== */
  console.log('== 5. 播放模式与队列快照 ==');
  r = await js(`(async function () {
    document.getElementById('btnMode').click();
    await new Promise(function (res) { setTimeout(res, 620); });
    var m1 = window.__harmonyMock.snapshot().queue.mode; var s1 = window.__jt.state().mode;
    document.getElementById('btnMode').click();
    document.getElementById('btnMode').click();
    document.getElementById('btnMode').click();
    await new Promise(function (res) { setTimeout(res, 680); });
    var q2 = window.__harmonyMock.snapshot().queue;
    return { m1: m1, s1: s1, s2: window.__jt.state().mode, m2: q2.mode, cur: q2.current };
  })()`);
  check('切换模式同步原生（one → list）', r.s1 === 'one' && r.m1 === 'one' && r.s2 === 'list' && r.m2 === 'list' && r.cur === 1, JSON.stringify({ s1: r.s1, m1: r.m1, m2: r.m2 }));

  /* ==================== 6. 自然播完自动切歌（JS 存活路径） ==================== */
  console.log('== 6. 整首播完自动下一首 ==');
  r = await js(`(async function () {
    window.__harmonyMock.finish();
    await new Promise(function (res) { setTimeout(res, 780); });
    var s = window.__jt.state(); var snap = window.__harmonyMock.snapshot();
    return { cur: s.current, title: s.currentTitle, playing: s.playing, enginePath: snap.engine.path, engineState: snap.engine.state, lastState: snap.lastState };
  })()`);
  check('整首结束：自动切到《夜航船》并出声', r.cur === 2 && r.title === '夜航船' && r.playing === true && r.engineState === 'started' && r.enginePath.indexOf('02 夜航船.flac') >= 0, 'cur=' + r.cur + ' ' + r.enginePath);
  check('切歌后锁屏信息更新为《夜航船》', r.lastState && r.lastState.playing === true && r.lastState.title === '夜航船' && r.lastState.artist === '顾川', JSON.stringify(r.lastState));

  /* ==================== 7. 不支持的格式（OGG）报错并自动跳过 ==================== */
  console.log('== 7. OGG 不支持 → 报错并自动跳下一首 ==');
  r = await js(`(async function () {
    window.__harmonyMock.remote('next');
    await new Promise(function (res) { setTimeout(res, 750); });
    var s3 = window.__jt.state();
    window.__harmonyMock.remote('next');
    await new Promise(function (res) { setTimeout(res, 1400); });
    var s = window.__jt.state(); var snap = window.__harmonyMock.snapshot();
    return { t3: s3.currentTitle, cur: s.current, title: s.currentTitle, playing: s.playing, engine: snap.engine, toast: window.__T.appToast() };
  })()`);
  check('切到《03 电子脉冲》正常播放', r.t3 === '电子脉冲');
  check('OGG 报错提示并自动跳到《星河入梦》播放', r.cur === 5 && r.title === '星河入梦' && r.playing === true && r.engine.state === 'started' && r.engine.path.indexOf('05 星河入梦.m4a') >= 0 && r.toast.indexOf('无法播放') >= 0 && r.toast.indexOf('雨落窗台') >= 0, 'cur=' + r.cur + ' title=' + r.title + ' playing=' + r.playing + ' engine=' + r.engine.state + ' toast=' + r.toast);

  /* ==================== 8. 从「文件管理」导入 ==================== */
  console.log('== 8. 从「文件管理」导入（UIDocumentPicker 模拟） ==');
  r = await js(`(async function () {
    window.__harmonyMock.importMode = 'ok';
    document.getElementById('btnOpen').click();
    await new Promise(function (res) { setTimeout(res, 240); });
    var path0 = document.getElementById('asPath').textContent;
    var rows0 = window.__T.rowTexts(); var chips0 = window.__T.qa('#asChips .as-chip').length;
    document.getElementById('asImport').click();
    await new Promise(function (res) { setTimeout(res, 520); });
    var rows1 = window.__T.rowTexts(); var toast1 = window.__T.panelToast(); var path1 = document.getElementById('asPath').textContent;
    window.__T.clickRow('09 新歌.mp3');
    await new Promise(function (res) { setTimeout(res, 750); });
    var s = window.__jt.state(); var snap = window.__harmonyMock.snapshot();
    var last = s.tracks[s.tracks.length - 1];
    return { path0: path0, rows0: rows0, chips0: chips0, rows1: rows1, toast1: toast1, path1: path1,
      tracks: s.tracks.length, lastTitle: last ? last.title : null, cur: s.current, playing: s.playing, enginePath: snap.engine.path,
      toast2: window.__T.panelToast(), panelOpen: window.__T.panelOpen() };
  })()`);
  check('面板记住上次目录（根目录，2 个文件夹）', r.path0 === '静听2027' && r.rows0.length === 2 && r.chips0 === 3, r.path0 + ' rows=' + r.rows0.join('|'));
  check('从「文件管理」导入 2 个文件后刷新到根目录', r.path1 === '静听2027' && r.toast1.indexOf('已从「文件管理」导入 2 个文件') >= 0 && r.rows1.length === 3 && r.rows1.some((x) => x.indexOf('09 新歌.mp3') >= 0), r.toast1 + ' rows=' + r.rows1.join('|'));
  check('导入的歌曲点一下加入播放列表（第 7 首）', r.tracks === 7 && r.lastTitle === '新歌' && r.toast2.indexOf('已添加：09 新歌.mp3') >= 0 && r.panelOpen === true, 'tracks=' + r.tracks + ' toast=' + r.toast2);
  check('导入/添加不打断当前播放', r.cur === 5 && r.playing === true && r.enginePath.indexOf('05 星河入梦.m4a') >= 0, 'cur=' + r.cur + ' playing=' + r.playing);

  r = await js(`(async function () {
    window.__harmonyMock.importMode = 'reject';
    document.getElementById('asImport').click();
    await new Promise(function (res) { setTimeout(res, 260); });
    var t1 = window.__T.panelToast();
    window.__harmonyMock.importMode = 'cancel';
    document.getElementById('asImport').click();
    await new Promise(function (res) { setTimeout(res, 260); });
    var t2 = window.__T.panelToast();
    window.__harmonyMock.importMode = 'ok';
    document.getElementById('asClose').click();
    await new Promise(function (res) { setTimeout(res, 120); });
    return { t1: t1, t2: t2, open: window.__T.panelOpen() };
  })()`);
  check('导入不支持的文件：提示忽略数量、面板保持', r.t1.indexOf('已忽略 2 个不支持的文件') >= 0, r.t1);
  check('取消选择文件：不弹提示（沿用上一条提示）', r.t2 === r.t1);
  check('点 ✕ 关闭面板', r.open === false);

  /* ==================== 9. 重复扫描 / 空操作 ==================== */
  console.log('== 9. 重复扫描不重复添加 ==');
  r = await js(`(async function () {
    document.getElementById('btnOpen').click();
    await new Promise(function (res) { setTimeout(res, 260); });
    document.getElementById('asScan').click();
    await new Promise(function (res) { setTimeout(res, 950); });
    var s = window.__jt.state();
    return { tracks: s.tracks.length, toast: window.__T.panelToast(), open: window.__T.panelOpen(), cur: s.current, playing: s.playing };
  })()`);
  check('重复扫描：提示未新增、曲目数不变、面板关闭', r.tracks === 7 && r.toast.indexOf('未新增歌曲') >= 0 && r.open === false && r.cur === 5 && r.playing === true, r.toast + ' tracks=' + r.tracks);

  /* ==================== 10. 后台兜底后的 sync 重连 ==================== */
  console.log('== 10. 后台原生接管 → 回前台 sync 对齐（不重启进度） ==');
  r = await js(`(async function () {
    document.querySelector('.pl-row[data-i="1"]').click();
    await new Promise(function (res) { setTimeout(res, 850); });
    var s0 = window.__jt.state();
    var ok = window.__harmonyMock.nativeTakeOver(2);
    await new Promise(function (res) { setTimeout(res, 950); });
    var s = window.__jt.state(); var snap = window.__harmonyMock.snapshot();
    return { ok: ok, s0cur: s0.current, s0title: s0.currentTitle, s0playing: s0.playing,
      cur: s.current, title: s.currentTitle, playing: s.playing, t: s.currentTime,
      enginePath: snap.engine.path, engineState: snap.engine.state, engPos: snap.engine.pos,
      ack: window.__harmonyMock.syncAcks.slice(-1)[0], queueCur: snap.queue.current,
      lines: document.querySelectorAll('#lyricsTrack .lyric-line').length, nowTitle: document.getElementById('nowTitle').textContent };
  })()`);
  check('点列表行即播（index 1《夏日晚风》）', r.s0cur === 1 && r.s0title === '夏日晚风' && r.s0playing === true, 'cur=' + r.s0cur + ' ' + r.s0title);
  check('sync 后 JS 对齐到 index 2《夜航船》并保持播放', r.ok && r.cur === 2 && r.title === '夜航船' && r.playing === true && r.enginePath.indexOf('02 夜航船.flac') >= 0 && r.engineState === 'started', 'cur=' + r.cur + ' title=' + r.title + ' playing=' + r.playing);
  check('sync 不从头重播（沿用原生约 5s 进度）', r.t >= 4.9 && r.t < 9.5 && r.engPos >= 4800, 't=' + (+r.t).toFixed(2) + ' engPos=' + r.engPos);
  check('syncAck 回执与队列 current 对齐为 2', r.ack === 2 && r.queueCur === 2, 'ack=' + r.ack + ' queueCur=' + r.queueCur);
  check('sync 后歌词/标题同步为《夜航船》', r.lines === 3 && r.nowTitle === '夜航船', 'lines=' + r.lines + ' nowTitle=' + r.nowTitle);

  /* ==================== 11. 清空列表 & 面板关闭方式 ==================== */
  console.log('== 11. 清空列表与面板关闭 ==');
  r = await js(`(async function () {
    document.getElementById('plClear').click();
    await new Promise(function (res) { setTimeout(res, 750); });
    var s = window.__jt.state(); var snap = window.__harmonyMock.snapshot();
    return { tracks: s.tracks.length, cur: s.current, title: s.currentTitle, playing: s.playing,
      enginePath: snap.engine.path, engineState: snap.engine.state, lastState: snap.lastState, queue: snap.queue,
      nowTitle: document.getElementById('nowTitle').textContent, nowArtist: document.getElementById('nowArtist').textContent };
  })()`);
  check('清空：曲目 0、停止并卸载原生引擎', r.tracks === 0 && r.cur === -1 && r.playing === false && r.enginePath === '' && r.engineState === 'idle', JSON.stringify({ tracks: r.tracks, st: r.engineState, path: r.enginePath }));
  check('清空：setQueue 为空、锁屏信息清空、界面复位', !!r.queue && r.queue.tracks.length === 0 && r.lastState && r.lastState.title === '' && r.lastState.playing === false && r.nowTitle === '静听2027' && r.nowArtist.indexOf('从「文件管理」导入') >= 0, JSON.stringify({ q: r.queue && r.queue.tracks.length, ls: r.lastState, t: r.nowTitle }));

  r = await js(`(async function () {
    document.getElementById('btnOpen').click();
    await new Promise(function (res) { setTimeout(res, 240); });
    var open1 = window.__T.panelOpen();
    document.getElementById('asClose2').click();
    await new Promise(function (res) { setTimeout(res, 150); });
    var open2 = window.__T.panelOpen();
    document.getElementById('btnOpen').click();
    await new Promise(function (res) { setTimeout(res, 240); });
    document.getElementById('asPanel').parentNode.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    await new Promise(function (res) { setTimeout(res, 150); });
    var open3 = window.__T.panelOpen();
    return { open1: open1, open2: open2, open3: open3 };
  })()`);
  check('面板取消按钮与点遮罩均可关闭', r.open1 === true && r.open2 === false && r.open3 === false, JSON.stringify(r));

  /* ==================== 12. 播放列表持久化（关闭重开自动恢复） ==================== */
  console.log('== 12. 播放列表持久化：关闭重开自动恢复 ==');
  r = await js(`(async function () {
    window.__jt.addPaths(['/mock/files/Music']);
    for (var i = 0; i < 60; i++) { if (window.__jt.state().tracks.length === 5) break; await new Promise(function (res) { setTimeout(res, 80); }); }
    document.querySelector('.pl-row[data-i="1"]').click();
    await new Promise(function (res) { setTimeout(res, 700); });
    var saved = null; try { saved = JSON.parse(localStorage.getItem('jt.playlist.v1')); } catch (e) {}
    var s = window.__jt.state();
    return { n: s.tracks.length, cur: s.current, title: s.currentTitle, playing: s.playing,
      savedN: saved && saved.tracks.length, savedCur: saved && saved.current, savedTitles: saved ? saved.tracks.map(function (t) { return t.title; }) : [],
      hasUrl: !!(saved && saved.tracks.some(function (t) { return 'url' in t; })) };
  })()`);
  check('播放后播放列表写入存档（5 首 + 当前曲目 index）', r.n === 5 && r.savedN === 5 && r.savedCur === 1 && r.title === '夜航船', JSON.stringify({ n: r.n, cur: r.cur, savedN: r.savedN, savedCur: r.savedCur }));
  check('存档只存 path/元数据（不含会失效的 url）', r.hasUrl === false && r.savedTitles.join(',') === '夏日晚风,夜航船,电子脉冲,雨落窗台,星河入梦', r.savedTitles.join(','));

  /* 模拟关闭播放器重新打开：整页重载，原生引擎回到 idle */
  await js(`setTimeout(function () { location.reload(); }, 20); true`);
  await sleep(180);
  let okRestore = false;
  for (let i = 0; i < 80; i++) {
    try { okRestore = await js('!!(window.__jt && window.__harmonyMock && window.__jt.state().tracks.length === 5)'); } catch (e) { okRestore = false; }
    if (okRestore) break;
    await sleep(80);
  }
  await sleep(700);
  r = await js(`(function () {
    var s = window.__jt.state(); var snap = window.__harmonyMock.snapshot();
    return { n: s.tracks.length, cur: s.current, title: s.currentTitle, artist: s.tracks[1] && s.tracks[1].artist, playing: s.playing, paused: s.paused,
      lines: s.lyricLines, lyricSynced: s.lyricSynced,
      enginePath: snap.engine.path, engineState: snap.engine.state, engPos: snap.engine.pos,
      queue: snap.queue, nowTitle: document.getElementById('nowTitle').textContent, nowArtist: document.getElementById('nowArtist').textContent,
      plRows: document.querySelectorAll('#plRows .pl-row').length, playingRow: document.querySelectorAll('#plRows .pl-row.playing').length,
      savedCur: (JSON.parse(localStorage.getItem('jt.playlist.v1') || 'null') || {}).current };
  })()`);
  check('重开自动恢复 5 首与顺序/当前曲目《夜航船》', r.n === 5 && r.cur === 1 && r.title === '夜航船' && r.artist === '顾川' && r.nowTitle === '夜航船' && r.nowArtist.indexOf('顾川') >= 0 && r.plRows === 5 && r.playingRow === 1, JSON.stringify({ n: r.n, cur: r.cur, title: r.title, rows: r.plRows, pr: r.playingRow }));
  check('恢复后不自动出声（引擎 prepared/暂停，进度 0）', r.playing === false && r.paused === true && r.engineState !== 'started' && r.engPos === 0 && r.enginePath.indexOf('02 夜航船.flac') >= 0, JSON.stringify({ playing: r.playing, st: r.engineState, pos: r.engPos, path: r.enginePath }));
  check('恢复后歌词/锁屏队列/存档索引一致', r.lines === 3 && r.lyricSynced === true && !!r.queue && r.queue.tracks.length === 5 && r.queue.current === 1 && r.savedCur === 1, JSON.stringify({ lines: r.lines, q: r.queue && r.queue.current, savedCur: r.savedCur }));

  /* 存档里有歌已经被删：重开后自动跳过并回写精简列表 */
  await js(`(function () {
    var d = JSON.parse(localStorage.getItem('jt.playlist.v1'));
    d.tracks[3].path = '/mock/files/Music/99 已删除.mp3';
    localStorage.setItem('jt.playlist.v1', JSON.stringify(d));
    setTimeout(function () { location.reload(); }, 20);
    return true;
  })()`);
  await sleep(180);
  let okPrune = false;
  for (let i = 0; i < 80; i++) {
    try { okPrune = await js('!!(window.__jt && window.__harmonyMock && window.__jt.state().tracks.length === 4)'); } catch (e) { okPrune = false; }
    if (okPrune) break;
    await sleep(80);
  }
  await sleep(500);
  r = await js(`(function () {
    var s = window.__jt.state(); var d = JSON.parse(localStorage.getItem('jt.playlist.v1') || 'null');
    return { n: s.tracks.length, cur: s.current, title: s.currentTitle, titles: s.tracks.map(function (t) { return t.title; }).join(','), savedN: d && d.tracks.length, savedCur: d && d.current, saved: d ? d.tracks.map(function (t) { return t.title; }).join(',') : '' };
  })()`);
  check('已删除的文件重开时自动跳过（4 首，当前曲目仍对齐《夜航船》）', r.n === 4 && r.cur === 1 && r.title === '夜航船' && r.titles === '夏日晚风,夜航船,电子脉冲,星河入梦', JSON.stringify({ n: r.n, cur: r.cur, titles: r.titles }));
  check('精简后的列表回写存档', r.savedN === 4 && r.savedCur === 1 && r.saved === '夏日晚风,夜航船,电子脉冲,星河入梦', r.saved);

  await js(`document.getElementById('plClear').click(); true`);
  await sleep(300);
  r = await js(`(function () { return { n: window.__jt.state().tracks.length, raw: localStorage.getItem('jt.playlist.v1'), now: document.getElementById('nowTitle').textContent }; })()`);
  check('清空列表同时清除存档', r.n === 0 && r.raw === null && r.now === '静听2027', JSON.stringify(r));
  await js(`setTimeout(function () { location.reload(); }, 20); true`);
  await sleep(180);
  let okEmpty = false;
  for (let i = 0; i < 60; i++) { try { okEmpty = await js('!!(window.__jt && window.__harmonyMock)'); } catch (e) { okEmpty = false; } if (okEmpty) break; await sleep(80); }
  await sleep(450);
  r = await js(`(function () { var s = window.__jt.state(); return { n: s.tracks.length, cur: s.current, now: document.getElementById('nowTitle').textContent, nowArtist: document.getElementById('nowArtist').textContent }; })()`);
  check('清空后重开不回魂（空列表 + 初始文案）', r.n === 0 && r.cur === -1 && r.now === '静听2027' && r.nowArtist.indexOf('从「文件管理」导入') >= 0, JSON.stringify(r));

  /* ==================== 13. 页面错误 ==================== */
  const realErrors = pageErrors.filter((m) => !/favicon/i.test(m));
  check('页面无未捕获脚本错误', realErrors.length === 0, realErrors.slice(0, 3).join(' || '));

  console.log('\n汇总：PASS ' + passed + ' / FAIL ' + failed);
  win.destroy();
  srv.close();
  app.exit(failed > 0 ? 1 : 0);
}

app.whenReady().then(() => {
  run().catch((err) => {
    console.error('TEST RUNNER ERROR: ' + (err && err.stack ? err.stack : err));
    try { if (win) win.destroy(); } catch (e) { /* ignore */ }
    app.exit(1);
  });
});
