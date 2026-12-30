# 静听2027 · iPhone / iOS 版

与桌面版、Android 版共用同一套前端页面（`src/renderer`），iOS 侧是原生 Swift 壳（UIKit + WKWebView + AVAudioPlayer），
支持 MP3 / WAV / FLAC / M4A / AAC 与同名 `.lrc` 歌词，支持**息屏 / 锁屏 / 切后台继续播放并自动切下一首**。
界面竖屏为单栏（播放区 + 底部列表）；**横屏（宽 ≥580px）自动变两栏**：左侧「正在播放 + 歌词 + 进度 + 控制」，右侧「播放列表」通栏常驻（与 Android PAD 版一致，规则在共享 `android.css` 的 `html.android:not(.pad)`，iOS 桥加 `html.android ios` 类即生效）。

> ⚠️ 本工程在 Windows 上编写并做了协议级模拟测试（`test/ios_bridge_e2e.js` 67/67 通过、`test/mobile_landscape_layout.js` 覆盖横屏两栏），
> 但 iOS 二进制（.app / .ipa）**必须在 macOS + Xcode 上编译**。本机没有 Xcode，所以仓库里没有现成 IPA，
> 请用下面的「方式 A：GitHub Actions 云端出包」或「方式 B：Mac 上 Xcode 运行」产出。

## 目录结构

```
ios/
├── Jingting2027.xcodeproj/          # Xcode 工程（脚本生成，objectVersion 56，Xcode 14+ 可开）
│   ├── project.pbxproj
│   └── xcshareddata/xcschemes/Jingting2027.xcscheme
├── Jingting2027/                    # 原生源码（全部 Swift，无第三方依赖、无 CocoaPods）
│   ├── AppDelegate.swift            # @main；设置 AVAudioSession .playback（静音键也出声）
│   ├── SceneDelegate.swift          # UIWindow + PlayerViewController
│   ├── PlayerViewController.swift   # 全屏 WKWebView，加载 Bundle 内 www/index.html
│   ├── Bridge.swift                 # WKScriptMessageHandler "jt"：RPC 分发 / 事件下发 / JSON 转义
│   ├── AudioEngine.swift            # AVAudioPlayer 出声 + 事件协议（prepared/playing/paused/ended/pos/tick/error）
│   ├── PlaybackCoordinator.swift    # 锁屏媒体键、MPNowPlayingInfoCenter、队列快照、后台兜底切歌、回前台 sync、来电/拔耳机暂停
│   ├── Library.swift                # 沙盒文稿目录浏览/扫描、AVURLAsset 标签与时长、.lrc 识别(UTF-8/UTF-16 BOM/GBK)、UIDocumentPicker 导入
│   ├── Info.plist                   # 后台音频、文件共享、横竖屏等
│   ├── Assets.xcassets/             # AppIcon（1024 不透明 RGB）、AccentColor
│   └── www/                         # 由 `node ios/sync-www.js` 从 src/renderer 同步（勿手改）
├── sync-www.js                      # 同步前端；index.html 的 CSP 为 file:// 放行 file:；ios-bridge.js 以 android-bridge.js 文件名落盘
├── gen_xcodeproj.py                 # 生成 project.pbxproj + scheme，`--check` 做一致性校验
└── build-ipa.sh                     # macOS 构建脚本：未签名 IPA / 模拟器 / TEAM_ID 签名 IPA
.github/workflows/ios.yml            # GitHub Actions（macos-15 runner）自动出未签名 IPA
```

## 架构（与 Android 版一一对应）

| 关注点 | Android 版 | iOS 版 |
| --- | --- | --- |
| 界面 | WebView 加载 `assets/www`（本地 HTTP 服务） | WKWebView `loadFileURL` 加载 Bundle 内 `www/index.html` |
| JS 桥 | `@JavascriptInterface` 对象 `AndroidApp` + `android-bridge.js` | `WKScriptMessageHandler("jt")` + `ios-bridge.js`（同协议、以同名 `android-bridge.js` 打包） |
| 出声 | `AudioEngine.java`（`MediaPlayer`）接管，WebView `<audio>` 退出管线 | `AudioEngine.swift`（`AVAudioPlayer`）接管，同一事件协议 |
| 息屏续播 | 前台服务 `PlaybackService`（mediaPlayback）+ WakeLock | `UIBackgroundModes: audio` + `AVAudioSession .playback`（系统级后台播放） |
| 锁屏/通知栏 | MediaSession + 通知栏 | `MPNowPlayingInfoCenter`（锁屏/控制中心「正在播放」）+ `MPRemoteCommandCenter`（播放/暂停/上下首/拖进度） |
| 后台自动切歌 | 原生按 `setQueue` 快照 + `mode` 兜底 | `PlaybackCoordinator` 同规则（list 循环 / one 单曲 / order 顺序 / shuffle 随机），回前台发 `sync` 让页面对齐 |
| 文件来源 | 存储权限 + 目录浏览器 | 沙盒「文稿」目录（在系统「文件」App 里显示为 **静听2027** 文件夹，可直接放歌）+「打开」面板里的「从文件导入」(`UIDocumentPickerViewController`) |

JS 桥协议（`src/renderer/ios-bridge.js` ↔ `ios/Jingting2027/*.swift`）：

- JS → 原生：`window.webkit.messageHandlers.jt.postMessage({ id?, name, args })`
- 原生 → JS：
  - RPC 回调 `window.__iosBridgeResolve(id, jsonString)`（`getInfo/listDir/scanPaths/lyricFor/readLyric/openImport`）
  - 事件 `window.__iosEvent(kind, payload)`：
    - `player`：`{ev:'prepared'|'playing'|'paused'|'ended'|'pos'|'tick'|'error', pos, dur, code?, reason?}`（单位 ms）
    - `media`：`'next'|'prev'|'stop'|'play'|'pause'|'toggle'`
    - `seek`：秒数字符串（锁屏拖动进度条）
    - `sync`：`{"index":n,"playing":true|false}`（回前台对齐）
- 通知类调用（无回调）：`setSheetOpen / setPlaybackState / setQueue / npLoad / npPlay / npPause / npSeek / npSetVolume / npUnload / syncAck`

## 方式 A：GitHub Actions 云端构建（无需 Mac）

1. 将仓库根目录（即 `jingting2027/` 项目目录）推到 GitHub（工作流在 `.github/workflows/ios.yml`，路径按仓库根编写）。
2. 仓库页 → **Actions** → 「iOS Build (Jingting2027)」→ **Run workflow**。
3. 等待约 3–6 分钟，在该次运行的 **Artifacts** 下载 `Jingting2027-ios-unsigned`，解压得到 `Jingting2027-unsigned.ipa`。
4. 未签名 IPA 安装：用 AltStore / Sideloadly / 爱思助手 等以你的 Apple ID 重签后安装到 iPhone（免费账号签名 7 天有效）。

## 方式 B：Mac + Xcode（推荐，真机/模拟器都能跑）

```bash
node ios/sync-www.js          # 同步最新前端
python3 ios/gen_xcodeproj.py  # 生成/刷新工程
open ios/Jingting2027.xcodeproj
```

1. 选中 `Jingting2027` target → **Signing & Capabilities** → 勾选 *Automatically manage signing*，Team 选你的 Apple ID；
   如果 Bundle ID `com.jingting.player2027` 被占用，改成 `com.<你的名字>.jingting2027`。
2. 顶部设备选模拟器或真机 → ⌘R 运行。
3. 真机首次运行需在 iPhone **设置 → 通用 → VPN与设备管理** 信任你的开发者证书。

命令行出包（macOS）：

```bash
bash ios/build-ipa.sh            # 未签名 IPA → dist/ios/Jingting2027-unsigned.ipa
bash ios/build-ipa.sh sim        # 模拟器 .app
TEAM_ID=XXXXXXXXXX bash ios/build-ipa.sh signed   # 自动签名导出（需已登录 Apple ID 且设备已注册）
```

## 往 iPhone 里放音乐

二选一（都能配合同名 `.lrc`）：

1. **「文件」App**：把音乐/歌词放进 **文件 → 我的 iPhone → 静听2027**（即 App 的「文稿」目录），或子文件夹（如 `Music/`）；打开 App 点「打开」→「扫描此文件夹」。
2. **App 内导入**：点「打开」→「从文件导入」，从 iCloud 云盘 / 我的 iPhone 多选歌曲与 `.lrc`（复制到「文稿」根目录，重名自动加序号）。

## 与 Android 版的差异 / 注意

- **OGG**：iOS 的 `AVAudioPlayer` 不支持 OGG，扫描会列出，但播放时提示「无法播放《…》（格式不受支持或文件不存在）」并自动跳下一首（与安卓版对坏文件的行为一致）。推荐 MP3 / M4A / AAC / FLAC / WAV。
- **锁屏入口**：iOS 没有 Android 那种常驻通知栏，改为锁屏 / 控制中心 / 灵动岛的「正在播放」卡片（标题、歌手、进度、上/下一首）。
- **频谱**：与安卓一致，使用原生音频引擎时 WebAudio 分析器不存在，频谱画布保持静态。
- **音乐文件位置的边界**：只能访问 App 沙盒「文稿」（文件 App 的 静听2027 文件夹）与通过文件选择器导入的副本，不会也不能扫描 iCloud 其他目录。
- **CSP**：iOS 包内的 `index.html` 由 `sync-www.js` 把 CSP 放宽为允许 `file:`（仍禁止 http/https/eval），因为 WKWebView 的 `file://` 源对 `'self'` 不可靠。
- **本机验证范围**：`test/ios_bridge_e2e.js` 用 Electron + `test/ios_mock/native_mock.js` 模拟 `WKWebView 桥 + AVAudioPlayer 状态机`，验证了 `ios-bridge.js` 与 `app.js` 的全链路（目录/扫描/导入/播放/暂停/seek/音量/静音/锁屏媒体键/模式/自动切歌/OGG 报错跳过/后台接管 sync/清空复位），**不代表 Swift 代码已编译**；Swift 源码需在 macOS 上首次编译时按 Xcode 报错做少量修正（若有）。
