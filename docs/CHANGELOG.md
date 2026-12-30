# 更新日志

本项目遵循 [语义化版本](https://semver.org/lang/zh-CN/)。当前版本 **1.0.0**（2026-12-28）。

## [1.0.0] - 2026-12-28

首个公开版本：五端本地音乐播放器（Windows 便携 EXE、Android 手机版、Android PAD/旧设备版、iOS、HarmonyOS NEXT），共享同一套前端与统一的原生音频协议。

### 新增

- **桌面端（Electron 44）**
  - 支持 MP3 / WAV / FLAC / OGG / M4A / AAC 播放与同名 `.lrc` 歌词（UTF-8 / UTF-16 / GBK 自动识别、`offset`、多时间标签、逐字卡拉 OK）。
  - 拖入文件/文件夹播放；`Ctrl+O` 打开；空格播放/暂停，方向键快退快进 5 秒与音量 ±5%，`Delete` 删除。
  - 四种播放模式（列表循环 / 单曲循环 / 随机 / 顺序）、WebAudio 频谱、窗口置顶、无边框自绘标题栏、单实例与命令行文件打开。
  - 便携单文件打包 `npm run dist`（`dist/静听2027.exe`）。
- **Android 手机版**
  - 原生壳 + WebView 复用共享前端；`127.0.0.1` 本地服务（固定端口段 47821–47830）提供静态资源与支持 Range 的媒体流。
  - 息屏/切后台继续播放：`mediaPlayback` 前台服务 + `PARTIAL_WAKE_LOCK` + `MediaSession` 通知栏 + 自动切下一首。
  - 原生 `MediaPlayer` 音频引擎（`AudioEngine`）：AudioFocus（失焦暂停/恢复、DUCK 压低）、耳机拔出暂停、`AudioAttributes` 媒体属性，消除息屏/亮屏/操作时的电流声与杂音。
  - 目录选择面板与所有文件访问权限引导；通知栏播控与锁屏控制。
- **Android PAD / 旧设备版**
  - 独立包名 `com.jingting.player.pad`，可与手机版同时安装；复用手机版 6 个 Java 核心类，仅独立 `MainActivity`（增加 WebView 渲染进程被回收后的自动重建）。
  - 平板布局：横屏两栏（左播放+歌词+进度+控制，右通栏列表）、竖屏单栏加大、大触控尺寸、居中大弹窗、列表显示歌手/格式列。
  - 低端设备模式（`html.lowend`）：关闭光盘旋转、均衡器动画与重阴影，DPR 封顶 1.25，默认关闭频谱。
  - 旧 WebView 兼容（Chrome 5x~8x）与纯 Java `Id3Tags` 兜底解析（详见下方「兼容性」）。
- **iOS（Swift）**
  - `WKWebView` + `AVAudioPlayer` 原生壳，`AVAudioSession .playback` + `UIBackgroundModes: audio` 支持锁屏/息屏续播。
  - `MPNowPlayingInfoCenter` + `MPRemoteCommandCenter` 锁屏/控制中心播控；原生队列快照兜底切歌，回前台 `sync` 对齐。
  - 沙盒「文稿」目录浏览（文件 App 可见「静听2027」）+ `UIDocumentPicker` 导入；Xcode 工程生成脚本 `ios/gen_xcodeproj.py`、`ios/build-ipa.sh` 与 GitHub Actions 工作流。
- **HarmonyOS NEXT（ArkTS / ArkWeb）**
  - Stage 模型工程：`Web` 加载 `rawfile/www`，`javaScriptProxy` 注入桥；原生 `AVPlayer` + `AVMetadataExtractor` + `AVSession` 播控中心 + `backgroundTaskManager` 长时任务。
  - `DocumentViewPicker` 导入音频与歌词到沙箱；DevEco Studio 工程配置、`harmony/build-hap.sh` 与 GitHub Actions 工作流（需 `HARMONY_CLI_URL`）。
- **共享前端**
  - 播放列表持久化（`localStorage: jt.playlist.v1`）：重启后恢复列表顺序、当前曲目与歌词，缺文件自动跳过回写。
  - 手机三端横屏两栏：与 PAD 版一致的 46% / 54% 布局；窄横屏收紧控件，小横屏（<580px）保持单栏；右栏显示歌手列。
  - 原生音频适配器统一协议：`{ev:'prepared'|'playing'|'paused'|'ended'|'pos'|'tick'|'error', pos, dur, ...}`，与 `HTMLAudioElement` 同形。
  - 光盘图标去除音符，仅保留旋转光盘。

### 修复

- **桌面窗口按钮无效（最小化 / 置顶 / 关闭）**：`#titlebar` 整条设为 Electron 拖拽区时，Windows 下子按钮的 `no-drag` 被吞掉；改为仅 `.title-drag` 为拖拽区，窗口按钮作为兄弟节点置于拖拽区外。
- **Android 息屏后不会自动切下一首**：后台 WebView 中新建的 `audio.play()` 不生效；改为原生前台服务持有 `MediaPlayer`，并由原生按队列接管播放与切歌，WebView 仅负责界面状态。
- **Android 息屏/亮屏/操作时出现电流声、杂音**：WebView `<audio>` + WebAudio 管线在后台被系统打断；移动端改为原生音频引擎，退出 WebAudio 图，适配器收 `pos/tick` 补发 `timeupdate`。
- **Android 进度条不随播放更新**：移动端适配器只重锚时间而未派发 `timeupdate`，且 `tick()` 未刷新进度 UI；补发事件并在 `app.js` 节流调用 `updateProgress()`（iOS 同步受益）。
- **重新打开后播放列表丢失**：新增 `jt.playlist.v1` 持久化与启动 `scanPaths` 恢复流程。
- **手机横屏当前歌词不在中间行、被顶到顶部不可见**：`ROW_H = 40` 写死而横屏 CSS 行高为 32/34px，偏移随行号累积；改为 `rowHeight()` 实测行高定位，旋转时由 `ResizeObserver`/`resize` 重新居中（PAD 同源问题一并修复）。
- **PAD 旧平板四项问题（真机 TT800Q，Chrome 62 WebView）**：
  1. 点「打开」无反应 → `inset` 简写不支持，弹窗被排到视口外；全部改为四向属性。
  2. 控制键挤在一起 → flex `gap` 不支持；启动时探测并加 `html.nogap`，用相邻 `margin` 兜底。
  3. 按键图标贴左、整排看似偏左 → `display:grid; place-items:center` 在旧 WebView 隐式轨道不拉伸；全部改为 flex 居中。
  4. 歌名显示 `?????` → 老设备把 GBK 标签读成问号；新增 `Id3Tags` 解析与乱码修复，系统标签无效时回退。

### 兼容性

- 新增旧 WebView 运行时回退：`PointerEvent` 平移补丁、`nogap` 间距兜底、`min()/clamp()` 改 `vw + max-width`、grid `grid-column-gap` 旧名、Java 层 `catch Throwable` 权限/目录容错、桥缺失提示。
- `Id3Tags.java`：纯 Java 解析 ID3v2.2/2.3/2.4 + ID3v1，支持 GBK / UTF-16LE / UTF-16BE / UTF-8，过滤全占位符与 Latin-1 乱码，无法解析时回退「歌手 - 歌名」文件名规则。
- Android 清单：minSdk 24 / targetSdk 36，`usesCleartextTraffic="true"` 仅用于本机回环服务；PAD 版声明触摸屏与方向非必需、`resizeableActivity="true"`。
- PAD 构建脚本复用手机版共享 Java 源码（构建时替换包名），避免双份代码漂移。

### 测试

- 自动化脚本共 17 个：桌面 E2E 47、拖放 7、桌面持久化双启、Android 模拟器 E2E 81、Android 音频 59、Android 息屏 36、PAD 布局 51、PAD 模拟器 31、PAD 静态 60、旧 WebView 兼容 27、手机横屏布局与歌词 128、iOS 桥 E2E 67、iOS 静态 40、鸿蒙桥 E2E 67、鸿蒙静态 58、ID3 单测 41。
- 另有真实鼠标点击验证脚本 `test/winclick/click.js`（桌面窗口按钮）。
- 真机验证：旧平板 TT800Q（Android 14 / 内核 3.10.49 / WebView Chrome 62）上确认弹窗定位、控制键间距、图标居中与歌名修复。

### 已知限制

- iOS / 鸿蒙工程需在 macOS + Xcode / DevEco Studio（或对应 GitHub Actions）出包；仓库不含 `.ipa` / `.hap`，Swift / ArkTS 代码尚未在本机 Windows 编译过，首次在对应工具链构建时可能需要按提示微调少量 API 签名。
- iOS `AVAudioPlayer` 不支持 OGG；部分 Android / 鸿蒙设备对 OGG、高码率 FLAC 支持有限，遇到会提示并自动跳下一首。
- 移动端使用原生音频后频谱画布为静态（无 WebAudio 分析器）；PAD 默认关闭频谱并可手动开启。
- 桌面端仅提供 Windows x64 便携版（未配置 macOS / Linux 打包目标）。

---

## 历史摘要（开发过程）

- **2026-12-24**：桌面版完成（Electron + 共享前端 + Electron Builder 便携 EXE）；修复标题栏按钮点击；完成 Android 原生壳、息屏续播、原生 `MediaPlayer` 引擎去杂音、进度条刷新、播放列表持久化；完成 iOS Swift 工程、协议级 E2E 与 CI；完成 HarmonyOS NEXT 工程与 CI；三端光盘去音符。
- **2026-12-25**：新增 Android PAD 版（双栏大屏布局、低端模式、独立包名）；根据旧平板真机反馈完成四轮修复（`inset` 弹窗定位、flex `gap` 间距、GBK 标签 `?????`、grid 图标不居中），并新增 `test/old_webview_compat.js`、`test/id3_tags_test.js`。
- **2026-12-28**：手机三端（Android / iOS / 鸿蒙）横屏改为与 PAD 一致的「列表在右」两栏；修复横屏歌词行高写死 40px 导致的当前行漂移；完善测试与文档，发布 v1.0.0。
