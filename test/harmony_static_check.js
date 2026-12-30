#!/usr/bin/env node
'use strict';
/* 静听2027 鸿蒙工程静态校验（不依赖 DevEco / hvigor，本机 Windows 可跑）
 * 校验内容：
 *  1. 工程配置（*.json / *.json5）可解析；app.json5 / build-profile.json5 / module.json5 关键字段与资源引用齐全
 *  2. 后台播放三件套：backgroundModes:["audioPlayback"] + KEEP_BACKGROUND_RUNNING 权限 + 长时任务 API
 *  3. 图标 PNG 尺寸/色彩类型（AppScope 1024、entry 512、RGB 不透明）
 *  4. ArkTS 源码：括号配平、关键 API 出现（AVPlayer/AVMetadataExtractor/AVSession/DocumentViewPicker/ArkWeb）
 *  5. 桥接协议对齐：harmony-bridge.js 的 RPC name ↔ HarmonyBridge.ets dispatch 双向一致
 *  6. rawfile/www 与 src/renderer 同步一致：android-bridge.js = harmony-bridge.js、index.html 的 CSP 放行 resource:
 *  7. 配套：sync-www.js / build-hap.sh / .github/workflows/harmony.yml / README.md 齐全且关键步骤存在
 */
const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..');
const HARMONY = path.join(ROOT, 'harmony');
const PROJ = path.join(HARMONY, 'Jingting2027');
const ENTRY = path.join(PROJ, 'entry');
const MAIN = path.join(ENTRY, 'src', 'main');
const ETS = path.join(MAIN, 'ets');
const WWW = path.join(MAIN, 'resources', 'rawfile', 'www');
const SRC = path.join(ROOT, 'src', 'renderer');

let pass = 0, fail = 0;
function check(name, ok, detail) {
  if (ok) pass++; else fail++;
  console.log((ok ? 'PASS ' : 'FAIL ') + name + (detail ? ' — ' + detail : ''));
}

/* ---------- 通用工具 ---------- */
function stripComments(src) {
  // 去掉 // 与 /* */ 注释（字符串内部不动），用于 JSON5 解析与 ArkTS 括号配平
  let out = '';
  let i = 0;
  const n = src.length;
  while (i < n) {
    const c = src[i];
    if (c === '"' || c === "'" || c === '`') {
      const q = c;
      out += c; i++;
      while (i < n) {
        if (src[i] === '\\' && q !== '`') { out += src[i] + (src[i + 1] || ''); i += 2; continue; }
        if (src[i] === '\\' && q === '`') { out += src[i] + (src[i + 1] || ''); i += 2; continue; }
        out += src[i];
        if (src[i] === q) { i++; break; }
        i++;
      }
      continue;
    }
    if (c === '/' && src[i + 1] === '/') { while (i < n && src[i] !== '\n') i++; continue; }
    if (c === '/' && src[i + 1] === '*') {
      i += 2;
      while (i < n && !(src[i] === '*' && src[i + 1] === '/')) i++;
      i += 2;
      continue;
    }
    out += c; i++;
  }
  return out;
}

function stripStringsAndComments(src) {
  // 在 stripComments 基础上把字符串内容清空，只留括号用于配平
  let out = '';
  let i = 0;
  const n = src.length;
  let lastSig = ''; // 上一个非空白字符，用于识别正则字面量（这里 ArkTS 不用正则，简单处理）
  while (i < n) {
    const c = src[i];
    if (c === '/' && src[i + 1] === '/') { while (i < n && src[i] !== '\n') i++; continue; }
    if (c === '/' && src[i + 1] === '*') {
      i += 2;
      while (i < n && !(src[i] === '*' && src[i + 1] === '/')) i++;
      i += 2;
      continue;
    }
    if (c === '"' || c === "'" || c === '`') {
      const q = c;
      i++;
      while (i < n) {
        if (src[i] === '\\') { i += 2; continue; }
        if (src[i] === q) { i++; break; }
        i++;
      }
      out += '""';
      lastSig = '"';
      continue;
    }
    out += c;
    if (!/\s/.test(c)) lastSig = c;
    i++;
  }
  return out;
}

function balanced(text) {
  const pairs = { ')': '(', ']': '[', '}': '{' };
  const stack = [];
  for (const ch of text) {
    if (ch === '(' || ch === '[' || ch === '{') stack.push(ch);
    else if (pairs[ch]) {
      if (stack.pop() !== pairs[ch]) return false;
    }
  }
  return stack.length === 0;
}

/** 宽松 JSON5 解析：去注释、去尾逗号、给未加引号的 key 补引号、单引号转双引号（覆盖本工程用到的子集） */
function parseJson5(src) {
  let s = stripComments(src);
  // 单引号字符串 → 双引号（工程内单引号仅出现在字符串里）
  s = s.replace(/'((?:[^'\\]|\\.)*)'/g, (m, body) => '"' + body.replace(/"/g, '\\"') + '"');
  // 无引号 key：{ key: ... 或 , key: ...
  s = s.replace(/([{,]\s*)([A-Za-z_$][\w$]*)\s*:/g, '$1"$2":');
  // 尾逗号
  s = s.replace(/,\s*([}\]])/g, '$1');
  return JSON.parse(s);
}

function readJson5(p) {
  return parseJson5(fs.readFileSync(p, 'utf8'));
}

/* ---------- 1. 工程配置 ---------- */
const configFiles = [];
function walk(dir, out) {
  for (const name of fs.readdirSync(dir)) {
    const p = path.join(dir, name);
    const st = fs.statSync(p);
    if (st.isDirectory()) walk(p, out);
    else if (/\.(json5?|json)$/.test(name)) out.push(p);
  }
  return out;
}
walk(PROJ, configFiles);
let cfgOk = true, cfgBad = '';
for (const f of configFiles) {
  try { readJson5(f); } catch (e) { cfgOk = false; cfgBad = path.relative(PROJ, f) + ': ' + e.message; break; }
}
check('全部 .json/.json5 可解析（' + configFiles.length + ' 个）', cfgOk, cfgBad);

const appJson = readJson5(path.join(PROJ, 'AppScope', 'app.json5')).app;
check('bundleName = com.jingting.player2027', appJson.bundleName === 'com.jingting.player2027', String(appJson.bundleName));
check('versionName = 1.0.0 / versionCode = 1000000', appJson.versionName === '1.0.0' && appJson.versionCode === 1000000, appJson.versionName + ' / ' + appJson.versionCode);
check('app icon/label 资源引用', appJson.icon === '$media:app_icon' && appJson.label === '$string:app_name', appJson.icon + ' ' + appJson.label);

const appStrings = readJson5(path.join(PROJ, 'AppScope', 'resources', 'base', 'element', 'string.json')).string;
check('AppScope app_name = 静听2027', appStrings.some(s => s.name === 'app_name' && s.value === '静听2027'));

const bp = readJson5(path.join(PROJ, 'build-profile.json5'));
const prod = (bp.app.products || []).find(p => p.name === 'default');
check('build-profile：product default / API 5.0.0(12) / HarmonyOS', !!prod && prod.compatibleSdkVersion === '5.0.0(12)' && prod.runtimeOS === 'HarmonyOS', prod ? prod.compatibleSdkVersion + ' ' + prod.runtimeOS : 'missing');
check('build-profile：signingConfigs 为空且 product 不悬空引用签名配置', Array.isArray(bp.app.signingConfigs) && bp.app.signingConfigs.length === 0 && prod && prod.signingConfig === undefined, 'signingConfigs=' + JSON.stringify(bp.app.signingConfigs) + ' product.signingConfig=' + (prod ? prod.signingConfig : 'n/a'));
check('build-profile：modules 含 entry / buildModeSet 含 debug+release', (bp.modules || []).some(m => m.name === 'entry' && m.srcPath === './entry') && ['debug', 'release'].every(n => (bp.app.buildModeSet || []).some(b => b.name === n)));

const hvigorCfg = readJson5(path.join(PROJ, 'hvigor', 'hvigor-config.json5'));
check('hvigor-config.json5：modelVersion = 5.0.0', hvigorCfg.modelVersion === '5.0.0', String(hvigorCfg.modelVersion));
const rootPkg = readJson5(path.join(PROJ, 'oh-package.json5'));
check('oh-package.json5：modelVersion = 5.0.0', rootPkg.modelVersion === '5.0.0', String(rootPkg.modelVersion));
check('hvigorfile.ts：appTasks / hapTasks', /appTasks/.test(fs.readFileSync(path.join(PROJ, 'hvigorfile.ts'), 'utf8')) && /hapTasks/.test(fs.readFileSync(path.join(ENTRY, 'hvigorfile.ts'), 'utf8')));
const entryBp = readJson5(path.join(ENTRY, 'build-profile.json5'));
check('entry/build-profile.json5：stageMode + release target', entryBp.apiType === 'stageMode' && (entryBp.buildOptionSet || []).some(b => b.name === 'release') && (entryBp.targets || []).some(t => t.name === 'default'));

const mod = readJson5(path.join(MAIN, 'module.json5')).module;
const ability = (mod.abilities || [])[0] || {};
check('module.json5：entry / mainElement = EntryAbility / deviceTypes 含 phone', mod.name === 'entry' && mod.type === 'entry' && mod.mainElement === 'EntryAbility' && Array.isArray(mod.deviceTypes) && mod.deviceTypes.includes('phone'));
check('module.json5：EntryAbility srcEntry 文件存在且 exported', ability.name === 'EntryAbility' && ability.srcEntry === './ets/entryability/EntryAbility.ets' && ability.exported === true && fs.existsSync(path.join(MAIN, ability.srcEntry)));
check('module.json5：backgroundModes 含 audioPlayback（后台/息屏继续播）', Array.isArray(ability.backgroundModes) && ability.backgroundModes.includes('audioPlayback'), JSON.stringify(ability.backgroundModes));
const perm = (mod.requestPermissions || []).find(p => p.name === 'ohos.permission.KEEP_BACKGROUND_RUNNING');
check('module.json5：KEEP_BACKGROUND_RUNNING 权限（含 reason/usedScene）', !!perm && !!perm.reason && !!perm.usedScene && Array.isArray(perm.usedScene.abilities) && perm.usedScene.abilities.includes('EntryAbility'), perm ? JSON.stringify(perm.usedScene) : 'missing');
check('module.json5：pages 指向 $profile:main_pages', mod.pages === '$profile:main_pages');

const entryStrings = readJson5(path.join(MAIN, 'resources', 'base', 'element', 'string.json')).string;
const colorJson = readJson5(path.join(MAIN, 'resources', 'base', 'element', 'color.json')).color;
const pagesJson = readJson5(path.join(MAIN, 'resources', 'base', 'profile', 'main_pages.json'));
const strMap = {};
for (const s of entryStrings) strMap[s.name] = s.value;
const colorMap = {};
for (const c of colorJson) colorMap[c.name] = c.value;
function resourceExists(ref) {
  const m = /^\$(\w+):(.+)$/.exec(ref || '');
  if (!m) return false;
  const kind = m[1], name = m[2];
  if (kind === 'string') return !!strMap[name] || appStrings.some(s => s.name === name);
  if (kind === 'color') return !!colorMap[name];
  if (kind === 'profile') return fs.existsSync(path.join(MAIN, 'resources', 'base', 'profile', name + '.json'));
  if (kind === 'media') {
    return fs.existsSync(path.join(MAIN, 'resources', 'base', 'media', name + '.png')) ||
      fs.existsSync(path.join(PROJ, 'AppScope', 'resources', 'base', 'media', name + '.png'));
  }
  return false;
}
check('module.json5 资源引用齐全（$string/$color/$profile/$media）',
  ['$string:module_desc', '$string:EntryAbility_desc', '$string:EntryAbility_label', '$string:reason_background_running',
    ability.startWindowIcon, ability.startWindowBackground, ability.icon, appJson.icon, appJson.label].every(resourceExists));
check('main_pages.json 含 pages/Index 且页面文件存在', Array.isArray(pagesJson.src) && pagesJson.src.includes('pages/Index') && fs.existsSync(path.join(ETS, 'pages', 'Index.ets')));

/* ---------- 2. 图标 ---------- */
function pngInfo(p) {
  const buf = fs.readFileSync(p);
  const sig = buf.slice(0, 8).toString('hex');
  if (sig !== '89504e470d0a1a0a') return null;
  return { w: buf.readUInt32BE(16), h: buf.readUInt32BE(20), bitDepth: buf[24], colorType: buf[25], bytes: buf.length };
}
const appIcon = pngInfo(path.join(PROJ, 'AppScope', 'resources', 'base', 'media', 'app_icon.png'));
const startIcon = pngInfo(path.join(MAIN, 'resources', 'base', 'media', 'startIcon.png'));
check('AppScope 图标：1024×1024 RGB 不透明 PNG', !!appIcon && appIcon.w === 1024 && appIcon.h === 1024 && appIcon.colorType === 2, appIcon ? appIcon.w + 'x' + appIcon.h + ' colorType=' + appIcon.colorType + ' ' + appIcon.bytes + 'B' : 'missing');
check('entry startIcon：512×512 RGB 不透明 PNG', !!startIcon && startIcon.w === 512 && startIcon.h === 512 && startIcon.colorType === 2, startIcon ? startIcon.w + 'x' + startIcon.h + ' colorType=' + startIcon.colorType + ' ' + startIcon.bytes + 'B' : 'missing');

/* ---------- 3. ArkTS 源码 ---------- */
const etsFiles = [];
(function walkEts(dir) {
  for (const name of fs.readdirSync(dir)) {
    const p = path.join(dir, name);
    if (fs.statSync(p).isDirectory()) walkEts(p);
    else if (name.endsWith('.ets')) etsFiles.push(p);
  }
})(ETS);
check('ArkTS 源文件数量 = 7', etsFiles.length === 7, etsFiles.map(f => path.basename(f)).join(', '));
for (const f of etsFiles) {
  const raw = fs.readFileSync(f, 'utf8');
  const stripped = stripStringsAndComments(raw);
  check('括号配平：' + path.basename(f), balanced(stripped));
}
const ets = {};
for (const f of etsFiles) ets[path.basename(f, '.ets')] = fs.readFileSync(f, 'utf8');

function hasAll(key, list) {
  return list.every(s => key.includes(s));
}
check('AudioEngine：AVPlayer 接管 + fd:// 沙箱文件 + 事件（stateChange/error/timeUpdate/seekDone/audioInterrupt）',
  hasAll(ets.AudioEngine, ['media.createAVPlayer', "p.url = 'fd://'", "'stateChange'", "'error'", "'timeUpdate'", "'seekDone'", "'audioInterrupt'", 'setVolume(', 'seek(']));
check('AudioEngine：同一首已加载只回 prepared 不重载 + 0.4s tick 兜底进度', hasAll(ets.AudioEngine, ["ev: 'prepared'", 'startTicker', 'getCurrentPosMs']) && /setInterval\([\s\S]{0,200}\b400\b/.test(ets.AudioEngine));
check('PlaybackCoordinator：AVSession 播控中心 + 后台长时任务',
  hasAll(ets.PlaybackCoordinator, ['createAVSession', 'setAVMetadata', 'setAVPlaybackState', 'deactivate()', 'activate()', 'PlaybackState.PLAYBACK_STATE_PLAY', 'PlaybackState.PLAYBACK_STATE_PAUSE', "on('play'", "on('pause'", "on('stop'", "on('playNext'", "on('playPrevious'", "on('seek'", 'getWantAgent', 'startBackgroundRunning', 'stopBackgroundRunning', 'BackgroundMode.AUDIO_PLAYBACK']));
check('PlaybackCoordinator：队列兜底切歌（list/shuffle/one/order）+ syncAck + 回前台对齐',
  hasAll(ets.PlaybackCoordinator, ["'list'", "'shuffle'", "'one'", "'order'", 'syncAck', 'onAppForeground', 'scheduleFallback', "emitCb('sync'"]));
check('Library：AVMetadataExtractor 读标签 + 文件扫描 + 同名 .lrc + 编码识别',
  hasAll(ets.Library, ['createAVMetadataExtractor', 'fetchMetadata', 'listFileSync', 'statSync', '.mp3', '.flac', '.ogg', '.m4a', '.aac', '.lrc', 'TextDecoder', 'gbk']));
check('Library：DocumentViewPicker 从「文件管理」导入并复制进沙箱', hasAll(ets.Library, ['DocumentViewPicker', 'DocumentSelectOptions', 'fileSuffixFilters', 'select(', 'OpenMode.READ_ONLY', 'copyUriToFile', 'uniqueDestination']));
check('HarmonyBridge：postMessage 入口 + __hmBridgeResolve/__hmEvent 下发', hasAll(ets.HarmonyBridge, ['postMessage(raw: string)', 'window.__hmBridgeResolve', 'window.__hmEvent', 'dispatch(', 'jsLiteral']));
check('Index：ArkWeb 加载 $rawfile(\'www/index.html\') + javaScriptProxy(HarmonyApp.postMessage)',
  hasAll(ets.Index, ["$rawfile('www/index.html')", 'WebviewController', 'javaScriptProxy', "name: 'HarmonyApp'", "methodList: ['postMessage']", 'javaScriptAccess(true)', 'domStorageAccess(true)', 'fileAccess(true)', '__androidOnResume']));
check('EntryAbility：加载 pages/Index + 深蓝系统栏 + onForeground 通知页面',
  hasAll(ets.EntryAbility, ["loadContent('pages/Index'", 'setWindowSystemBarProperties', '#061A34', "jtForegroundTick", 'onForeground']));
check('ArkTS 无浏览器全局/Node 专属调用（window./document./require/process.）',
  !/\b(?:window\.(?!Window)|document\.|require\(|process\.|localStorage|sessionStorage)/.test(stripComments(ets.AudioEngine + ets.PlaybackCoordinator + ets.Library + ets.HarmonyBridge + ets.Index + ets.EntryAbility).replace(/'[^']*'/g, "''").replace(/"[^"]*"/g, '""')));

/* ---------- 4. 桥接协议对齐 ---------- */
const bridgeJs = fs.readFileSync(path.join(SRC, 'harmony-bridge.js'), 'utf8');
const jsNames = new Set();
for (const m of bridgeJs.matchAll(/\b(?:call|send)\(\s*'([A-Za-z0-9_]+)'/g)) jsNames.add(m[1]);
const etsNames = new Set();
for (const m of ets.HarmonyBridge.matchAll(/name === '([A-Za-z0-9_]+)'/g)) etsNames.add(m[1]);
const missingInNative = [...jsNames].filter(n => !etsNames.has(n));
const missingInJs = [...etsNames].filter(n => !jsNames.has(n));
check('桥 RPC：JS call/send 的每个 name 在 HarmonyBridge.ets 都有分支（' + jsNames.size + ' 个）', missingInNative.length === 0, missingInNative.join(', '));
check('桥 RPC：HarmonyBridge.ets 的每个分支都被 JS 调用（无死分支）', missingInJs.length === 0, missingInJs.join(', '));
check('桥 RPC 核心集合齐全', ['getInfo', 'listDir', 'scanPaths', 'lyricFor', 'readLyric', 'openImport', 'setPlaybackState', 'setQueue', 'npLoad', 'npPlay', 'npPause', 'npSeek', 'npSetVolume', 'npUnload', 'syncAck'].every(n => jsNames.has(n) && etsNames.has(n)));
check('harmony-bridge.js：注入 __HARMONY__/__ANDROID__ + html.harmony 样式 + viewport-fit=cover',
  hasAll(bridgeJs, ['window.__HARMONY__ = true', 'window.__ANDROID__ = true', "classList.add('android', 'harmony')", 'viewport-fit=cover', 'harmony-style', '__emptyArtist', '从「文件管理」导入']));
check('harmony-bridge.js：pos/tick 事件补发 timeupdate（进度条随播放更新）', /case 'pos':\s*case 'tick':/.test(bridgeJs) && /_fire\('timeupdate'\)/.test(bridgeJs));
check('harmony-bridge.js：原生适配器 __createNativeAudio + __androidOnResume 恢复列表', hasAll(bridgeJs, ['__createNativeAudio', '__androidOnResume', 'restorePlaylist', 'HarmonyApp.postMessage']));
check('harmony-bridge.js 无 iOS 残留（webkit/messageHandlers/__IOS__）', !/webkit\.messageHandlers|window\.webkit|__IOS__|IS_IOS|iosPlayer/.test(bridgeJs));

/* ---------- 5. www 同步一致性 ---------- */
const FILES = ['index.html', 'style.css', 'android.css', 'lrc.js', 'app.js'];
const CSP_OLD = "<meta http-equiv=\"Content-Security-Policy\" content=\"default-src 'self'; media-src 'self' file: blob:; img-src 'self' data: file:; style-src 'self' 'unsafe-inline'; script-src 'self'\">";
for (const name of FILES) {
  const s = fs.readFileSync(path.join(SRC, name), 'utf8');
  const o = fs.readFileSync(path.join(WWW, name), 'utf8');
  if (name === 'index.html') {
    check('www/index.html = src 渲染页 + CSP 放行 resource:（含 CSP 锚点）', s.includes(CSP_OLD) && o.includes('resource:') && o === s.replace(CSP_OLD, o.match(/<meta http-equiv="Content-Security-Policy"[^>]*>/)[0]) && !/https?:/.test(o.match(/<meta http-equiv="Content-Security-Policy"[^>]*>/)[0]), (o.match(/<meta http-equiv="Content-Security-Policy"[^>]*>/) || [''])[0].slice(0, 120) + '...');
  } else {
    check('www/' + name + ' 与 src/renderer 同步一致', s === o, s.length + ' vs ' + o.length);
  }
}
check('www/android-bridge.js = src/renderer/harmony-bridge.js（文件名兼容共享 index.html）', fs.readFileSync(path.join(WWW, 'android-bridge.js'), 'utf8') === bridgeJs);
check('www 目录无多余/残留文件（恰好 6 个）', fs.readdirSync(WWW).sort().join(',') === 'android-bridge.js,android.css,app.js,index.html,lrc.js,style.css', fs.readdirSync(WWW).sort().join(','));
const syncJs = fs.readFileSync(path.join(HARMONY, 'sync-www.js'), 'utf8');
check('sync-www.js：CSP 锚点（CSP_OLD/CSP_NEW）+ 桥文件复制 + 清理历史文件', syncJs.includes('CSP_OLD') && syncJs.includes('CSP_NEW') && syncJs.includes("'harmony-bridge.js'") && syncJs.includes("'android-bridge.js'") && /rmSync/.test(syncJs));

/* ---------- 6. 配套脚本 / 工作流 / 文档 ---------- */
const buildSh = path.join(HARMONY, 'build-hap.sh');
check('harmony/build-hap.sh 存在且含 assembleHap / --no-daemon', fs.existsSync(buildSh) && /assembleHap/.test(fs.readFileSync(buildSh, 'utf8')) && /--no-daemon/.test(fs.readFileSync(buildSh, 'utf8')));
const wfPath = path.join(ROOT, '.github', 'workflows', 'harmony.yml');
let wf = '';
try { wf = fs.readFileSync(wfPath, 'utf8'); } catch (e) { wf = ''; }
check('.github/workflows/harmony.yml 存在（ubuntu-latest 云端构建未签名 HAP）', wf.length > 0 && /runs-on:\s*ubuntu-latest/.test(wf), wf ? '' : 'missing');
check('harmony.yml：同步前端 + 静态校验 + ohpm install + assembleHap + 上传 unsigned.hap', hasAll(wf, ['node harmony/sync-www.js', 'harmony_static_check', 'ohpm install', 'assembleHap', 'upload-artifact', 'unsigned.hap', '--no-daemon', 'HARMONY_CLI_URL']));
const readme = path.join(HARMONY, 'README.md');
let md = '';
try { md = fs.readFileSync(readme, 'utf8'); } catch (e) { md = ''; }
check('harmony/README.md 存在且覆盖：DevEco 打开 / 签名 / 云端构建 / 架构 / 局限', md.length > 200 && ['DevEco Studio', '自动签名', 'GitHub Actions', 'ArkWeb', 'AVPlayer', 'AVSession', 'audioPlayback', '未签名'].every(k => md.includes(k)));

console.log('\n汇总：PASS ' + pass + ' / FAIL ' + fail);
process.exit(fail === 0 ? 0 : 1);
