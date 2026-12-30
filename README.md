# 静听2027

> 致敬经典 **千千静听** 的跨端本地音乐播放器 —— 一套共享前端 + 四套原生音频壳，覆盖 Windows、Android、Android PAD（旧设备）、iOS 与 HarmonyOS NEXT。

<p>
<img alt="platform" src="https://img.shields.io/badge/platform-Windows%20%7C%20Android%20%7C%20iOS%20%7C%20HarmonyOS-2b6cb0">
<img alt="electron" src="https://img.shields.io/badge/Electron-44.4.5-47848f">
<img alt="license" src="https://img.shields.io/badge/license-MIT-green">
</p>

## 特性

- **本地音乐播放**：MP3 / WAV / FLAC / OGG / M4A / AAC；桌面端拖入文件或文件夹即可播放，移动端通过文件夹浏览 / 系统文件选择导入。
- **同名 `.lrc` 歌词**：UTF-8 / UTF-16（LE/BE，含 BOM）/ GBK 自动识别，支持 `[offset:]`、多时间标签、逐字卡拉 OK 高亮、当前行自动居中；行高随屏幕尺寸变化实时实测重定位。
- **经典交互**：空格播放 / 暂停，`←` `→` 快退快进 5 秒，`↑` `↓` 音量 ±5%，`Delete` 删除选中曲目，`Ctrl+O` 打开文件；播放模式支持列表循环 / 单曲循环 / 随机播放 / 顺序播放。
- **播放列表持久化**：列表、顺序与当前曲目存入 `localStorage`（`jt.playlist.v1`），重开应用自动恢复；文件缺失会跳过并回写。
- **移动端后台播放**：Android 前台服务 + WakeLock + MediaSession 通知栏、iOS `UIBackgroundModes: audio` + 锁屏「正在播放」、鸿蒙 `AVPlayer` + `AVSession` + 长时任务；息屏 / 锁屏后自动切下一首。
- **原生音频引擎**：移动端彻底退出 WebView `<audio>` 管线，改由 `MediaPlayer` / `AVAudioPlayer` / `AVPlayer` 出声，消除息屏、亮屏、操作界面时的电流声与爆音。
- **旧设备友好**：Android PAD 版针对 Chrome 5x~8x 老 WebView 做了完整回退（无 `inset`、无 flex `gap`、无 `min()/clamp()`、无 `PointerEvent`、grid 单格居中失效、旧权限接口异常），并内置纯 Java 的 ID3 兜底解析（GBK 乱码、`?????` 歌名）。
- **横屏两栏**：手机三端（Android / iOS / 鸿蒙）与 PAD 横屏时自动变为左侧「正在播放 + 歌词 + 进度 + 控制」、右侧通栏「播放列表」（46% / 54%），旋转不丢播放状态。
- **零外部服务**：不联网、不收集数据；Android 仅通过 `127.0.0.1` 本地静态服务加载页面，无任何遥测。

## 界面预览

| Windows 桌面版 | Android 手机版（竖屏） |
| --- | --- |
| ![桌面版](docs/images/desktop.png) | ![Android 竖屏](docs/images/android-portrait.png) |

| Android PAD 版（横屏两栏） | 手机版横屏（列表在右 + 歌词居中） |
| --- | --- |
| ![PAD 横屏](docs/images/pad-landscape.png) | ![手机横屏](docs/images/mobile-landscape-lyric.png) |

## 平台与产物

| 端 | 目录 | 产物 | 状态 |
| --- | --- | --- | --- |
| Windows 桌面（便携 EXE） | `src/` | `dist/静听2027.exe`（约 104 MB，Electron 44 便携版） | ✅ 已构建、E2E 与真鼠标点击验证（需在 Windows 上运行） |
| Android 手机版 | `android/` | `dist/android/静听2027.apk`（约 137 KB，包名 `com.jingting.player`） | ✅ 已构建，Android 14 模拟器真 WebView E2E 81 项 + 息屏 36 项 + 音频 60 项 |
| Android PAD / 旧设备版 | `android-pad/` | `dist/android-pad/静听2027-PAD.apk`（约 141 KB，包名 `com.jingting.player.pad`） | ✅ 已构建，模拟器 31 项 + 旧平板真机（Chrome 62 WebView）验证通过 |
| iPhone / iOS | `ios/` | 需在 macOS + Xcode 出 `.ipa`（附 Actions 工作流） | 🛠 源码与工程完整，协议级 E2E 67/67，静态校验 40/40 |
| 华为鸿蒙（HarmonyOS NEXT） | `harmony/` | 需在 DevEco Studio / Command Line Tools 出 `.hap`（附 Actions 工作流） | 🛠 源码与工程完整，桥接 E2E 67/67，静态校验 58/58 |

> 说明：桌面端当前仅打包 Windows x64；移动端最小 API 24（Android 7.0+），目标 API 36；PAD 版与手机版包名不同，可同时安装。

## 快速开始

### 直接使用

- 下载 [Releases](../../releases) 中的构建产物：
  - `静听2027.exe`（Windows 便携版，双击即用，无需安装）
  - `静听2027.apk`（Android 手机版，覆盖安装即保留数据）
  - `静听2027-PAD.apk`（Android 平板 / 旧设备版）
- 各端首次使用说明、权限授予与导入音乐步骤见对应平台文档：
  - [Android 手机版](android/README.md) · [Android PAD 版](android-pad/README.md) · [iOS](ios/README.md) · [HarmonyOS](harmony/README.md)

### 从源码构建

环境要求：**Node.js 20+**（开发时使用 22.23.4）、**Windows + Git Bash**（桌面与 Android 构建脚本）；iOS 需 macOS + Xcode；鸿蒙需 DevEco Studio 或 Command Line Tools；Android 需 Android SDK（build-tools 36.0.0、platform android-37.0）与 JDK 17/21。

```bash
npm install

# Windows 桌面：开发运行 / 打包便携 EXE
npm start
npm run dist                         # → dist/静听2027.exe

# Android 手机版（无 Gradle：aapt2 + javac + d8 + zipalign + apksigner）
bash android/build.sh                # → dist/android/静听2027.apk

# Android PAD / 旧设备版
bash android-pad/build.sh            # → dist/android-pad/静听2027-PAD.apk
```

更多签名、SDK 路径、CI 云端出包与跨端同步细节见 **[docs/BUILD.md](docs/BUILD.md)**。

## 开发文档

| 文档 | 内容 |
| --- | --- |
| [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) | 总体架构、共享前端、四端桥接协议、原生音频状态机、布局与旧 WebView 兼容策略 |
| [docs/BUILD.md](docs/BUILD.md) | 工具链、各端构建步骤、签名与密钥管理、GitHub Actions、发布检查清单、常见构建错误 |
| [docs/TESTING.md](docs/TESTING.md) | 测试矩阵与项数、如何运行 Electron / 模拟器 / 真机测试、日志与截图位置、调试技巧 |
| [docs/CHANGELOG.md](docs/CHANGELOG.md) | 从首版到 1.0.0 的完整迭代记录与问题根因 |
| [android/README.md](android/README.md) | Android 手机版：目录结构、构建、测试与权限说明 |
| [android-pad/README.md](android-pad/README.md) | Android PAD / 旧设备版：大屏布局、旧 WebView 兼容表、真机反馈修复记录 |
| [ios/README.md](ios/README.md) | iOS 原生工程说明、Mac / Actions 出包、往手机里放音乐 |
| [harmony/README.md](harmony/README.md) | HarmonyOS NEXT 工程结构、DevEco / 命令行 / Actions 出包、后台播放与播控中心 |

## 仓库结构

```text
jingting2027/
├── src/                        # Electron 桌面端
│   ├── main.js                 # 主进程：窗口、单实例、IPC、命令行/拖放打开文件
│   ├── preload.js              # contextBridge：window.api
│   ├── metadata.js             # ID3v1/v2、FLAC、OGG、MP4、WAV 标签解析 + 扫描 + 歌词编码识别
│   └── renderer/               # 五端共享前端（核心）
│       ├── index.html          # 页面骨架 + 内联 SVG 图标
│       ├── style.css           # 桌面基础样式
│       ├── android.css         # 移动端样式（含手机横屏两栏、旧 WebView 兜底）
│       ├── pad.css             # PAD 平板样式（大触控、低端减负、居中弹窗）
│       ├── lrc.js              # LRC 解析器
│       ├── app.js              # 播放/列表/歌词/频谱/快捷键/持久化 全部交互逻辑
│       ├── android-bridge.js   # Android 手机桥（JS 适配器 + 原生音频适配 + 旧 WebView 补丁）
│       ├── pad-bridge.js       # PAD 桥（= android-bridge + PAD 初始化 + 低端识别 + 诊断）
│       ├── ios-bridge.js       # iOS 桥（WKWebView 消息通道）
│       └── harmony-bridge.js   # 鸿蒙桥（ArkWeb postMessage）
├── android/                    # Android 手机版原生壳与无 Gradle 构建脚本
│   ├── java/com/jingting/player/
│   │   ├── MainActivity.java   # WebView 容器、权限、窗口 Insets
│   │   ├── MediaServer.java    # 127.0.0.1 本地静态/媒体流服务（Range）
│   │   ├── Bridge.java         # @JavascriptInterface AndroidApp
│   │   ├── Library.java        # 目录扫描、标签与时长（MediaMetadataRetriever + Id3Tags 兜底）
│   │   ├── Id3Tags.java        # 纯 Java ID3 解析器（GBK/UTF-16/UTF-8 + 乱码修复，可桌面单测）
│   │   ├── AudioEngine.java    # MediaPlayer 封装：音频焦点、耳机拔出、唤醒模式
│   │   └── PlaybackService.java# 前台服务 + MediaSession + 通知栏 + WakeLock
│   ├── res/ · AndroidManifest.xml · build.sh · tools/
├── android-pad/                # PAD / 旧设备版（复用 android 的 6 个原生类，仅独立 MainActivity）
├── ios/                        # Swift 原生工程（WKWebView + AVAudioPlayer + Now Playing）
├── harmony/                    # HarmonyOS NEXT 工程（ArkWeb + AVPlayer + AVSession）
├── test/                       # 全部自动化测试（Electron CDP / 模拟器 / 静态校验 / 单测）
├── build/                      # 图标与图标生成脚本（其余为本地构建日志，已忽略）
├── docs/                       # 开发文档与截图
├── .github/workflows/          # iOS / HarmonyOS 云端构建
├── package.json · LICENSE · .gitignore
```

## 测试概览

详细运行方式见 [docs/TESTING.md](docs/TESTING.md)。

| 测试 | 范围 | 通过项 |
| --- | --- | --- |
| `test/e2e.js` | 桌面端真实 Electron + CDP 端到端 | 47 |
| `test/dragdrop.js`、`test/desktop_persist.js` | 拖放、重启后列表恢复 | 7 + 真机双启验证 |
| `test/android_e2e.js` | Android 模拟器真 WebView（含横屏两栏、歌词居中） | 81 |
| `test/android_audio.js`、`test/android_screenoff.js` | 原生音频焦点 / 息屏续播 / 通知栏 | 59 + 36 |
| `test/android_pad_layout.js`、`test/android_pad_emulator.js`、`test/android_pad_static.js` | PAD 布局、模拟器真 WebView、产物静态校验 | 51 + 31 + 60 |
| `test/old_webview_compat.js` | 旧 WebView 兼容（PointerEvent / nogap / 图标居中） | 27 |
| `test/mobile_landscape_layout.js` | 手机三端横屏两栏 + 歌词居中（含四端同步一致性） | 128 |
| `test/ios_bridge_e2e.js`、`test/ios_static_check.js` | iOS 协议级 E2E、工程静态校验 | 67 + 40 |
| `test/harmony_bridge_e2e.js`、`test/harmony_static_check.js` | 鸿蒙协议级 E2E、工程静态校验 | 67 + 58 |
| `test/id3_tags_test.js` | 纯 Java ID3 解析（GBK / UTF-16 / 乱码 / 畸形文件） | 41 |

> 所有测试均为本地可重复运行的脚本；Electron 测试需要先解除环境变量 `ELECTRON_RUN_AS_NODE`（见测试文档）。

## 架构一览

```text
┌──────────────────────────── 共享前端 src/renderer（HTML + CSS + app.js）────────────────────────────┐
│  播放控制 · 列表/持久化 · 歌词解析与居中 · 频谱 · 模式/偏好 · 两栏/单栏响应式布局                      │
└───────┬───────────────────┬────────────────────┬──────────────────────┬────────────────────────────┘
        │ window.api        │ window.AndroidApp  │ webkit.messageHandlers│ window.HarmonyApp
        │ (Electron preload)│ (JavascriptInterface)│ ("jt")              │ (javaScriptProxy)
┌───────▼────────┐  ┌───────▼────────────────┐ ┌─▼──────────────────┐ ┌─▼──────────────────────────┐
│ Electron 主进程 │  │ Android 原生壳          │ │ iOS Swift 壳        │ │ HarmonyOS ArkTS 工程        │
│ metadata.js    │  │ MediaServer(127.0.0.1)  │ │ WKWebView           │ │ ArkWeb                      │
│ IPC / 文件对话框│  │ MediaPlayer + 焦点/耳机 │ │ AVAudioPlayer       │ │ AVPlayer + AVSession        │
│                │  │ 前台服务 + MediaSession │ │ Now Playing/远程命令 │ │ 长时任务 + 播控中心         │
│ <audio> 出声   │  │ 通知栏 + WakeLock       │ │ 后台音频 + 锁屏续播  │ │ 后台 audioPlayback + 续播    │
└────────────────┘  └────────────────────────┘ └────────────────────┘ └────────────────────────────┘
        ▲ 移动端统一由桥注入「原生音频适配器」（与 HTMLAudioElement 同形），app.js 几乎无平台分支
        └ 事件协议统一：{ev:'prepared'|'playing'|'paused'|'ended'|'pos'|'tick'|'error', pos, dur, ...}
```

更详细的分层职责、RPC 方法表、状态机与布局规则见 [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md)。

## 兼容性与已知限制

- **旧 Android WebView**：PAD 版已对 Chrome 5x~8x 做回退并通过真机（TT800Q，Chrome 62）验证；若仍异常，可在 WebView 控制台执行 `window.__padDiag()` 或 `adb logcat -s JingtingPad` 查看版本与特性探测结果。
- **解码能力**：移动端格式支持取决于系统解码器。iOS `AVAudioPlayer` 不支持 OGG；部分 Android / 鸿蒙设备对 OGG、高码率 FLAC 支持有限，遇到无法解码的文件会提示并自动跳下一首，不会卡死。
- **频谱**：移动端使用原生音频引擎后无 WebAudio 分析器，频谱画布保持静态基线（PAD 版默认关闭频谱）。
- **iOS / 鸿蒙产物**：仓库不包含 `.ipa` / `.hap`，需在 macOS Xcode / DevEco Studio 或 GitHub Actions 中构建；iOS 未签名 IPA 需自行用 Apple ID 重签，鸿蒙真机安装需 AGC 调试/发布证书与 Profile（未签名 HAP 仅可装模拟器）。
- **签名密钥**：仓库不提交 `android/keystore`，首次构建会自动生成（可用 `JINGTING_KS_PASS` 指定口令）；正式分发的 APK 请自行保管并复用同一 keystore，否则无法覆盖安装。
- **署名与声明**：本项目为原创实现，界面风格致敬千千静听，与千千静听原开发方无关联；测试用音频为脚本合成的占位素材。

## 贡献

欢迎提 Issue 反馈问题（建议附设备型号、系统/WebView 版本、复现步骤与 `adb logcat` 日志）。提交代码前请先跑通 [docs/TESTING.md](docs/TESTING.md) 中受影响端的测试，并确保 `node <platform>/sync-www.js` 同步后的包内前端与 `src/renderer` 一致。

## 许可

[MIT](LICENSE)
