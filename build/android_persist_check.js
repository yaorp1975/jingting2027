'use strict';
/* 临时验证：安卓 WebView 重启后播放列表自动恢复（读取 127.0.0.1:9335 的 WebView 调试端口） */
const PORT = process.env.JT_PORT || 9335;
(async () => {
  const list = await (await fetch('http://127.0.0.1:' + PORT + '/json/list')).json();
  const page = list.find((t) => t.type === 'page');
  if (!page) throw new Error('no page target');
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
  const out = JSON.parse(await ev(`JSON.stringify((function () {
    var s = window.__jt.state();
    var saved = null; try { saved = JSON.parse(localStorage.getItem('jt.playlist.v1')); } catch (e) {}
    return {
      n: s.tracks.length, cur: s.current, title: s.currentTitle, playing: s.playing, paused: s.paused, time: s.currentTime,
      lines: s.lyricLines, synced: s.lyricSynced, nowTitle: document.getElementById('nowTitle').textContent,
      origin: location.origin,
      savedN: saved && saved.tracks.length, savedCur: saved && saved.current,
      savedTitles: saved ? saved.tracks.map(function (t) { return t.title; }).join(',') : ''
    };
  })())`));
  console.log(JSON.stringify(out, null, 2));
  ws.close();
})().catch((e) => { console.error('ERR', e && e.stack ? e.stack : e); process.exit(1); });
