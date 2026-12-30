# 静听2027 · Android 手机版

与桌面端、iOS、鸿蒙共用 `src/renderer` 前端，Android 侧是原生 Java 壳（WebView + MediaPlayer + 前台服务），
包名 **`com.jingting.player`**，应用名 **「静听2027」**，minSdk 24（Android 7.0+）/ targetSdk 36，v1+v2+v3 签名。

- 安装包：`dist/android/静听2027.apk`（约 137 KB）
- 支持格式：MP3 / WAV / FLAC / OGG / M4A / AAC + 同名 `.lrc`（UTF-8 / UTF-16 / GBK 自动识别）
- 竖屏单栏；**横屏（宽 ≥580px）自动两栏**：左「正在播放 + 歌词 + 进度 + 控制」，右「播放列表」通栏常驻（与 PAD 版一致）

> 平板 / 老旧设备请使用 PAD 版（`android-pad/`，包名 `com.jingting.player.pad`，可与本版同时安装），详见 [android-pad/README.md](../android-pad/README.md)。

## 功能

- 文件夹浏览面板：点「打开」→ 首次按引导授予「所有文件访问权限」→ 选择音乐文件夹 → 扫描播放。
- 息屏 / 切后台继续播放：`PlaybackService`（`mediaPlayback` 前台服务）+ `PARTIAL_WAKE_LOCK` + `MediaSession` 通知栏（上一首 / 暂停或播放 / 下一首），息屏后整首播完由原生引擎自动切下一首。
- 原生音频引擎 `AudioEngine`（`MediaPlayer`）：`AudioAttributes` USAGE_MEDIA/MUSIC，AudioFocus 失焦暂停/短暂失焦可恢复/DUCK 压低，耳机拔出自动暂停；彻底退出 WebView `<audio>` 与 WebAudio 管线，消除息屏/亮屏/操作界面时的电流声与杂音。
- 进度条实时更新（原生 `pos/tick` → 适配器补发 `timeupdate`）、歌词卡拉 OK 高亮与当前行居中、列表重启恢复、播放模式/音量/频谱偏好持久化。
- 选择面板为网页内实现（`getInfo / listDir` 驱动），不依赖系统 SAF 页面，兼容权限接口异常的设备。

## 与 PAD 版的区别

| 维度 | 手机版（本目录） | PAD 版（`android-pad/`） |
| --- | --- | --- |
| 包名 / 应用名 | `com.jingting.player` / 静听2027 | `com.jingting.player.pad` / 静听2027 PAD |
| 横屏布局 | 同样双栏（规则在共享 `android.css` 的 `html.android:not(.pad)`） | 双栏（`pad.css` 的 `html.pad`）：左播放+歌词，右通栏列表 |
| 竖屏布局 | 紧凑单栏 | 单栏加大（列表抬高、控件/行高加大） |
| 触控尺寸 | 40~56px | 播放键 68px、列表行高 48px、进度条触控高 34px、删除键常显 |
| 文件夹选择 | 底部抽屉 | 居中大弹窗（≤640px） |
| 列表列 | 歌名 / 时长（横屏追加歌手列） | 歌名 + 歌手 + 格式 + 时长 |
| 低端设备模式 | — | `html.lowend`：关闭光盘旋转、均衡器动画与重阴影，DPR 封顶 1.25，默认关闭频谱 |
| 渲染进程回收自愈 | — | `MainActivity.onRenderProcessGone` 自动重建页面 |
| 共享原生类 | `AudioEngine / Bridge / Id3Tags / Library / MediaServer / PlaybackService` | 构建时复用以上 6 个类并替换包名，仅 `MainActivity` 独立 |

## 目录结构

```text
android/
├── AndroidManifest.xml                  # 包名 com.jingting.player、权限、前台服务声明
├── java/com/jingting/player/
│   ├── MainActivity.java                # 全屏 WebView、权限引导、窗口 Insets（try/catch 容错）
│   ├── MediaServer.java                 # 127.0.0.1 本地服务（端口 47821-47830，静态资源 + /media Range 流）
│   ├── Bridge.java                      # @JavascriptInterface AndroidApp（逐方法 catch Throwable）
│   ├── Library.java                     # 目录扫描、标签/时长（MediaMetadataRetriever + Id3Tags 兜底）
│   ├── Id3Tags.java                     # 纯 Java ID3 解析器（GBK / UTF-16 / UTF-8 / 乱码修复）
│   ├── AudioEngine.java                 # MediaPlayer + AudioFocus + 耳机拔出 + WakeMode
│   └── PlaybackService.java             # 前台服务 + MediaSession + 通知栏 + WakeLock + 引擎指令队列
├── res/                                 # 图标、主题、颜色、通知小图标（strings.xml: 静听2027）
├── assets/www/                          # 由 android/build.sh 从 src/renderer 同步（勿手改）
├── tools/make-icons.ps1                 # 生成各密度启动图标
├── build.sh                             # 无 Gradle 构建脚本
└── README.md
```

## 构建

依赖：Android SDK build-tools 36.0.0、platform android-37.0、JDK 17/21、Node.js（无需 Gradle）。

```bash
bash android/build.sh
# → dist/android/静听2027.apk
```

流程：同步 `src/renderer` 到 `assets/www` → 准备图标/密钥（缺失时自动生成 keystore）→ `aapt2 compile/link` → `jar ufM` 追加 assets → `javac` → `d8` → `zipalign` → `apksigner`（v1+v2+v3）。
签名口令默认 `jingting2027`，可用 `JINGTING_KS_PASS` 覆盖；keystore 不入库。详见 [docs/BUILD.md](../docs/BUILD.md)。

## 安装与首次使用

```bash
adb install -r dist/android/静听2027.apk
adb shell am start -n com.jingting.player/.MainActivity
```

1. 首次打开点「打开」→ 按引导开启「所有文件访问权限」（Android 11+）→ 返回自动刷新。
2. 在目录面板进入音乐文件夹 → 点「扫描此文件夹」。
3. 播放时按提示允许通知权限（Android 13+），通知栏 / 锁屏可控制播放；息屏后由前台服务继续播放并自动切歌。
4. 如部分国产 ROM 清后台导致息屏停止，请在系统「电池 / 应用启动管理」中允许「静听2027」后台活动。

## 测试

```bash
# Electron 模拟手机横屏两栏（三端共用 android.css，同时覆盖 iOS / 鸿蒙类组合与 www 同步校验）→ 128/128
env -u ELECTRON_RUN_AS_NODE -u NODE_OPTIONS ./node_modules/electron/dist/electron.exe test/mobile_landscape_layout.js

# 模拟器真实 WebView（需先按 docs/TESTING.md 启动模拟器、安装 APK、授权、推测试媒体、转发 9335 端口）
node test/android_e2e.js          # → 81/81（含横屏两栏与歌词居中）
node test/android_audio.js        # → 59/59（原生音频焦点 / 亮灭屏）
node test/android_screenoff.js    # → 36/36（息屏续播 / 通知栏 / MediaSession）
```

测试前置条件、adb 命令与日志位置见 [docs/TESTING.md](../docs/TESTING.md)。

## 兼容性与限制

- **格式解码**由系统 `MediaPlayer` 负责；部分设备对 OGG / 高码率 FLAC 支持有限，遇坏文件会提示并自动跳下一首。
- **旧 WebView**：共享样式与桥已针对 Chrome 5x~8x 做回退（详见 [docs/ARCHITECTURE.md](../docs/ARCHITECTURE.md) 第 5.2 节）；多数设备无需升级 WebView。仍异常时检查系统「Android System WebView」是否启用。
- **频谱**：原生音频引擎下无 WebAudio 分析器，频谱画布为静态基线。
- **安全**：App 不联网；`usesCleartextTraffic` 仅用于 `127.0.0.1` 本地回环服务；权限只用于本机音乐读取与后台播放。
