#!/usr/bin/env node
'use strict';
/* 静听2027 PAD 工程静态校验（不依赖模拟器，本机可跑）
 *  1. android-pad 资源与 src/renderer 同步一致（index.html 注入 pad.css / html.pad；android-bridge.js = pad-bridge.js）
 *  2. Manifest：包名 com.jingting.player.pad、平板/旧设备声明、后台播放权限与前台服务类型
 *  3. Java：PAD MainActivity（渲染进程回收自愈）、共享 5 个 Java 类可复用、build.sh 关键步骤
 *  4. pad-bridge.js：PAD 标记、低端机识别、默认关闭频谱、DPR 封顶、方向同步
 *  5. pad.css：横屏两栏 grid、竖屏单栏、触控尺寸、居中弹窗、低端模式去动画
 *  6. APK 产物（若已构建）：包名/标签/SDK/签名/关键资源条目
 *  7. 布局测试日志（test/shots/android_pad/layout_test.log）与 README
 */
const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');

const ROOT = path.join(__dirname, '..');
const PAD = path.join(ROOT, 'android-pad');
const WWW = path.join(PAD, 'assets', 'www');
const SRC = path.join(ROOT, 'src', 'renderer');
const acss = fs.readFileSync(path.join(SRC, 'android.css'), 'utf8');
const APK = path.join(ROOT, 'dist', 'android-pad', '静听2027-PAD.apk');

let pass = 0, fail = 0;
function check(name, ok, detail) {
  if (ok) pass++; else fail++;
  console.log((ok ? 'PASS ' : 'FAIL ') + name + (detail ? ' — ' + detail : ''));
}

/* ---------- 1. 前端同步（重新 sync 一次，确保产物不是过期文件） ---------- */
const sync = require(path.join(PAD, 'sync-www.js'));
let files = [];
try { files = sync.sync(); } catch (e) { files = []; console.log('sync error: ' + e.message); }
check('sync-www.js 可同步（7 个文件）', files.length === 7, files.join(','));
const html = fs.readFileSync(path.join(WWW, 'index.html'), 'utf8');
const srcHtml = fs.readFileSync(path.join(SRC, 'index.html'), 'utf8');
check('index.html：<html class="pad"> + 引入 pad.css', html.includes('<html lang="zh-CN" class="pad">') && /<link rel="stylesheet" href="pad\.css">/.test(html));
check('index.html：其余内容与共享源一致（仅注入两处）', html.replace('<html lang="zh-CN" class="pad">', '<html lang="zh-CN">').replace('\n<link rel="stylesheet" href="pad.css">', '') === srcHtml);
check('android-bridge.js = pad-bridge.js', fs.readFileSync(path.join(WWW, 'android-bridge.js'), 'utf8') === fs.readFileSync(path.join(SRC, 'pad-bridge.js'), 'utf8'));
for (const name of ['style.css', 'android.css', 'pad.css', 'lrc.js', 'app.js']) {
  check('www/' + name + ' 与 src/renderer 一致', fs.readFileSync(path.join(WWW, name), 'utf8') === fs.readFileSync(path.join(SRC, name), 'utf8'));
}
check('共享页面未因 PAD 改动（桌面/手机/iOS/鸿蒙不受影响）',
  fs.readFileSync(path.join(SRC, 'app.js'), 'utf8') === fs.readFileSync(path.join(ROOT, 'android', 'assets', 'www', 'app.js'), 'utf8') &&
  fs.readFileSync(path.join(SRC, 'index.html'), 'utf8') === fs.readFileSync(path.join(ROOT, 'android', 'assets', 'www', 'index.html'), 'utf8') &&
  fs.readFileSync(path.join(SRC, 'android.css'), 'utf8') === fs.readFileSync(path.join(ROOT, 'android', 'assets', 'www', 'android.css'), 'utf8'));

/* ---------- 2. pad-bridge.js ---------- */
const bridge = fs.readFileSync(path.join(SRC, 'pad-bridge.js'), 'utf8');
let syntaxOk = true;
try { execFileSync(process.execPath, ['--check', path.join(SRC, 'pad-bridge.js')], { stdio: 'pipe' }); } catch (e) { syntaxOk = false; }
check('pad-bridge.js 语法通过（node --check）', syntaxOk);
function hasAll(src, list) { return list.every((s) => src.includes(s)); }
check('pad-bridge.js：PAD/低端机/方向标记', hasAll(bridge, ["window.__PAD__ = true", "classList.add('pad')", "classList.add('lowend')", "navigator.deviceMemory", "navigator.hardwareConcurrency", "pad-landscape", "pad-portrait", "window.__padInfo"]));
check('pad-bridge.js：首次默认关闭频谱/展开列表 + DPR 封顶 1.25', hasAll(bridge, ["localStorage.getItem('jt.spectrum') === null", "localStorage.setItem('jt.spectrum', '0')", "localStorage.getItem('jt.list') === null", "localStorage.setItem('jt.list', '1')", 'devicePixelRatio', '1.25']));
check('pad-bridge.js：完整保留手机版桥接（window.api / 原生音频适配 / 后台播放 / 文件夹面板）',
  hasAll(bridge, ['window.api =', 'createNativeAudio', '__androidPlayerEvent', 'notifyPlayback', '__androidOnResume', 'as-overlay', 'npLoad', 'npSetVolume', "case 'pos':", '_fire(\'timeupdate\')']));
check('pad-bridge.js 含足够 Android 协议（未误删核心调用）', ['setPlaybackState', 'hasPermission', 'getInfo', 'listDir', 'scanPaths', 'lyricFor', 'readLyric'].every((m) => bridge.includes(m)));

/* ---------- 3. pad.css ---------- */
const css = fs.readFileSync(path.join(SRC, 'pad.css'), 'utf8');
check('pad.css：横屏两栏 grid（左 46% 舞台 / 右 54% 列表通栏）',
  hasAll(css, ['display: grid', 'grid-template-columns: minmax(0, 46%) minmax(0, 54%)', 'grid-template-rows: auto minmax(0, 1fr) auto auto', 'grid-column: 2', 'grid-row: 2 / 5', 'html.pad #playlist.collapsed { display: flex; }', 'html.pad #btnList { display: none; }']));
check('pad.css：去掉 GPU 重装饰 + 大触控目标', hasAll(css, ['html.pad .stage-bg { display: none; }', 'width: 68px; height: 68px', 'height: 48px', 'html.pad .as-btn { height: 50px', 'font-size: 26px']));
check('pad.css：弹窗居中（替代底部抽屉）', hasAll(css, ['html.pad .as-overlay', 'align-items: center', 'justify-content: center', 'width: 92vw', 'max-width: 640px', 'height: 78vh', 'max-height: 640px', 'border-radius: 18px']));
check('pad.css：低端流畅模式（关光盘旋转/均衡器动画/重阴影/去过渡）', hasAll(css, ['html.pad.lowend .disc.playing { animation: none; }', 'html.pad.lowend .eq i { animation: none; }', 'html.pad.lowend .lyrics-track { transition-duration: .2s; }', 'box-shadow: none']));
check('pad.css：矮横屏（≤680px 高）紧凑规则 + 竖屏单栏规则', hasAll(css, ['max-height: 680px', 'html.pad #playlist { height: 34vh']));
check('pad.css 全部规则限定在 html.pad 下（不影响手机版）', !/^\s*(?:#|\.)[a-z]/m.test(css.replace(/\/\*[\s\S]*?\*\//g, '')));
check('旧 WebView 兼容：样式不用 inset 简写 / min() / clamp()，面板四向定位', !/\n\s*inset\s*:/.test(css) && !/\bclamp\(/.test(css) && /\.as-overlay\s*\{[^}]*top:\s*0;\s*right:\s*0;\s*bottom:\s*0;\s*left:\s*0;/.test(acss));
check('旧 WebView 兼容：pad.css 有 nogap 间距兜底（控制键/列表/面板）', hasAll(css, ['html.pad.nogap .ctrl-left > * + *', 'html.pad.nogap .ctrl-mid > * + *', 'html.pad.nogap .pl-actions > * + *', 'html.pad.nogap .pill-btn > * + *', 'html.pad.nogap .as-foot > * + *']));
check('旧 WebView 兼容：pad-bridge 含 PointerEvent 平移补丁 + nogap 检测 + AndroidApp 缺失提示', hasAll(bridge, ['__OLD_WEBVIEW_COMPAT_BEGIN__', 'installPointerShim', "classList.add('nogap')", 'function showBridgeError']));
let compatLog = '';
try { compatLog = fs.readFileSync(path.join(ROOT, 'test', 'shots', 'android_pad', 'old_webview_compat.log'), 'utf8'); } catch (e) { compatLog = ''; }
check('旧 WebView 兼容测试通过（FAIL 0，日志 old_webview_compat.log）', /汇总：PASS \d+ \/ FAIL 0/.test(compatLog), (compatLog.match(/汇总：.*/) || [''])[0]);

/* ---------- 3.5 老设备 GBK 标签："?????" 歌名兜底（Id3Tags 纯 Java 解析） ---------- */
const id3Path = path.join(ROOT, 'android', 'java', 'com', 'jingting', 'player', 'Id3Tags.java');
const id3Src = fs.existsSync(id3Path) ? fs.readFileSync(id3Path, 'utf8') : '';
const libSrc = fs.readFileSync(path.join(ROOT, 'android', 'java', 'com', 'jingting', 'player', 'Library.java'), 'utf8');
check('Id3Tags.java 存在且为纯 Java（不依赖 android.*）', id3Src.length > 2000 && !/^\s*import\s+android\./m.test(id3Src));
check('Id3Tags：ID3v2.2/2.3/2.4 + ID3v1 + GBK/UTF-8/UTF-16 解码',
  ['TIT2', 'TPE1', 'TALB', 'TT2', 'TP1', 'TAL', "'T'", 'Charset.forName("GBK")', 'UTF_16LE', 'UTF_16BE'].every((k) => id3Src.includes(k)));
check('Library.buildTrack：系统标签过 Id3Tags.usable（"?????"→缺失）并回退 Id3Tags.read',
  libSrc.includes('Id3Tags.usable(clean(mmr.extractMetadata(MediaMetadataRetriever.METADATA_KEY_TITLE)))') &&
  libSrc.includes('Id3Tags.Tag tag = Id3Tags.read(f);') && libSrc.includes('if (title == null) title = tag.title;'));
let id3Log = '';
try { id3Log = fs.readFileSync(path.join(ROOT, 'test', 'shots', 'id3_tags_test.log'), 'utf8'); } catch (e) { id3Log = ''; }
check('ID3 兜底解析单测通过（FAIL 0，日志 id3_tags_test.log）', /(\d+)\/\1 pass, 0 fail/.test(id3Log), id3Log.trim());

/* ---------- 4. Manifest / 资源 ---------- */
const mf = fs.readFileSync(path.join(PAD, 'AndroidManifest.xml'), 'utf8');
check('Manifest：包名 com.jingting.player.pad（与手机版并存）', /package="com\.jingting\.player\.pad"/.test(mf));
check('Manifest：平板/旧设备声明（resizeableActivity、screenOrientation=unspecified、touchscreen 非必需）',
  hasAll(mf, ['android:resizeableActivity="true"', 'android:screenOrientation="unspecified"', 'android:required="false"', 'android:hardwareAccelerated="true"']));
check('Manifest：Activity 处理旋转/尺寸变化且 exported', /android:configChanges="[^"]*orientation[^"]*screenSize[^"]*"/.test(mf) && /android:exported="true"/.test(mf));
check('Manifest：后台播放权限 + 前台服务 mediaPlayback', hasAll(mf, ['FOREGROUND_SERVICE', 'FOREGROUND_SERVICE_MEDIA_PLAYBACK', 'WAKE_LOCK', 'POST_NOTIFICATIONS', 'READ_MEDIA_AUDIO', 'foregroundServiceType="mediaPlayback"', 'usesCleartextTraffic="true"']));
check('Manifest：Back 键兼容旧行为（enableOnBackInvokedCallback=false）', mf.includes('android:enableOnBackInvokedCallback="false"'));
const padStr = fs.readFileSync(path.join(PAD, 'res', 'values', 'strings.xml'), 'utf8');
check('应用名 = 静听2027 PAD', padStr.includes('<string name="app_name">静听2027 PAD</string>'));
const dens = ['mdpi', 'hdpi', 'xhdpi', 'xxhdpi', 'xxxhdpi'];
check('各密度启动图标齐全 + 通知小图标', dens.every((d) => fs.existsSync(path.join(PAD, 'res', 'mipmap-' + d, 'ic_launcher.png'))) && fs.existsSync(path.join(PAD, 'res', 'drawable', 'ic_stat_music.xml')));
check('PAD 主题/颜色资源齐全', fs.existsSync(path.join(PAD, 'res', 'values', 'styles.xml')) && fs.existsSync(path.join(PAD, 'res', 'values', 'colors.xml')));

/* ---------- 5. Java / build.sh ---------- */
const mainJava = fs.readFileSync(path.join(PAD, 'java', 'com', 'jingting', 'player', 'pad', 'MainActivity.java'), 'utf8');
check('PAD MainActivity：包名 .pad + 渲染进程回收自愈（onRenderProcessGone → recreate）',
  hasAll(mainJava, ['package com.jingting.player.pad;', 'onRenderProcessGone(WebView view, RenderProcessGoneDetail detail)', 'restarting', 'recreate()', 'import android.webkit.RenderProcessGoneDetail;']));
check('PAD MainActivity：核心 WebView/本地服务/权限流程保留', hasAll(mainJava, ['new MediaServer(this)', 'addJavascriptInterface(bridge, "AndroidApp")', 'server.origin() + "/index.html"', 'setDecorFitsSystemWindows(false)', 'openAllFilesSettings', 'notifyResume']));
for (const f of ['AudioEngine', 'Bridge', 'Id3Tags', 'Library', 'MediaServer', 'PlaybackService']) {
  check('共享 Java 可复用：android/' + f + '.java 存在', fs.existsSync(path.join(ROOT, 'android', 'java', 'com', 'jingting', 'player', f + '.java')));
}
const buildSh = fs.readFileSync(path.join(PAD, 'build.sh'), 'utf8');
check('build.sh：同步 www → 包名替换复用共享 Java → aapt2/javac/d8/zipalign/apksigner → dist/android-pad',
  hasAll(buildSh, ['node "$ROOT/sync-www.js"', "sed 's/com\\.jingting\\.player/com.jingting.player.pad/g'", '--min-sdk-version 24', '--target-sdk-version 36', 'aapt2.exe', 'javac.exe', 'd8.jar', 'zipalign.exe', 'apksigner.jar', '静听2027-PAD.apk']));
check('build.sh 不用 aapt2 -A（避开 Windows 反斜杠条目名问题，改用 jar ufM 追加 assets）', !/-A\s/.test(buildSh) && buildSh.includes('ufM "$BUILD/base.apk" -C "$ROOT" assets'));

/* ---------- 6. APK 产物 ---------- */
if (fs.existsSync(APK)) {
  const buf = fs.readFileSync(APK);
  check('APK 存在且为有效 ZIP（>100KB）', buf.length > 100000 && buf.slice(0, 2).toString() === 'PK', buf.length + ' bytes');
  const sdk = process.env.ANDROID_SDK || path.join(process.env.LOCALAPPDATA || '', 'Android', 'Sdk');
  const bt = path.join(sdk, 'build-tools', '36.0.0');
  let badging = '';
  try { badging = execFileSync(path.join(bt, 'aapt2.exe'), ['dump', 'badging', APK], { encoding: 'utf8' }); } catch (e) { badging = ''; }
  check('APK 包名 com.jingting.player.pad / 版本 1.0.0', /package: name='com\.jingting\.player\.pad' versionCode='1' versionName='1\.0\.0'/.test(badging), (badging.split('\n')[0] || '').slice(0, 90));
  check('APK 应用标签 = 静听2027 PAD', /application-label:'静听2027 PAD'/.test(badging));
  check('APK minSdk 24 / targetSdk 36（Android 14 设备可装）', /minSdkVersion:'24'/.test(badging) && /targetSdkVersion:'36'/.test(badging));
  check('APK 声明为平板/任意屏幕（supports-screens 或默认）+ 无 phone 限定', !/uses-feature: name='android\.hardware\.telephony'/.test(badging));
  let entries = '';
  try { entries = execFileSync('unzip', ['-Z1', APK], { encoding: 'utf8' }); } catch (e) { entries = ''; }
  check('APK 内含 classes.dex + assets/www 7 文件（含 pad.css/pad-bridge 落盘）',
    entries.split('\n').includes('classes.dex') &&
    ['assets/www/index.html', 'assets/www/style.css', 'assets/www/android.css', 'assets/www/pad.css', 'assets/www/lrc.js', 'assets/www/app.js', 'assets/www/android-bridge.js'].every((n) => entries.split('\n').includes(n)),
    entries.split('\n').filter((x) => x.indexOf('assets/www/') === 0).join(','));
  let verify = '';
  try { verify = execFileSync(process.env.JAVA_HOME + '/bin/java.exe', ['-jar', path.join(bt, 'lib', 'apksigner.jar'), 'verify', '--verbose', APK], { encoding: 'utf8' }); } catch (e) { verify = ''; }
  check('APK 签名校验通过（v2/v3 方案）', /Verifies/.test(verify) && /v2 scheme \(APK Signature Scheme v2\): true/.test(verify) && /v3 scheme \(APK Signature Scheme v3\): true/.test(verify));
  let dex = null;
  try { dex = execFileSync('unzip', ['-p', APK, 'classes.dex'], { maxBuffer: 64 * 1024 * 1024 }); } catch (e) { dex = null; }
  check('APK classes.dex 含 Id3Tags（GBK 标签兜底已打进包）', !!dex && dex.includes('Id3Tags') && dex.includes('plausibleChinese'));
} else {
  check('APK 已构建：dist/android-pad/静听2027-PAD.apk', false, 'missing（请运行 bash android-pad/build.sh）');
}

/* ---------- 7. 测试日志与文档 ---------- */
const logPath = path.join(ROOT, 'test', 'shots', 'android_pad', 'layout_test.log');
let log = '';
try { log = fs.readFileSync(logPath, 'utf8'); } catch (e) { log = ''; }
check('布局测试日志存在且全部通过（FAIL 0）', /汇总：PASS \d+ \/ FAIL 0/.test(log), (log.match(/汇总：.*/) || [''])[0]);
check('布局测试截图存在（横屏/弹窗/竖屏）', ['landscape_1280x800_playing.png', 'landscape_1280x800_panel.png', 'portrait_800x1280.png'].every((n) => fs.existsSync(path.join(ROOT, 'test', 'shots', 'android_pad', n))));
let emuLog = '';
try { emuLog = fs.readFileSync(path.join(ROOT, 'test', 'shots', 'android_pad', 'emulator.log'), 'utf8'); } catch (e) { emuLog = ''; }
check('模拟器真 WebView 冒烟测试通过（FAIL 0，日志 emulator.log）', /汇总：PASS \d+ \/ FAIL 0/.test(emuLog), (emuLog.match(/汇总：.*/) || [''])[0]);
check('模拟器测试截图存在（横屏/竖屏）', ['emulator_1280x800_playing.png', 'emulator_1280x800_panel.png', 'emulator_800x1280_portrait.png'].every((n) => fs.existsSync(path.join(ROOT, 'test', 'shots', 'android_pad', n))));
const readme = path.join(PAD, 'README.md');
let md = '';
try { md = fs.readFileSync(readme, 'utf8'); } catch (e) { md = ''; }
check('android-pad/README.md 覆盖：旧设备适配 / 双栏布局 / 构建 / 安装 / 兼容性说明',
  md.length > 400 && ['Android 14', '3.10.49', '横屏', 'lowend', 'build.sh', 'adb', '静听2027-PAD.apk', '包名'].every((k) => md.includes(k)));

console.log('\n汇总：PASS ' + pass + ' / FAIL ' + fail);
process.exit(fail === 0 ? 0 : 1);
