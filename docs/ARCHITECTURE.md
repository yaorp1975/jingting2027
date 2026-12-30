# 架构设计

本文说明「静听2027」的整体分层、共享前端与各端原生壳的协议、音频引擎状态机、布局与旧设备兼容策略，以及扩展新平台时的约定。

## 1. 设计目标

1. **一套界面，五个平台**：播放控制、列表、歌词、频谱、设置与持久化全部写在 `src/renderer/`，桌面、Android、Android PAD、iOS、鸿蒙共用，避免每个平台各维护一套 UI。
2. **原生负责出声与后台**：移动端 WebView/WKWebView/ArkWeb 只负责界面与逻辑，音频输出、锁屏播控、息屏续播交给各平台原生音频栈。
3. **协议统一**：四端桥都暴露与 Electron preload 同形的 `window.api`；原生音频事件协议统一为 `{ev, pos, dur, ...}`。
4. **老设备可用**：Android PAD 版对 Chrome 5x~8x WebView 做完整 CSS/JS 回退，并针对低内存/低 GPU 关闭动画与重绘图。
5. **离线、零遥测**：无网络请求、无统计上报；Android 仅通过 `127.0.0.1` 本地服务加载资源与媒体流。

## 2. 总体分层

```text
┌──────────────────────────────────────────────────────────────────────────────┐
│                           共享渲染层 src/renderer                              │
│  index.html（DOM + SVG 图标）                                                   │
│  app.js（状态机、播放/列表/歌词/频谱/快捷键/持久化）  lrc.js（LRC 解析）         │
│  样式：style.css（基础） → android.css（移动端/手机横屏） → pad.css（PAD 覆盖）   │
│  平台桥：android-bridge.js / pad-bridge.js / ios-bridge.js / harmony-bridge.js │
│  ↑ 统一出口：window.api（与桌面 preload 同形）                                  │
└───────┬───────────────────────┬────────────────────────┬─────────────────────┘
        │ Electron contextBridge│ @JavascriptInterface    │ WKScriptMessageHandler / javaScriptProxy
┌───────▼─────────────┐ ┌───────▼──────────────────┐ ┌───▼─────────────────────────────┐
│ 桌面主进程 src/      │ │ Android 原生壳           │ │ iOS Swift 壳 / HarmonyOS ArkTS   │
│ main.js / preload.js│ │ MainActivity             │ │ WKWebView / ArkWeb               │
│ metadata.js         │ │ MediaServer (127.0.0.1)  │ │ AVAudioPlayer / AVPlayer         │
│ <audio> 出声        │ │ Bridge + Library + Id3Tags│ │ PlaybackCoordinator / 后台任务    │
│ 文件对话框 / 单实例  │ │ AudioEngine + PlaybackSvc│ │ Now Playing / AVSession          │
└─────────────────────┘ └──────────────────────────┘ └──────────────────────────────────┘
```

## 3. 共享前端

### 3.1 文件职责

| 文件 | 职责 |
| --- | --- |
| `index.html` | 页面骨架（标题栏、正在播放、舞台/光盘、歌词、进度条、控制栏、播放列表、选择面板）、内联 SVG symbol 图标、CSP |
| `style.css` | 桌面基础布局与视觉（蓝色玻璃拟态、光盘旋转、歌词、列表、动效） |
| `android.css` | 移动端覆盖：紧凑尺寸、安全区、选择面板、`@media` 手机横屏两栏、`html.android.nogap` 兜底 |
| `pad.css` | PAD 覆盖（仅 `html.pad` 加载）：大触控、横屏双栏、居中大弹窗、`html.lowend` 减负、`html.pad.nogap` 兜底 |
| `lrc.js` | LRC 解析：多时间标签、`[offset:]`、逐行时间轴、逐字卡拉 OK 时间轴 |
| `app.js` | 主逻辑：状态、播放管线、列表与持久化、歌词渲染与定位、频谱、模式、快捷键、`window.__jt` 测试钩子 |
| `android-bridge.js` | Android 手机桥：`window.api` 适配、原生音频适配器 `__createNativeAudio()`、旧 WebView 补丁（PointerEvent shim / `nogap` 检测）、文件面板 UI |
| `pad-bridge.js` | PAD 桥：以 `android-bridge.js` 为基线 + `__PAD__`/`html.pad`/`lowend`/默认关闭频谱/DPR 封顶/`window.__padDiag()`/`AndroidApp` 缺失兜底 |
| `ios-bridge.js` | iOS 桥：`webkit.messageHandlers.jt` RPC + `__iosEvent` 事件 + 原生音频适配器 + 安全区/导入 UI |
| `harmony-bridge.js` | 鸿蒙桥：`HarmonyApp.postMessage` RPC + `__hmEvent` 事件 + 原生音频适配器 + `html.harmony` 样式注入 |

> 移动端桥脚本在打包时统一落盘为 `android-bridge.js` 文件名（见各端 `sync-www.js`），因此共享 `index.html` 无需改动脚本引用。

### 3.2 页面加载与平台识别

- **桌面**：`main.js` 加载 `src/renderer/index.html`，`preload.js` 暴露 `window.api`。`app.js` 直接使用 `<audio>`。
- **Android**：`MainActivity` 启动 `MediaServer`（`127.0.0.1`，端口优先 47821–47830），WebView 加载 `http://127.0.0.1:<port>/index.html`。`MediaServer` 固定端口段保证 `localStorage` 同源（偏好与列表不丢）。桥脚本检测 `window.AndroidApp` 后置 `window.__ANDROID__ = true` 并注入 `html.android` 类；`app.js` 进入移动分支。
- **iOS**：`PlayerViewController` 用 `WKWebView.loadFileURL` 加载 Bundle 内 `www/index.html`；`ios-bridge.js` 置 `__IOS__`/`__ANDROID__` 并加 `html.android.ios`；CSP 由同步脚本放宽到允许 `file:`。
- **鸿蒙**：`Index.ets` 用 `Web({ src: $rawfile('www/index.html') })` + `javaScriptProxy` 注入 `HarmonyApp`；`harmony-bridge.js` 置 `__ANDROID__` 并加 `html.android.harmony`，同时注入 `#harmony-style` 安全区样式。
- **PAD**：`android-pad/sync-www.js` 在 `index.html` 中注入 `<html class="pad">` 与 `pad.css`，并写入 `pad-bridge.js`（`__PAD__ = true`）。

### 3.3 播放与音频适配

`app.js` 在移动端用 `window.__createNativeAudio()` 创建与 `HTMLAudioElement` 同形的适配器对象（`src` / `load` / `play` / `pause` / `currentTime` / `duration` / `paused` / `ended` / `volume` / `buffered` / `error` / `readyState` / `addEventListener`），实现要点：

- `currentTime` 以最近一次原生 `pos/tick`（毫秒）为锚点做本地插值；`set currentTime` 映射到原生 `npSeek(ms)`。
- `play()` 立即置 `paused = false` 并派发 `play` 事件，`playing` 事件由原生确认后派发；`pause()` 同理。
- 原生 `pos/tick` 事件除重锚进度外，同步派发 `timeupdate`，配合 `app.js` 的 `tick()` 节流刷新进度条（修复过移动端进度条不走的问题）。
- `ended`/`error` 由原生事件驱动；`error` 携带 `code`（1 中止、2 读取失败、3 解码失败、4 不支持/不存在），页面提示后自动跳到下一首。
- 移动端 `ensureAudioGraph()` 直接返回，不创建 WebAudio/`AnalyserNode`，频谱画布保持静态基线。

### 3.4 统一原生音频事件协议

四端（Android / PAD / iOS / 鸿蒙）原生音频引擎均向页面发送同一格式：

```json
{ "ev": "prepared|playing|paused|ended|pos|tick|error", "pos": 12345, "dur": 240000, "code": 4, "reason": "..." }
```

- 安卓经 `window.__androidPlayerEvent(json)`，iOS 经 `window.__iosEvent('player', payload)`，鸿蒙经 `window.__hmEvent('player', payload)` 下发。
- `pos`/`dur` 单位毫秒（`pos` 周期性下发，`tick` 为 400ms 级兜底，安卓由 MediaPlayer 位置轮询触发）。
- 同一路径已加载且非 idle 时，`npLoad` 只回 `prepared` 不重载，供回前台 `sync` 对齐时不重启进度。

### 3.5 桥接协议

**桌面 `window.api`**（`preload.js`）：`openDialog()`、`scanPaths(paths)`、`lyricFor(audioPath)`、`readLyric(lrcPath)`、`getPathForFile(file)`、`winMinimize()`、`winClose()`、`winToggleTop()`、`getInitialFiles()`、`onExternalFiles(cb)`。

**Android（手机 / PAD）`window.AndroidApp`**（`Bridge.java`，全部参数与返回值为 JSON 字符串，桥脚本包装成 `window.api`）：

| 分类 | 方法 |
| --- | --- |
| 文件与信息 | `hasPermission()`、`getInfo()`、`listDir(path)`、`scanPaths(pathsJson)`、`lyricFor(audioPath)`、`readLyric(lrcPath)`、`requestPermission()` |
| 面板/播放状态 | `setSheetOpen(open)`、`setPlaybackState(playing, title, artist)` |
| 通知 | `hasNotificationPermission()`、`requestNotificationPermission()` |
| 原生音频引擎 | `npLoad(path)`、`npPlay()`、`npPause()`、`npSeek(ms)`、`npSetVolume(v)`、`npUnload()` |
| 诊断 | `getEngineInfo()`、`debugAudio('focusLoss'\|'focusTransient'\|'focusDuck'\|'focusGain'\|'noisy')` |

**iOS / 鸿蒙**采用请求-回调 RPC：

- JS → 原生：`{ id?, name, args }`（iOS 为 `window.webkit.messageHandlers.jt.postMessage`；鸿蒙为 `window.HarmonyApp.postMessage(json)`）。
- 原生 → JS 回调：`window.__iosBridgeResolve(id, jsonString)` / `window.__hmBridgeResolve(id, jsonString)`，RPC 方法：`getInfo`、`listDir`、`scanPaths`、`lyricFor`、`readLyric`、`openImport`。
- 原生 → JS 事件：`window.__iosEvent(kind, payload)` / `window.__hmEvent(kind, payload)`：`player`（音频事件）、`media`（播控按键 `play/pause/next/prev/stop`）、`seek`（播控拖进度）、`sync`（回前台对齐 `{index, playing}`）。
- 通知类方法（无回调）：`setSheetOpen`、`setPlaybackState`、`setQueue`（队列快照，供原生后台兜底切歌）、`npLoad`、`npPlay`、`npPause`、`npSeek`、`npSetVolume`、`npUnload`、`syncAck`（页面已按 `sync` 对齐）。

### 3.6 持久化

| localStorage key | 内容 |
| --- | --- |
| `jt.playlist.v1` | `{v:1, current, tracks:[{path,title,artist,album,format,ext,size,duration}]}`；不存 `url`，恢复时按 `path` 重新 `scanPaths` 生成当前平台可用的 `url` |
| `jt.volume` | 音量 0–1 |
| `jt.mode` | 播放模式索引（列表循环 / 单曲循环 / 随机 / 顺序） |
| `jt.spectrum` | 是否显示频谱（PAD 默认 `0`） |
| `jt.list` | 列表是否展开（PAD 默认 `1`，横屏强制展开） |

恢复流程：启动并行执行 `getInitialFiles()` 与 `restorePlaylist()`；恢复时调用各端 `window.api.scanPaths(savedPaths)` 重建曲目，缺失文件跳过并回写精简列表，当前曲目恢复到暂停 0s 状态（不自动出声）；若扫描返回 0 首（例如安卓尚未授权），保留存档不覆盖，待授权回前台后重试。

### 3.7 歌词引擎

- `lrc.js` 解析为按时间排序的行，每行可带逐字时间段（卡拉 OK）。
- `app.js` 的 `positionLyricTrack()` 把当前行平移到歌词区正中。**行高不写死**：`rowHeight()` 每行实测 `lyricNodes[0].row.getBoundingClientRect().height`（兜底读取 CSS 变量 `--row-h` 与常量 40px），因此 `style.css`（40/46/42px）、`android.css`（横屏 32/34px）、`pad.css`（PAD 34px）下都能严格居中。
- 旋转/窗口尺寸变化：`ResizeObserver`（旧 WebView 无此 API 时退回 `window.resize`）触发重定位，不切歌、不丢进度。
- 歌词文本按行增量渲染，仅切换 active 类与 translateY，避免频繁重排。

## 4. 各端原生实现

### 4.1 桌面（Electron）

- `main.js`：无边框窗口（900×668，最小 780×600）、单实例锁、命令行/第二实例传文件、`dialog:open`、`files:scan`、`lyric:for`、`lyric:read`、窗口最小化/关闭/置顶、禁止新窗口与导航。
- `metadata.js`：解析 ID3v2/ID3v1、Vorbis Comment（FLAC/OGG）、MP4/M4A atoms、WAV INFO 等标签；文件名 `歌手 - 歌名` 兜底；扫描文件夹（深度递归，最多 3000 个文件）；LRC 编码自动识别（UTF-8 / UTF-16 BOM / GBK）。
- 渲染层使用 `<audio>` 出声，WebAudio `AnalyserNode` 画频谱；样式 `style.css`。
- 标题栏拖拽区仅 `.title-drag`，窗口按钮 `.win-btns` 放在拖拽区之外（Electron 44 在 Windows 下会把拖拽区子元素的 `no-drag` 吞掉，导致按钮点击被当作拖动）。

### 4.2 Android（手机版与 PAD 版）

| 类 | 职责 |
| --- | --- |
| `MainActivity.java` | 全屏 WebView、启动 `MediaServer`、权限引导与申请、窗口 Insets（try/catch 容错）；静态 `activeWebView` 供服务推送 JS；PAD 版额外处理 `onRenderProcessGone` 自动重建页面 |
| `MediaServer.java` | 仅监听 `127.0.0.1:47821-47830` 的迷你 HTTP 服务：静态资源 + `/media?p=<绝对路径>` 支持 Range 的音频流 |
| `Bridge.java` | `@JavascriptInterface` 对象；对 `hasPermission/getInfo/listDir/scanPaths/lyricFor/readLyric` 全部 `catch Throwable`，避免魔改 ROM 抛 `Error` 崩溃 |
| `Library.java` | 目录列举与递归扫描；`MediaMetadataRetriever` 读标签/时长，结果经 `Id3Tags.usable()` 过滤后缺失时回退 `Id3Tags.read()`，再回退文件名 |
| `Id3Tags.java` | 纯 Java（不依赖 `android.*`）ID3 解析：v2.2/v2.3/v2.4（`TIT2/TPE1/TALB`、扩展头、syncsafe、去同步）+ ID3v1；编码按帧声明解码，ISO-8859-1 实际为 GBK 时用严格 UTF-8→GBK 与中文合理性判定纠错；过滤全问号/替换符/典型 Latin-1 乱码 |
| `AudioEngine.java` | `MediaPlayer` 封装：`AudioAttributes`（USAGE_MEDIA/MUSIC）、AudioFocus（失焦暂停、短暂失焦暂停并可恢复、DUCK 压低、`ACTION_AUDIO_BECOMING_NOISY` 拔耳机暂停）、`setWakeMode`；位置轮询发 `pos/tick` |
| `PlaybackService.java` | `mediaPlayback` 前台服务 + `MediaSession` + `MediaStyle` 通知栏 + `PARTIAL_WAKE_LOCK`；持有 `AudioEngine`；通过 Intent action 顺序执行 `npLoad/npPlay/npPause/npSeek/npSetVolume/npUnload`；每 500ms 推 `__androidTick`/刷新播控进度 |

- 首次播放请求通知权限（Android 13+）；暂停释放 WakeLock、停止 ticker，服务与通知保留可续播；清空列表后回收服务与通知。
- 目录选择通过网页内的选择面板（`getInfo/listDir` 驱动）实现，避免依赖系统 SAF 在不支持或异常的 ROM 上无法用。
- PAD 版复用上述 6 个类（构建时 `sed` 包名 `com.jingting.player` → `com.jingting.player.pad`），仅 `MainActivity.java` 独立维护。

### 4.3 iOS（Swift）

- `PlayerViewController`：全屏 `WKWebView`，加载 Bundle 内 `www/index.html`；`Bridge.swift` 作为 `WKScriptMessageHandler("jt")` 处理 RPC 与通知方法，回调 `__iosBridgeResolve` / `__iosEvent`。
- `AudioEngine.swift`：`AVAudioPlayer` 出声；`AVAudioSession` 设为 `.playback`（静音键也出声）+ `UIBackgroundModes: audio`；同一路径非 idle 不重载；400ms tick；不支持的格式（如 OGG）发 `error code 4`。
- `PlaybackCoordinator.swift`：`MPRemoteCommandCenter`（播放/暂停/停止/上下首/拖进度）、`MPNowPlayingInfoCenter` 元数据、`setQueue` 队列快照 + 播完 1.15s 后按模式（列表循环/单曲/顺序/随机）原生兜底切歌；回前台发 `sync` 对齐，页面 `syncAck`；来电中断/拔耳机自动暂停；`resumeOnFocus` 类似处理。
- `Library.swift`：沙盒 `Documents`（文件 App 中显示为「静听2027」）+ 子目录扫描；`AVURLAsset` 读标签/时长；`.lrc` 同名匹配与 BOM/UTF-8/GB18030 解码；`UIDocumentPickerViewController` 多选导入并复制到 `Documents`（重名自动加序号）。

### 4.4 HarmonyOS NEXT（ArkTS）

- `Index.ets`：`Web({ src: $rawfile('www/index.html') })`，`javaScriptProxy` 注入 `HarmonyApp.postMessage`；`EntryAbility` 设置深蓝系统栏并在 `onForeground` 更新 `AppStorage.jtForegroundTick`，驱动页面回前台对齐。
- `AudioEngine.ets`：`media.createAVPlayer()`，`fd://` 播沙箱文件；`stateChange/error/timeUpdate/seekDone/audioInterrupt`（PAUSE/STOP 暂停并记忆、RESUME 恢复、DUCK 压低）；400ms tick。
- `PlaybackCoordinator.ets`：`avSession`（类型 `audio`）元数据与播控状态，`play/pause/stop/playNext/playPrevious/seek` 转发页面（分叉时原生接管），队列快照兜底切歌，`backgroundTaskManager.startBackgroundRunning(AUDIO_PLAYBACK)` 维持后台播放。
- `Library.ets`：`filesDir` 沙箱扫描、`AVMetadataExtractor` 标签、`.lrc` 三编码识别、`DocumentViewPicker` + `fileSuffixFilters` 导入复制。
- `module.json5` 声明 `backgroundModes: ["audioPlayback"]` 与 `ohos.permission.KEEP_BACKGROUND_RUNNING`。

## 5. 布局与适配

### 5.1 类名与规则矩阵

| 平台 | `<html>` 类 | 加载的样式（顺序） | 关键布局 |
| --- | --- | --- | --- |
| Windows 桌面 | （无） | `style.css` → `android.css`（仅基础，不含移动规则） | 单栏，列表底部展开/折叠 |
| Android 手机 / iOS / 鸿蒙 | `android`（+ `ios` / `harmony`） | `style.css` → `android.css` | 竖屏单栏；横屏（`orientation: landscape` 且 `min-width: 580px`）两栏 46% / 54% |
| Android PAD | `android pad`（低端再 + `lowend`） | `style.css` → `android.css` → `pad.css` | 横屏两栏 46% / 54%；竖屏单栏加大；大触控；居中大弹窗 |

- 手机横屏规则全部写在 `html.android:not(.pad)` 下，不会影响 PAD；PAD 规则写在 `html.pad` 下，加载顺序更靠后。
- 窄横屏（580–700px 宽）缩小胶囊按钮、缩短音量条、隐藏「共 N 首」；小于 580px（如 568×320 小屏）退回原单栏紧凑布局。
- PAD 低端模式 `html.lowend`：`navigator.deviceMemory ≤ 2` 或 `hardwareConcurrency ≤ 4` 时关闭光盘旋转、均衡器动画、缩短歌词过渡；画布 DPR 上限 1.25。
- 布局测试基线：桌面 900×668；手机 390×844 / 780×360 / 844×390 / 640×360 / 568×320；PAD 1280×800 / 800×1280；模拟器手机横屏 915×364。

### 5.2 旧 WebView 兼容（Chrome 5x~8x）

| 缺失特性 | 影响 | 处理 |
| --- | --- | --- |
| `inset` 简写（<87） | 弹窗定位到视口外，点「打开」无反应 | 全部改为 `top/right/bottom/left` |
| flex `gap`（<84） | 控制键挤在一起、进度条与时间贴住 | 桥启动实测 gap 支持，不支持则加 `html.nogap`，CSS 用相邻兄弟 `margin` 兜底（手机与 PAD 各一套） |
| `min()` / `clamp()`（<79） | 弹窗宽度、音量条宽度失效 | 改为 `vw + max-width` 与 `min-width/max-width` |
| 无 `PointerEvent`（<55） | 进度条/音量条拖不动 | 桥内 `installPointerShim()` 把 pointer 事件平移为 mouse/touch 事件 |
| grid 旧列间距名 | 列表列间距挤压 | 同时写 `grid-column-gap` 与 `column-gap` |
| `display:grid; place-items:center` 单格居中失效 | 圆钮内图标贴左，整排按钮看起来没居中 | 所有单图标居中容器改为 `display:flex; align-items:center; justify-content:center` |
| 魔改 ROM 异常/旧权限接口缺失 | 面板打不开、权限页跳不过去 | Java 层逐字段 `catch Throwable`；权限判断退回 `READ_EXTERNAL_STORAGE`，设置页跳转逐级兜底到「应用详情」 |
| 原生桥未注入 | 点「打开」静默无反应 | 桥检测并兜底渲染，点击时弹出明确提示 |

兼容策略原则：**只做向下兼容的等价回退**，现代内核上的渲染结果不变；特性探测在运行时进行，只在缺失时启用回退分支，不按 UA 版本号硬编码。

## 6. 安全与隐私

- 页面 CSP：`default-src 'self'`；移动端同步脚本按需放宽（iOS 允许 `file:`，鸿蒙允许 `resource:`），始终禁止 `http/https/eval` 内联脚本。
- Android `MediaServer` 仅绑定 `127.0.0.1`，`usesCleartextTraffic="true"` 仅用于本机回环地址。
- Android 权限仅用于读取本机音频与歌词（`MANAGE_EXTERNAL_STORAGE` / `READ_MEDIA_AUDIO`）、后台播放（`FOREGROUND_SERVICE*`、`WAKE_LOCK`）与通知（`POST_NOTIFICATIONS`）。
- iOS 只访问 App 沙盒「文稿」与用户通过系统文件选择器导入的副本。
- 鸿蒙只扫描应用沙箱 `filesDir` 与用户通过系统 Picker 导入的副本。
- 无任何网络上报、账号体系或第三方 SDK。

## 7. 扩展新平台的约定

1. 写一个 `<platform>-bridge.js`：启动时给 `<html>` 加类（沿用 `android` 以复用移动端布局，再加平台类做微调），把原生接口包装成 `window.api`；注入 `__createNativeAudio()` 适配器并实现统一音频事件协议。
2. 实现 6 个 RPC：`getInfo / listDir / scanPaths / lyricFor / readLyric / openImport`（或平台等价的文件面板流程）。
3. 实现后台播放与播控：至少覆盖播放/暂停/上下首/停止、队列快照兜底切歌、回前台 `sync` 对齐。
4. 写 `<platform>/sync-www.js` 将 `src/renderer` 同步进资源目录，并在 `test/` 补一个 Electron 协议级 E2E 与静态校验脚本。
5. 修改共享 `src/renderer` 后，务必同步所有端的 `www` 资源并重跑跨端同步一致性断言。
