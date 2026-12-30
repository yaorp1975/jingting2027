#!/usr/bin/env node
'use strict';
/* 静听2027 iOS 工程静态校验（不依赖 Xcode，本机 Windows 可跑）
 * 校验内容：
 *  1. Info.plist 可解析，包含后台音频/文件共享/显示名等关键键
 *  2. Xcode 工程 pbxproj：括号配平、ID 定义齐全、源文件/资源都在磁盘上（python gen_xcodeproj.py --check）
 *  3. Swift 源文件：括号配平、注释/字符串不干扰；关键 delegate 方法名与协议一致
 *  4. 桥接协议对齐：ios-bridge.js 里 call()/send() 的每个 name 在 Bridge.swift 的 switch 中都有 case
 *  5. www 目录与 src/renderer 同步一致（含 iOS 的 CSP 改写、android-bridge.js = ios-bridge.js）
 *  6. GitHub Actions 工作流、build-ipa.sh、README 存在且关键步骤齐全
 */
const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');

const ROOT = path.join(__dirname, '..');
const IOS = path.join(ROOT, 'ios');
const APP = path.join(IOS, 'Jingting2027');
const WWW = path.join(APP, 'www');

let pass = 0, fail = 0;
function check(name, ok, detail) {
  if (ok) pass++; else fail++;
  console.log((ok ? 'PASS ' : 'FAIL ') + name + (detail ? ' — ' + detail : ''));
}

function stripSwift(src) {
  // 去掉字符串（含多行 """）、行注释、块注释（Swift 支持嵌套块注释），保留括号用于配平检查
  let out = '';
  let i = 0;
  const n = src.length;
  function skipString(multiline) {
    i += multiline ? 3 : 1;
    while (i < n) {
      if (!multiline && src[i] === '\\') { i += 2; continue; }
      if (multiline && src[i] === '\\' && src[i + 1] === '(') { // 字符串插值 \( ) 简单跳过配对
        i += 2; let depth = 1;
        while (i < n && depth > 0) { if (src[i] === '(') depth++; else if (src[i] === ')') depth--; i++; }
        continue;
      }
      if (multiline) {
        if (src.slice(i, i + 3) === '"""') { i += 3; return; }
        i++;
      } else {
        if (src[i] === '"') { i++; return; }
        if (src[i] === '\n') return;
        i++;
      }
    }
  }
  while (i < n) {
    const c = src[i];
    if (c === '/' && src[i + 1] === '/') { while (i < n && src[i] !== '\n') i++; continue; }
    if (c === '/' && src[i + 1] === '*') {
      let depth = 1; i += 2;
      while (i < n && depth > 0) {
        if (src[i] === '/' && src[i + 1] === '*') { depth++; i += 2; }
        else if (src[i] === '*' && src[i + 1] === '/') { depth--; i += 2; }
        else i++;
      }
      continue;
    }
    if (c === '"') {
      if (src.slice(i, i + 3) === '"""') skipString(true); else skipString(false);
      out += '""';
      continue;
    }
    out += c; i++;
  }
  return out;
}

function balance(text) {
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

/* ---------- 1. Info.plist ---------- */
const plistOut = execFileSync('python', ['-c', `
import plistlib, json
with open(r'${path.join(APP, 'Info.plist')}', 'rb') as f:
    p = plistlib.load(f)
print(json.dumps({
  'display': p.get('CFBundleDisplayName'),
  'bg': p.get('UIBackgroundModes'),
  'share': p.get('UIFileSharingEnabled'),
  'openInPlace': p.get('LSSupportsOpeningDocumentsInPlace'),
  'scene': (p.get('UIApplicationSceneManifest') or {}).get('UISceneConfigurations', {}).get('UIWindowSceneSessionRoleApplication', [{}])[0].get('UISceneDelegateClassName'),
  'orient': p.get('UISupportedInterfaceOrientations'),
  'launch': 'UILaunchScreen' in p
}, ensure_ascii=False))
`], { encoding: 'utf8' });
let plist;
try { plist = JSON.parse(plistOut.trim()); } catch (e) { plist = null; }
check('Info.plist 可解析', !!plist, plistOut.trim());
if (plist) {
  check('显示名 = 静听2027', plist.display === '静听2027', String(plist.display));
  check('UIBackgroundModes 含 audio（息屏/后台继续播放）', Array.isArray(plist.bg) && plist.bg.includes('audio'), JSON.stringify(plist.bg));
  check('UIFileSharingEnabled + LSSupportsOpeningDocumentsInPlace（「文件」App 可见）', plist.share === true && plist.openInPlace === true, JSON.stringify({ share: plist.share, inPlace: plist.openInPlace }));
  check('SceneDelegate 配置 + 生成式 LaunchScreen', /SceneDelegate$/.test(plist.scene || '') && plist.launch === true, String(plist.scene));
  check('支持竖屏与横屏', Array.isArray(plist.orient) && plist.orient.includes('UIInterfaceOrientationPortrait') && plist.orient.length >= 3, JSON.stringify(plist.orient));
}

/* ---------- 2. Xcode 工程 ---------- */
let projCheck = { ok: false, out: '' };
try {
  projCheck.out = execFileSync('python', [path.join(IOS, 'gen_xcodeproj.py'), '--check'], { encoding: 'utf8', cwd: ROOT }).trim();
  projCheck.ok = projCheck.out.indexOf('CHECK PASS') >= 0;
} catch (e) {
  projCheck.out = String(e.stdout || '') + String(e.stderr || '');
}
check('pbxproj 引用/括号/文件齐全（gen_xcodeproj.py --check）', projCheck.ok, projCheck.out.split('\n')[0]);
const pbx = fs.readFileSync(path.join(IOS, 'Jingting2027.xcodeproj', 'project.pbxproj'), 'utf8');
check('工程把 www 作为文件夹引用打进 Bundle', /isa = PBXFileReference; lastKnownFileType = folder; path = www;/.test(pbx) && /www in Resources/.test(pbx));
check('工程 AppIcon / 部署目标 / 仅 iPhone', /ASSETCATALOG_COMPILER_APPICON_NAME = AppIcon;/.test(pbx) && /IPHONEOS_DEPLOYMENT_TARGET = 15\.0;/.test(pbx) && /TARGETED_DEVICE_FAMILY = 1;/.test(pbx));
check('工程 Info.plist 路径指向 Jingting2027/Info.plist 且关闭自动生成', /INFOPLIST_FILE = Jingting2027\/Info\.plist;/.test(pbx) && /GENERATE_INFOPLIST_FILE = NO;/.test(pbx));
const scheme = fs.readFileSync(path.join(IOS, 'Jingting2027.xcodeproj', 'xcshareddata', 'xcschemes', 'Jingting2027.xcscheme'), 'utf8');
const targetId = require('crypto').createHash('md5').update('jt2027:target:Jingting2027').digest('hex').slice(0, 24).toUpperCase();
check('共享 scheme 指向 target UUID', scheme.includes(targetId) && pbx.includes(targetId + ' /* Jingting2027 */'), targetId);

/* ---------- 3. Swift 源文件 ---------- */
const swiftFiles = ['AppDelegate.swift', 'SceneDelegate.swift', 'PlayerViewController.swift', 'Bridge.swift', 'AudioEngine.swift', 'PlaybackCoordinator.swift', 'Library.swift'];
for (const f of swiftFiles) {
  const p = path.join(APP, f);
  const src = fs.readFileSync(p, 'utf8');
  const stripped = stripSwift(src);
  const ok = balance(stripped);
  check('Swift 括号配平：' + f, ok, src.split('\n').length + ' 行 / ' + src.length + ' 字节' + (ok ? '' : ' 不平衡'));
}
const bridgeSrc = fs.readFileSync(path.join(APP, 'Bridge.swift'), 'utf8');
const engineSrc = fs.readFileSync(path.join(APP, 'AudioEngine.swift'), 'utf8');
const coordSrc = fs.readFileSync(path.join(APP, 'PlaybackCoordinator.swift'), 'utf8');
const libSrc = fs.readFileSync(path.join(APP, 'Library.swift'), 'utf8');
const appSrc = fs.readFileSync(path.join(APP, 'AppDelegate.swift'), 'utf8');

check('AppDelegate：@main + UIApplicationDelegate + configurationForConnecting', /@main\s+final class AppDelegate: UIResponder, UIApplicationDelegate/.test(appSrc) && /configurationForConnecting connectingSceneSession/.test(appSrc));
check('Bridge：WKScriptMessageHandler 实现 userContentController(_:didReceive:)', /func userContentController\(_ userContentController: WKUserContentController, didReceive message: WKScriptMessage\)/.test(bridgeSrc));
check('AudioEngine：AVAudioPlayerDelegate 两个回调签名正确', /func audioPlayerDidFinishPlaying\(_ player: AVAudioPlayer, successfully flag: Bool\)/.test(engineSrc) && /func audioPlayerDecodeErrorDidOccur\(_ player: AVAudioPlayer, error: Error\?\)/.test(engineSrc));
check('Library：UIDocumentPickerDelegate 回调签名正确', /func documentPicker\(_ controller: UIDocumentPickerViewController, didPickDocumentsAt urls: \[URL\]\)/.test(libSrc) && /func documentPickerWasCancelled\(_ controller: UIDocumentPickerViewController\)/.test(libSrc));
const observers = ['onInterruption', 'onRouteChange', 'onForeground'];
check('PlaybackCoordinator：addObserver 的 selector 都有对应 @objc 方法', observers.every((n) => coordSrc.includes('#selector(' + n) && new RegExp('@objc private func ' + n + '\\b').test(coordSrc)));
check('PlaybackCoordinator：MPRemoteCommandCenter 覆盖 播放/暂停/切换/停止/上下首/拖进度', ['playCommand', 'pauseCommand', 'togglePlayPauseCommand', 'stopCommand', 'nextTrackCommand', 'previousTrackCommand', 'changePlaybackPositionCommand'].every((c) => coordSrc.includes('cc.' + c)), '');
check('PlaybackCoordinator：MPNowPlayingInfoCenter 写入标题/歌手/进度/时长/速率', ['MPMediaItemPropertyTitle', 'MPMediaItemPropertyArtist', 'MPMediaItemPropertyPlaybackDuration', 'MPNowPlayingInfoPropertyElapsedPlaybackTime', 'MPNowPlayingInfoPropertyPlaybackRate'].every((k) => coordSrc.includes(k)));
check('AudioEngine：事件协议字段齐全（prepared/playing/paused/ended/pos/tick/error）', ['"ev": "prepared"', '"ev": "playing"', '"ev": "paused"', '"ev": "ended"', '"ev": "pos"', '"ev": "tick"', '"ev": "error"'].every((k) => engineSrc.includes(k)) && /pendingPlay/.test(engineSrc));

/* ---------- 4. 桥接协议对齐 ---------- */
const bridgeJs = fs.readFileSync(path.join(ROOT, 'src', 'renderer', 'ios-bridge.js'), 'utf8');
const jsNames = new Set();
const reCall = /\b(?:call|send)\('([a-zA-Z0-9_]+)'/g;
let m;
while ((m = reCall.exec(bridgeJs))) jsNames.add(m[1]);
const swiftCases = new Set();
const reCase = /case "([a-zA-Z0-9_]+)":/g;
while ((m = reCase.exec(bridgeSrc))) swiftCases.add(m[1]);
const missingCases = [...jsNames].filter((n) => !swiftCases.has(n));
check('ios-bridge.js 的全部 RPC/通知方法在 Bridge.swift 有 case（' + jsNames.size + ' 个）', missingCases.length === 0, missingCases.length ? '缺少: ' + missingCases.join(', ') : [...jsNames].sort().join(' '));
const extraCases = [...swiftCases].filter((n) => !jsNames.has(n));
check('Bridge.swift 没有多余的未知方法', extraCases.length === 0, extraCases.join(', '));
const eventKinds = new Set();
const reEv = /window\.__iosEvent\('([a-z]+)'/g;
while ((m = reEv.exec(bridgeJs)) && false) eventKinds.add(m[1]);
while ((m = reEv.exec(bridgeSrc))) eventKinds.add(m[1]);
const bridgeHandles = ['player', 'media', 'seek', 'sync'];
check('原生下发的事件种类（player/media/seek/sync）均在 ios-bridge.js 处理', bridgeHandles.every((k) => bridgeJs.includes("kind === '" + k + "'")) && bridgeHandles.every((k) => bridgeSrc.includes("__iosEvent('" + k + "'")), [...eventKinds].join(','));
check('iOS 桥通过 WK 消息 {id,name,args} 与 __iosBridgeResolve(id, json) 通信', /post\(\{ id: id, name: name, args: args \|\| \[\] \}\)/.test(bridgeJs) && /window\.__iosBridgeResolve\(/.test(bridgeJs) && /window\.__iosBridgeResolve\(\\\(id\)/.test(bridgeSrc));

/* ---------- 5. www 同步一致性 ---------- */
const srcDir = path.join(ROOT, 'src', 'renderer');
const same = (a, b) => fs.readFileSync(a).equals(fs.readFileSync(b));
check('www/app.js 与 src/renderer/app.js 一致', same(path.join(WWW, 'app.js'), path.join(srcDir, 'app.js')));
check('www/android-bridge.js 就是 ios-bridge.js', same(path.join(WWW, 'android-bridge.js'), path.join(srcDir, 'ios-bridge.js')));
check('www/style.css、android.css、lrc.js 与源码一致', ['style.css', 'android.css', 'lrc.js'].every((f) => same(path.join(WWW, f), path.join(srcDir, f))));
const wwwIndex = fs.readFileSync(path.join(WWW, 'index.html'), 'utf8');
const srcIndex = fs.readFileSync(path.join(srcDir, 'index.html'), 'utf8');
const CSP_OLD = "<meta http-equiv=\"Content-Security-Policy\" content=\"default-src 'self'; media-src 'self' file: blob:; img-src 'self' data: file:; style-src 'self' 'unsafe-inline'; script-src 'self'\">";
const CSP_NEW = "<meta http-equiv=\"Content-Security-Policy\" content=\"default-src 'self' file:; media-src 'self' file: blob:; img-src 'self' data: file:; style-src 'self' 'unsafe-inline' file:; script-src 'self' file:\">";
check('www/index.html 与源码仅差一处 CSP（为 file:// 放行 file:）', srcIndex.includes(CSP_OLD) && wwwIndex === srcIndex.replace(CSP_OLD, CSP_NEW), wwwIndex.match(/content="([^"]+)"/) ? 'CSP=' + wwwIndex.match(/content="([^"]+)"/)[1].slice(0, 46) + '…' : '');
check('ios-bridge.js：iOS 安全区样式已注入', /safe-area-inset-top/.test(bridgeJs) && /safe-area-inset-bottom/.test(bridgeJs));
check('www 目录只含 6 个预期文件', fs.readdirSync(WWW).sort().join(',') === 'android-bridge.js,android.css,app.js,index.html,lrc.js,style.css', fs.readdirSync(WWW).join(', '));

/* ---------- 6. 资源 / 构建脚本 / 工作流 ---------- */
const iconPath = path.join(APP, 'Assets.xcassets', 'AppIcon.appiconset', 'AppIcon-1024.png');
const icon = fs.readFileSync(iconPath);
check('AppIcon-1024.png 为 1024x1024 RGB（无 alpha 通道）', icon.readUInt32BE(16) === 1024 && icon.readUInt32BE(20) === 1024 && icon[25] === 2, 'colorType=' + icon[25] + ' ' + icon.length + ' bytes');
const wfPath = path.join(ROOT, '.github', 'workflows', 'ios.yml');
const wf = fs.readFileSync(wfPath, 'utf8');
check('GitHub Actions：macos runner + 同步 www + 生成工程 + xcodebuild + 上传 IPA', /runs-on: macos-/.test(wf) && /node ios\/sync-www\.js/.test(wf) && /python3 ios\/gen_xcodeproj\.py/.test(wf) && /xcodebuild/.test(wf) && /actions\/upload-artifact@v4/.test(wf) && /Jingting2027-unsigned\.ipa/.test(wf));
const sh = fs.readFileSync(path.join(IOS, 'build-ipa.sh'), 'utf8');
check('build-ipa.sh：未签名 / 签名 / 模拟器三种模式齐全', /unsigned/.test(sh) && /MODE" = "signed"/.test(sh) && /MODE" = "sim"/.test(sh) && /CODE_SIGNING_ALLOWED=NO/.test(sh) && /Payload/.test(sh));
check('README.md 说明必须 macOS/Xcode 构建与两种出包方式', /必须在 macOS \+ Xcode 上编译/.test(fs.readFileSync(path.join(IOS, 'README.md'), 'utf8')));

console.log('\n汇总：PASS ' + pass + ' / FAIL ' + fail);
process.exit(fail > 0 ? 1 : 0);
