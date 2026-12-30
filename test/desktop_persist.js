'use strict';
/* 静听2027 桌面端播放列表持久化验证（跨进程重启）
 * 用法：先启动真实应用（--remote-debugging-port=9333）
 *   node test/desktop_persist.js seed    添加 6 首并切到第 2 首《夜航船》，然后正常关闭应用
 *   （重新启动应用）
 *   node test/desktop_persist.js verify  验证重开后播放列表/当前曲目/歌词自动恢复，且不自动出声；随后清空收尾
 */
const path = require('path');

const PORT = process.env.JT_PORT || 9333;
const MEDIA = path.join(__dirname, 'media');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

class CDP {
  constructor(wsUrl) { this.wsUrl = wsUrl; this.id = 0; this.pending = new Map(); }
  connect() {
    return new Promise((resolve, reject) => {
      this.ws = new WebSocket(this.wsUrl);
      this.ws.onopen = () => resolve();
      this.ws.onerror = (e) => reject(new Error('ws error ' + (e.message || '')));
      this.ws.onmessage = (ev) => {
        let msg;
        try { msg = JSON.parse(ev.data); } catch (e) { return; }
        if (msg.id && this.pending.has(msg.id)) {
          const { res, rej } = this.pending.get(msg.id);
          this.pending.delete(msg.id);
          if (msg.error) rej(new Error(JSON.stringify(msg.error)));
          else res(msg.result);
        }
      };
    });
  }
  send(method, params = {}) {
    const id = ++this.id;
    return new Promise((res, rej) => {
      this.pending.set(id, { res, rej });
      this.ws.send(JSON.stringify({ id, method, params }));
    });
  }
  async eval(expression) {
    const r = await this.send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true });
    if (r.exceptionDetails) throw new Error('eval failed: ' + JSON.stringify(r.exceptionDetails.exception || r.exceptionDetails));
    return r.result ? r.result.value : undefined;
  }
  close() { try { this.ws.close(); } catch (e) { /* ignore */ } }
}

const S = '__jt.state()';
const PL = "localStorage.getItem('jt.playlist.v1')";
let failed = 0;
function check(name, ok, detail) {
  if (!ok) failed++;
  console.log((ok ? 'PASS  ' : 'FAIL  ') + name + (detail !== undefined && detail !== '' ? '  [' + detail + ']' : ''));
}

async function waitFor(cdp, expr, timeout = 12000, interval = 120) {
  const start = Date.now();
  let last;
  while (Date.now() - start < timeout) {
    try { last = await cdp.eval(expr); if (last) return last; } catch (e) { last = 'ERR:' + e.message; }
    await sleep(interval);
  }
  throw new Error('waitFor timeout: ' + expr + ' (last=' + JSON.stringify(last) + ')');
}

async function connect() {
  const list = await (await fetch('http://127.0.0.1:' + PORT + '/json/list')).json();
  const page = list.find((t) => t.type === 'page' && /index\.html/.test(t.url));
  if (!page) throw new Error('page target not found');
  const cdp = new CDP(page.webSocketDebuggerUrl);
  await cdp.connect();
  await cdp.send('Runtime.enable');
  await cdp.send('Page.enable');
  await waitFor(cdp, '!!window.__jt && !!window.api', 10000);
  return cdp;
}

async function seed() {
  const cdp = await connect();
  // 从干净的偏好开始
  await cdp.eval('localStorage.clear()');
  await cdp.send('Page.reload');
  await sleep(500);
  await waitFor(cdp, '!!window.__jt && !!document.querySelector("#audio")', 10000);
  await sleep(350);

  await cdp.eval('window.__jt.addPaths([' + JSON.stringify(MEDIA) + '])');
  await waitFor(cdp, S + '.tracks.length === 6', 10000);
  await waitFor(cdp, S + '.playing && ' + S + '.currentTime > 0.25', 12000, 80);
  // 切到第 2 首《夜航船》（FLAC + 同步歌词；桌面端双击播放）
  await cdp.eval('document.querySelector(\'.pl-row[data-i="1"]\').dispatchEvent(new MouseEvent("dblclick", { bubbles: true }))');
  await waitFor(cdp, S + '.current === 1 && ' + S + '.playing && ' + S + '.currentTime > 0.4', 10000, 80);
  await sleep(350);

  const saved = JSON.parse(await cdp.eval(PL));
  const s = await cdp.eval(S);
  check('seed: 6 首播放列表已写入存档', s.tracks.length === 6 && saved.tracks.length === 6 && saved.tracks.some((t) => /02 夜航船\.flac$/.test(t.path)), 'n=' + saved.tracks.length);
  check('seed: 当前曲目已保存（index 1《夜航船》，播放中）', saved.current === 1 && s.currentTitle === '夜航船' && s.playing === true, 'saved.current=' + saved.current + ' title=' + s.currentTitle);
  check('seed: 存档不包含会失效的 url', saved.tracks.every((t) => !('url' in t)), Object.keys(saved.tracks[0]).join(','));

  // 正常关闭应用（触发 Electron 退出，DOMStorage 落盘）
  await cdp.eval('setTimeout(function () { window.api.winClose(); }, 60); true');
  await sleep(200);
  cdp.close();
}

async function verify() {
  const cdp = await connect();
  await waitFor(cdp, S + '.tracks.length === 6', 12000, 150);
  await sleep(1100);

  const r = await cdp.eval(`(function () {
    var s = __jt.state();
    return {
      n: s.tracks.length, cur: s.current, title: s.currentTitle, artist: s.tracks[s.current] && s.tracks[s.current].artist,
      playing: s.playing, paused: s.paused, time: s.currentTime,
      lines: s.lyricLines, synced: s.lyricSynced, lrc: s.lyricSource,
      nowTitle: document.getElementById('nowTitle').textContent,
      nowArtist: document.getElementById('nowArtist').textContent,
      rows: document.querySelectorAll('#plRows .pl-row').length,
      playingRows: document.querySelectorAll('#plRows .pl-row.playing').length,
      eq: !!document.querySelector('#plRows .pl-row.playing .eq'),
      savedCur: (JSON.parse(localStorage.getItem('jt.playlist.v1') || 'null') || {}).current
    };
  })()`);
  check('verify: 重开自动恢复 6 首与顺序', r.n === 6 && r.rows === 6, 'n=' + r.n + ' rows=' + r.rows);
  check('verify: 当前曲目恢复为《夜航船》且不自动出声', r.cur === 1 && r.title === '夜航船' && r.artist === '林深' && r.playing === false && r.paused === true && r.time === 0, JSON.stringify({ cur: r.cur, title: r.title, playing: r.playing, time: r.time }));
  check('verify: 界面高亮/当前标题/艺人同步恢复', r.nowTitle === '夜航船' && r.nowArtist.indexOf('林深') >= 0 && r.playingRows === 1 && r.eq === true && r.savedCur === 1, JSON.stringify({ now: r.nowTitle, playingRows: r.playingRows }));
  check('verify: 同名 LRC 歌词恢复（9 行同步歌词）', r.synced === true && r.lines === 9 && /02 夜航船\.lrc$/.test(r.lrc || ''), JSON.stringify({ lines: r.lines, lrc: r.lrc }));

  // 收尾：清空列表（同时清除存档），避免影响后续测试
  await cdp.eval('document.querySelector("#plClear").click()');
  await sleep(400);
  const c = await cdp.eval(`(function () { return { n: __jt.state().tracks.length, raw: ${PL}, now: document.getElementById('nowTitle').textContent }; })()`);
  check('verify: 清空列表并清除存档（收尾）', c.n === 0 && c.raw === null && c.now === '静听2027', JSON.stringify(c));
  await cdp.eval('setTimeout(function () { window.api.winClose(); }, 60); true');
  await sleep(200);
  cdp.close();
}

(async () => {
  const mode = process.argv[2];
  if (mode === 'seed') await seed();
  else if (mode === 'verify') await verify();
  else throw new Error('usage: node test/desktop_persist.js seed|verify');
  process.exit(failed > 0 ? 1 : 0);
})().catch((err) => {
  console.error('PERSIST TEST ERROR: ' + (err && err.stack ? err.stack : err));
  process.exit(1);
});
