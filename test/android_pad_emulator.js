'use strict';
/* 静听2027 PAD — 模拟器实机(WebView)冒烟测试
 * 前置：模拟器已启动（wm size 1280x800 / wm density 160 模拟平板），
 *       dist/android-pad/静听2027-PAD.apk 已安装并授予 MANAGE_EXTERNAL_STORAGE，
 *       test/push 下的测试音乐已推到 /sdcard/Music/JingtingPad，
 *       `adb forward tcp:9336 localabstract:webview_devtools_remote_<pid>`
 * 运行：node test/android_pad_emulator.js
 */
const { execFileSync } = require('child_process');
const fs = require('fs');
const path = require('path');

const ADB = process.env.ADB || (process.env.LOCALAPPDATA ? path.join(process.env.LOCALAPPDATA, 'Android', 'Sdk', 'platform-tools', 'adb.exe') : 'adb');
const PORT = process.env.JT_PAD_PORT || 9336;
const SHOTS = path.join(__dirname, 'shots', 'android_pad');
const MEDIA_DIR = '/storage/emulated/0/Music/JingtingPad';

let passed = 0, failed = 0;
function check(name, ok, detail) {
  if (ok) passed++; else failed++;
  console.log((ok ? 'PASS  ' : 'FAIL  ') + name + (detail !== undefined && detail !== '' ? '  [' + detail + ']' : ''));
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
function adb(args) {
  return execFileSync(ADB, args, { encoding: 'utf8', env: Object.assign({}, process.env, { MSYS_NO_PATHCONV: '1' }) }).trim();
}
function shot(name) {
  try {
    const buf = execFileSync(ADB, ['exec-out', 'screencap', '-p'], { maxBuffer: 16 * 1024 * 1024 });
    fs.writeFileSync(path.join(SHOTS, name + '.png'), buf);
    return true;
  } catch (e) { console.log('  (screenshot failed: ' + e.message + ')'); return false; }
}

async function main() {
  fs.mkdirSync(SHOTS, { recursive: true });
  const list = await (await fetch('http://127.0.0.1:' + PORT + '/json/list')).json();
  const page = list.find((t) => t.type === 'page');
  if (!page) throw new Error('WebView page target not found on port ' + PORT);
  const ws = new WebSocket(page.webSocketDebuggerUrl);
  await new Promise((res, rej) => { ws.onopen = res; ws.onerror = () => rej(new Error('ws error')); });
  let mid = 0; const pend = new Map();
  ws.onmessage = (ev) => { const m = JSON.parse(ev.data); if (pend.has(m.id)) { pend.get(m.id)(m); pend.delete(m.id); } };
  const send = (method, params = {}) => new Promise((res) => { const i = ++mid; pend.set(i, res); ws.send(JSON.stringify({ id: i, method, params })); });
  const ev = async (expr) => {
    const r = await send('Runtime.evaluate', { expression: expr, returnByValue: true, awaitPromise: true });
    if (r.result && r.result.exceptionDetails) {
      const ex = r.result.exceptionDetails.exception;
      return 'EXC:' + (ex && ex.description ? ex.description : JSON.stringify(r.result.exceptionDetails));
    }
    return r.result && r.result.result ? r.result.result.value : undefined;
  };
  const state = async () => JSON.parse(await ev('JSON.stringify(window.__jt.state())'));

  console.log('== 0. 真机 WebView 环境 ==');
  check('PAD 应用已启动（WebView 页面加载）', page.url.indexOf('index.html') > 0, page.url);
  check('pad-bridge 生效：__PAD__ + html.pad', (await ev('window.__PAD__ === true && document.documentElement.classList.contains("pad")')) === true);
  check('平板视口识别为横屏', (await ev('document.documentElement.classList.contains("pad-landscape")')) === true, await ev('innerWidth + "x" + innerHeight'));
  check('AndroidApp 桥已注入 + 权限已授予', (await ev('typeof window.AndroidApp === "object" && AndroidApp.hasPermission() === true')) === true);
  check('旧设备/普通设备标记已计算', (await ev('typeof window.__PAD_LOWEND__ === "boolean"')) === true, await ev('JSON.stringify(window.__padInfo())'));
  const diagRaw = await ev('JSON.stringify(window.__padDiag ? window.__padDiag() : null)');
  let diag = null; try { diag = JSON.parse(diagRaw); } catch (e) { diag = null; }
  check('诊断 __padDiag()：WebView 版本 / 权限 / 特性可读', !!diag && diag.chrome > 0 && diag.hasPermission === true && diag.noPointerEvent === false, diagRaw);

  console.log('== 1. 横屏两栏布局（真实 WebView） ==');
  const layout = JSON.parse(await ev(`JSON.stringify((function () {
    var r = function (id) { var b = document.getElementById(id).getBoundingClientRect(); return { x: b.left, y: b.top, w: b.width, h: b.height, r: b.right, b: b.bottom }; };
    return {
      display: getComputedStyle(document.getElementById('app')).display,
      vw: innerWidth, vh: innerHeight,
      stage: r('stage'), playlist: r('playlist'), controls: r('controls'), progress: r('progressRow'), title: r('titlebar'),
      btnList: getComputedStyle(document.getElementById('btnList')).display,
      playW: Math.round(document.getElementById('btnPlay').getBoundingClientRect().width),
      seekH: Math.round(document.getElementById('seekBar').getBoundingClientRect().height),
      spectrumDisplay: getComputedStyle(document.getElementById('spectrum')).display,
      styleLoaded: getComputedStyle(document.getElementById('app')).display === 'grid',
      overflowW: document.documentElement.scrollWidth, overflowH: document.documentElement.scrollHeight
    };
  })())`));
  check('1280 宽横屏：双栏 grid 生效', layout.display === 'grid' && layout.vw >= 1200 && layout.vw <= 1300, JSON.stringify({ display: layout.display, vw: layout.vw, vh: layout.vh }));
  check('左栏舞台 + 右栏列表（列表约占右半屏、通到底部）', layout.stage.w > 540 && layout.stage.w < 640 && layout.playlist.x >= layout.stage.w - 1 && Math.abs(layout.playlist.r - layout.vw) <= 2 && layout.playlist.h >= layout.vh * 0.75,
    'stage=' + layout.stage.w.toFixed(0) + ' playlist=' + layout.playlist.w.toFixed(0) + 'x' + layout.playlist.h.toFixed(0));
  check('进度条与控制栏不越过列表分界线', layout.progress.r <= layout.playlist.x + 1 && layout.controls.r <= layout.playlist.x + 1);
  check('横屏隐藏列表开关；默认频谱关闭', layout.btnList === 'none' && layout.spectrumDisplay === 'none', layout.btnList + ' / ' + layout.spectrumDisplay);
  check('大触控尺寸：播放键 ≥58 / 进度条 ≥28', layout.playW >= 58 && layout.seekH >= 28, 'play=' + layout.playW + ' seekH=' + layout.seekH);
  check('页面无滚动溢出', layout.overflowW <= layout.vw && layout.overflowH <= layout.vh, layout.overflowW + 'x' + layout.overflowH);

  console.log('== 2. 扫描与真实播放 ==');
  await ev('document.getElementById("plClear").click()');
  await sleep(250);
  await ev('window.__jt.addPaths(["' + MEDIA_DIR + '"])');
  await sleep(1400);
  let s = await state();
  check('扫描 7 首（含 extra 子目录）并自动播放第 1 首', s.tracks.length === 7 && s.current === 0 && s.playing === true, 'n=' + s.tracks.length + ' cur=' + s.current + ' playing=' + s.playing);
  check('标签解析：标题/歌手/格式', s.tracks[0].format === 'MP3' && s.tracks[1].format === 'FLAC' && s.tracks[2].format === 'WAV', s.tracks.map((t) => t.format).join(','));
  check('当前曲自动加载同名 .lrc 歌词', s.lyricLines >= 8 && s.lyricSynced === true, 'lines=' + s.lyricLines);
  await sleep(1200);
  s = await state();
  check('原生 MediaPlayer 真实播放推进（currentTime > 0.5s）', s.playing === true && s.currentTime > 0.5, 'pos=' + Number(s.currentTime).toFixed(2));
  check('播放中歌词行高亮（卡拉OK 同步）', s.lyricActive >= 0 && (await ev('!!document.querySelector(".lyric-line.active")')) === true, 'active=' + s.lyricActive);
  shot('emulator_1280x800_playing');
  /* 跳到曲目中段（30s，第 9 行歌词）：旧实现按固定 40px 累乘会让当前行上漂几十像素、跑出歌词区 */
  await ev('window.__jt.seekTo(29)');
  await sleep(900);
  s = await state();
  const lyc = JSON.parse(await ev(`JSON.stringify((function () {
    var v = document.getElementById('lyricsView').getBoundingClientRect();
    var a = document.querySelector('#lyricsTrack .lyric-line.active');
    var rows = document.querySelectorAll('#lyricsTrack .lyric-line');
    if (!a || !rows.length) return { active: false };
    var b = a.getBoundingClientRect(), r0 = rows[0].getBoundingClientRect();
    return { active: true, idx: +a.dataset.i, rowH: Math.round(r0.height * 10) / 10, dy: Math.round(((b.top + b.bottom) / 2 - (v.top + v.bottom) / 2) * 10) / 10, fully: b.top >= v.top - 0.5 && b.bottom <= v.bottom + 0.5, viewH: Math.round(v.height) };
  })())`));
  check('跳到曲目中段后当前歌词行（第 9 行）仍垂直居中（±2px）', s.lyricActive === 8 && lyc.active === true && lyc.idx === 8 && Math.abs(lyc.dy) <= 2, JSON.stringify(Object.assign({ state: s.lyricActive }, lyc)));
  check('真 WebView 歌词行高 34px 且当前行完整可见（不被顶部裁掉）', Math.abs(lyc.rowH - 34) <= 0.6 && lyc.fully === true, JSON.stringify(lyc));
  shot('emulator_1280x800_lyric_center');
  await ev('document.getElementById("btnNext").click()');
  await sleep(900);
  s = await state();
  check('点下一首切到第 2 首并继续播放', s.current === 1 && s.playing === true, 'cur=' + s.current + ' pos=' + Number(s.currentTime).toFixed(2));
  await ev('document.querySelectorAll(".pl-row")[3].click()');
  await sleep(700);
  s = await state();
  check('点列表行切到第 4 首', s.current === 3 && s.playing === true, 'cur=' + s.current);
  await ev('document.getElementById("btnPlay").click()');
  await sleep(350);
  check('暂停生效', (await state()).playing === false);
  await ev('document.getElementById("btnPlay").click()');
  await sleep(500);
  check('继续播放生效', (await state()).playing === true);

  console.log('== 3. 文件夹居中弹窗 ==');
  await ev('document.getElementById("plAdd").click()');
  await sleep(500);
  const panel = JSON.parse(await ev(`JSON.stringify((function () {
    var p = document.querySelector('.as-panel').getBoundingClientRect();
    var rows = document.querySelectorAll('.as-row');
    var b = document.querySelector('.as-btn').getBoundingClientRect();
    return { show: document.querySelector('.as-overlay').classList.contains('show'), x: p.left, y: p.top, w: p.width, h: p.height, cx: p.left + p.width / 2, cy: p.top + p.height / 2, rows: rows.length, rowH: rows[0] ? rows[0].getBoundingClientRect().height : 0, btnH: b.height };
  })())`));
  check('打开文件夹面板', panel.show === true);
  check('弹窗居中（视口中心 ±28px）且宽 ≤ 640', Math.abs(panel.cx - layout.vw / 2) <= 28 && Math.abs(panel.cy - layout.vh / 2) <= 28 && panel.w <= 640, 'center=' + panel.cx.toFixed(0) + ',' + panel.cy.toFixed(0) + ' w=' + panel.w.toFixed(0));
  check('面板行高 ≥ 50 / 按钮 ≥ 46', panel.rowH >= 50 && panel.btnH >= 46, 'row=' + panel.rowH.toFixed(0) + ' btn=' + panel.btnH.toFixed(0));
  shot('emulator_1280x800_panel');
  check('返回键拦截可关闭面板', (await ev('window.__androidHandleBack && window.__androidHandleBack()')) === true && (await ev('document.querySelector(".as-overlay").classList.contains("show")')) === false);

  console.log('== 4. 切到竖屏（800×1280）==');
  try { adb(['shell', 'wm', 'size', '800x1280']); } catch (e) { console.log('  wm size failed: ' + e.message); }
  await sleep(900);
  const portrait = JSON.parse(await ev(`JSON.stringify((function () {
    var r = function (id) { var b = document.getElementById(id).getBoundingClientRect(); return { x: b.left, y: b.top, w: b.width, h: b.height, b: b.bottom }; };
    return { display: getComputedStyle(document.getElementById('app')).display, vw: innerWidth, vh: innerHeight, playlist: r('playlist'), stage: r('stage'), btnList: getComputedStyle(document.getElementById('btnList')).display };
  })())`));
  check('竖屏变单栏（非 grid）', portrait.display === 'flex', portrait.display + ' ' + portrait.vw + 'x' + portrait.vh);
  check('竖屏列表在底部且占满宽度', portrait.playlist.y >= portrait.stage.b - 1 && portrait.playlist.w >= portrait.vw - 1, JSON.stringify(portrait.playlist));
  check('竖屏列表开关恢复显示', portrait.btnList !== 'none', portrait.btnList);
  s = await state();
  check('旋转后播放状态保持（第 4 首）', s.current === 3 && s.tracks.length === 7, 'cur=' + s.current);
  shot('emulator_800x1280_portrait');
  /* 还原为平板横屏尺寸 */
  try { adb(['shell', 'wm', 'size', '1280x800']); } catch (e) { /* ignore */ }
  await sleep(600);

  ws.close();
  console.log('\n汇总：PASS ' + passed + ' / FAIL ' + failed);
  process.exit(failed === 0 ? 0 : 1);
}

main().catch((e) => { console.error(e); process.exit(2); });
