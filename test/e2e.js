'use strict';
/* 静听2027 E2E 测试：通过 CDP 驱动真实运行中的 Electron 应用 */
const fs = require('fs');
const path = require('path');

const PORT = process.env.JT_PORT || 9333;
const SHOTS = path.join(__dirname, 'shots');
const MEDIA = path.join(__dirname, 'media');
const EXTRA = path.join(__dirname, 'extra');

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

class CDP {
  constructor(wsUrl) {
    this.wsUrl = wsUrl;
    this.id = 0;
    this.pending = new Map();
  }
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
    if (r.exceptionDetails) {
      throw new Error('eval failed: ' + JSON.stringify(r.exceptionDetails.exception || r.exceptionDetails));
    }
    return r.result ? r.result.value : undefined;
  }
  async shot(name) {
    const r = await this.send('Page.captureScreenshot', { format: 'png' });
    const file = path.join(SHOTS, name);
    fs.writeFileSync(file, Buffer.from(r.data, 'base64'));
    return file;
  }
  async key(code, key, vk) {
    const base = { code, key, windowsVirtualKeyCode: vk, nativeVirtualKeyCode: vk };
    await this.send('Input.dispatchKeyEvent', Object.assign({ type: 'rawKeyDown' }, base));
    await sleep(40);
    await this.send('Input.dispatchKeyEvent', Object.assign({ type: 'keyUp' }, base));
  }
  close() { try { this.ws.close(); } catch (e) { /* ignore */ } }
}

const results = [];
function check(name, cond, detail) {
  results.push({ name, ok: !!cond, detail: detail === undefined ? '' : String(detail) });
  console.log((cond ? 'PASS  ' : 'FAIL  ') + name + (detail !== undefined ? '  [' + detail + ']' : ''));
}

async function waitFor(cdp, expr, timeout = 10000, interval = 120) {
  const start = Date.now();
  let last;
  while (Date.now() - start < timeout) {
    try {
      last = await cdp.eval(expr);
      if (last) return last;
    } catch (e) { last = 'ERR:' + e.message; }
    await sleep(interval);
  }
  throw new Error('waitFor timeout: ' + expr + ' (last=' + JSON.stringify(last) + ')');
}

const S = '__jt.state()';

async function main() {
  fs.mkdirSync(SHOTS, { recursive: true });
  const list = await (await fetch('http://127.0.0.1:' + PORT + '/json/list')).json();
  const page = list.find((t) => t.type === 'page' && /index\.html/.test(t.url));
  if (!page) throw new Error('page target not found');
  const cdp = new CDP(page.webSocketDebuggerUrl);
  await cdp.connect();
  await cdp.send('Runtime.enable');
  await cdp.send('Page.enable');
  await waitFor(cdp, '!!window.__jt', 8000);

  // 重置偏好设置为默认值后重载
  await cdp.eval('localStorage.clear()');
  await cdp.send('Page.reload');
  await sleep(500);
  await waitFor(cdp, '!!window.__jt && !!document.querySelector("#audio")', 8000);
  await sleep(400);

  // ---------- 1. 添加目录（拖入文件夹场景） ----------
  const dirJson = JSON.stringify(MEDIA);
  await cdp.eval('window.__jt.addPaths([' + dirJson + '])');
  await waitFor(cdp, S + '.tracks.length === 6', 8000);
  await waitFor(cdp, S + '.playing && ' + S + '.currentTime > 0.3', 12000);
  let s = await cdp.eval(S);
  check('扫描目录得到 6 首歌曲', s.tracks.length === 6, s.tracks.map((t) => t.format).join(','));
  check('自动播放第一首 MP3', s.current === 0 && s.currentTitle === '夏日晚风' && s.playing && !s.paused, JSON.stringify({ cur: s.currentTitle, playing: s.playing }));
  check('MP3 ID3 标签解析（歌手）', s.tracks[0].artist === '测试歌手', s.tracks[0].artist);
  check('自动加载同名 LRC', s.lyricSynced && s.lyricLines === 10 && /01 夏日晚风\.lrc$/.test(s.lyricSource || ''), JSON.stringify({ lines: s.lyricLines, src: s.lyricSource }));
  await waitFor(cdp, S + '.tracks.every(function(t){return t.duration > 0})', 25000, 250);
  s = await cdp.eval(S);
  check('六种格式时长全部探测成功', s.tracks.every((t) => (t.format === 'AAC' ? (t.duration > 25 && t.duration < 37) : (t.duration > 35 && t.duration < 37))), s.tracks.map((t) => t.format + ':' + (t.duration || 0).toFixed(1)).join(' '));

  // ---------- 2. 歌词卡拉OK同步 ----------
  await waitFor(cdp, S + '.currentTime >= 4.6', 9000, 80);
  s = await cdp.eval(S);
  check('歌词同步到第 2 行（4.0s）', s.lyricActive === 1, 'active=' + s.lyricActive + ' t=' + s.currentTime.toFixed(2));
  await cdp.eval('window.__jt.seekTo(5.75)');
  await sleep(200);
  const clip = await cdp.eval('document.querySelector(".lyric-line.active .ly-fill").style.clipPath');
  check('卡拉OK逐字填充（clip-path 生效）', /^inset\(0(px)?\s+[0-9.]+%\s+0(px)?\s+0(px)?\)$/.test(clip) && !/inset\(0(px)?\s+100/.test(clip), clip);
  await cdp.shot('01_playing_mp3.png');

  // ---------- 3. 快捷键 ----------
  await cdp.key('Space', ' ', 32);
  await sleep(350);
  s = await cdp.eval(S);
  check('空格：暂停', !s.playing && s.paused, JSON.stringify({ playing: s.playing, paused: s.paused }));
  await cdp.shot('02_paused.png');
  await cdp.key('Space', ' ', 32);
  await sleep(450);
  s = await cdp.eval(S);
  check('空格：继续播放', s.playing && !s.paused, JSON.stringify({ playing: s.playing, paused: s.paused }));

  const v0 = (await cdp.eval(S)).volume;
  await cdp.key('ArrowUp', 'ArrowUp', 38);
  await cdp.key('ArrowUp', 'ArrowUp', 38);
  await cdp.key('ArrowUp', 'ArrowUp', 38);
  await sleep(120);
  s = await cdp.eval(S);
  check('方向键↑：音量 +5% ×3', Math.abs(s.volume - (v0 + 0.15)) < 1e-6 && Math.abs(s.volEffective - (v0 + 0.15)) < 1e-6, 'vol=' + s.volume.toFixed(2) + ' eff=' + s.volEffective.toFixed(2));
  await cdp.key('ArrowDown', 'ArrowDown', 40);
  await cdp.key('ArrowDown', 'ArrowDown', 40);
  await sleep(120);
  s = await cdp.eval(S);
  check('方向键↓：音量 -5% ×2', Math.abs(s.volume - (v0 + 0.05)) < 1e-6, 'vol=' + s.volume.toFixed(2));
  const volText = await cdp.eval('document.querySelector("#volVal").textContent');
  check('音量显示同步', volText === Math.round(s.volume * 100) + '%', volText);

  // 快进 / 快退
  await cdp.eval('window.__jt.seekTo(6)');
  await sleep(150);
  const t0 = (await cdp.eval(S)).currentTime;
  await cdp.key('ArrowRight', 'ArrowRight', 39);
  await cdp.key('ArrowRight', 'ArrowRight', 39);
  await sleep(120);
  const t1 = (await cdp.eval(S)).currentTime;
  check('方向键→：快进 5s ×2', t1 - t0 >= 9.2 && t1 - t0 <= 11.2, 'Δ=' + (t1 - t0).toFixed(2) + 's');
  await cdp.key('ArrowLeft', 'ArrowLeft', 37);
  await sleep(120);
  const t2 = (await cdp.eval(S)).currentTime;
  check('方向键←：快退 5s', t1 - t2 >= 4.3 && t1 - t2 <= 6.3, 'Δ=' + (t2 - t1).toFixed(2) + 's');

  // 按钮聚焦时按空格不应触发按钮点击（只切换一次播放状态）
  await cdp.eval('document.querySelector("#btnNext").focus()');
  const beforeFocusTest = await cdp.eval(S);
  await cdp.key('Space', ' ', 32);
  await sleep(350);
  s = await cdp.eval(S);
  check('按钮聚焦时空格仅切换一次且不跳到下一首', s.current === beforeFocusTest.current && s.paused === !beforeFocusTest.paused, JSON.stringify({ cur: s.current, paused: s.paused }));
  await cdp.key('Space', ' ', 32);
  await sleep(300);
  await cdp.eval('document.activeElement && document.activeElement.blur()');

  // ---------- 4. 逐格式播放测试（双击播放列表） ----------
  const expect = [
    { i: 1, title: '夜航船', fmt: 'FLAC', artist: '林深', synced: true, lines: 9, lrc: /02 夜航船\.lrc$/ },
    { i: 2, title: '电子脉冲', fmt: 'WAV', artist: '脉冲乐队', synced: false, lines: 0 },
    { i: 3, title: '雨落窗台', fmt: 'OGG', artist: '苏晚', synced: true, lines: 8, lrc: /04 雨落窗台\.lrc$/, firstLine: '雨滴落在窗台边' },
    { i: 4, title: '星河入梦', fmt: 'M4A', artist: '陈屿', synced: true, lines: 8, lrc: /05 星河入梦\.lrc$/, firstLine: '星河滚烫 你是人间理想' },
    { i: 5, title: '06 清晨', fmt: 'AAC', artist: '', synced: false, lines: 0 }
  ];
  for (const e of expect) {
    await cdp.eval('document.querySelector(\'.pl-row[data-i="' + e.i + '"]\').dispatchEvent(new MouseEvent("dblclick", { bubbles: true }))');
    await waitFor(cdp, S + '.current === ' + e.i + ' && ' + S + '.playing && ' + S + '.currentTime > 0.45', 8000, 80);
    s = await cdp.eval(S);
    const track = s.tracks[e.i];
    check(e.fmt + ' 正常播放《' + e.title + '》', s.playing && !s.paused && s.audioError === null && track.format === e.fmt && track.artist === e.artist, JSON.stringify({ t: s.currentTime.toFixed(2), err: s.audioError, title: s.currentTitle }));
    check(e.fmt + ' 歌词状态', s.lyricSynced === e.synced && s.lyricLines === e.lines && (!e.lrc || e.lrc.test(s.lyricSource || '')), JSON.stringify({ synced: s.lyricSynced, lines: s.lyricLines, src: s.lyricSource }));
    if (e.firstLine) {
      const txt = await cdp.eval('document.querySelector(".lyric-line .ly-base") ? document.querySelector(".lyric-line .ly-base").textContent : ""');
      check(e.fmt + ' 歌词文本编码正确', txt === e.firstLine, txt);
    }
    if (!e.synced) {
      const hidden = await cdp.eval('document.querySelector("#lyricsEmpty").classList.contains("hidden")');
      check(e.fmt + ' 无歌词时显示占位提示', hidden === false);
    }
    if (e.i === 1) {
      await cdp.eval('window.__jt.seekTo(5.3)');
      await sleep(350);
      s = await cdp.eval(S);
      check('FLAC 歌词 offset 生效（[offset:500] 5.3s→第2行）', s.lyricActive === 1, 'active=' + s.lyricActive);
      await cdp.shot('03_playing_flac.png');
    }
    if (e.i === 2) await cdp.shot('04_wav_no_lyrics.png');
    if (e.i === 3) {
      await cdp.eval('window.__jt.seekTo(4.2)');
      await sleep(350);
      await cdp.shot('05_playing_ogg_gbk_lrc.png');
    }
    if (e.i === 4) {
      await cdp.eval('window.__jt.seekTo(11.2)');
      await sleep(350);
      await cdp.shot('06_playing_m4a.png');
    }
  }

  // ---------- 5. 拖入同名 LRC 即时生效 + 待匹配歌词 ----------
  const wavLrc = path.join(EXTRA, '03 电子脉冲.lrc');
  await cdp.eval('document.querySelector(\'.pl-row[data-i="2"]\').dispatchEvent(new MouseEvent("dblclick", { bubbles: true }))');
  await waitFor(cdp, S + '.current === 2 && ' + S + '.playing', 6000, 80);
  await cdp.eval('window.__jt.ingestLyric(' + JSON.stringify(wavLrc) + ')');
  await waitFor(cdp, S + '.lyricSynced === true && ' + S + '.lyricLines === 4', 4000, 80);
  s = await cdp.eval(S);
  check('拖入同名 LRC 立即匹配当前 WAV', s.lyricSynced && s.lyricLines === 4 && /03 电子脉冲\.lrc$/.test(s.lyricSource || ''), JSON.stringify({ lines: s.lyricLines, src: s.lyricSource }));
  await cdp.eval('window.__jt.seekTo(2.4)');
  await sleep(300);
  await cdp.shot('07_wav_with_lrc.png');

  const pendingLrc = path.join(EXTRA, '07 未来.lrc');
  await cdp.eval('window.__jt.ingestLyric(' + JSON.stringify(pendingLrc) + ')');
  await sleep(300);
  const pendingToast = await cdp.eval('document.querySelector("#toast").textContent');
  check('拖入暂无歌曲的 LRC → 进入待匹配', /等待同名歌曲/.test(pendingToast), pendingToast);
  const extraAac = path.join(EXTRA, '07 未来.aac');
  await cdp.eval('window.__jt.addPaths([' + JSON.stringify(extraAac) + '])');
  await waitFor(cdp, S + '.tracks.length === 7 && ' + S + '.tracks[6].lrc === true', 5000, 120);
  check('补入同名歌曲后自动关联待匹配歌词', true, 'track[6].lrc=true');

  // 删除新增的测试曲目（点击行内 × 按钮）
  await cdp.eval('document.querySelector(\'.pl-row[data-i="6"] .row-del\').click()');
  await sleep(250);
  s = await cdp.eval(S);
  check('列表行内 × 删除歌曲', s.tracks.length === 6 && s.current === 2, 'count=' + s.tracks.length + ' cur=' + s.current);

  // ---------- 6. 播放模式切换 ----------
  const modeLabels = [];
  for (let k = 0; k < 4; k++) {
    await cdp.eval('document.querySelector("#btnMode").click()');
    await sleep(120);
    modeLabels.push(await cdp.eval('document.querySelector("#modeText").textContent'));
  }
  s = await cdp.eval(S);
  check('播放模式四态循环', modeLabels.join('>') === '单曲循环>随机播放>顺序播放>列表循环' && s.mode === 'list', modeLabels.join(' > '));

  // 单曲循环：播完自动重播
  await cdp.eval('document.querySelector("#btnMode").click()'); // -> 单曲循环
  await cdp.eval('window.__jt.seekTo(35.2)');
  await waitFor(cdp, S + '.mode === "one"', 1000, 50);
  await sleep(2200);
  s = await cdp.eval(S);
  check('单曲循环：结束后重播当前曲目', s.playing && s.current === 2 && s.currentTime < 3, JSON.stringify({ cur: s.current, t: s.currentTime.toFixed(2), playing: s.playing }));
  // 恢复列表循环
  for (let k = 0; k < 3; k++) { await cdp.eval('document.querySelector("#btnMode").click()'); await sleep(80); }
  s = await cdp.eval(S);
  check('恢复列表循环', s.mode === 'list', s.mode);

  // ---------- 7. 上一首 / 下一首 / 停止 ----------
  await cdp.eval('window.__jt.seekTo(1)');
  await sleep(150);
  await cdp.eval('document.querySelector("#btnNext").click()');
  await waitFor(cdp, S + '.current === 3 && ' + S + '.playing', 5000, 80);
  await cdp.eval('window.__jt.seekTo(1)');
  await sleep(150);
  await cdp.eval('document.querySelector("#btnPrev").click()');
  await waitFor(cdp, S + '.current === 2 && ' + S + '.playing', 5000, 80);
  check('下一首 / 上一首按钮', true, 'next→3, prev→2');
  await cdp.eval('document.querySelector("#btnStop").click()');
  await sleep(250);
  s = await cdp.eval(S);
  check('停止：暂停并回到开头', !s.playing && s.paused && s.currentTime === 0 && s.current === 2, JSON.stringify({ playing: s.playing, t: s.currentTime }));

  // ---------- 8. 界面开关 ----------
  await cdp.eval('document.querySelector("#btnList").click()');
  await sleep(400);
  const collapsed = await cdp.eval('document.querySelector("#playlist").classList.contains("collapsed")');
  check('播放列表折叠', collapsed === true);
  await cdp.shot('08_list_collapsed.png');
  await cdp.eval('document.querySelector("#btnList").click()');
  await sleep(400);
  const expanded = await cdp.eval('!document.querySelector("#playlist").classList.contains("collapsed")');
  check('播放列表展开', expanded === true);

  await cdp.eval('document.querySelector("#btnPin").click()');
  await sleep(200);
  const pinned = await cdp.eval('document.querySelector("#btnPin").classList.contains("active")');
  await cdp.eval('document.querySelector("#btnPin").click()');
  await sleep(200);
  check('窗口置顶开关', pinned === true);

  await cdp.eval('document.querySelector("#btnSpectrum").click()');
  await sleep(300);
  const specHidden = await cdp.eval('document.querySelector("#spectrum").classList.contains("hidden")');
  check('频谱显示开关（隐藏）', specHidden === true);
  await cdp.eval('document.querySelector("#btnSpectrum").click()');
  await sleep(300);
  const specShown = await cdp.eval('!document.querySelector("#spectrum").classList.contains("hidden")');
  check('频谱显示开关（恢复）', specShown === true);

  // ---------- 9. 清空列表 ----------
  // 先截取主界面定妆照
  await cdp.eval('document.querySelector(\'.pl-row[data-i="0"]\').dispatchEvent(new MouseEvent("dblclick", { bubbles: true }))');
  await waitFor(cdp, S + '.current === 0 && ' + S + '.playing', 5000, 80);
  await cdp.eval('window.__jt.seekTo(16.4)');
  await sleep(1200);
  await cdp.shot('00_main.png');

  await cdp.eval('document.querySelector("#plClear").click()');
  await sleep(400);
  s = await cdp.eval(S);
  check('清空播放列表', s.tracks.length === 0 && s.current === -1 && !s.playing && s.lyricLines === 0, JSON.stringify({ n: s.tracks.length, cur: s.current }));
  const nowTitle = await cdp.eval('document.querySelector("#nowTitle").textContent');
  check('清空后回到初始界面', nowTitle === '静听2027', nowTitle);
  await cdp.shot('09_empty.png');

  // 空列表按空格 → 提示
  await cdp.key('Space', ' ', 32);
  await sleep(200);
  const tip = await cdp.eval('document.querySelector("#toast").textContent');
  check('空列表按空格给出提示', /拖入|打开/.test(tip), tip);

  cdp.close();

  const failed = results.filter((r) => !r.ok);
  console.log('\n==== 汇总: ' + (results.length - failed.length) + '/' + results.length + ' 通过 ====');
  fs.writeFileSync(path.join(SHOTS, 'report.json'), JSON.stringify(results, null, 2));
  if (failed.length) {
    console.log('失败项: ' + failed.map((f) => f.name).join(' ; '));
    process.exitCode = 1;
  }
  setTimeout(function () { process.exit(process.exitCode || 0); }, 150);
}

main().catch((e) => { console.error('E2E FATAL:', e); process.exit(1); });
