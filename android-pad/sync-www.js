#!/usr/bin/env node
'use strict';
/* 把共享前端（src/renderer）同步到 PAD 工程 android-pad/assets/www。
 * 与手机版的区别：
 *   - index.html 额外引入 pad.css（平板布局/大触控），并在 <html> 上预置 class="pad"（首帧即按平板排版）
 *   - pad-bridge.js 以 android-bridge.js 文件名落盘（共享 index.html 无需改名）
 *   - 其余资源与 src/renderer 完全一致，保持一套前端多端复用
 */
const fs = require('fs');
const path = require('path');

const SRC = path.join(__dirname, '..', 'src', 'renderer');
const OUT = path.join(__dirname, 'assets', 'www');

const CSS_FILES = ['style.css', 'android.css', 'pad.css'];
const JS_FILES = ['lrc.js', 'app.js'];

function sync() {
  fs.mkdirSync(OUT, { recursive: true });

  /* 1. 页面：预置 class="pad" + 追加 pad.css（android.css 之后） */
  let html = fs.readFileSync(path.join(SRC, 'index.html'), 'utf8');
  const htmlAnchor = '<html lang="zh-CN">';
  if (!html.includes(htmlAnchor)) throw new Error('index.html <html> anchor not found');
  html = html.replace(htmlAnchor, '<html lang="zh-CN" class="pad">');
  const cssAnchor = '<link rel="stylesheet" href="android.css">';
  if (!html.includes(cssAnchor)) throw new Error('index.html android.css anchor not found');
  html = html.replace(cssAnchor, cssAnchor + '\n<link rel="stylesheet" href="pad.css">');
  fs.writeFileSync(path.join(OUT, 'index.html'), html);

  /* 2. 样式与脚本 */
  for (const name of CSS_FILES.concat(JS_FILES)) {
    const from = path.join(SRC, name);
    if (!fs.existsSync(from)) throw new Error('missing source file: ' + from);
    fs.copyFileSync(from, path.join(OUT, name));
  }

  /* 3. PAD 桥以 android-bridge.js 落盘 */
  const padBridge = path.join(SRC, 'pad-bridge.js');
  if (!fs.existsSync(padBridge)) throw new Error('missing source file: ' + padBridge);
  fs.copyFileSync(padBridge, path.join(OUT, 'android-bridge.js'));

  /* 4. 清理历史遗留文件 */
  const keep = new Set(['index.html', 'android-bridge.js'].concat(CSS_FILES, JS_FILES));
  for (const name of fs.readdirSync(OUT)) {
    if (!keep.has(name)) fs.rmSync(path.join(OUT, name), { recursive: true, force: true });
  }
  return fs.readdirSync(OUT).sort();
}

if (require.main === module) {
  console.log('Android PAD www synced: ' + sync().join(', '));
}

module.exports = { sync, OUT };
