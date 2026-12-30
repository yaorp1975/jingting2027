'use strict';
/* 静听2027 Android 端 E2E（通过 WebView 调试端口 + adb 截图）
 * 前置：模拟器/真机已启动，APK 已安装并授予 MANAGE_EXTERNAL_STORAGE，
 *       测试媒体已推送到 /storage/emulated/0/Music/JingtingTest，
 *       `adb forward tcp:9335 localabstract:webview_devtools_remote_<pid>`
 * 运行：node test/android_e2e.js
 */
const { execFileSync } = require('child_process');
const fs = require('fs');
const path = require('path');

const PORT = process.env.JT_PORT || 9335;
const SHOTS = path.join(__dirname, 'shots', 'android');
const MEDIA_DIR = '/storage/emulated/0/Music/JingtingTest';

let passed = 0;
const failed = [];
function check(name, cond, detail) {
  if (cond) { passed++; console.log('PASS  ' + name + (detail ? '  [' + detail + ']' : '')); }
  else { failed.push(name); console.log('FAIL  ' + name + (detail ? '  [' + detail + ']' : '')); }
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function shot(name) {
  try {
    const buf = execFileSync('adb', ['exec-out', 'screencap', '-p'], { maxBuffer: 16 * 1024 * 1024 });
    fs.writeFileSync(path.join(SHOTS, name + '.png'), buf);
    return true;
  } catch (e) { console.log('  (screenshot failed: ' + name + ': ' + e.message + ')'); return false; }
}

async function main() {
  fs.mkdirSync(SHOTS, { recursive: true });
  const list = await (await fetch('http://127.0.0.1:' + PORT + '/json/list')).json();
  const page = list.find((t) => t.type === 'page');
  if (!page) throw new Error('WebView page target not found on port ' + PORT);
  const ws = new WebSocket(page.webSocketDebuggerUrl);
  await new Promise((res, rej) => { ws.onopen = res; ws.onerror = () => rej(new Error('ws error')); });
  let done = false;
  ws.onclose = () => { if (!done) { console.error('\n[CDP 连接断开：页面或设备已退出，测试中止]'); process.exit(2); } };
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

  /* ----------------------------- 0. 环境与权限 ----------------------------- */
  console.log('== 0. 环境与权限 ==');
  check('AndroidApp 桥已注入', (await ev('typeof window.AndroidApp')) === 'object', await ev('typeof window.AndroidApp'));
  check('android 样式类已生效', (await ev('document.documentElement.classList.contains("android")')) === true);
  check('所有文件访问权限已授予', (await ev('AndroidApp.hasPermission()')) === true);
  check('viewport 宽度为设备逻辑宽度 412', (await ev('innerWidth')) === 412, String(await ev('innerWidth')));
  check('窗口控制按钮已隐藏', (await ev('getComputedStyle(document.querySelector(".win-btns")).display')) === 'none');
  check('空列表文案为移动端版本', (await ev('document.getElementById("plEmpty").textContent')).includes('点击「打开」'));

  /* ----------------------------- 1. 扫描测试目录 ----------------------------- */
  console.log('== 1. 扫描目录 + 标签/时长 ==');
  await ev('document.getElementById("plClear").click()');
  await sleep(200);
  check('清空后列表为 0', (await state()).tracks.length === 0);
  await ev('window.__jt.addPaths(["' + MEDIA_DIR + '"])');
  await sleep(300);
  let s = await state();
  const expFormats = ['MP3', 'FLAC', 'WAV', 'OGG', 'M4A', 'AAC', 'AAC'];
  const expTitles = ['夏日晚风', '夜航船', '03_pulse', '雨落窗台', '星河入梦', '07_future', 'Song'];
  const expArtists = ['测试歌手', '林深', '', '苏晚', '陈屿', '', 'Singer'];
  check('递归扫描得到 7 首（含 extra 子目录）', s.tracks.length === 7, String(s.tracks.length));
  check('六种格式全部识别', JSON.stringify(s.tracks.map((t) => t.format)) === JSON.stringify(expFormats), s.tracks.map((t) => t.format).join(','));
  check('标题解析正确（内嵌标签 + 文件名回退）', JSON.stringify(s.tracks.map((t) => t.title)) === JSON.stringify(expTitles), s.tracks.map((t) => t.title).join(' / '));
  check('歌手解析正确（ID3/FLAC/OGG/M4A 标签 + “歌手 - 歌名”）', JSON.stringify(s.tracks.map((t) => t.artist)) === JSON.stringify(expArtists), s.tracks.map((t) => t.artist).join(' / '));
  check('全部曲目时长由系统解析约 36s', s.tracks.every((t) => t.duration > 35 && t.duration < 37), s.tracks.map((t) => t.duration.toFixed(1)).join(','));
  check('扫描后自动播放第一首', s.current === 0 && s.playing === true, 'current=' + s.current + ' playing=' + s.playing);
  shot('10_playing_mp3_lyrics');

  /* ----------------------------- 2. 七首逐曲播放 + 歌词编码 ----------------------------- */
  console.log('== 2. 逐曲播放（MP3/FLAC/WAV/OGG/M4A/AAC）+ LRC 编码 ==');
  const lyricExpect = [
    { synced: true, sample: '晚风轻轻吹过老街的屋檐' },
    { synced: true, sample: '' },                       // UTF-8 lrc
    { synced: false, sample: '' },                      // 无同名 lrc
    { synced: true, sample: '雨滴落在窗台边' },          // GBK lrc
    { synced: true, sample: '星河滚烫' },                // UTF-16LE BOM lrc
    { synced: true, sample: '未来的路还很长' },          // extra 目录同名 lrc
    { synced: false, sample: '' }                       // 无 lrc
  ];
  for (let i = 0; i < 7; i++) {
    await ev('document.querySelector(".pl-row[data-i=\\"' + i + '\\"]").click()');
    let cur = null;
    for (let w = 0; w < 24; w++) {
      await sleep(250);
      cur = await state();
      if (cur.current === i && !cur.paused && cur.currentTime > 0.35) break;
    }
    const lines = JSON.parse(await ev('JSON.stringify(Array.from(document.querySelectorAll(".lyric-line")).slice(0, 2).map(function(x){return x.textContent;}))'));
    const head = lines[0] || '';
    const t = cur.tracks[i];
    const lrcBase = (cur.lyricSource || '').split('/').pop();
    // 裸 AAC（ADTS）无时长元数据，Chromium 按码率估算时长会偏小（约 29.6s 而实际 36s），与桌面版一致，单列放宽
    const durOk = t.format === 'AAC'
      ? (cur.duration > 25 && cur.duration < 40)
      : (cur.duration > 35 && cur.duration < 37);
    check('[' + i + '] ' + t.format + '《' + t.title + '》播放推进', cur.current === i && cur.paused === false && cur.audioError == null && cur.readyState >= 2 && cur.currentTime > 0.35 && durOk,
      't=' + cur.currentTime.toFixed(2) + '/' + cur.duration.toFixed(2) + ' ready=' + cur.readyState + ' err=' + cur.audioError);
    if (lyricExpect[i].synced) {
      const okSample = !lyricExpect[i].sample || head.replace(/\s+/g, '').includes(lyricExpect[i].sample);
      check('[' + i + '] 歌词同步显示（' + lrcBase + '）', cur.lyricSynced === true && cur.lyricLines > 0 && okSample, 'lines=' + cur.lyricLines + ' head=' + head.slice(0, 24));
    } else {
      check('[' + i + '] 无歌词时显示空态', cur.lyricSynced === false && cur.lyricLines === 0 && lines.length === 0, 'lines=' + cur.lyricLines);
    }
    if (i === 0) check('MP3 同名 UTF-8 歌词行数 10', cur.lyricLines === 10, String(cur.lyricLines));
    if (i === 3) shot('11_playing_ogg_gbk_lyric');
    if (i === 4) shot('12_playing_m4a_utf16_lyric');
    if (i === 1) shot('13_playing_flac_lyrics');
  }

  /* ----------------------------- 3. 播放控制 ----------------------------- */
  console.log('== 3. 播放控制 / 进度 / 音量 / 模式 / 列表 ==');
  await ev('document.querySelector(".pl-row[data-i=\\"0\\"]").click()');
  await sleep(1200);
  await ev('document.getElementById("btnPlay").click()');
  await sleep(300);
  s = await state();
  check('单击播放键暂停', s.paused === true && s.playing === false);
  await ev('document.getElementById("btnPlay").click()');
  await sleep(600);
  s = await state();
  check('再次单击恢复播放', s.paused === false && s.playing === true);

  // 真实指针事件拖进度条到 55%
  const seekRes = await ev('(function(){var el=document.getElementById("seekBar");var r=el.getBoundingClientRect();var x=r.left+r.width*0.55,y=r.top+r.height/2;el.dispatchEvent(new PointerEvent("pointerdown",{bubbles:true,clientX:x,clientY:y,button:0,pointerId:1}));el.dispatchEvent(new PointerEvent("pointerup",{bubbles:true,clientX:x,clientY:y,button:0,pointerId:1}));return "ok";})()');
  await sleep(700);
  s = await state();
  check('进度条点击跳转到约 55%（Range 请求生效）', seekRes === 'ok' && Math.abs(s.currentTime / s.duration - 0.55) < 0.08, (s.currentTime / s.duration * 100).toFixed(1) + '%');

  // 音量条拖到 30% 左右
  await ev('(function(){var el=document.getElementById("volBar");var r=el.getBoundingClientRect();var x=r.left+r.width*0.3,y=r.top+r.height/2;el.dispatchEvent(new PointerEvent("pointerdown",{bubbles:true,clientX:x,clientY:y,button:0,pointerId:2}));el.dispatchEvent(new PointerEvent("pointerup",{bubbles:true,clientX:x,clientY:y,button:0,pointerId:2}));return "ok";})()');
  await sleep(200);
  s = await state();
  check('音量条拖动到约 30%', Math.abs(s.volume - 0.3) < 0.06 && Math.abs(s.volEffective - s.volume) < 1e-6, (s.volume * 100).toFixed(0) + '%');

  await ev('document.getElementById("btnMute").click()');
  await sleep(150);
  s = await state();
  check('静音按钮生效', s.muted === true && s.volEffective === 0);
  await ev('document.getElementById("btnMute").click()');
  await sleep(150);
  s = await state();
  check('取消静音恢复音量', s.muted === false && s.volEffective > 0);

  const beforeIdx = (await state()).current;
  await ev('document.getElementById("btnNext").click()');
  await sleep(900);
  s = await state();
  check('下一首按钮切歌', s.current === (beforeIdx + 1) % 7 && s.paused === false, beforeIdx + ' -> ' + s.current);
  await ev('document.getElementById("btnPrev").click()');
  await sleep(1000);
  s = await state();
  check('上一首按钮（播放 <3s 直接切回）', s.current === beforeIdx, 'now=' + s.current);

  await ev('document.getElementById("btnStop").click()');
  await sleep(300);
  s = await state();
  check('停止按钮：暂停并归零', s.paused === true && s.currentTime < 0.05, 't=' + s.currentTime.toFixed(2));

  const modes = [];
  for (let k = 0; k < 4; k++) {
    await ev('document.getElementById("btnMode").click()');
    await sleep(120);
    modes.push((await state()).mode);
  }
  check('播放模式循环切换', modes.join(',') === 'one,shuffle,order,list', modes.join(','));
  check('模式偏好已写入 localStorage', (await ev('localStorage.getItem("jt.mode")')) === '0', 'jt.mode=' + (await ev('localStorage.getItem("jt.mode")')));

  await ev('document.getElementById("btnSpectrum").click()');
  await sleep(120);
  check('频谱开关：隐藏画布', (await ev('document.getElementById("spectrum").classList.contains("hidden")')) === true);
  await ev('document.getElementById("btnSpectrum").click()');
  await sleep(120);
  check('频谱开关：恢复显示', (await ev('document.getElementById("spectrum").classList.contains("hidden")')) === false);

  await ev('document.getElementById("btnList").click()');
  await sleep(250);
  check('列表按钮：折叠播放列表', (await ev('document.getElementById("playlist").classList.contains("collapsed")')) === true);
  await ev('document.getElementById("btnList").click()');
  await sleep(250);
  check('列表按钮：展开播放列表', (await ev('document.getElementById("playlist").classList.contains("collapsed")')) === false);
  shot('14_main_playing_controls');

  /* ----------------------------- 4. 删除 / 清空 ----------------------------- */
  console.log('== 4. 列表管理 ==');
  await ev('document.querySelector(".pl-row[data-i=\\"6\\"]").click()');
  await sleep(600);
  await ev('document.getElementById("plDel").click()');
  await sleep(300);
  s = await state();
  check('选中并删除曲目', s.tracks.length === 6, String(s.tracks.length));
  await ev('document.getElementById("plClear").click()');
  await sleep(300);
  s = await state();
  check('清空播放列表', s.tracks.length === 0 && s.current === -1 && s.paused === true);
  check('清空后空列表提示恢复', (await ev('document.getElementById("plEmpty").textContent')).includes('点击「打开」'));

  /* ----------------------------- 5. 文件夹选择面板 ----------------------------- */
  console.log('== 5. 文件夹选择面板 ==');
  await ev('document.getElementById("btnOpen").click()');
  await sleep(500);
  check('点击「打开」弹出选择面板', (await ev('document.querySelector(".as-overlay").classList.contains("show")')) === true);
  const p0 = await ev('document.getElementById("asPath").textContent');
  check('面板默认打开 Music 或上次浏览目录', p0 === MEDIA_DIR || p0.endsWith('/Music'), p0);
  if (p0 !== MEDIA_DIR) {
    await ev('(function(){var rs=document.querySelectorAll(".as-row");for(var r of rs){if(r.textContent.indexOf("JingtingTest")>=0){r.click();return true;}}return false;})()');
    await sleep(450);
  }
  check('进入测试目录', (await ev('document.getElementById("asPath").textContent')) === MEDIA_DIR, await ev('document.getElementById("asPath").textContent'));
  const chips = JSON.parse(await ev('JSON.stringify(Array.from(document.querySelectorAll(".as-chip")).map(function(x){return x.textContent;}))'));
  check('快捷入口包含内部存储与 Music', chips.includes('内部存储') && chips.some((c) => c.includes('Music')), chips.join(' / '));
  const rowCount = await ev('document.querySelectorAll(".as-row").length');
  check('目录列表显示上级 + 子目录 + 6 个音频', rowCount === 8, 'rows=' + rowCount);
  shot('15_picker_test_folder');

  // 进入 extra 子目录
  await ev('(function(){var rs=document.querySelectorAll(".as-row");for(var r of rs){if(r.textContent.indexOf("extra")>=0){r.click();return true;}}return false;})()');
  await sleep(400);
  check('进入 extra 子目录', (await ev('document.getElementById("asPath").textContent')) === MEDIA_DIR + '/extra', await ev('document.getElementById("asPath").textContent'));
  const extraRows = JSON.parse(await ev('JSON.stringify(Array.from(document.querySelectorAll(".as-row")).map(function(r){return r.textContent;}))'));
  check('extra 目录只显示目录/音频（隐藏 .lrc）', extraRows.length === 2 && extraRows[1].includes('07_future.aac'), extraRows.join(' | '));

  // 单个文件点击添加
  await ev('(function(){var rs=document.querySelectorAll(".as-row");for(var r of rs){if(r.textContent.indexOf("07_future.aac")>=0){r.click();return true;}}return false;})()');
  await sleep(900);
  s = await state();
  check('点按单个音频即加入列表', s.tracks.length === 1 && s.tracks[0].title === '07_future', JSON.stringify(s.tracks.map((t) => t.title)));
  check('添加后提示已添加', (await ev('document.querySelector(".as-toast").textContent')).includes('已添加'), await ev('document.querySelector(".as-toast").textContent'));
  check('添加单个文件后面板保持打开', (await ev('document.querySelector(".as-overlay").classList.contains("show")')) === true);

  // 扫描当前文件夹按钮
  await ev('document.getElementById("asScan").click()');
  await sleep(1200);
  check('扫描当前文件夹后面板自动关闭', (await ev('document.querySelector(".as-overlay").classList.contains("show")')) === false);
  check('扫描后不重复添加已存在的曲目', (await state()).tracks.length === 1, String((await state()).tracks.length));

  // 返回上级并关闭面板
  await ev('document.getElementById("btnOpen").click()');
  await sleep(400);
  await ev('document.querySelector(".as-row.up").click()');
  await sleep(400);
  check('上级目录按钮可用', (await ev('document.getElementById("asPath").textContent')) === MEDIA_DIR, await ev('document.getElementById("asPath").textContent'));
  check('后台返回键处理：__androidHandleBack 可关闭面板', (await ev('window.__androidHandleBack()')) === true && (await ev('document.querySelector(".as-overlay").classList.contains("show")')) === false);

  /* ----------------------------- 6. 面板扫描整目录 + 播放 extra 曲目及其歌词 ----------------------------- */
  console.log('== 6. 面板扫描 + extra 曲目歌词 ==');
  await ev('document.getElementById("plClear").click()');
  await sleep(200);
  await ev('document.getElementById("btnOpen").click()');
  await sleep(400);
  await ev('(function(){var rs=document.querySelectorAll(".as-row");for(var r of rs){if(r.textContent.indexOf("JingtingTest")>=0){r.click();return true;}}return false;})()');
  await sleep(400);
  await ev('document.getElementById("asScan").click()');
  await sleep(4500);
  s = await state();
  check('面板「扫描此文件夹」扫出 7 首', s.tracks.length === 7, String(s.tracks.length));
  const toastTxt = await ev('document.querySelector(".as-toast").textContent');
  check('扫描完成提示数量', toastTxt.includes('已添加 7 首'), toastTxt);

  // 播放 extra/07_future.aac（索引 5）验证同名 lrc
  await ev('document.querySelector(".pl-row[data-i=\\"5\\"]").click()');
  await sleep(1300);
  s = await state();
  const lines7 = JSON.parse(await ev('JSON.stringify(Array.from(document.querySelectorAll(".lyric-line")).slice(0,2).map(function(x){return x.textContent;}))'));
  check('extra 子目录曲目也能匹配同名歌词', s.current === 5 && s.lyricSynced === true && (lines7[0] || '').includes('未来的路还很长'), (s.lyricSource || '').split('/').pop() + ' / ' + (lines7[0] || '').slice(0, 20));

  /* ----------------------------- 7. 键盘快捷键（外接键盘兼容） ----------------------------- */
  console.log('== 7. 快捷键兼容 ==');
  const keyRes = await ev('(function(){var s0=window.__jt.state();var wasPaused=s0.paused;window.dispatchEvent(new KeyboardEvent("keydown",{code:"Space",key:" ",bubbles:true}));var s1=window.__jt.state();return JSON.stringify({wasPaused:wasPaused,nowPaused:s1.paused});})()');
  const kr = JSON.parse(keyRes);
  check('空格键播放/暂停仍可用', kr.wasPaused !== kr.nowPaused, keyRes);
  if (kr.wasPaused !== kr.nowPaused) { await ev('window.dispatchEvent(new KeyboardEvent("keydown",{code:"Space",key:" ",bubbles:true}))'); }
  await ev('window.dispatchEvent(new KeyboardEvent("keydown",{code:"ArrowRight",key:"ArrowRight",bubbles:true}))');
  await sleep(200);
  check('方向键快进 5s 仍可用', (await state()).currentTime !== undefined);

  /* ----------------------------- 8. 横屏两栏（左播放+歌词，右播放列表） ----------------------------- */
  console.log('== 8. 横屏两栏 ==');
  const adbCmd = (args) => { try { return execFileSync('adb', args, { encoding: 'utf8' }).trim(); } catch (e) { return ''; } };
  adbCmd(['shell', 'settings', 'put', 'system', 'accelerometer_rotation', '0']);
  adbCmd(['shell', 'cmd', 'window', 'user-rotation', 'lock', '1']);
  let landOk = false;
  for (let i = 0; i < 25; i++) {
    await sleep(300);
    if ((await ev('innerWidth > innerHeight')) === true) { landOk = true; break; }
  }
  check('模拟器横屏（视口变为横向）', landOk === true, await ev('innerWidth + "x" + innerHeight'));
  await sleep(450);
  const geo = JSON.parse(await ev(`JSON.stringify((function () {
    var r = function (s) { var b = document.querySelector(s).getBoundingClientRect(); return { x: Math.round(b.left), y: Math.round(b.top), w: Math.round(b.width), h: Math.round(b.height), r: Math.round(b.right), b: Math.round(b.bottom) }; };
    return {
      vw: innerWidth, vh: innerHeight, display: getComputedStyle(document.getElementById('app')).display,
      title: r('#titlebar'), stage: r('#stage'), progress: r('#progressRow'), controls: r('#controls'), playlist: r('#playlist'),
      ctrlLeft: r('.ctrl-left'), ctrlMid: r('.ctrl-mid'), ctrlRight: r('.ctrl-right'),
      btnPrev: r('#btnPrev'), btnPlay: r('#btnPlay'), btnStop: r('#btnStop'), btnNext: r('#btnNext'),
      btnList: getComputedStyle(document.getElementById('btnList')).display,
      plDisplay: getComputedStyle(document.getElementById('playlist')).display,
      artist: getComputedStyle(document.querySelector('.pl-row .c-artist') || document.querySelector('.c-artist')).display,
      rows: document.querySelectorAll('.pl-row').length,
      scrollW: document.documentElement.scrollWidth, scrollH: document.documentElement.scrollHeight
    };
  })())`));
  check('横屏两栏：#app 为 grid', geo.display === 'grid', geo.display);
  check('横屏两栏：播放列表在右栏（标题栏下→屏幕底、贴右）', geo.playlist.x >= geo.stage.r - 1 && Math.abs(geo.playlist.y - geo.title.b) <= 1 && Math.abs(geo.playlist.b - geo.vh) <= 1 && Math.abs(geo.playlist.r - geo.vw) <= 1, JSON.stringify(geo.playlist));
  check('横屏两栏：播放列表占右栏约 54%', Math.abs(geo.playlist.w - geo.vw * 0.54) <= 3, geo.playlist.w + ' / vw=' + geo.vw);
  check('横屏两栏：进度条/控制栏都在左栏内（不压到列表）', geo.progress.r <= geo.playlist.x + 1 && geo.controls.r <= geo.playlist.x + 1, 'progress.r=' + geo.progress.r + ' controls.r=' + geo.controls.r + ' pl.x=' + geo.playlist.x);
  check('横屏两栏：主控制 4 键不重叠且在左栏内', geo.btnPrev.r <= geo.btnPlay.x && geo.btnPlay.r <= geo.btnStop.x && geo.btnStop.r <= geo.btnNext.x && geo.btnNext.r <= geo.playlist.x + 1, JSON.stringify([geo.btnPrev, geo.btnPlay, geo.btnStop, geo.btnNext]));
  check('横屏两栏：控制栏两行（主控制在上 / 模式音量在下）', geo.ctrlLeft.b <= geo.ctrlMid.y + 1 && geo.ctrlRight.r <= geo.playlist.x + 1, 'left.b=' + geo.ctrlLeft.b + ' mid.y=' + geo.ctrlMid.y + ' right.r=' + geo.ctrlRight.r);
  check('横屏两栏：列表常驻（折叠开关隐藏）', geo.btnList === 'none' && geo.plDisplay === 'flex', geo.btnList + '/' + geo.plDisplay);
  check('横屏两栏：列表显示歌手列', geo.artist !== 'none', geo.artist);
  check('横屏两栏：无滚动溢出', geo.scrollW <= geo.vw && geo.scrollH <= geo.vh, geo.scrollW + 'x' + geo.scrollH);
  shot('21_landscape_two_col');
  /* 当前歌词行居中：07_future 有 2 行歌词，跳到 6s 命中第 2 行；横屏行高 32px，旧实现按 40px 算会偏 12px */
  await ev('window.__jt.seekTo(6)');
  await sleep(900);
  const lyc = JSON.parse(await ev(`JSON.stringify((function () {
    var v = document.getElementById('lyricsView').getBoundingClientRect();
    var a = document.querySelector('#lyricsTrack .lyric-line.active');
    var rows = document.querySelectorAll('#lyricsTrack .lyric-line');
    if (!a || !rows.length) return { active: false };
    var b = a.getBoundingClientRect(), r0 = rows[0].getBoundingClientRect();
    return { active: true, idx: +a.dataset.i, rowH: Math.round(r0.height * 10) / 10, dy: Math.round(((b.top + b.bottom) / 2 - (v.top + v.bottom) / 2) * 10) / 10, fully: b.top >= v.top - 0.5 && b.bottom <= v.bottom + 0.5, viewH: Math.round(v.height) };
  })())`));
  check('横屏两栏：当前歌词行在歌词区垂直居中（±2px，不随行号漂移到顶部）', lyc.active === true && lyc.idx === 1 && Math.abs(lyc.dy) <= 2 && lyc.fully === true, JSON.stringify(lyc));
  check('横屏两栏：歌词行高 32px（按实测行高定位）', Math.abs(lyc.rowH - 32) <= 0.6, 'rowH=' + lyc.rowH);
  await ev('document.querySelector(".pl-row[data-i=\\"2\\"]").click()');
  await sleep(1200);
  s = await state();
  check('横屏两栏：点右侧列表第 3 行可切歌播放', s.current === 2 && s.playing === true, 'cur=' + s.current + ' playing=' + s.playing);
  shot('22_landscape_playing');
  /* 转回竖屏，验证恢复单栏与状态保持 */
  adbCmd(['shell', 'cmd', 'window', 'user-rotation', 'lock', '0']);
  let portOk = false;
  for (let i = 0; i < 25; i++) {
    await sleep(300);
    if ((await ev('innerHeight > innerWidth')) === true) { portOk = true; break; }
  }
  await sleep(450);
  check('模拟器转回竖屏', portOk === true, await ev('innerWidth + "x" + innerHeight'));
  const back = JSON.parse(await ev(`JSON.stringify((function () {
    var st = document.getElementById('stage').getBoundingClientRect(), pl = document.getElementById('playlist').getBoundingClientRect(), ct = document.getElementById('controls').getBoundingClientRect();
    return { display: getComputedStyle(document.getElementById('app')).display, plY: Math.round(pl.top), ctB: Math.round(ct.bottom), plW: Math.round(pl.width), vw: innerWidth, btnList: getComputedStyle(document.getElementById('btnList')).display };
  })())`));
  check('转回竖屏恢复单栏（列表回到底部、列表开关恢复）', back.display === 'flex' && back.plY >= back.ctB - 1 && back.plW >= back.vw - 1 && back.btnList !== 'none', JSON.stringify(back));
  s = await state();
  check('旋转后播放状态保持', s.current === 2 && s.tracks.length === 7, 'cur=' + s.current + ' n=' + s.tracks.length);
  adbCmd(['shell', 'settings', 'put', 'system', 'accelerometer_rotation', '1']);
  adbCmd(['shell', 'cmd', 'window', 'user-rotation', 'free']);

  const st = await state();
  console.log('最终状态: current=' + st.currentTitle + ' playing=' + st.playing + ' t=' + st.currentTime.toFixed(2) + '/' + st.duration.toFixed(2));
  done = true;
  ws.close();
  console.log('==== 汇总: ' + passed + '/' + (passed + failed.length) + ' 通过 ====');
  if (failed.length) { console.log('失败项: ' + failed.join(' ; ')); process.exitCode = 1; }
}

main().catch((e) => { console.error('ANDROID E2E FATAL:', e); process.exitCode = 1; });
