'use strict';
/* 静听2027 Android 端「原生音频引擎 / 音频质量」专项测试
 * 背景：旧版用 WebView <audio> + WebAudio 出声，息屏、亮屏、界面操作时会出现电流声、爆音、断流。
 * 现改为原生 MediaPlayer（AudioEngine）出声。本测试验证：
 *  - 原生引擎接管播放（<audio> 元素不再使用），JS 进度由原生位置驱动
 *  - 音频焦点：播放中持有 USAGE_MEDIA/GAIN；短暂失焦自动暂停并在恢复后自动续播；永久失焦/耳机拔出暂停且释放焦点
 *  - 息屏 / 亮屏 / 快速连续切换 / 界面操作期间：引擎始终保持 started，无 paused/prepared/error 事件，进度连续不跳变
 *  - 进度、音量（含静音）真实作用到原生引擎
 *  - 快速连续切歌、自然播完自动切歌、停止、清空后的资源回收
 * 前置：模拟器/真机已启动，APK 已安装并授予 MANAGE_EXTERNAL_STORAGE 与 POST_NOTIFICATIONS，
 *       测试媒体已推到 /storage/emulated/0/Music/JingtingTest，
 *       `adb forward tcp:9335 localabstract:webview_devtools_remote_<pid>`
 * 运行：node test/android_audio.js
 */
const { execFileSync } = require('child_process');
const fs = require('fs');
const path = require('path');

const PORT = process.env.JT_PORT || 9335;
const SHOTS = path.join(__dirname, 'shots', 'android');
const MEDIA_DIR = '/storage/emulated/0/Music/JingtingTest';
const ADB = process.env.ADB || (() => {
  const p = path.join(process.env.LOCALAPPDATA || '', 'Android', 'Sdk', 'platform-tools', process.platform === 'win32' ? 'adb.exe' : 'adb');
  return fs.existsSync(p) ? p : 'adb';
})();

let passed = 0;
const failed = [];
function check(name, cond, detail) {
  if (cond) { passed++; console.log('PASS  ' + name + (detail ? '  [' + detail + ']' : '')); }
  else { failed.push(name); console.log('FAIL  ' + name + (detail ? '  [' + detail + ']' : '')); }
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function adb(args) {
  try {
    return execFileSync(ADB, args, { encoding: 'utf8', maxBuffer: 32 * 1024 * 1024, stdio: ['ignore', 'pipe', 'ignore'] }).replace(/\r/g, '');
  } catch (e) { return ''; }
}
function wakefulness() {
  const m = adb(['shell', 'dumpsys', 'power']).match(/mWakefulness=(\w+)/);
  return m ? m[1] : 'unknown';
}
function wakeLockHeld() {
  const d = adb(['shell', 'dumpsys', 'power']);
  const i = d.indexOf('Wake Locks: size=');
  if (i < 0) return false;
  const j = d.indexOf('Suspend Blockers', i);
  const sec = d.slice(i, j > i ? j : i + 2000);
  return sec.includes("'jingting:playback'");
}
function focusInfo() {
  const d = adb(['shell', 'dumpsys', 'audio']);
  const i = d.indexOf('Audio Focus stack entries');
  if (i < 0) return { held: false, raw: '' };
  // 焦点栈以空行结束；后面的 Events log 里有历史请求记录，不能混进来
  const rest = d.slice(i);
  const blank = rest.search(/\r?\n[ \t]*\r?\n/);
  const sec = blank > 0 ? rest.slice(0, blank) : rest.slice(0, 1500);
  return {
    held: sec.includes('com.jingting.player'),
    mediaAttr: /usage=USAGE_MEDIA/.test(sec) && /content=CONTENT_TYPE_MUSIC/.test(sec),
    gain: /gain: GAIN/.test(sec),
    raw: sec.split('\n').filter((l) => l.includes('com.jingting.player')).join(' | ').slice(0, 200)
  };
}
function notifInfo() {
  const d = adb(['shell', 'dumpsys', 'notification', '--noredact']);
  const lines = d.split('\n');
  let record = null;
  for (let i = 0; i < lines.length; i++) {
    if (lines[i].includes('NotificationRecord') && lines[i].includes('pkg=com.jingting.player') && lines[i].includes('id=2027')) {
      record = lines.slice(i, i + 40).join('\n');
      break;
    }
  }
  if (!record) return { present: false };
  const title = (record.match(/android\.title=String \((.*?)\)/) || [])[1] || '';
  const actions = (record.match(/actions=(\d+)/) || [])[1] || '0';
  return { present: true, title: title, actions: Number(actions) };
}
function sessionInfo() {
  const d = adb(['shell', 'dumpsys', 'media_session']);
  const m = d.match(/state=PlaybackState \{state=(\w+)\((\d+)\), position=(\d+)/);
  return m ? { state: m[1], code: Number(m[2]), position: Number(m[3]) } : { state: 'none', code: -1, position: -1 };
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
  const engine = async () => JSON.parse(await ev('JSON.stringify(JSON.parse(AndroidApp.getEngineInfo()))'));
  const evNow = () => Date.now();
  async function waitFor(fn, timeoutMs, step) {
    const t0 = Date.now();
    let last = null;
    while (Date.now() - t0 < (timeoutMs || 4000)) {
      last = await fn();
      if (last) return last;
      await sleep(step || 150);
    }
    return last;
  }
  const debugAudio = (what) => ev('AndroidApp.debugAudio("' + what + '")');

  /* ----------------------------- 0. 准备 ----------------------------- */
  console.log('== 0. 准备与原生引擎接管 ==');
  check('通知权限已授予（POST_NOTIFICATIONS）', (await ev('AndroidApp.hasNotificationPermission()')) === true);
  check('debug 音频钩子可用（仅测试）', (await ev('typeof AndroidApp.debugAudio')) === 'function');
  adb(['shell', 'input', 'keyevent', 'KEYCODE_WAKEUP']);
  adb(['shell', 'cmd', 'statusbar', 'collapse']);
  adb(['shell', 'wm', 'dismiss-keyguard']);
  await sleep(600);
  await ev('window.__jt.stop(); document.getElementById("plClear").click();');
  await sleep(400);
  await ev('window.__jt.addPaths(["' + MEDIA_DIR + '"])');
  await sleep(300);
  let s = await state();
  check('测试曲库 7 首', s.tracks.length === 7, 'n=' + s.tracks.length);
  // 统一音量 80%，便于后续断言
  await ev('(function(){var el=document.getElementById("volBar");var r=el.getBoundingClientRect();var x=r.left+r.width*0.8,y=r.top+r.height/2;el.dispatchEvent(new PointerEvent("pointerdown",{bubbles:true,clientX:x,clientY:y,button:0,pointerId:9}));el.dispatchEvent(new PointerEvent("pointerup",{bubbles:true,clientX:x,clientY:y,button:0,pointerId:9}));return "ok";})()');
  await sleep(150);
  await ev('document.querySelector(\'.pl-row[data-i="0"]\').click()');
  await waitFor(async () => { const st = await state(); const e = await engine(); return st.playing && st.paused === false && e.state === 'started' && e.pos > 300; }, 5000);
  await sleep(300);

  s = await state();
  let e = await engine();
  const domAudio = JSON.parse(await ev('(function(){var a=document.getElementById("audio");return JSON.stringify({src:a.src||"",network:a.networkState,paused:a.paused,ready:a.readyState});})()'));
  check('播放由原生引擎驱动（engine=native, state=started）', e.engine === 'native' && e.state === 'started' && e.path === MEDIA_DIR + '/01_summer.mp3', JSON.stringify({ engine: e.engine, state: e.state, path: e.path }));
  check('原生引擎时长/位置正确（约 36s，已推进）', e.dur > 35000 && e.dur < 37000 && e.pos > 300, 'pos=' + e.pos + ' dur=' + e.dur);
  check('原生引擎已取得音频焦点', e.focus === true && e.active === true);
  check('DOM <audio> 元素未参与播放（无 src）', domAudio.src === '' && domAudio.network === 0, JSON.stringify(domAudio));
  check('页面状态由适配器提供（playing/readyState/duration）', s.playing === true && s.paused === false && s.readyState >= 2 && s.audioError === null && s.duration > 35 && s.duration < 37, 't=' + s.currentTime.toFixed(2) + ' dur=' + s.duration);
  const tA = s.currentTime, eA = e.pos / 1000;
  check('JS 进度与原生位置一致（差 < 1.2s）', Math.abs(tA - eA) < 1.2, 'js=' + tA.toFixed(2) + ' native=' + eA.toFixed(2));
  await sleep(1500);
  s = await state(); e = await engine();
  check('JS 进度随原生时间推进（1.5s 后 +1.0~2.2s）', s.currentTime - tA > 1.0 && s.currentTime - tA < 2.2, tA.toFixed(2) + ' → ' + s.currentTime.toFixed(2));
  check('原生位置同步推进', e.pos / 1000 - eA > 1.0 && e.pos / 1000 - eA < 2.2, eA.toFixed(2) + ' → ' + (e.pos / 1000).toFixed(2));

  /* ----------------------------- 1. 音频焦点 ----------------------------- */
  console.log('== 1. 音频焦点（USAGE_MEDIA / GAIN）==');
  let fi = focusInfo();
  check('播放中焦点栈有本应用且为 GAIN', fi.held === true && fi.gain === true, fi.raw);
  check('焦点属性为 USAGE_MEDIA + CONTENT_TYPE_MUSIC', fi.mediaAttr === true, fi.raw);
  let si = sessionInfo();
  check('MediaSession 状态为 PLAYING 且进度在走', si.state === 'PLAYING' && si.position > 0, JSON.stringify(si));
  const posBeforePause = (await engine()).pos;

  // 短暂失焦（来电/语音助手）：自动暂停 → 恢复后自动续播
  await debugAudio('focusTransient');
  let pausedOk = await waitFor(async () => { const st = await state(); const en = await engine(); return st.playing === false && st.paused === true && en.state === 'paused'; }, 3000);
  check('短暂失焦：自动暂停（引擎 paused，页面同步为暂停）', pausedOk === true, JSON.stringify({ state: (await engine()).state, playing: (await state()).playing }));
  await sleep(700);
  check('短暂失焦暂停后释放唤醒锁', wakeLockHeld() === false);
  let ni = notifInfo();
  check('短暂失焦后通知仍在且切到暂停按钮', ni.present === true && ni.title === '夏日晚风' && ni.actions === 3, JSON.stringify(ni));
  const pausedPos = (await engine()).pos;
  await sleep(900);
  check('暂停期间原生位置不再变化', Math.abs((await engine()).pos - pausedPos) < 120, pausedPos + ' → ' + (await engine()).pos);

  await debugAudio('focusGain');
  let resumed = await waitFor(async () => { const st = await state(); const en = await engine(); return st.playing === true && st.paused === false && en.state === 'started' && en.pos > pausedPos + 300; }, 4000);
  check('焦点恢复：自动续播且从暂停处继续（不回到 0）', resumed === true && (await engine()).pos >= pausedPos - 300, 'pausedAt=' + pausedPos + ' now=' + (await engine()).pos);
  check('续播后重新持有唤醒锁', wakeLockHeld() === true);
  check('续播后焦点仍为 GAIN', focusInfo().held === true);

  // 永久失焦（其他音乐 App 开始播放）：暂停并放弃焦点
  await debugAudio('focusLoss');
  let lostOk = await waitFor(async () => { const st = await state(); const en = await engine(); return st.playing === false && st.paused === true && en.state === 'paused'; }, 3000);
  check('永久失焦：自动暂停', lostOk === true, JSON.stringify({ state: (await engine()).state, playing: (await state()).playing }));
  check('永久失焦：释放音频焦点', focusInfo().held === false, focusInfo().raw);
  await sleep(1000);
  s = await state();
  check('永久失焦后保持暂停（不会自动续播）', s.playing === false && s.paused === true && (await engine()).state === 'paused', 'playing=' + s.playing);
  // 用户手动点播放 → 重新申请焦点并播放
  await ev('document.getElementById("btnPlay").click()');
  resumed = await waitFor(async () => { const st = await state(); const en = await engine(); return st.playing === true && en.state === 'started' && en.pos > 300; }, 4000);
  check('永久失焦后手动播放可恢复（重新取得焦点）', resumed === true && focusInfo().held === true);

  /* ----------------------------- 2. 耳机拔出（becoming noisy） ----------------------------- */
  console.log('== 2. 耳机拔出自动暂停 ==');
  const posBeforeNoisy = (await engine()).pos;
  await debugAudio('noisy');
  let noisyOk = await waitFor(async () => { const st = await state(); const en = await engine(); return st.playing === false && st.paused === true && en.state === 'paused'; }, 3000);
  check('耳机拔出：自动暂停', noisyOk === true, JSON.stringify({ state: (await engine()).state, playing: (await state()).playing }));
  check('耳机拔出：释放音频焦点', focusInfo().held === false);
  check('耳机拔出：释放唤醒锁', wakeLockHeld() === false);
  await ev('document.getElementById("btnPlay").click()');
  resumed = await waitFor(async () => { const st = await state(); const en = await engine(); return st.playing === true && en.state === 'started' && en.pos >= posBeforeNoisy - 200; }, 4000);
  check('拔出后手动播放从原位置继续', resumed === true, 'was=' + posBeforeNoisy + ' now=' + (await engine()).pos);

  /* ----------------------------- 3. 息屏 / 亮屏连续性 ----------------------------- */
  console.log('== 3. 息屏 / 亮屏连续性（无暂停、无重载、进度连续）==');
  await ev('(function(){window.__audioEvents=[]; if(!window.__origAPE){window.__origAPE=window.__androidPlayerEvent;} window.__androidPlayerEvent=function(ev){window.__audioEvents.push(ev.ev+(ev.reason?":"+ev.reason:"")); window.__origAPE(ev);}; return "hooked";})()');
  await ev('window.__audioEvents.length = 0');
  await sleep(300);
  let p0 = (await engine()).pos; let w0 = evNow();
  adb(['shell', 'input', 'keyevent', 'KEYCODE_SLEEP']);
  await sleep(900);
  check('屏幕已熄灭', wakefulness() === 'Asleep', wakefulness());
  await sleep(1100);
  let eMid = await engine();
  check('息屏中引擎保持 started（未暂停/未重载）', eMid.state === 'started' && eMid.focus === true, JSON.stringify({ state: eMid.state, pos: eMid.pos }));
  check('息屏中唤醒锁保持', wakeLockHeld() === true);
  adb(['shell', 'input', 'keyevent', 'KEYCODE_WAKEUP']);
  await sleep(1500);
  check('屏幕已点亮', wakefulness() === 'Awake', wakefulness());
  let p1 = (await engine()).pos; let w1 = evNow();
  const wall = (w1 - w0) / 1000;
  const adv = (p1 - p0) / 1000;
  const events = JSON.parse(await ev('JSON.stringify(window.__audioEvents)'));
  const badEv = events.filter((x) => x !== 'tick' && x !== 'pos');
  check('息屏/亮屏过程中无 paused/prepared/ended/error 事件', badEv.length === 0, 'events=' + events.join(','));
  check('息屏/亮屏期间进度与墙钟同步推进（误差 < 1.5s）', Math.abs(adv - wall) < 1.5, 'wall=' + wall.toFixed(2) + 's adv=' + adv.toFixed(2) + 's');
  s = await state();
  check('亮屏后页面仍为播放中且无错误', s.playing === true && s.paused === false && s.audioError === null);
  check('亮屏后 JS 进度与原生一致', Math.abs(s.currentTime - (await engine()).pos / 1000) < 1.2, 'js=' + s.currentTime.toFixed(2) + ' native=' + ((await engine()).pos / 1000).toFixed(2));

  /* ----------------------------- 4. 快速亮灭屏 + 界面操作压力 ----------------------------- */
  console.log('== 4. 快速亮灭屏 + 界面操作压力（模拟“做其他操作”）==');
  await ev('window.__audioEvents.length = 0');
  p0 = (await engine()).pos; w0 = evNow();
  for (let k = 0; k < 4; k++) {
    adb(['shell', 'input', 'keyevent', 'KEYCODE_SLEEP']);
    await sleep(260);
    adb(['shell', 'input', 'keyevent', 'KEYCODE_WAKEUP']);
    await sleep(260);
  }
  await ev('document.getElementById("btnList").click(); document.getElementById("btnList").click(); document.getElementById("btnSpectrum").click(); document.getElementById("btnSpectrum").click();');
  await sleep(250);
  await ev('document.getElementById("btnSpectrum").click(); document.getElementById("btnSpectrum").click();');
  await sleep(800);
  p1 = (await engine()).pos; w1 = evNow();
  const events2 = JSON.parse(await ev('JSON.stringify(window.__audioEvents)'));
  const badEv2 = events2.filter((x) => x !== 'tick' && x !== 'pos');
  check('快速亮灭屏与界面操作后引擎仍 started', (await engine()).state === 'started');
  check('期间无 paused/prepared/ended/error 事件', badEv2.length === 0, 'events=' + events2.join(','));
  check('进度仍与墙钟同步（误差 < 1.6s）', Math.abs((p1 - p0) / 1000 - (w1 - w0) / 1000) < 1.6, 'wall=' + ((w1 - w0) / 1000).toFixed(2) + 's adv=' + ((p1 - p0) / 1000).toFixed(2) + 's');
  check('页面状态仍为播放中', (await state()).playing === true && (await state()).audioError === null);

  /* ----------------------------- 5. 进度 / 音量直达原生引擎 ----------------------------- */
  console.log('== 5. 进度与音量 ==');
  await ev('window.__jt.seekTo(18.0)');
  await sleep(600);
  e = await engine(); s = await state();
  check('seekTo(18.0) 生效于原生引擎（17.2~19.8s）', e.pos > 17200 && e.pos < 19800 && e.state === 'started', 'native=' + (e.pos / 1000).toFixed(2) + ' js=' + s.currentTime.toFixed(2));
  check('seek 后 JS 进度与原生一致（差 < 0.8s）', Math.abs(s.currentTime - e.pos / 1000) < 0.8);
  // 音量条到 40%
  await ev('(function(){var el=document.getElementById("volBar");var r=el.getBoundingClientRect();var x=r.left+r.width*0.4,y=r.top+r.height/2;el.dispatchEvent(new PointerEvent("pointerdown",{bubbles:true,clientX:x,clientY:y,button:0,pointerId:11}));el.dispatchEvent(new PointerEvent("pointerup",{bubbles:true,clientX:x,clientY:y,button:0,pointerId:11}));return "ok";})()');
  await sleep(350);
  let vol = (await engine()).volume;
  s = await state();
  check('音量条 40% 传导到原生引擎', Math.abs(vol - 0.4) < 0.04 && Math.abs(s.volume - 0.4) < 0.06, 'native=' + vol.toFixed(3) + ' js=' + s.volume.toFixed(3));
  await ev('document.getElementById("btnMute").click()');
  await sleep(350);
  check('静音：原生引擎音量为 0', Math.abs((await engine()).volume) < 0.001, 'native=' + (await engine()).volume);
  await ev('document.getElementById("btnMute").click()');
  await sleep(350);
  vol = (await engine()).volume;
  check('取消静音：原生引擎恢复音量', vol > 0.3 && vol < 0.5, 'native=' + vol.toFixed(3));

  /* ----------------------------- 6. 快速连续切歌（引擎复用） ----------------------------- */
  console.log('== 6. 快速连续切歌 ==');
  await ev('window.__audioEvents.length = 0');
  const startIdx = (await state()).current;
  for (let k = 0; k < 5; k++) {
    await ev('document.getElementById("btnNext").click()');
    await sleep(380);
  }
  let ready = await waitFor(async () => { const st = await state(); const en = await engine(); return st.playing === true && st.paused === false && en.state === 'started' && en.pos > 250 && st.audioError === null; }, 6000);
  s = await state(); e = await engine();
  const expIdx = (startIdx + 5) % 7;
  const pathByTitle = { '夏日晚风': '01_summer.mp3', '夜航船': '02_night.flac', '03_pulse': '03_pulse.wav', '雨落窗台': '04_rain.ogg', '星河入梦': '05_star.m4a', '07_future': 'extra/07_future.aac', 'Song': 'Singer - Song.aac' };
  const expFile = pathByTitle[s.currentTitle] || '';
  check('连点 5 次下一首后停在预期的曲目并正常播放', ready === true && s.current === expIdx && e.state === 'started', 'cur=' + s.current + ' ' + s.currentTitle + ' state=' + e.state + ' pos=' + e.pos);
  check('切歌后原生引擎加载的正是当前曲目文件', expFile !== '' && e.path === MEDIA_DIR + '/' + expFile, e.path.split('/').pop() + ' expect=' + expFile);
  const evs = JSON.parse(await ev('JSON.stringify(window.__audioEvents)'));
  check('连续切歌期间有 prepared/playing 事件且无 error', evs.filter((x) => x === 'prepared').length >= 4 && evs.filter((x) => x === 'playing').length >= 4 && evs.filter((x) => x === 'error').length === 0, 'prepared=' + evs.filter((x) => x === 'prepared').length + ' playing=' + evs.filter((x) => x === 'playing').length + ' error=' + evs.filter((x) => x === 'error').length);

  /* ----------------------------- 7. 自然播完自动切歌 ----------------------------- */
  console.log('== 7. 自然播完 → OnCompletion → 下一首 ==');
  const dur7 = (await state()).duration;
  const idx7 = (await state()).current;
  await ev('window.__jt.seekTo(' + (dur7 - 2.2) + ')');
  await sleep(4800);
  s = await state();
  check('播完后自动切到下一首并播放', s.current === (idx7 + 1) % 7 && s.playing === true && s.paused === false && s.currentTime > 0.4, 'cur=' + s.current + ' ' + s.currentTitle + ' t=' + s.currentTime.toFixed(2));
  check('切歌后引擎为 started 且无错误', (await engine()).state === 'started' && s.audioError === null);

  /* ----------------------------- 8. 停止与清空回收 ----------------------------- */
  console.log('== 8. 停止 / 清空后的状态与资源回收 ==');
  await ev('document.getElementById("btnStop").click()');
  await sleep(700);
  s = await state(); e = await engine();
  check('停止：暂停并归零', s.paused === true && s.playing === false && s.currentTime < 0.05, 't=' + s.currentTime.toFixed(2));
  check('停止：原生引擎为 paused 且位置归零', e.state === 'paused' && e.pos < 100, JSON.stringify({ state: e.state, pos: e.pos }));
  check('停止：释放唤醒锁与焦点', wakeLockHeld() === false && focusInfo().held === false);

  await ev('document.getElementById("plClear").click()');
  let cleaned = false, lastEng = null, lastNotif = null;
  for (let i = 0; i < 15; i++) {
    await sleep(400);
    lastEng = await engine(); lastNotif = notifInfo();
    if (lastEng.running === false && lastNotif.present === false && !wakeLockHeld()) { cleaned = true; break; }
  }
  check('清空后播放服务与原生引擎已停止', lastEng && lastEng.running === false, JSON.stringify(lastEng));
  check('清空后通知消失', lastNotif && lastNotif.present === false);
  check('清空后无唤醒锁残留', wakeLockHeld() === false);
  check('清空后焦点无残留', focusInfo().held === false);
  check('清空后页面状态归零', (await state()).tracks.length === 0 && (await ev('document.getElementById("audio").src')) === '');

  console.log('==== 汇总: ' + passed + '/' + (passed + failed.length) + ' 通过 ====');
  done = true;
  ws.close();
  if (failed.length) { console.log('失败项: ' + failed.join(' ; ')); process.exitCode = 1; }
}
main().catch((e) => { console.error('ANDROID AUDIO TEST FATAL:', e && e.stack ? e.stack : e); process.exitCode = 1; });
