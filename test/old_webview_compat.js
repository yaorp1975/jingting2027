'use strict';
/* 旧 WebView（Chrome 5x-8x）兼容性测试：
 *  A. 静态：共享样式不再使用 inset 简写 / min() / clamp()；面板四向定位；nogap 兜底；桥里的兼容补丁到位
 *  B. 运行：在 Electron 页面中删掉 PointerEvent 后注入 pad-bridge 的兼容补丁，验证鼠标与触摸能平移出
 *     pointerdown/move/up 事件（坐标、pointerId、preventDefault 均正确），进度条/音量条在旧 WebView 可拖动
 * 运行：env -u ELECTRON_RUN_AS_NODE -u NODE_OPTIONS ./node_modules/electron/dist/electron.exe test/old_webview_compat.js
 */
const { app, BrowserWindow } = require('electron');
const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..');
const R = (p) => fs.readFileSync(path.join(ROOT, p), 'utf8');

let pass = 0;
let fail = 0;
const failed = [];
function check(name, ok, detail) {
  if (ok) { pass++; console.log('PASS ' + name); }
  else { fail++; failed.push(name); console.log('FAIL ' + name + (detail ? '  [' + detail + ']' : '')); }
}

/* ---------------- A. 静态 ---------------- */
const style = R('src/renderer/style.css');
const acss = R('src/renderer/android.css');
const pcss = R('src/renderer/pad.css');
const padBridge = R('src/renderer/pad-bridge.js');
const andBridge = R('src/renderer/android-bridge.js');

check('样式不再用 inset 简写定位（Chrome < 87 不支持）',
  !/\n\s*inset\s*:/.test(style) && !/\n\s*inset\s*:/.test(acss) && !/\n\s*inset\s*:/.test(pcss));
check('pad.css 不再用 min() / clamp()（Chrome < 79 不支持）',
  !/\bclamp\(/.test(pcss) && !/[^-a-zA-Z]min\(/.test(pcss));
check('.as-overlay 使用 top/right/bottom/left 四向定位',
  /\.as-overlay\s*\{[^}]*top:\s*0;\s*right:\s*0;\s*bottom:\s*0;\s*left:\s*0;/.test(acss));
check('仪表盘面板宽高有 vw/vh + max-width/max-height 兜底',
  /html\.pad \.as-panel\s*\{[^}]*width:\s*92vw;[^}]*max-width:\s*640px;[^}]*height:\s*78vh;[^}]*max-height:\s*640px;/.test(pcss));
check('grid 列间距保留 grid-column-gap 旧名（Chrome 57-65 只认旧名）',
  /grid-column-gap:\s*6px;\s*\n\s*column-gap:\s*6px;/.test(style) &&
  /grid-column-gap:\s*4px;\s*\n\s*column-gap:\s*4px;/.test(acss) &&
  /grid-column-gap:\s*6px;\s*\n\s*column-gap:\s*6px;/.test(pcss));
check('两套 Android 桥都带旧 WebView 兼容补丁（PointerEvent 平移 + nogap 检测）',
  ['__OLD_WEBVIEW_COMPAT_BEGIN__', 'installPointerShim', 'detectFlexGap', "classList.add('nogap')"].every((k) => padBridge.includes(k) && andBridge.includes(k)));
check('pad-bridge：AndroidApp 缺失时点「打开」有提示而不是无反应',
  padBridge.includes('function showBridgeError') && padBridge.includes('window.AndroidApp missing'));
check('pad-bridge：openSheet 先显示面板再初始化，并 try/catch 提示异常',
  /function openSheet\(\)\s*\{\s*if \(busy\) return;[\s\S]{0,200}ov\.classList\.add\('show'\);[\s\S]{0,500}catch \(e\)/.test(padBridge));
check('pad.css 有 html.pad.nogap 间距兜底', /html\.pad\.nogap #controls > \* \+ \*|html\.pad\.nogap \.ctrl-left > \* \+ \*/.test(pcss));
check('android.css 有 html.nogap 面板间距兜底', /html\.nogap \.as-foot > \* \+ \*/.test(acss));
check('单图标圆形按钮改用 flex 居中（旧 WebView 的 grid + place-items 会把图标挤到最左侧）',
  !/place-items/.test(style.replace(/\/\*[\s\S]*?\*\//g, '')) && !/place-items/.test(acss.replace(/\/\*[\s\S]*?\*\//g, '')) && !/place-items/.test(pcss) &&
  /\.gloss-btn \{[^}]*display: flex; align-items: center; justify-content: center;/.test(style) &&
  /\.vol-btn \{[^}]*display: flex; align-items: center; justify-content: center;/.test(style) &&
  /\.row-del \{[^}]*display: flex; align-items: center; justify-content: center;/.test(style) &&
  /\.as-close \{[^}]*display: flex; align-items: center; justify-content: center;/.test(acss));
check('Bridge.java 对 getInfo/listDir/scanPaths 按 Throwable 容错',
  ['catch (Throwable', 'Library.rootsJson', 'Library.listDir'].every((k) => R('android/java/com/jingting/player/Bridge.java').includes(k)));
check('MainActivity 权限判断与设置跳转有 Throwable 兜底 + 应用详情页兜底',
  ['ACTION_APPLICATION_DETAILS_SETTINGS', 'Environment.isExternalStorageManager'].every((k) => R('android-pad/java/com/jingting/player/pad/MainActivity.java').includes(k)) &&
  R('android/java/com/jingting/player/MainActivity.java').includes('ACTION_APPLICATION_DETAILS_SETTINGS'));
check('PAD 资产已同步最新样式与桥（无 inset 简写）',
  !/\n\s*inset\s*:/.test(R('android-pad/assets/www/android.css')) &&
  !/\n\s*inset\s*:/.test(R('android-pad/assets/www/pad.css')) &&
  R('android-pad/assets/www/android-bridge.js').includes('installPointerShim'));

/* 兼容补丁片段（两个桥一致） */
const m = padBridge.match(/\/\* __OLD_WEBVIEW_COMPAT_BEGIN__ \*\/[\s\S]*?\/\* __OLD_WEBVIEW_COMPAT_END__ \*\//);
check('可从 pad-bridge.js 提取兼容补丁片段', !!m);

app.whenReady().then(async () => {
  let stage = 'start';
  const guard = setTimeout(() => { console.log('TIMEOUT at stage=' + stage); app.exit(3); }, 25000);
  const mark = (x) => { stage = x; console.log('[stage] ' + x); };
  mark('blank-win');
  const win = new BrowserWindow({ show: false, width: 800, height: 600 });
  await win.loadURL('data:text/html;charset=utf-8,' + encodeURIComponent('<html><body><div id="bar" style="position:absolute;left:0;top:0;width:300px;height:30px"></div></body></html>'));
  mark('blank-loaded');

  const snippet = m ? m[0] : '';
  const setup = `
    (function () {
      try { Object.defineProperty(window, 'PointerEvent', { value: undefined, configurable: true, writable: true }); } catch (e) {}
    })();
    ${snippet}
    (function () {
      window.__seq = [];
      var bar = document.getElementById('bar');
      function rec(type) {
        return function (ev) {
          window.__seq.push({ t: type, x: ev.clientX, y: ev.clientY, id: ev.pointerId, pt: ev.pointerType, btn: ev.button });
          if (type === 'pointerdown') ev.preventDefault();
        };
      }
      bar.addEventListener('pointerdown', rec('pointerdown'));
      bar.addEventListener('pointermove', rec('pointermove'));
      bar.addEventListener('pointerup', rec('pointerup'));
    })();
    (function () {
      var bar = document.getElementById('bar');
      var r = bar.getBoundingClientRect();
      /* 鼠标：mousedown → mousemove → mouseup */
      bar.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true, button: 0, clientX: 20, clientY: 10 }));
      window.dispatchEvent(new MouseEvent('mousemove', { bubbles: true, clientX: 60, clientY: 12 }));
      window.dispatchEvent(new MouseEvent('mouseup', { bubbles: true, button: 0, clientX: 60, clientY: 12 }));
      window.__mouseSeq = window.__seq.slice();
      window.__seq = [];
      /* 触摸：touchstart → touchmove → touchend（identifier=7） */
      var t1 = new Touch({ identifier: 7, target: bar, clientX: 30, clientY: 11, pageX: 30, pageY: 11, screenX: 30, screenY: 11 });
      var t2 = new Touch({ identifier: 7, target: bar, clientX: 90, clientY: 14, pageX: 90, pageY: 14, screenX: 90, screenY: 14 });
      window.__touchStartNotCancelled = bar.dispatchEvent(new TouchEvent('touchstart', { bubbles: true, cancelable: true, touches: [t1], targetTouches: [t1], changedTouches: [t1] }));
      window.dispatchEvent(new TouchEvent('touchmove', { bubbles: true, cancelable: true, touches: [t2], targetTouches: [t2], changedTouches: [t2] }));
      window.dispatchEvent(new TouchEvent('touchend', { bubbles: true, cancelable: true, touches: [], targetTouches: [], changedTouches: [t2] }));
      window.__touchSeq = window.__seq.slice();
      window.__nogapOnModern = document.documentElement.classList.contains('nogap');
      window.__snippetLoaded = true;
    })();
  `;
  const out = await win.webContents.executeJavaScript(setup + '; true;');
  void out;
  const res = await win.webContents.executeJavaScript(`JSON.stringify({ mouse: window.__mouseSeq, touch: window.__touchSeq, cancelled: window.__touchStartNotCancelled, nogap: window.__nogapOnModern, loaded: window.__snippetLoaded })`);
  const r = JSON.parse(res);

  const mseq = r.mouse.map((e) => e.t + ':' + e.x).join(',');
  check('鼠标平移：pointerdown/move/up 依次触发且坐标正确',
    mseq === 'pointerdown:20,pointermove:60,pointerup:60', mseq);
  check('鼠标事件 pointerId=1 / pointerType=mouse / button=0',
    r.mouse.length === 3 && r.mouse.every((e) => e.id === 1 && e.pt === 'mouse' && e.btn === 0), JSON.stringify(r.mouse));
  const tseq = r.touch.map((e) => e.t + ':' + e.x).join(',');
  check('触摸平移：pointerdown/move/up 依次触发且坐标正确',
    tseq === 'pointerdown:30,pointermove:90,pointerup:90', tseq);
  check('触摸事件 pointerId 沿用 Touch.identifier=7 / pointerType=touch',
    r.touch.length === 3 && r.touch.every((e) => e.id === 7 && e.pt === 'touch'), JSON.stringify(r.touch));
  check('pointerdown 里调用 preventDefault() 能取消原生 touchstart（防止滚动/幽灵点击）',
    r.cancelled === false, 'dispatchEvent returned ' + r.cancelled);
  check('现代 Chromium 支持 flex gap 时不加 nogap 类', r.nogap === false);

  mark('about-blank-1');
  await win.loadURL('about:blank');
  mark('about-blank-1-done');

  /* ---------------- 真实页面：面板四向定位为 0 ---------------- */
  const http = require('http');
  const WWW = path.join(ROOT, 'android-pad', 'assets', 'www');
  const MIME = { '.html': 'text/html; charset=utf-8', '.css': 'text/css; charset=utf-8', '.js': 'application/javascript; charset=utf-8' };
  const MOCK_JS_FILE = 'window.AndroidApp={hasPermission:function(){return true;},getInfo:function(){return JSON.stringify({sdk:34,hasPermission:true,version:"1.0.0",roots:[{name:"内部存储",path:"/sdcard",primary:true}],quick:[]});},listDir:function(){return JSON.stringify({path:"/sdcard",name:"内部存储",entries:[]});},scanPaths:function(){return JSON.stringify({tracks:[],lyrics:[]});},lyricFor:function(){return "null";},readLyric:function(){return "null";},requestPermission:function(){},setSheetOpen:function(){},setPlaybackState:function(){},hasNotificationPermission:function(){return true;},requestNotificationPermission:function(){}};';
  const srv = http.createServer((req, res) => {
    const raw = req.url || '/';
    const u = decodeURIComponent(raw.split('?')[0]);
    if (u === '/__mock.js') {
      res.writeHead(200, { 'Content-Type': MIME['.js'] });
      res.end(MOCK_JS_FILE);
      return;
    }
    let f = path.join(WWW, u === '/' ? 'index.html' : u.slice(1));
    if (!f.startsWith(WWW) || !fs.existsSync(f)) { res.writeHead(404); res.end('nf'); return; }
    if (u === '/' || u === '/index.html') {
      let html = fs.readFileSync(f, 'utf8');
      const inject = raw.indexOf('nomock=1') >= 0 ? '' : '<script src="/__mock.js"></script>';
      html = html.replace('<script src="lrc.js"></script>', inject + '<script src="lrc.js"></script>');
      res.writeHead(200, { 'Content-Type': MIME['.html'] });
      res.end(html);
      return;
    }
    res.writeHead(200, { 'Content-Type': MIME[path.extname(f)] || 'application/octet-stream' });
    res.end(fs.readFileSync(f));
  });
  await new Promise((resolve) => srv.listen(0, '127.0.0.1', resolve));
  const port = srv.address().port;
  mark('srv-listening ' + port);

  /* 3.1 有假桥：检查面板定位与打开行为 */
  const win2 = new BrowserWindow({ show: false, width: 1300, height: 860, frame: false, useContentSize: true });
  mark('win2-load');
  await win2.loadURL(`http://127.0.0.1:${port}/index.html`);
  mark('win2-loaded');
  const opened = await win2.webContents.executeJavaScript(`
    (function () {
      return new Promise(function (resolve) {
        try {
          document.getElementById('btnOpen').click();
          setTimeout(function () {
            try {
              var o = document.querySelector('.as-overlay');
              if (!o) { resolve(JSON.stringify({ err: 'no-overlay', hasBridge: !!window.AndroidApp })); return; }
              var cs = getComputedStyle(o);
              var r = o.getBoundingClientRect();
              resolve(JSON.stringify({
                show: o.classList.contains('show'), pos: cs.position,
                top: cs.top, right: cs.right, bottom: cs.bottom, left: cs.left,
                x: r.left, y: r.top, w: r.width, h: r.height,
                vw: window.innerWidth, vh: window.innerHeight,
                hasBridge: !!window.AndroidApp
              }));
            } catch (e2) { resolve(JSON.stringify({ err: String(e2 && e2.message || e2) })); }
          }, 360);
        } catch (e) { resolve(JSON.stringify({ err: String(e && e.message || e) })); }
      });
    })()
  `);
  mark('win2-eval-done ' + String(opened).slice(0, 120));
  const i = JSON.parse(opened);
  check('点「打开」后弹窗显示且 .as-overlay 计算样式 fixed、四边 0（不依赖 inset）',
    i.show === true && i.pos === 'fixed' && i.top === '0px' && i.right === '0px' && i.bottom === '0px' && i.left === '0px', opened);
  check('弹窗覆盖整个视口（左上角在屏幕内、宽高等于视口）',
    Math.abs(i.x) < 1 && Math.abs(i.y) < 1 && Math.abs(i.w - i.vw) <= 1 && Math.abs(i.h - i.vh) <= 1, opened);
  /* 强制加 html.nogap（模拟旧 WebView 无 flex gap），验证控制键/进度条/列表按钮不再挤在一起 */
  const gapInfo = await win2.webContents.executeJavaScript(`
    (function () {
      try {
        document.documentElement.classList.add('nogap');
        function gaps(sel) {
          var raw = Array.prototype.slice.call(document.querySelectorAll(sel));
          var els = raw.filter(function (el) {
            var cs = getComputedStyle(el);
            var r = el.getBoundingClientRect();
            return cs.display !== 'none' && cs.visibility !== 'hidden' && r.width > 0;
          });
          var out = [];
          for (var i = 0; i + 1 < els.length; i++) {
            out.push(Math.round((els[i + 1].getBoundingClientRect().left - els[i].getBoundingClientRect().right) * 10) / 10);
          }
          return out;
        }
        return JSON.stringify({
          ctrlLeft: gaps('.ctrl-left > *'),
          ctrlMid: gaps('.ctrl-mid > *'),
          ctrlRight: gaps('.ctrl-right > *'),
          plActions: gaps('.pl-actions > *'),
          progress: gaps('#progressRow > *')
        });
      } catch (e) { return JSON.stringify({ err: String(e && e.message || e) }); }
    })()
  `);
  const g = JSON.parse(gapInfo);
  const minGap = (arr) => (Array.isArray(arr) && arr.length ? Math.min.apply(null, arr) : -1);
  check('nogap：上一首/播放/停止/下一首 之间有间距不重叠（≥14px）', minGap(g.ctrlLeft) >= 14, JSON.stringify(g.ctrlLeft));
  check('nogap：模式/打开、静音/音量/列表、进度条元素有间距（≥7px）',
    minGap(g.ctrlMid) >= 7 && minGap(g.ctrlRight) >= 7 && minGap(g.progress) >= 7,
    JSON.stringify({ mid: g.ctrlMid, right: g.ctrlRight, progress: g.progress }));
  check('nogap：列表头 添加/删除/清空 按钮有间距（≥7px）', minGap(g.plActions) >= 7, JSON.stringify(g.plActions));
  mark('win2-blank');
  await win2.loadURL('about:blank');
  mark('win2-blank-done');

  /* 3.2 无 AndroidApp：点「打开」应出现提示而不是静默无反应 */
  const win3 = new BrowserWindow({ show: false, width: 1300, height: 860, frame: false, useContentSize: true });
  mark('win3-load');
  await win3.loadURL(`http://127.0.0.1:${port}/index.html?nomock=1`);
  mark('win3-loaded');
  const missing = await win3.webContents.executeJavaScript(`
    (function () {
      return new Promise(function (resolve) {
        try {
          document.getElementById('btnOpen').click();
          setTimeout(function () {
            var txt = document.body.innerText || '';
            resolve(txt.indexOf('未连接到系统播放组件') >= 0 ? 'yes' : 'no:' + txt.slice(0, 80));
          }, 300);
        } catch (e) { resolve('err:' + (e && e.message || e)); }
      });
    })()
  `);
  check('原生桥缺失（window.AndroidApp 未注入）时点「打开」给出明确提示', missing === 'yes', String(missing));

  await win3.loadURL('about:blank');
  srv.close();
  win3.destroy();
  win2.destroy();
  win.destroy();

  clearTimeout(guard);
  console.log('\n汇总：PASS ' + pass + ' / FAIL ' + fail);
  if (failed.length) console.log('失败项：\n  - ' + failed.join('\n  - '));
  app.exit(fail ? 1 : 0);
}).catch((e) => {
  console.error('TEST ERROR', e && e.stack || e);
  app.exit(2);
});
