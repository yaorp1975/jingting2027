'use strict';
// 调试小工具：在已 forward 的 WebView 调试端口上执行一段 JS 表达式并打印结果
// 用法：node test/android_eval.js "<js expression>" [port]
const PORT = process.argv[3] || process.env.JT_PORT || 9335;

async function main() {
  const list = await (await fetch('http://127.0.0.1:' + PORT + '/json/list')).json();
  const page = list.find((t) => t.type === 'page');
  if (!page) throw new Error('no page target on port ' + PORT);
  const ws = new WebSocket(page.webSocketDebuggerUrl);
  await new Promise((res, rej) => { ws.onopen = res; ws.onerror = () => rej(new Error('ws error')); });
  let mid = 0; const pend = new Map();
  ws.onmessage = (ev) => { const m = JSON.parse(ev.data); if (pend.has(m.id)) { pend.get(m.id)(m); pend.delete(m.id); } };
  const send = (method, params = {}) => new Promise((res) => { const i = ++mid; pend.set(i, res); ws.send(JSON.stringify({ id: i, method, params })); });
  const r = await send('Runtime.evaluate', { expression: process.argv[2], returnByValue: true, awaitPromise: true });
  if (r.result && r.result.exceptionDetails) {
    console.log('EXC', JSON.stringify(r.result.exceptionDetails.exception || r.result.exceptionDetails).slice(0, 800));
  } else {
    const v = r.result && r.result.result ? r.result.result.value : undefined;
    console.log(typeof v === 'string' ? v : JSON.stringify(v, null, 1));
  }
  ws.close();
}
main().catch((e) => { console.error('ERR', e.message); process.exit(1); });
