'use strict';
/* 临时验证：安卓播放中进度条/时间/滑块随播放推进（CDP 127.0.0.1:9335） */
const PORT = process.env.JT_PORT || 9335;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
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
  const read = async () => JSON.parse(await ev(`JSON.stringify((function () {
    var s = window.__jt.state();
    var fill = document.getElementById('seekFill'), knob = document.getElementById('seekKnob'), cur = document.getElementById('timeCur'), tot = document.getElementById('timeTotal');
    var eng = {};
    try { eng = window.__androidEngineInfo ? window.__androidEngineInfo() : {}; } catch (e) {}
    return {
      n: s.tracks.length, cur: s.current, title: s.currentTitle, playing: s.playing, t: s.currentTime, dur: s.duration,
      w: parseFloat(fill.style.width) || 0, k: parseFloat(knob.style.left) || 0,
      curTxt: cur.textContent, totTxt: tot.textContent, engState: eng.state, engPos: eng.pos
    };
  })())`));
  const a0 = await read();
  console.log('idle   :', JSON.stringify(a0));
  if (!a0.playing) {
    await ev(`document.getElementById('btnPlay').click(); true`);
    await sleep(700);
  }
  const a1 = await read();
  console.log('t+0.7s :', JSON.stringify(a1));
  await sleep(2000);
  const a2 = await read();
  console.log('t+2.7s :', JSON.stringify(a2));
  const grow = a2.w - a1.w;
  const expectRatio = a2.dur > 0 ? (a2.t / a2.dur * 100) : 0;
  const okGrow = grow > 2.5 && a2.w > 3;
  const okRatio = Math.abs(a2.w - Math.min(100, expectRatio)) < 2.5 && Math.abs(a2.k - a2.w) < 0.6;
  const okTime = a2.curTxt !== '00:00' && /^00:\d{2}$/.test(a2.curTxt) && a2.totTxt !== '00:00';
  console.log((okGrow ? 'PASS' : 'FAIL') + ' 进度条随播放推进 w:', a1.w.toFixed(2), '->', a2.w.toFixed(2));
  console.log((okRatio ? 'PASS' : 'FAIL') + ' 宽度对齐当前时间/滑块 expect=' + expectRatio.toFixed(2) + ' w=' + a2.w.toFixed(2) + ' knob=' + a2.k.toFixed(2));
  console.log((okTime ? 'PASS' : 'FAIL') + ' 时间文本 cur=' + a2.curTxt + ' total=' + a2.totTxt + ' t=' + a2.t.toFixed(2) + '/' + a2.dur.toFixed(2));
  ws.close();
  process.exit(okGrow && okRatio && okTime ? 0 : 1);
})().catch((e) => { console.error('ERR', e && e.stack ? e.stack : e); process.exit(1); });
