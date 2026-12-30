# 静听2027 · Android PAD 版（平板 / 旧安卓设备）

面向 **平板与老安卓设备**（如 Android 14 定制系统、内核 3.10.49 的老 MTK/瑞芯微平板）的独立安装包：
与手机版「静听2027」共用同一套前端与原生音频引擎，包名独立 **`com.jingting.player.pad`**，可与手机版同时安装。

- 安装包：`dist/android-pad/静听2027-PAD.apk`（约 141 KB / 144,715 字节，minSdk 24 / targetSdk 36，v2+v3 签名）
- 应用名：**静听2027 PAD**
- 支持格式：MP3 / WAV / FLAC / OGG / M4A / AAC + 同名 `.lrc`（UTF-8 / UTF-16 / GBK 自动识别）
- 延续手机版全部能力：息屏/后台继续播放并自动切下一首、耳机/通知栏播控、播放列表重启恢复、进度条实时刷新

## 针对 PAD 与旧设备做了什么

| 维度 | 手机版 | PAD 版 |
| --- | --- | --- |
| 横屏布局 | **同样双栏 grid**（与 PAD 一致：左播放+歌词，右播放列表常驻） | **双栏 grid**：左「正在播放 + 歌词 + 进度 + 控制」，右「播放列表」通栏常驻；旋转不丢状态 |
| 竖屏布局 | 单栏 | 单栏加大版（列表抬高到 34vh、控件/行高加大） |
| 触控目标 | 40~56px | 播放键 68px、上一首/下一首 52px、进度条触控高 34px、列表行高 48px、删除键 34px 常显 |
| 文件夹选择 | 底部抽屉 | **居中大弹窗**（≤640px 宽，行高 56px、按钮高 50px） |
| 列表列 | 仅歌名/时长 | 歌名 + 歌手 + 格式 + 时长（平板宽度足够） |
| 旧 GPU 减负 | 光束/光晕/毛玻璃/渐变装饰 | 去掉舞台光束与光晕层、去文字/按钮重阴影、关闭 karaoke 发光滤镜 |
| 低端机识别 | — | `navigator.deviceMemory ≤ 2GB` 或 `hardwareConcurrency ≤ 4` 自动加 `html.lowend`：**关闭光盘旋转、均衡器跳动动画、缩短歌词滚动过渡** |
| 频谱 | 默认开启（WebAudio/原生） | **首次默认关闭**（播放栏右侧可手动打开）；画布 DPR 封顶 1.25，老 GPU 不画超大画布 |
| 字体/点击 | 缩放跟随系统 | 强制 `textZoom=100%`，避免大字模式挤坏两栏布局 |
| 异常恢复 | 无 | WebView 渲染进程被低内存系统回收时 `onRenderProcessGone` 自动重建页面（列表从 localStorage 恢复） |
| 内核/系统 | minSdk 24 | 同为 minSdk 24，纯 Java + 系统 WebView/MediaPlayer，无 native so 依赖；Android 14 设备直接安装 |

> 更多设计说明见 [docs/ARCHITECTURE.md](../docs/ARCHITECTURE.md)，构建与测试见 [docs/BUILD.md](../docs/BUILD.md) 与 [docs/TESTING.md](../docs/TESTING.md)。
>
> 说明：内核 3.10.49 属于 Android 5/6 时代的老内核，应用不与内核直接打交道，只要系统是 Android 7.0+（API 24+，例如你机器的 Android 14）即可安装运行。老设备真正的瓶颈是 CPU/GPU/内存与 WebView 版本，所以本版把动画与画布开销降到了最低。

## 旧设备 WebView 兼容（适配 Chrome 5x-8x）

部分老平板系统信息写着 Android 14 + 内核 3.10.49，实际系统 WebView 停留在 Chrome 5x~8x，新 CSS/JS 特性不可用。本版已做完整回退（不依赖更新 WebView）：

| 旧 WebView 缺失的特性 | 表现（修复前） | 修复方式 |
| --- | --- | --- |
| 不支持 `inset: 0` 简写（Chrome < 87） | 点「打开」后弹窗被排到视口外，看起来毫无反应 | 全部改写为 `top/right/bottom/left` 四向属性（style.css / android.css / pad.css） |
| 不支持 flex `gap`（Chrome < 84） | 上一首/播放/停止/下一首 挤在一起、进度条与时间贴住、列表按钮贴住 | `pad-bridge.js` / `android-bridge.js` 启动时实测 flex gap，不支持则加 `html.nogap`，由 `pad.css` / `android.css` 用相邻兄弟 `margin` 兜底 |
| 不支持 `min()` / `clamp()`（Chrome < 79） | 弹窗宽度/音量条宽度失效 | 改为 `92vw + max-width:640px`、`15vw + min/max-width` |
| 无 `PointerEvent`（Chrome < 55） | 进度条、音量条拖不动 | 桥里加 PointerEvent→mouse/touch 平移补丁（含 pointerId、preventDefault、window 级 move/up） |
| grid 只认 `grid-column-gap`（Chrome 57-65） | 列表列间距挤压 | 同时写 `grid-column-gap` 与 `column-gap` |
| 魔改 ROM 版本号异常/旧权限接口缺失 | 取目录信息抛错导致面板打不开、权限页跳不过去 | `Bridge.java` 对 getInfo/listDir/scanPaths 按 `Throwable` 逐字段容错；`MainActivity` 权限判断与设置跳转全部 try/catch，失败退到 `READ_EXTERNAL_STORAGE` 判断或「应用详情」页 |
| 原生桥 `AndroidApp` 未注入 | 点「打开」静默无反应 | 桥脚本兜底：仍按平板样式渲染，点「打开」弹出明确提示 |
| 老 MP3 的 GBK 标签被读成 `?????` | 歌名/歌手显示成 5 个问号（列表「?????」） | `Library` 用 `Id3Tags.usable()` 过滤全占位符/替换符/Latin-1 乱码；系统标签不可用时回退纯 Java 的 `Id3Tags` 解析 ID3v2.2/2.3/2.4 + ID3v1，按帧声明编码解 GBK / UTF-8 / UTF-16，仍无效则回退「歌手 - 歌名」文件名规则 |
| `display:grid; place-items:center` 单格居中失效（Chrome 62 实测：隐式 auto 轨道不拉伸） | 圆形按钮里的 ⏮ / ⏸ / ⏹ / ⏭ 图标全部贴在圆的左边，四个按键看起来整排偏左「没居中」 | 所有「单图标居中」容器（`.gloss-btn / .vol-btn / .mini-toggle / .brand-logo / .disc / .le-icon / .row-del / .as-close / .as-ic / .as-perm-icon`）改为 `display:flex; align-items:center; justify-content:center`（现代内核表现不变） |
| 歌词定位写死 40px 行高，与实际 CSS 行高不一致 | 横屏手机/PAD 上 `.lyric-line` 行高被媒体查询压到 32/34px，`translateY` 按 40px 累乘 → 当前歌词行随行号累积上漂，曲目中后段「当前歌词跑到顶部看不见」、中间显示的都是未唱到的灰色行 | `app.js` 新增 `rowHeight()`：每行实测 `getBoundingClientRect().height`（兜底读 `--row-h` / 40px），`positionLyricTrack` 用实测行高计算居中偏移；旋转/改窗口尺寸时由 `ResizeObserver` + `resize` 重新居中 |

排查用：在 WebView 调试控制台执行 `window.__padDiag()` 可看到 WebView 版本（Chrome 主版本）、是否缺 flex gap / PointerEvent、SDK 版本、是否已授权；启动时也会把该信息打到 logcat（tag `JingtingPad`，`adb logcat -s JingtingPad`）。

## 目录结构

```
android-pad/
├── AndroidManifest.xml                  # 包名 com.jingting.player.pad、平板声明、后台播放权限
├── java/com/jingting/player/pad/
│   └── MainActivity.java                # PAD 专用壳（与手机版同流程 + WebView 渲染进程回收自愈）
├── res/                                 # 图标 / 主题 / 颜色 / 通知小图标；strings.xml: 静听2027 PAD
├── assets/www/                          # 由 `node android-pad/sync-www.js` 从 src/renderer 同步（勿手改）
│   ├── index.html                       # 共享页面 + 注入 <link pad.css> + <html class="pad">
│   ├── pad.css                          # PAD 布局/触控/低端模式（本版新增，仅 pad 加载）
│   ├── android-bridge.js                # = src/renderer/pad-bridge.js（手机版桥 + PAD 初始化）
│   └── style.css / android.css / lrc.js / app.js   # 与共享源完全一致
├── sync-www.js                          # 同步脚本
├── build.sh                             # 无 Gradle 构建：aapt2 + javac + d8 + zipalign + apksigner
└── README.md
src/renderer/pad.css                     # PAD 样式源文件
src/renderer/pad-bridge.js               # PAD 桥源文件（基于 android-bridge.js）
test/android_pad_layout.js               # Electron 模拟平板 WebView 的布局/交互测试（51 项，含截图）
test/android_pad_static.js               # 工程/产物静态校验（60 项）
test/android_pad_emulator.js             # 模拟器真 WebView 冒烟测试（31 项）
test/old_webview_compat.js               # 旧 WebView 兼容测试（27 项：PointerEvent 平移 / nogap 间距 / 弹窗定位 / 桥缺失提示 / flex 居中图标）
test/id3_tags_test.js                    # ID3 兜底解析单测（41 项：GBK/UTF-8/UTF-16/ID3v1/乱码修复/畸形文件，桌面 JDK 直接跑）
test/mobile_landscape_layout.js          # 手机版（Android/iOS/鸿蒙共用）横屏两栏布局测试（128 项，Electron 模拟 780×360 / 844×390 / 640×360 / 568×320 / 390×844 等，含各尺寸歌词居中/旋转重定位）
test/shots/android_pad/                  # 测试截图与日志：横屏 1280×800（播放/弹窗）、竖屏 800×1280、emulator.log
```

原生实现复用手机版的 6 个核心类（`AudioEngine / Bridge / Id3Tags / Library / MediaServer / PlaybackService`，构建时自动把包名替换为 `com.jingting.player.pad`），只单独维护 `MainActivity.java`，避免两套代码漂移。PAD 专属布局全部在 `src/renderer/pad.css` 与 `pad-bridge.js`；共享 `style.css / android.css / android-bridge.js` 的旧 WebView 兼容修复（inset 改四向、nogap、PointerEvent 平移、Throwable 容错）与 `Id3Tags` 标签兜底同时应用到了手机版并重新出包。

手机版（Android / iOS / 鸿蒙）横屏也改成与 PAD 一致：「列表在右」的规则写在共享的 `src/renderer/android.css`，选择器为 `html.android:not(.pad)`（`@media (orientation: landscape) and (min-width: 580px)`），三端手机版都加了 `html.android` 类因此自动生效，PAD 版仍由 `pad.css` 的 `html.pad` 规则负责、互不干扰。窄横屏（580~700 宽，如 16:9 老手机）额外收窄第二行控件并隐藏「共 N 首」计数；小横屏（<580，如 iPhone SE 1 代 568×320）退回单栏紧凑布局。

## 构建

依赖与手机版完全一致（Android SDK build-tools 36.0.0、platform android-37.0、JDK 17/21，无需 Gradle）：

```bash
bash android-pad/build.sh
```

流程：`node android-pad/sync-www.js` → 生成共享 Java 的 `.pad` 包名副本 → `aapt2` 编译/链接资源 → `jar ufM` 追加 `assets` → `javac` → `d8` → `zipalign` → `apksigner`（复用 `android/keystore/jingting.keystore`，别名 `jingting`；缺失时脚本自动生成，口令默认 `jingting2027`，可用 `JINGTING_KS_PASS` 覆盖；keystore 不入库）。
产物：`dist/android-pad/静听2027-PAD.apk`。

## 安装到平板

```bash
# 1) USB 连接平板（已开 USB 调试），或把 APK 拷进平板用文件管理器点开安装
adb install -r dist/android-pad/静听2027-PAD.apk
# 2) 启动
adb shell monkey -p com.jingting.player.pad -c android.intent.category.LAUNCHER 1
# 或 adb shell am start -n com.jingting.player.pad/.MainActivity
```

首次使用：
1. 打开 App，点「打开」（或列表右上「＋ 添加」）→ 弹出权限引导 → 点「去开启权限」→ 在系统设置里允许「所有文件访问权限」（Android 11+）。
2. 返回 App 会自动刷新，进入文件浏览（弹窗居中）→ 选到音乐文件夹（如 `/storage/emulated/0/Music`）→ 点「扫描此文件夹」。
3. 播放时会申请通知权限（Android 13+），允许后通知栏/锁屏可控制播放；息屏后由前台服务 + MediaPlayer 继续播放并自动下一首。

## 测试

```bash
# 布局/交互测试：Electron 模拟 1280×800 横屏与 800×1280 竖屏 + 4 核 2GB 旧平板 + 假 AndroidApp 桥
env -u ELECTRON_RUN_AS_NODE -u NODE_OPTIONS ./node_modules/electron/dist/electron.exe test/android_pad_layout.js
# → 51 项全过（含当前歌词行垂直居中 ±2px）；截图在 test/shots/android_pad/（landscape_1280x800_playing.png / landscape_1280x800_panel.png / portrait_800x1280.png）

# 旧 WebView 兼容测试：删除 PointerEvent 后验证鼠标/触摸平移、nogap 下控制键不重叠、桥缺失提示
env -u ELECTRON_RUN_AS_NODE -u NODE_OPTIONS ./node_modules/electron/dist/electron.exe test/old_webview_compat.js
# → 27 项全过；日志 test/shots/android_pad/old_webview_compat.log

# 手机版横屏两栏（Android / iOS / 鸿蒙共用 android.css）：横屏 780×360 / 844×390 / 640×360 双栏、568×320 单栏兜底、竖屏恢复、旋转保状态、nogap 兜底、四端 www 同步校验
# 另含 24 行歌词：竖屏/各横屏尺寸/横竖旋转后当前歌词行（第 13 行）垂直居中 ±2px 且完整可见、实测行高 32/40px、四端 app.js 同步一致
env -u ELECTRON_RUN_AS_NODE -u NODE_OPTIONS ./node_modules/electron/dist/electron.exe test/mobile_landscape_layout.js
# → 128 项全过；日志 test/shots/mobile_landscape.log，截图 test/shots/mobile_landscape/

# ID3 标签兜底单测（纯 Java，桌面 JDK 直接编译 Id3Tags 并构造各种编码的假 MP3 验证）
node test/id3_tags_test.js
# → 41 项全过；日志 test/shots/id3_tags_test.log

# 静态校验：同步一致性 / Manifest / pad-bridge / pad.css / APK 包名标签签名与资源条目 / 各测试日志
node test/android_pad_static.js
```

已覆盖：旧平板识别（`html.lowend`）、默认关闭频谱、横屏 grid 两栏（舞台 588px / 列表 691px @1280）、无溢出、控件触控尺寸、7 首扫描与播放/切歌/暂停、歌词同步高亮、当前歌词行垂直居中（实测行高 34px，±2px）、频谱手动开启位置、列表折叠在横屏被忽略、居中大弹窗与目录进入/返回键、竖屏单栏与旋转保状态、无脚本错误。APK 另经 `aapt2 dump badging` 与 `apksigner verify` 校验。

> 另：已在 Android 模拟器（API 36）上以 `wm size 1280x800 / wm density 160` 模拟平板安装运行，经真实 WebView CDP 验证 31 项全过（扫描 7 首、真实 MediaPlayer 推进、点歌/暂停/下一首、歌词高亮、跳到第 9 行后当前歌词仍垂直居中且完整可见、居中弹窗、切竖屏保持播放状态、__padDiag 诊断），见 `test/shots/android_pad/emulator.log` 与截图 `emulator_1280x800_playing.png`、`emulator_800x1280_portrait.png`。真机老平板的实际 WebView 版本、解码能力以设备为准。

## 兼容性与已知限制

- **格式解码**：由系统 `MediaPlayer` 负责。MP3/WAV/M4A/AAC/FLAC 一般没问题；部分老芯片 ROM 的 OGG/高码率 FLAC 可能不支持，遇到坏文件会自动提示并跳到下一首，不会卡死。
- **WebView 版本**：已针对 Chrome 5x~8x 老 WebView 做完整回退（见上节），一般无需升级；若设备 WebView 被禁用，请在系统设置里启用「Android System WebView」。仍异常时用 `window.__padDiag()` 或 `adb logcat -s JingtingPad` 取诊断信息。
- **已修复的真机反馈**（老平板 TT800Q，WebView Chrome 62）：
  1. 点「打开」无反应 → `inset` 简写不支持，弹窗被排到视口外，已改四向定位；
  2. 播放/停止/上一首/下一首按键挤在一起、移位 → flex `gap` 不支持，已加 `nogap` 相邻 margin 兜底；
  3. 列表首曲歌名显示 `?????` → 该 MP3 的 GBK 标签被系统读成问号，已加 `Id3Tags` 兜底 + 乱码修复；
  4. 四个按键框已居中但图标贴左、整排看起来没居中 → Chrome 62 的 grid 单格 `place-items:center` 不生效，已全部改 flex 居中；
  5. 横屏后当前歌词不在中间行、甚至被顶出顶部看不见 → 歌词定位写死 40px 行高，横屏行高 32/34px 导致当前行随行号累计上漂，已改为按实测行高定位（手机版横屏同源问题一并修复）。
  真机日志 `adb logcat -s JingtingPad` 已确认：`chrome:62 / noFlexGap:true / hasPermission:true`，列表 23 首正常加载、播放与进度推进正常、控制键间距恢复。
- **省电限制**：部分国产 ROM 会清后台；如息屏后被停，请在系统「电池/应用启动管理」里把「静听2027 PAD」设为允许后台活动/不省电。
- **横屏建议**：PAD 版默认不锁定方向；横屏为最佳体验（双栏）。若想固定横屏，可把 `AndroidManifest.xml` 里 `android:screenOrientation="unspecified"` 改成 `"sensorLandscape"` 重新构建。
- **图标**：目前沿用「静听2027」启动图标（应用名带 PAD 区分）。
- **上传/联网**：App 不联网，仅本地 `127.0.0.1` 本地播放服务；权限只用于读本机音乐/歌词与后台播放。
