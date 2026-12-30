# 测试指南

项目没有引入 Jest 等测试框架，全部是**可直接运行的 Node.js 脚本**：Electron 脚本用 CDP 驱动真实渲染进程，Android 脚本用 adb + WebView 调试端口驱动真实 WebView，静态校验脚本检查工程/产物/协议一致性，Java 单测直接调用桌面 JDK 编译运行。

## 1. 测试矩阵

| 脚本 | 类型 / 环境 | 通过项 | 覆盖要点 |
| --- | --- | --- | --- |
| `test/e2e.js` | Electron 真渲染进程（桌面，CDP 9333 / 打包 EXE 9334） | **47/47** | 扫描 6 种格式、标签与时长、歌词三编码与卡拉 OK、控件/模式、频谱、快捷键、选择面板、清空 |
| `test/dragdrop.js` | Electron | **7/7** | 拖放文件/文件夹到窗口播放 |
| `test/desktop_persist.js` | 真实应用两次启动 | seed / verify | 播放列表持久化：切歌后关闭再打开恢复列表、当前曲目、暂停状态与歌词 |
| `test/winclick/click.js` | 真实 Windows 鼠标事件（koffi → user32） | 手动 | 验证置顶/最小化/关闭按钮的真实点击不被标题栏拖拽吞掉 |
| `test/android_e2e.js` | Android 模拟器/真机真实 WebView（CDP 9335） | **81/81** | 权限/目录面板、7 首扫描、原生播放推进、歌词三编码、控件、横屏两栏与歌词居中、旋转保持状态 |
| `test/android_audio.js` | 模拟器真实 WebView + 原生 MediaPlayer | **59/59** | 原生音频接管、AudioFocus（短暂/永久失焦、DUCK）、拔耳机暂停、亮灭屏无杂音、seek/音量/下一首/停止 |
| `test/android_screenoff.js` | 模拟器真实 WebView + 前台服务 | **36/36** | 息屏续播、整首播完自动切下一首、MediaSession 按键、WakeLock 释放、通知栏、清空后回收 |
| `test/android_pad_layout.js` | Electron 模拟 PAD（1280×800 / 800×1280 / 低端设备）+ 假桥 | **51/51** | 横屏两栏几何、竖屏单栏、大触控尺寸、图标居中（\|dx\|,\|dy\| ≤1.5px）、居中弹窗、歌词居中、折叠忽略、低端模式 |
| `test/android_pad_emulator.js` | 模拟器平板尺寸真实 WebView（CDP 9336） | **31/31** | 真 MediaPlayer 播放、歌词高亮与居中、弹窗、竖屏切换保状态、`__padDiag()` 诊断 |
| `test/android_pad_static.js` | Node 静态校验 | **60/60** | www 同步、Manifest、Java 类、pad.css / pad-bridge 关键规则、APK 包名/标签/SDK/签名/资源条目、各测试日志与 README |
| `test/old_webview_compat.js` | Electron + 假桥 + 静态检查 | **27/27** | 删除 `PointerEvent` 后平移、`nogap` 间距不重叠、弹窗 fixed 四边铺满、桥缺失提示、无 `place-items` + flex 居中 |
| `test/mobile_landscape_layout.js` | Electron 模拟手机三端（780×360 / 844×390 / 640×360 / 568×320 / 390×844） | **128/128** | 手机横屏两栏 46/54、窄横屏/小横屏兜底、旋转保状态、24 行歌词各尺寸居中与旋转重定位、`android+ios`/`android+harmony` 组合、四端 `www` 同步一致 |
| `test/ios_bridge_e2e.js` | Electron + `test/ios_mock/native_mock.js`（假 WKWebView 桥 + AVAudioPlayer 状态机） | **67/67** | 目录/扫描/导入、播放/暂停/seek/音量/静音、锁屏媒体键、模式与队列、自动切歌、OGG 报错跳过、后台接管 sync、持久化重启、进度条刷新 |
| `test/ios_static_check.js` | Node 静态校验（plistlib 等价解析） | **40/40** | Info.plist、pbxproj 引用一致性、Swift 括号配平/委托签名、桥 16 个方法双向一致、www 同步与 CSP、图标、工作流 |
| `test/harmony_bridge_e2e.js` | Electron + `test/harmony_mock/native_mock.js`（假 ArkWeb/AVPlayer） | **67/67** | 同 iOS 全链路 + 鸿蒙导入/前后台对齐 |
| `test/harmony_static_check.js` | Node 静态校验 | **58/58** | 工程配置、资源引用、ArkTS 括号/关键 API、桥 RPC 双向一致、www 同步、配套脚本与工作流 |
| `test/id3_tags_test.js` | 桌面 JDK 编译运行 `Id3Tags.java` + 探针 | **41/41** | ID3v2.2/2.3/2.4、ID3v1、GBK/UTF-16/UTF-8、乱码修复、`?????`、截断/畸形/伪 256MB 头、真实测试 MP3 |

> 测试素材位于 `test/media`（6 首不同格式）、`test/push`（ASCII 文件名的推送副本，供 adb 推送）、`test/extra`。截图中 `test/shots/` 为测试输出目录（已 `.gitignore`），仓库仅在 `docs/images/` 保留精选截图。

## 2. Electron 类测试（桌面 / 布局 / 协议桥 / 兼容）

```bash
# 统一前缀：解除可能存在的 ELECTRON_RUN_AS_NODE 干扰
E="env -u ELECTRON_RUN_AS_NODE -u NODE_OPTIONS ./node_modules/electron/dist/electron.exe"

$E test/mobile_landscape_layout.js      # → 128/128
$E test/android_pad_layout.js           # → 51/51
$E test/old_webview_compat.js           # → 27/27
$E test/ios_bridge_e2e.js               # → 67/67
$E test/harmony_bridge_e2e.js           # → 67/67
```

- 这些脚本多数会先把结果写入 `test/shots/`（截图/日志），静态校验脚本会读取最新日志判断是否通过。**建议用重定向刷新日志**：

```bash
$E test/android_pad_layout.js    > test/shots/android_pad/layout_test.log 2>&1
$E test/old_webview_compat.js    > test/shots/android_pad/old_webview_compat.log 2>&1
$E test/ios_bridge_e2e.js        > test/shots/ios/bridge_e2e.log 2>&1
$E test/harmony_bridge_e2e.js    > test/shots/harmony_bridge_e2e.log 2>&1
$E test/mobile_landscape_layout.js > test/shots/mobile_landscape.log 2>&1
node test/android_pad_static.js  > test/shots/android_pad/static_check.log 2>&1
node test/ios_static_check.js    > test/shots/ios/static_check.log 2>&1
node test/harmony_static_check.js > test/shots/harmony_static_check.log 2>&1
node test/id3_tags_test.js       > test/shots/id3_tags_test.log 2>&1
```

### 桌面 E2E（真实应用）

```bash
# 开发态：先以调试端口启动应用（另开终端保持运行）
env -u ELECTRON_RUN_AS_NODE -u NODE_OPTIONS ./node_modules/electron/dist/electron.exe . --remote-debugging-port=9333
node test/e2e.js                      # → 47/47，报告写 test/shots/report.json

# 打包 EXE（端口 9334，可用 JT_PORT 覆盖）
JT_PORT=9334 node test/e2e.js

# 拖放
node test/dragdrop.js

# 播放列表持久化：先 seed，再正常关闭应用、重新启动，再 verify
node test/desktop_persist.js seed
# （关闭并重新启动应用，保持 9333 调试端口）
node test/desktop_persist.js verify
```

`test/winclick/click.js` 使用 `koffi` 调用 `user32 SetCursorPos/mouse_event` 发送真实系统鼠标事件，用于验证 Electron 44 在 Windows 上标题栏拖拽区不应吞掉窗口按钮点击（用法见脚本头部注释，需要交互式桌面会话）。

### 测试实现注意点

- Electron `executeJavaScript` 无法序列化含函数的返回值：测试里用 `JSON.stringify(...)` 回传；表达式不能追加 `; true;`（否则恒为 true）。
- 截图测试窗口需 `show: true`，隐藏窗口 `capturePage()` 可能拿到旧帧。
- CDP 的 `Emulation.setDeviceMetricsOverride` 要在页面加载完成后再调用，否则本机 Electron 可能崩溃退出。

## 3. Android 模拟器 / 真机测试

### 3.1 启动模拟器（API 36）

```bash
export MSYS_NO_PATHCONV=1
export PATH="$LOCALAPPDATA/Android/Sdk/platform-tools:$LOCALAPPDATA/Android/Sdk/emulator:$PATH"

# 后台启动（无窗口，软件渲染）
emulator.exe -avd Medium_Phone_API_36.0 -no-snapshot-load -no-boot-anim \
  -gpu swiftshader_indirect -no-audio -no-window -memory 3072

# 等待启动完成
adb wait-for-device
for i in $(seq 1 90); do [ "$(adb shell getprop sys.boot_completed | tr -d '\r')" = "1" ] && break; sleep 2; done
```

> 无窗口模拟器偶发自行退出或内存不足，长测试前先 `adb devices` 确认在线；结束时 `adb emu kill`。

### 3.2 手机版 APK 测试

```bash
adb install -r dist/android/静听2027.apk
adb shell appops set --uid com.jingting.player MANAGE_EXTERNAL_STORAGE allow
adb shell pm grant com.jingting.player android.permission.POST_NOTIFICATIONS 2>/dev/null || true

# 推送测试媒体（ASCII 文件名，避免中文路径在 adb shell 下转义问题）
adb shell mkdir -p /storage/emulated/0/Music/JingtingTest/extra
adb push test/push/01_summer.mp3 test/push/01_summer.lrc test/push/02_night.flac test/push/02_night.lrc \
  test/push/03_pulse.wav test/push/04_rain.ogg test/push/04_rain.lrc test/push/05_star.m4a \
  test/push/05_star.lrc test/push/06_morning.aac "test/push/Singer - Song.aac" \
  /storage/emulated/0/Music/JingtingTest/
adb push test/push/extra/03_pulse.lrc test/push/extra/07_future.aac test/push/extra/07_future.lrc \
  /storage/emulated/0/Music/JingtingTest/extra/

# 启动应用并转发 WebView 调试端口
adb shell am force-stop com.jingting.player
adb shell am start -n com.jingting.player/.MainActivity
sleep 4
PID=$(adb shell pidof com.jingting.player | tr -d '\r')
adb forward tcp:9335 localabstract:webview_devtools_remote_$PID
curl -s http://127.0.0.1:9335/json/list | head -c 300

# 运行测试
node test/android_e2e.js        # → 81/81（含横屏两栏、歌词居中）
node test/android_audio.js      # → 59/59
node test/android_screenoff.js  # → 36/36（约 1.5 分钟，真实等待息屏自然播完切歌）
```

横屏段使用 `adb shell cmd window user-rotation lock 1` / `lock 0` 切换，结束时会恢复 `user-rotation free` 与 `accelerometer_rotation 1`。

### 3.3 PAD 版测试

```bash
# 将模拟器设为平板逻辑尺寸
adb shell wm size 1280x800
adb shell wm density 160

adb install -r dist/android-pad/静听2027-PAD.apk
adb shell appops set --uid com.jingting.player.pad MANAGE_EXTERNAL_STORAGE allow
adb shell mkdir -p /storage/emulated/0/Music/JingtingPad/extra
adb push test/push/01_summer.mp3 test/push/01_summer.lrc test/push/02_night.flac test/push/02_night.lrc \
  test/push/03_pulse.wav test/push/04_rain.ogg test/push/04_rain.lrc test/push/05_star.m4a \
  test/push/05_star.lrc "test/push/Singer - Song.aac" /storage/emulated/0/Music/JingtingPad/
adb push test/push/extra/03_pulse.lrc test/push/extra/07_future.aac test/push/extra/07_future.lrc \
  /storage/emulated/0/Music/JingtingPad/extra/

adb shell am force-stop com.jingting.player.pad
adb shell am start -n com.jingting.player.pad/com.jingting.player.pad.MainActivity
sleep 4
PID=$(adb shell pidof com.jingting.player.pad | tr -d '\r')
adb forward tcp:9336 localabstract:webview_devtools_remote_$PID

node test/android_pad_emulator.js > test/shots/android_pad/emulator.log 2>&1   # → 31/31

# 结束恢复
adb shell wm size reset && adb shell wm density reset
adb emu kill
```

### 3.4 调试小工具

- `test/android_eval.js`：通过 9335 端口在已运行页面里执行表达式，例如查看当前布局：

```bash
node test/android_eval.js "JSON.stringify({w:innerWidth,h:innerHeight,display:getComputedStyle(document.getElementById('app')).display})"
```

- 页面内测试钩子：`window.__jt.state()`、`__jt.seekTo(t)`、`__jt.next()`、`__jt.togglePlay()`、`__jt.restorePlaylist()` 等（见 `src/renderer/app.js` 末尾）。
- PAD 诊断：`window.__padDiag()` 返回 UA、Chrome 主版本、屏幕、DPR、`noFlexGap`、`noPointerEvent`、SDK、是否授权、内存/核心数；启动时同时输出到 logcat（`adb logcat -s JingtingPad`）。
- 截图：`adb exec-out screencap -p > shot.png`。

## 4. 静态校验与单元测试

```bash
node test/android_pad_static.js    # → 60/60（读取 test/shots/android_pad/*.log 与 APK 产物）
node test/ios_static_check.js      # → 40/40
node test/harmony_static_check.js  # → 58/58
node test/id3_tags_test.js         # → 41/41（需本机 javac/java，自动编译 Id3Tags.java）
```

- `android_pad_static.js` 同时检查 `test/shots/android_pad/layout_test.log`、`old_webview_compat.log`、`emulator.log`、`static_check.log` 与 `id3_tags_test.log`，因此**先跑 Electron/模拟器测试并刷新日志**，再跑静态校验；APK 相关断言在 `dist/` 已构建时生效。
- `ios_static_check.js` 与 `harmony_static_check.js` 校验各端 `www` 与 `src/renderer` 逐字节一致，改前端后必须先执行对应 `sync-www.js`。
- `test/mobile_landscape_layout.js` 也会校验 android / android-pad / ios / harmony 四份 `android.css` 与源码一致。

## 5. 旧 WebView 兼容性测试（`test/old_webview_compat.js`）

- 在 Electron 页面中删除 `window.PointerEvent` 并重载，验证进度条/音量条的鼠标与触摸拖动仍生效。
- 静态断言 `style.css / android.css / pad.css` 去注释后无 `inset:` 简写、无 `place-items`、无 `clamp()/min()`；`.gloss-btn` 等单图标容器为 flex 居中。
- 注入假 `AndroidApp` 后点「打开」，验证 `.as-overlay` 为 `fixed` 且四边为 0、铺满视口；`?nomock=1` 时验证桥缺失的明确提示。
- 强制 `html.nogap` 后测量控制键/列表按钮可见子元素间距（主控 ≥12px、其他 ≥5px，不重叠）。

真机验证记录：TT800Q（Android 14 / 内核 3.10.49 / WebView Chrome 62）上确认「打开面板 / 控制键间距 / 图标居中 / 歌名 `?????`」四项修复生效。

## 6. 结果产物位置

| 路径 | 内容 |
| --- | --- |
| `test/shots/android/` | 手机版真 WebView 测试截图（含 `21_landscape_two_col.png`、`22_landscape_playing.png`）与 `e2e.log` / `audio.log` / `screenoff.log` |
| `test/shots/android_pad/` | PAD 布局/模拟器截图（1280×800 横屏、800×1280 竖屏、歌词居中）与日志 |
| `test/shots/mobile_landscape/` | 手机横屏各尺寸截图与 `landscape_780x360_lyric_center.png`，日志 `test/shots/mobile_landscape.log` |
| `test/shots/ios/`、`test/shots/harmony*.log` | iOS / 鸿蒙协议 E2E 与静态校验日志 |
| `docs/images/` | 仓库内保留的精选展示截图 |
