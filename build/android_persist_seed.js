'use strict';
/* 临时验证：安卓端建立 7 首播放列表并切到第 2 首后退出 */
const PORT = process.env.JT_PORT || 9335;
const MEDIA = '/storage/emulated/0/Music/JingtingTest';
(async () => {
  const list = await (await fetch('http://127.0.0.1:' + PORT + '/json/list')).json();
  const page = list.find((t) => t.type === 'page');
  const ws = new WebSocket(page.webSocketDebuggerUrl);
  await new Promise((res, rej) => { ws.onopen = res; ws.onerror = () => rej(new Error('ws error')); });
  let mid = 0; const pend = new Map();
  ws.onmessage = (ev) => { const m = JSON.parse(ev.data); if (pend.has(m.id)) { pend.get(m.id)(m); pend.delete(m.id); } };
  const send = (method, params = {}) => new Promise((res) => { const i = ++mid; pend.set(i, res); ws.send(JSON.stringify({ id: i, method, params })); });
  const ev = async (expr) => {
    const r = await send('Runtime.evaluate', { expression: expr, returnByValue: true, awaitPromise: true });
    if (r.result && r.result.exceptionDetails) throw new Error('EXC ' + JSON.stringify(r.result.exceptionDetails));
    return r.result && r.result.result ? r.result.result.value : undefined;
  };
  const out = JSON.parse(await ev(`(async function () {
    document.getElementById('plClear').click();
    await new Promise(function (r) { setTimeout(r, 300); });
    window.__jt.addPaths([${JSON.stringify(MEDIA)}]);
    for (var i = 0; i < 40; i++) { if (window.__jt.state().tracks.length === 7) break; await new Promise(function (r) { setTimeout(r, 150); }); }
    document.querySelector('.pl-row[data-i="1"]').click();
    for (var j = 0; j < 40; j++) { var s = window.__jt.state(); if (s.current === 1 && s.playing && s.currentTime > 0.4) break; await new Promise(function (r) { setTimeout(r, 150); }); }
    await new Promise(function (r) { setTimeout(r, 400); });
    var s = window.__jt.state(); var saved = JSON.parse(localStorage.getItem('jt.playlist.v1') || 'null');
    return JSON.stringify({ n: s.tracks.length, cur: s.current, title: s.currentTitle, playing: s.playing,
      savedN: saved && saved.tracks.length, savedCur: saved && saved.current, savedTitles: saved ? saved.tracks.map(function (t) { return t.title; }).join(',') : '' });
  })()`));
  console.log(JSON.stringify(out, null, 2));
  ws.close();
})().catch((e) => { console.error('ERR', e && e.stack ? e.stack : e); process.exit(1); });
