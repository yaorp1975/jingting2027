'use strict';
/* 静听2027 Android 端「息屏后继续播放」专项测试
 * 覆盖：
 *  - 播放时前台服务（mediaPlayback）常驻、通知出现、PARTIAL_WAKE_LOCK 持有
 *  - 息屏（mWakefulness=Asleep）后当前歌曲播完 → 自动切下一首并继续出声
 *  - 息屏下连续整首自然播完（不靠快进）仍能继续下一首
 *  - 息屏下系统媒体会话（锁屏/蓝牙耳机同一链路）的 下一首/暂停/继续 生效，暂停时释放唤醒锁
 *  - 通知栏截图；清空列表后服务/通知/唤醒锁全部回收
 * 前置：模拟器/真机已启动，APK 已安装并授予 MANAGE_EXTERNAL_STORAGE 与 POST_NOTIFICATIONS，
 *       测试媒体已推送到 /storage/emulated/0/Music/JingtingTest，
 *       `adb forward tcp:9335 localabstract:webview_devtools_remote_<pid>`
 * 运行：node test/android_screenoff.js
 */
const { execFileSync } = require('child_process');
const fs = require('fs');
const path = require('path');
const os = require('os');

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

function adb(args, opt) {
  try {
    return execFileSync(ADB, args, Object.assign({ encoding: 'utf8', maxBuffer: 32 * 1024 * 1024, stdio: ['ignore', 'pipe', 'ignore'] }, opt || {})).replace(/\r/g, '');
  } catch (e) { return ''; }
}
function adbBin(args) {
  try { return execFileSync(ADB, args, { maxBuffer: 32 * 1024 * 1024, stdio: ['ignore', 'pipe', 'ignore'] }); } catch (e) { return Buffer.alloc(0); }
}
function shot(name) {
  try {
    const buf = adbBin(['exec-out', 'screencap', '-p']);
    if (buf && buf.length > 1000) { fs.writeFileSync(path.join(SHOTS, name + '.png'), buf); return true; }
  } catch (e) { /* ignore */ }
  return false;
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
function serviceInfo() {
  const d = adb(['shell', 'dumpsys', 'activity', 'services', 'com.jingting.player']);
  const i = d.indexOf('PlaybackService');
  if (i < 0) return { running: false, foreground: false, mediaType: false };
  const slice = d.slice(i, i + 5000);
  const fg = /isForeground=true/.test(slice);
  const mediaType = /types=0x[0-9a-fA-F]*2\b/.test(slice);
  return { running: true, foreground: fg, mediaType: mediaType, raw: slice.split('\n').slice(0, 3).join(' | ') };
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
  const text = (record.match(/android\.text=String \((.*?)\)/) || [])[1] || '';
  const actions = (record.match(/actions=(\d+)/) || [])[1] || '0';
  return { present: true, title: title, text: text, actions: Number(actions) };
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

  /* ----------------------------- 0. 准备 ----------------------------- */
  console.log('== 0. 准备：授权与播放环境 ==');
  check('通知权限已授予（POST_NOTIFICATIONS）', (await ev('AndroidApp.hasNotificationPermission()')) === true);
  // 屏幕点亮并解锁
  adb(['shell', 'input', 'keyevent', 'KEYCODE_WAKEUP']);
  adb(['shell', 'cmd', 'statusbar', 'collapse']);
  adb(['shell', 'wm', 'dismiss-keyguard']);
  await sleep(600);
  check('初始屏幕为点亮状态', wakefulness() === 'Awake', wakefulness());
  await ev('window.__jt.stop(); document.getElementById("plClear").click();');
  await sleep(400);
  await ev('window.__jt.addPaths(["' + MEDIA_DIR + '"])');
  await sleep(300);
  let s = await state();
  check('测试曲库 7 首', s.tracks.length === 7, 'n=' + s.tracks.length);
  await ev('document.querySelector(\'.pl-row[data-i="0"]\').click()');
  await sleep(1600);
  s = await state();
  check('第 1 首《' + s.currentTitle + '》开始播放', s.current === 0 && s.playing === true && s.currentTime > 0.3, 't=' + s.currentTime.toFixed(2));

  /* ----------------------------- 1. 前台服务 / 通知 / 唤醒锁 ----------------------------- */
  console.log('== 1. 播放中的后台保活设施 ==');
  let si = serviceInfo();
  check('PlaybackService 正在运行', si.running === true, si.raw || '');
  check('PlaybackService 处于前台状态', si.foreground === true, si.foreground ? 'isForeground=true' : '');
  check('前台服务类型为 mediaPlayback', si.mediaType === true);
  let ni = notifInfo();
  check('通知栏出现播放通知（id=2027）', ni.present === true);
  check('通知标题为当前歌曲', ni.title === '夏日晚风', ni.title + ' / ' + ni.text);
  check('通知带 3 个控制按钮（上一首/暂停/下一首）', ni.actions === 3, 'actions=' + ni.actions);
  check('播放中持有 PARTIAL_WAKE_LOCK', wakeLockHeld() === true);

  /* ----------------------------- 2. 息屏后播完 → 自动切歌 ----------------------------- */
  console.log('== 2. 息屏后播完当前歌曲 → 自动播放下一首 ==');
  // 不拖动进度：从歌曲开头直接息屏，等整首（约 36s）自然播完。
  // 旧版正是在「息屏较久后播完」场景卡住：下一首被载入却停在 0:00 不播
  const firstRemain = Math.max(0, 36 - s.currentTime) + 4;
  adb(['shell', 'input', 'keyevent', 'KEYCODE_SLEEP']);
  await sleep(1200);
  check('屏幕已熄灭（mWakefulness=Asleep）', wakefulness() === 'Asleep', wakefulness());
  console.log('  （息屏等待 ' + firstRemain.toFixed(0) + 's 让《夏日晚风》自然播完）');
  await sleep(firstRemain * 1000);
  s = await state();
  check('息屏状态下已自动切到第 2 首《夜航船》', s.current === 1 && s.currentTitle === '夜航船', 'cur=' + s.current + ' ' + s.currentTitle);
  check('新歌曲正在播放且进度前进', s.playing === true && s.paused === false && s.currentTime > 1.0 && s.readyState >= 2, 't=' + s.currentTime.toFixed(2) + ' ready=' + s.readyState);
  check('全程保持息屏', wakefulness() === 'Asleep', wakefulness());
  check('息屏下唤醒锁仍持有', wakeLockHeld() === true);

  /* ----------------------------- 3. 息屏下整首自然播完 ----------------------------- */
  console.log('== 3. 息屏下再等一整首自然播完（不靠快进） ==');
  const t0 = (await state()).currentTime;
  const remain = Math.max(0, 36 - t0) + 4;
  console.log('  （等待 ' + remain.toFixed(0) + 's 让《夜航船》自然播完）');
  await sleep(remain * 1000);
  s = await state();
  check('一整首播完后自动切到第 3 首《03_pulse》', s.current === 2 && s.currentTitle === '03_pulse', 'cur=' + s.current + ' ' + s.currentTitle);
  check('第 3 首正在播放', s.playing === true && s.paused === false, 't=' + s.currentTime.toFixed(2));
  const a = s.currentTime;
  await sleep(2500);
  s = await state();
  check('播放进度持续推进（2.5s 后明显增加）', s.current === 2 && s.currentTime > a + 1.8, a.toFixed(2) + ' → ' + s.currentTime.toFixed(2));
  check('屏幕仍为熄灭状态', wakefulness() === 'Asleep', wakefulness());

  /* ----------------------------- 4. 息屏下的系统媒体控制 ----------------------------- */
  console.log('== 4. 息屏下媒体按键（锁屏/蓝牙耳机同一链路 cmd media_session dispatch） ==');
  adb(['shell', 'cmd', 'media_session', 'dispatch', 'next']);
  await sleep(1800);
  s = await state();
  check('下一首：切到第 4 首《雨落窗台》并播放', s.current === 3 && s.playing === true, 'cur=' + s.current + ' ' + s.currentTitle);
  check('下一首：仍是息屏状态', wakefulness() === 'Asleep', wakefulness());
  adb(['shell', 'cmd', 'media_session', 'dispatch', 'pause']);
  await sleep(1500);
  s = await state();
  check('暂停：播放停止', s.playing === false && s.paused === true, 'paused=' + s.paused);
  await sleep(800);
  check('暂停后释放唤醒锁', wakeLockHeld() === false);
  ni = notifInfo();
  check('暂停后通知仍在（可继续播放）', ni.present === true && ni.title === '雨落窗台', ni.title + ' actions=' + ni.actions);
  // 暂停（进度<3s）时按上一首 → 回到上一曲并开始播放
  await sleep(600);
  adb(['shell', 'cmd', 'media_session', 'dispatch', 'previous']);
  await sleep(1800);
  s = await state();
  check('上一首：回到第 3 首《03_pulse》并开始播放', s.current === 2 && s.currentTitle === '03_pulse' && s.playing === true, 'cur=' + s.current + ' ' + s.currentTitle + ' playing=' + s.playing);
  check('上一首后重新持有唤醒锁', wakeLockHeld() === true);
  adb(['shell', 'cmd', 'media_session', 'dispatch', 'pause']);
  await sleep(1200);
  adb(['shell', 'cmd', 'media_session', 'dispatch', 'play']);
  await sleep(1800);
  s = await state();
  check('继续播放：恢复出声且进度前进', s.current === 2 && s.playing === true && s.paused === false && s.currentTime > 0.3, 't=' + s.currentTime.toFixed(2));
  check('继续播放后重新持有唤醒锁', wakeLockHeld() === true);

  /* ----------------------------- 5. 通知栏 / 锁屏截图 ----------------------------- */
  console.log('== 5. 通知栏与锁屏界面 ==');
  adb(['shell', 'input', 'keyevent', 'KEYCODE_WAKEUP']);
  await sleep(500);
  adb(['shell', 'wm', 'dismiss-keyguard']);
  await sleep(700);
  adb(['shell', 'cmd', 'statusbar', 'expand-notifications']);
  let shadeOk = false;
  for (let i = 0; i < 14; i++) {
    await sleep(500);
    if (adb(['shell', 'dumpsys', 'window']).includes('NotificationShade')) { shadeOk = true; break; }
  }
  await sleep(900);
  check('通知栏已完全展开', shadeOk);
  check('通知栏截图', shot('20_notification_shade'), '20_notification_shade.png');
  adb(['shell', 'cmd', 'statusbar', 'collapse']);
  await sleep(1000);

  /* ----------------------------- 6. 清空列表 → 资源回收 ----------------------------- */
  console.log('== 6. 清空列表后服务/通知/唤醒锁回收 ==');
  await ev('document.getElementById("plClear").click()');
  let cleaned = false, si2 = null, ni2 = null;
  for (let i = 0; i < 15; i++) {
    await sleep(500);
    si2 = serviceInfo(); ni2 = notifInfo();
    if (!si2.running && !ni2.present && !wakeLockHeld()) { cleaned = true; break; }
  }
  check('清空后 PlaybackService 停止', si2 && si2.running === false);
  check('清空后通知消失', ni2 && ni2.present === false);
  check('清空后唤醒锁释放', wakeLockHeld() === false);
  check('清空后播放状态归零', (await state()).tracks.length === 0);
  check('以上回收在 7.5s 内完成', cleaned === true);

  console.log('==== 汇总: ' + passed + '/' + (passed + failed.length) + ' 通过 ====');
  done = true;
  ws.close();
  if (failed.length) { console.log('未通过：' + failed.join('；')); process.exit(1); }
}
main().catch((e) => { console.error('ERR', e && e.stack ? e.stack : e); process.exit(1); });
