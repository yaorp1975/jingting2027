# 静听2027 · 华为鸿蒙版（HarmonyOS NEXT）

与桌面版、Android 版、iOS 版共用同一套前端页面（`src/renderer`），鸿蒙侧采用 **ArkTS / ArkUI Stage 模型**：
`UIAbility` + `Web`（ArkWeb）全屏承载共享页面，原生 **AVPlayer** 出声、**AVMetadataExtractor** 读标签、
**AVSession** 接入播控中心/耳机按键、**backgroundTaskManager + audioPlayback** 长时任务实现息屏/切后台继续播放并自动切下一首，
`DocumentViewPicker` 从系统「文件管理」导入音乐与 `.lrc` 歌词。

支持格式：MP3 / WAV / FLAC / OGG / M4A / AAC 与同名 `.lrc` 歌词（UTF-8 / UTF-16 / GBK 自动识别）。
界面竖屏为单栏（播放区 + 底部列表）；**横屏（宽 ≥580px）自动变两栏**：左侧「正在播放 + 歌词 + 进度 + 控制」，右侧「播放列表」通栏常驻（与 Android PAD 版一致，规则在共享 `android.css` 的 `html.android:not(.pad)`，鸿蒙桥加 `html.android harmony` 类即生效）。

> ⚠️ **状态说明**：本工程在 Windows 上完成源码、工程配置与协议级模拟测试
> （`test/harmony_bridge_e2e.js` 67/67、`test/harmony_static_check.js` 全过），
> 但本机没有 DevEco Studio / hvigor / ohpm / HarmonyOS SDK，**仓库里没有现成的 `.hap`**，
> 也未在真机上跑过编译与出声。请用下面的「方式 A：DevEco Studio」或「方式 B/C：命令行出包」。

## 目录结构

```
harmony/
├── Jingting2027/                          # 可用 DevEco Studio 直接打开的 Stage 模型工程
│   ├── AppScope/
│   │   ├── app.json5                      # bundleName=com.jingting.player2027, version 1.0.0, 图标/名称
│   │   └── resources/base/{element/string.json, media/app_icon.png(1024)}
│   ├── build-profile.json5                # product default: compatibleSdkVersion 5.0.0(12), runtimeOS HarmonyOS
│   ├── hvigor/hvigor-config.json5         # hvigor modelVersion 5.0.0
│   ├── hvigorfile.ts / oh-package.json5   # 工程级构建脚本与包描述
│   └── entry/
│       ├── build-profile.json5            # apiType stageMode + release target
│       ├── hvigorfile.ts / oh-package.json5
│       └── src/main/
│           ├── module.json5               # EntryAbility + backgroundModes:["audioPlayback"] + KEEP_BACKGROUND_RUNNING
│           ├── ets/
│           │   ├── entryability/EntryAbility.ets   # 加载 pages/Index、深蓝系统栏、onForeground 通知页面
│           │   ├── pages/Index.ets                 # ArkWeb(Web) 全屏加载 $rawfile('www/index.html')，注入 HarmonyApp
│           │   └── player/
│           │       ├── Types.ets                   # 协议数据类型
│           │       ├── AudioEngine.ets             # AVPlayer 接管出声 + 事件协议（prepared/playing/paused/ended/pos/tick/error）
│           │       ├── PlaybackCoordinator.ets     # AVSession 播控/元数据、队列兜底切歌、后台长时任务、回前台 sync
│           │       ├── Library.ets                 # 沙箱目录浏览/扫描、标签与时长、.lrc 编码识别、DocumentViewPicker 导入
│           │       └── HarmonyBridge.ets           # ArkWeb ↔ ArkTS：postMessage 入口 + __hmBridgeResolve/__hmEvent 下发
│           └── resources/
│               ├── base/{element/{string,color}.json, media/startIcon.png(512), profile/main_pages.json}
│               └── rawfile/www/            # 由 `node harmony/sync-www.js` 从 src/renderer 同步（勿手改）
├── sync-www.js                            # 同步前端；harmony-bridge.js 以 android-bridge.js 文件名落盘；CSP 放行 resource:
├── build-hap.sh                           # Linux/macOS + Command Line Tools 构建未签名 HAP
└── README.md
test/harmony_bridge_e2e.js                 # Electron 模拟 ArkWeb/HarmonyApp/AVPlayer 的桥接 E2E（67 项，含竖屏 390×844）
test/mobile_landscape_layout.js            # 手机版三端共用的横屏两栏布局测试（128 项，Electron 模拟 780×360 / 844×390 / 640×360 / 568×320 / 390×844 等，含 android+ios / android+harmony 类组合、横竖屏歌词居中与四端 www 同步校验）
test/harmony_mock/native_mock.js           # 假的原生实现（RPC + 音频引擎事件 + 队列兜底 + sync）
test/harmony_static_check.js               # 配置/ArkTS/桥协议/www 同步/配套脚本静态校验
.github/workflows/harmony.yml              # GitHub Actions：静态校验 + 云端出未签名 HAP
```

## 架构（与 Android / iOS 版一一对应）

| 关注点 | Android 版 | iOS 版 | 鸿蒙版（HarmonyOS NEXT） |
| --- | --- | --- | --- |
| 界面 | WebView + `MediaServer` 本地 HTTP | WKWebView `loadFileURL` | ArkWeb `Web({ src: $rawfile('www/index.html') })`，源为 `resource://rawfile` |
| JS 桥 | `@JavascriptInterface AndroidApp` | `WKScriptMessageHandler("jt")` | `javaScriptProxy` 注入对象 `HarmonyApp.postMessage(json)` |
| 前端桥文件 | `android-bridge.js` | `ios-bridge.js`（同名落盘） | `harmony-bridge.js`（同样以 `android-bridge.js` 文件名落盘，复用共享 `index.html`） |
| 出声 | `AudioEngine.java`（MediaPlayer） | `AudioEngine.swift`（AVAudioPlayer） | `AudioEngine.ets`（`media.createAVPlayer()`，`url = 'fd://' + fd` 播沙箱文件） |
| 进度/状态 | 原生事件 `pos/tick/...` | 同左 | 同左（`stateChange` / `timeUpdate` / `seekDone` + 400ms tick 兜底；适配器收 `pos/tick` 补发 `timeupdate`，进度条实时更新） |
| 息屏续播 | 前台服务 `PlaybackService` + WakeLock | `UIBackgroundModes: audio` + AVAudioSession | `backgroundModes:["audioPlayback"]` + `KEEP_BACKGROUND_RUNNING` + `backgroundTaskManager.startBackgroundRunning(AUDIO_PLAYBACK)` |
| 锁屏/播控 | MediaSession + 通知栏 | `MPNowPlayingInfoCenter` + `MPRemoteCommandCenter` | `AVSession`：`setAVMetadata` / `setAVPlaybackState` + `on('play'|'pause'|'stop'|'playNext'|'playPrevious'|'seek')` → 转发页面（分叉时由原生接管） |
| 后台自动切歌 | `setQueue` 快照 + mode 兜底 | 同左 | 同左（list 循环 / one 单曲 / order 顺序 / shuffle 随机；`completed` 后 1150ms 兜底切歌） |
| 回前台对齐 | `sync {index, playing}` → 页面点行 → `syncAck` | 同左 | 同左（`EntryAbility.onForeground` → `AppStorage.jtForegroundTick` → `Index.onForegroundTick` → `coordinator.onAppForeground()` + `__androidOnResume()`） |
| 来电/耳机拔出 | 音频焦点 | AVAudioSession 中断 | `audioInterrupt`（PAUSE/STOP 暂停并记忆、RESUME 恢复、DUCK 压低音量） |
| 文件来源 | 存储权限 + 目录浏览器 | 沙盒「文稿」+ UIDocumentPicker | 应用沙箱 `filesDir`（含 `Music` 子目录）+ `DocumentViewPicker` 从「文件管理」导入 |
| 导入方式 | 「打开」→ 系统文件选择 | 「打开」→ 从文件导入 | 「打开」→ 从文件导入（`fileSuffixFilters` 选音频/歌词，复制进沙箱，重名自动 `名称 2.ext`） |
| 列表持久化 | localStorage `jt.playlist.v1` + 启动 `scanPaths` 恢复 | 同左 | 同左（ArkWeb 开启 `domStorageAccess`） |

### 桥接协议

- JS → 原生：`window.HarmonyApp.postMessage(JSON.stringify({ id?, name, args }))`
- 原生 → JS：
  - RPC 回调 `window.__hmBridgeResolve(id, jsonString)`：`getInfo / listDir / scanPaths / lyricFor / readLyric / openImport`
  - 事件 `window.__hmEvent(kind, payload)`：`player`（音频引擎事件）、`media`（播控按键 `play/pause/next/prev/stop`）、`seek`（播控拖进度 ms）、`sync`（`{index, playing}` 回前台对齐）
- 原生音频事件协议（四端一致）：`{ev:'prepared'|'playing'|'paused'|'ended'|'pos'|'tick'|'error', pos, dur, code?, reason?}`；
  `npLoad / npPlay / npPause / npSeek(ms) / npSetVolume(v) / npUnload` 与 `setPlaybackState / setQueue / setSyncAck(syncAck)` 由 `HarmonyBridge.ets` 分发。
- 同一路径已加载（非 idle）时 `npLoad` 只回 `prepared` 不重载，回前台 `sync` 对齐不重启进度。
- AVPlayer 对不支持的格式（如部分机型的 OGG，code 可能无对应 reason）会发 `error`，页面按既有逻辑提示并自动跳下一首（E2E 已覆盖该路径）。

## 构建与运行

### 方式 A：DevEco Studio（推荐，真机/模拟器直接跑）

1. 安装 **DevEco Studio 5.0 及以上**（HarmonyOS NEXT，需 SDK API 12 / `5.0.0(12)`；更高版本 SDK 打开时按提示同步即可）。
   注意：工程路径不要放在含中文的目录（hvigor 会拒绝中文路径），本仓库路径 `jingting2027` 为纯英文。
2. DevEco Studio → **File > Open** 打开 `harmony/Jingting2027`，等待 Sync 完成（会自动 `ohpm install`）。
3. 配置签名：登录华为账号 → **File > Project Structure > Signing Configs** 勾选 **Automatically generate signature**（自动签名）。
   注：`build-profile.json5` 里 `signingConfigs: []`，product 未引用签名配置，是为了让未签名命令行构建不被悬空引用阻塞；自动签名时 DevEco 会自动写入 `signingConfig` 与证书信息。
4. 连上真机（开启开发者模式 + USB 调试）或启动模拟器，点 **Run**；或 **Build > Build Hap(s)/APP(s) > Build Hap(s)** 出已签名 HAP。
5. 安装（可选）：
   ```bash
   hdc install -r entry/build/default/outputs/default/entry-default-signed.hap
   hdc shell aa start -a EntryAbility -b com.jingting.player2027
   ```
6. 首次使用：点界面上的「打开」→「从文件导入」，在系统「文件管理」里多选歌曲/`.lrc` 导入；也可以在系统「文件管理」里找到应用沙箱目录（部分系统版本不直接暴露应用私有目录，使用导入最稳妥）。

### 方式 B：Command Line Tools 命令行（Linux / macOS）

```bash
# 1) 下载华为 Command Line Tools（已内含 HarmonyOS SDK / hvigor / ohpm / hdc）并解压；准备 JDK 17（或 21，视工具链版本）
# 2) 设置环境变量（或直接 --cli 传入）
export HARMONY_CLI_DIR=/path/to/command-line-tools
# 3) 一键：同步 www → 静态校验 → ohpm install → hvigorw assembleHap → dist/harmony/Jingting2027-unsigned-release.hap
bash harmony/build-hap.sh           # 或 bash harmony/build-hap.sh debug
```

等价的手动命令（产物在 `entry/build/default/outputs/default/entry-default-unsigned.hap`）：

```bash
node harmony/sync-www.js
cd harmony/Jingting2027
ohpm install --all
hvigorw assembleHap --mode module -p product=default -p module=entry@default -p buildMode=release --no-daemon
```

- 未签名 HAP 只能装在**模拟器**：`hdc install -r entry-default-unsigned.hap`。
- 真机安装必须签名：用 DevEco 自动签名，或用自己的证书 + Profile：
  ```bash
  java -jar $DEVECO_SDK_HOME/default/openharmony/toolchains/lib/hap-sign-tool.jar sign-app \
    -keyAlias <别名> -signAlg SHA256withECDSA -mode localSign \
    -appCertFile <证书.cer> -profileFile <Profile.p7b> \
    -inFile entry-default-unsigned.hap -keystoreFile <密钥.p12> \
    -keyPwd <口令> -keystorePwd <口令> -outFile entry-default-signed.hap
  ```
- 真机侧载还需要在 AppGallery Connect 申请与包名 `com.jingting.player2027`、设备 UDID、证书匹配的调试 Profile。

### 方式 C：GitHub Actions 云端出包

`.github/workflows/harmony.yml` 有两个 job：

1. `validate`（ubuntu-latest）：重新 `node harmony/sync-www.js` → `node test/harmony_static_check.js` → 检查同步无 diff。
2. `build-hap`（ubuntu-latest + JDK 17）：下载并解压 Command Line Tools → `ohpm install --all` → `hvigorw assembleHap ... --no-daemon` → 上传 `Jingting2027-harmony-unsigned.hap` 产物。

> 华为 Command Line Tools 需要登录开发者账号同意协议后下载，公开 CI 无法稳定直链拉取。
> 请自己下载 **Linux 版**压缩包，把可访问的下载地址配置到仓库
> **Settings → Secrets and variables → Actions → Variables**：`HARMONY_CLI_URL`。
> 未配置时 `validate` 仍会跑，`build-hap` 会给出明确报错并跳过。也可完全在本地 DevEco Studio 里构建，不依赖 CI。

## 功能说明与已知差异

- **界面**：完全复用桌面/安卓/iOS 的页面（`harmony-bridge.js` 注入 `html.harmony` 与 `html.android` 类与 `#harmony-style` 样式，追加 `viewport-fit=cover` 适配安全区），操作逻辑与安卓版一致：单击即播、空格/播控按键、方向键、歌词卡拉 OK、频谱等均可用；频谱依赖 WebAudio，与其它移动端一样在 `IS_ANDROID` 分支下由原生音频替代（`__createNativeAudio` 接管 `Audio` 元素）。
- **后台播放**：`module.json5` 声明 `backgroundModes: ["audioPlayback"]` 与 `ohos.permission.KEEP_BACKGROUND_RUNNING`（普通权限，无需弹窗）；播放时 `PlaybackCoordinator` 调 `backgroundTaskManager.startBackgroundRunning(..., AUDIO_PLAYBACK, wantAgent)`，暂停/播完/出错时 `stopBackgroundRunning`。若系统限制后台任务启动失败，只记录 `console.error`，不影响前台播放。
- **播控中心**：`AVSession` 类型 `'audio'`，名称 `Jingting2027`；锁屏/控制中心显示标题、歌手、进度与时长，支持播放/暂停/上下首/拖进度/停止。
- **导入与文件**：导入会把文件复制到应用沙箱 `filesDir`（同名自动加序号，歌词与歌曲同目录存放）；扫描根目录为 `filesDir`（含 `Music` 子目录），单次最多 600 个文件、深度 8 层；`.lrc` 同名匹配（大小写不敏感）并自动识别 UTF-8/UTF-16LE/BE/GBK。
- **包名**：`com.jingting.player2027`（与桌面 appId、iOS Bundle ID 一致）。若与你在 AGC 已创建的应用冲突，改 `AppScope/app.json5` 的 `bundleName`，并同步改 README/Profile 即可，代码无硬编码包名。
- **格式支持**：MP3/WAV/M4A/AAC 由系统 AVPlayer 原生支持；FLAC 一般支持；OGG 是否可播取决于设备/系统版本的 AVPlayer 解码能力——不支持时会收到 `error` 并自动跳过下一首，不会卡死在坏曲上。
- **API 版本**：按 HarmonyOS NEXT 5.0（API 12）的公开接口编写（`@kit.MediaKit` / `@kit.AVSessionKit` / `@kit.BackgroundTasksKit` / `@kit.CoreFileKit` / `@kit.ArkWeb` 等）。若用更高版本 SDK 编译，个别接口签名变化（如 `AVMetadataExtractor`、`setWindowSystemBarProperties`）可能需按 DevEco 编译提示微调。

## 测试

```bash
# 1) 静态校验（配置 / 资源引用 / 图标 / ArkTS 括号与关键 API / 桥 RPC 双向对齐 / www 同步 / 配套脚本）
node test/harmony_static_check.js

# 2) 桥接 E2E：在 Electron 里模拟 ArkWeb 注入对象 HarmonyApp + 假原生 + AVPlayer 状态机，
#    跑真实会随 HAP 发布的 harmony-bridge.js + app.js（覆盖初始化、目录浏览、导入、播放推进、进度条刷新、
#    暂停/继续、seek、音量/静音、播控中心按键、模式与 setQueue、播完自动切歌、坏格式自动跳过、
#    后台原生接管后回前台 sync 对齐、清空、持久化重启恢复等 67 项）
env -u ELECTRON_RUN_AS_NODE -u NODE_OPTIONS ./node_modules/electron/dist/electron.exe test/harmony_bridge_e2e.js
# 日志：test/shots/harmony_bridge_e2e.log
```

同一套前端协议的另外三端也各有回归：`test/e2e.js` + `test/desktop_persist.js`（桌面 47 项）、`test/android_e2e.js`（模拟器 81 项 + `android_audio.js` 59 项 + `android_screenoff.js` 36 项）、`test/ios_bridge_e2e.js`（67 项）、`test/mobile_landscape_layout.js`（横屏两栏与歌词居中 128 项）。修改 `src/renderer` 后请依次重跑 `node android-pad/sync-www.js`、`node ios/sync-www.js`、`node harmony/sync-www.js` 并重打各端产物（手机版 `android/build.sh` 会自动同步 `assets/www`）。详见仓库根目录 [docs/BUILD.md](../docs/BUILD.md) 与 [docs/TESTING.md](../docs/TESTING.md)。

## 常见问题

- **DevEco 提示签名配置错误**：到 Project Structure → Signing Configs 重新勾选自动签名；或检查是否误把 `product.signingConfig` 设成了不存在的名字。
- **hvigorw 报路径非法**：工程路径含中文/特殊字符时 hvigor 会拒绝，请把 `harmony/Jingting2027` 复制到纯英文路径再构建。
- **后台播放几秒就被切/暂停**：确认系统「应用启动管理」允许后台活动，且没有开启省电模式限制；`module.json5` 的 `backgroundModes` 与权限声明缺一不可（本工程已内置）。
- **导入后列表为空**：确认导入时选中的是音频扩展名（mp3/wav/flac/ogg/m4a/aac）；以 `.` 开头的隐藏文件与超过 2MB 的歌词会被忽略。
- **想从头同步前端**：执行 `node harmony/sync-www.js`（会改写 `rawfile/www` 内 6 个文件，不要手改它们）。
