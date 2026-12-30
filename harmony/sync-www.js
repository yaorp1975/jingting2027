#!/usr/bin/env node
'use strict';
/* 把共享前端（src/renderer）同步到鸿蒙工程 harmony/Jingting2027/entry/src/main/resources/rawfile/www。
 * 说明：index.html 里引用的 android-bridge.js 在鸿蒙包里由 harmony-bridge.js 以同名文件替换，
 *       这样 index.html / Android 工程 / 桌面打包配置都无需为鸿蒙改动。
 *       ArkWeb 使用 $rawfile('www/index.html') 加载，页面源为 resource://rawfile；CSP 显式放行 resource:（仍禁止 http/https/eval）。
 */
const fs = require('fs');
const path = require('path');

const SRC = path.join(__dirname, '..', 'src', 'renderer');
const OUT = path.join(__dirname, 'Jingting2027', 'entry', 'src', 'main', 'resources', 'rawfile', 'www');

const FILES = ['index.html', 'style.css', 'android.css', 'lrc.js', 'app.js'];

const CSP_OLD = "<meta http-equiv=\"Content-Security-Policy\" content=\"default-src 'self'; media-src 'self' file: blob:; img-src 'self' data: file:; style-src 'self' 'unsafe-inline'; script-src 'self'\">";
const CSP_NEW = "<meta http-equiv=\"Content-Security-Policy\" content=\"default-src 'self' resource:; media-src 'self' resource: blob:; img-src 'self' data: resource:; style-src 'self' 'unsafe-inline' resource:; script-src 'self' resource:\">";

function sync() {
  fs.mkdirSync(OUT, { recursive: true });
  for (const name of FILES) {
    const from = path.join(SRC, name);
    if (!fs.existsSync(from)) throw new Error('missing source file: ' + from);
    fs.copyFileSync(from, path.join(OUT, name));
  }
  const outIndex = path.join(OUT, 'index.html');
  const html = fs.readFileSync(outIndex, 'utf8');
  if (!html.includes(CSP_OLD)) throw new Error('index.html CSP anchor not found (harmony sync)');
  fs.writeFileSync(outIndex, html.replace(CSP_OLD, CSP_NEW));
  const bridge = path.join(SRC, 'harmony-bridge.js');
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
  console.log('HarmonyOS www synced: ' + list.join(', '));
}

module.exports = { sync, OUT };
