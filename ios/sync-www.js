#!/usr/bin/env node
'use strict';
/* 把共享前端（src/renderer）同步到 iOS 工程目录 ios/Jingting2027/www。
 * 说明：index.html 里引用的 android-bridge.js 在 iOS 包里由 ios-bridge.js 以同名文件替换，
 *       这样 index.html / Android 工程 / 桌面打包配置都无需为 iOS 改动。
 */
const fs = require('fs');
const path = require('path');

const SRC = path.join(__dirname, '..', 'src', 'renderer');
const OUT = path.join(__dirname, 'Jingting2027', 'www');

const FILES = ['index.html', 'style.css', 'android.css', 'lrc.js', 'app.js'];

/* WKWebView 用 loadFileURL 加载本地包，页面是 file:// 源；CSP 的 'self' 对 file 源不可靠，
 * 这里给 iOS 包里的 index.html 显式放行 file:（仍然禁止一切 http/https/eval）。 */
const CSP_OLD = "<meta http-equiv=\"Content-Security-Policy\" content=\"default-src 'self'; media-src 'self' file: blob:; img-src 'self' data: file:; style-src 'self' 'unsafe-inline'; script-src 'self'\">";
const CSP_NEW = "<meta http-equiv=\"Content-Security-Policy\" content=\"default-src 'self' file:; media-src 'self' file: blob:; img-src 'self' data: file:; style-src 'self' 'unsafe-inline' file:; script-src 'self' file:\">";

function sync() {
  fs.mkdirSync(OUT, { recursive: true });
  for (const name of FILES) {
    const from = path.join(SRC, name);
    if (!fs.existsSync(from)) throw new Error('missing source file: ' + from);
    fs.copyFileSync(from, path.join(OUT, name));
  }
  const outIndex = path.join(OUT, 'index.html');
  const html = fs.readFileSync(outIndex, 'utf8');
  if (!html.includes(CSP_OLD)) throw new Error('index.html CSP anchor not found (iOS sync)');
  fs.writeFileSync(outIndex, html.replace(CSP_OLD, CSP_NEW));
  const bridge = path.join(SRC, 'ios-bridge.js');
  if (!fs.existsSync(bridge)) throw new Error('missing source file: ' + bridge);
  fs.copyFileSync(bridge, path.join(OUT, 'android-bridge.js'));
  /* 清理历史遗留（如果之前同步过其它文件） */
  for (const name of fs.readdirSync(OUT)) {
    if (!FILES.includes(name) && name !== 'android-bridge.js') {
      fs.rmSync(path.join(OUT, name), { recursive: true, force: true });
    }
  }
  return fs.readdirSync(OUT);
}

if (require.main === module) {
  const list = sync();
  console.log('iOS www synced: ' + list.join(', '));
}

module.exports = { sync, OUT };
