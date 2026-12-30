'use strict';
/* 通过 CDP Input.dispatchDragEvent 模拟系统拖放文件到窗口 */
const path = require('path');
const fs = require('fs');
const PORT = process.env.JT_PORT || 9333;
const MEDIA = path.join(__dirname, 'media');
const EXTRA = path.join(__dirname, 'extra');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function main() {
  const list = await (await fetch('http://127.0.0.1:' + PORT + '/json/list')).json();
  const page = list.find((t) => t.type === 'page' && /index\.html/.test(t.url));
  const ws = new WebSocket(page.webSocketDebuggerUrl);
  await new Promise((r) => { ws.onopen = r; });
  let id = 0;
  const pending = new Map();
  ws.onmessage = (ev) => {
    const m = JSON.parse(ev.data);
    if (m.id && pending.has(m.id)) { pending.get(m.id)(m); pending.delete(m.id); }
  };
  const send = (method, params = {}) => new Promise((res) => { const i = ++id; pending.set(i, res); ws.send(JSON.stringify({ id: i, method, params })); });
  const evalJs = async (expression) => {
    const r = await send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true });
    if (r.result && r.result.exceptionDetails) throw new Error(JSON.stringify(r.result.exceptionDetails));
    return r.result && r.result.result ? r.result.result.value : undefined;
  };
  const S = '__jt.state()';
  const results = [];
  const check = (name, ok, detail) => {
    results.push(ok);
    console.log((ok ? 'PASS  ' : 'FAIL  ') + name + (detail !== undefined ? '  [' + detail + ']' : ''));
  };

  // 清空到初始状态
  await evalJs('document.querySelector("#plClear") && document.querySelector("#plClear").click()');
  await sleep(300);

  const audioFiles = [
    path.join(MEDIA, '01 夏日晚风.mp3'),
    path.join(MEDIA, '02 夜航船.flac'),
    path.join(MEDIA, '03 电子脉冲.wav'),
    path.join(MEDIA, '04 雨落窗台.ogg'),
    path.join(MEDIA, '05 星河入梦.m4a'),
    path.join(MEDIA, '06 清晨.aac')
  ].filter((f) => fs.existsSync(f));

  const x = 450, y = 260;
  const dragData = { items: [], files: audioFiles, dragOperationsMask: 1 };
  await send('Input.dispatchDragEvent', { type: 'dragEnter', x, y, data: dragData });
  await send('Input.dispatchDragEvent', { type: 'dragOver', x, y, data: dragData });
  await sleep(180);
  const maskShown = await evalJs('document.querySelector("#dropMask").classList.contains("show")');
  check('拖入悬停时显示拖放遮罩', maskShown === true, 'mask=' + maskShown);

  await send('Input.dispatchDragEvent', { type: 'drop', x, y, data: dragData });
  await sleep(400);
  const maskAfter = await evalJs('document.querySelector("#dropMask").classList.contains("show")');
  check('放下后遮罩消失', maskAfter === false, 'mask=' + maskAfter);

  let ok = false;
  for (let i = 0; i < 40; i++) {
    const s = JSON.parse(await evalJs('JSON.stringify(' + S + ')'));
    if (s.tracks.length === 6 && s.playing && s.currentTime > 0.2) { ok = true; break; }
    await sleep(250);
  }
  const st1 = JSON.parse(await evalJs('JSON.stringify(' + S + ')'));
  check('拖入 6 个音频文件识别并自动播放', ok && st1.tracks.length === 6 && st1.playing && st1.current === 0, JSON.stringify({ n: st1.tracks.length, cur: st1.currentTitle, playing: st1.playing }));

  await sleep(800);
  const st1b = JSON.parse(await evalJs('JSON.stringify(' + S + ')'));
  check('拖入播放的 MP3 自动匹配同名 LRC', st1b.lyricSynced === true && st1b.lyricLines === 10, JSON.stringify({ synced: st1b.lyricSynced, lines: st1b.lyricLines }));

  // 切到无歌词的 WAV，再拖入同名 LRC
  await evalJs('document.querySelector(\'.pl-row[data-i="2"]\').dispatchEvent(new MouseEvent("dblclick", { bubbles: true }))');
  for (let i = 0; i < 30; i++) {
    const s = JSON.parse(await evalJs('JSON.stringify(' + S + ')'));
    if (s.current === 2 && s.playing) break;
    await sleep(100);
  }
  const before = JSON.parse(await evalJs('JSON.stringify(' + S + ')'));
  check('WAV 初始无歌词', before.lyricSynced === false && before.lyricLines === 0, JSON.stringify({ synced: before.lyricSynced, lines: before.lyricLines }));

  const lrcFile = path.join(EXTRA, '03 电子脉冲.lrc');
  const lrcData = { items: [], files: [lrcFile], dragOperationsMask: 1 };
  await send('Input.dispatchDragEvent', { type: 'dragEnter', x, y, data: lrcData });
  await send('Input.dispatchDragEvent', { type: 'dragOver', x, y, data: lrcData });
  await sleep(100);
  await send('Input.dispatchDragEvent', { type: 'drop', x, y, data: lrcData });
  let applied = false;
  for (let i = 0; i < 20; i++) {
    const s = JSON.parse(await evalJs('JSON.stringify(' + S + ')'));
    if (s.lyricSynced && s.lyricLines === 4) { applied = true; break; }
    await sleep(150);
  }
  const after = JSON.parse(await evalJs('JSON.stringify(' + S + ')'));
  check('拖入同名 .lrc 歌词即时显示', applied && after.current === 2 && after.playing, JSON.stringify({ synced: after.lyricSynced, lines: after.lyricLines, playing: after.playing }));

  // 拖入文件夹
  await evalJs('document.querySelector("#plClear").click()');
  await sleep(300);
  const dirData = { items: [], files: [MEDIA], dragOperationsMask: 1 };
  await send('Input.dispatchDragEvent', { type: 'dragEnter', x, y, data: dirData });
  await send('Input.dispatchDragEvent', { type: 'dragOver', x, y, data: dirData });
  await sleep(100);
  await send('Input.dispatchDragEvent', { type: 'drop', x, y, data: dirData });
  let dirOk = false;
  for (let i = 0; i < 30; i++) {
    const s = JSON.parse(await evalJs('JSON.stringify(' + S + ')'));
    if (s.tracks.length === 6) { dirOk = true; break; }
    await sleep(200);
  }
  check('拖入文件夹扫描其中全部音频', dirOk === true, 'tracks=' + JSON.parse(await evalJs('JSON.stringify(' + S + ')')).tracks.length);

  ws.close();
  const failed = results.filter((r) => !r).length;
  console.log('\n==== 拖放测试: ' + (results.length - failed) + '/' + results.length + ' 通过 ====');
  setTimeout(() => process.exit(failed ? 1 : 0), 150);
}
main().catch((e) => { console.error('FATAL', e); process.exit(1); });
