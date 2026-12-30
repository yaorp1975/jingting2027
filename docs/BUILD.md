# 构建指南

本文覆盖桌面端、Android 手机版、Android PAD 版、iOS 与 HarmonyOS 的构建流程，以及签名、CI 与发布检查清单。

## 1. 环境准备

| 目标 | 必需工具 | 说明 |
| --- | --- | --- |
| 桌面端（仅 Windows x64 打包） | Node.js 20+（开发用 22.23.4）、npm、Git Bash | `npm install` 安装 Electron 44.4.5 与 electron-builder 26.18.0 |
| Android 手机版 / PAD 版 | Android SDK：**build-tools 36.0.0**、**platform android-37.0**；JDK 17 或 21（须含 `javac`、`jar`、`keytool`）；Node.js；Git Bash | 不依赖 Gradle；SDK 路径取环境变量 `ANDROID_SDK`，未设置时默认 `%LOCALAPPDATA%/Android/Sdk` |
| iOS | macOS + Xcode 14+（工程 objectVersion 56）、Python 3、Node.js | Windows 只能改源码，无法产出 `.ipa` |
| HarmonyOS NEXT | DevEco Studio 5.0+（API 12）或 Command Line Tools（Linux/macOS，含 hvigor/ohpm/SDK）+ JDK 17 | 工程路径不能含中文 |
| 自动化测试 | Node.js、Electron（桌面依赖已含）；Android 测试另需模拟器或真机 + adb | 详见 [TESTING.md](TESTING.md) |

> **Git Bash 环境变量提示**：部分终端会注入 `ELECTRON_RUN_AS_NODE=1`，导致 Electron 无法作为桌面应用启动。启动 Electron 或调用 `electron.exe` 时请使用：
> `env -u ELECTRON_RUN_AS_NODE -u NODE_OPTIONS ./node_modules/electron/dist/electron.exe ...`

## 2. 桌面端（Windows 便携 EXE）

```bash
npm install                 # 安装依赖
npm start                   # 开发运行（Electron）
npm run dist                # 打包便携单文件 EXE
```

产物：`dist/静听2027.exe`（单文件便携版，electron-builder `portable` 目标，约 104 MB）。

打包配置位于 `package.json` 的 `build` 字段：

- `files`: `src/**/*`、`build/icon.ico`、`package.json`（asar 打包）
- `win.target`: `portable`，`arch: x64`
- 图标：`build/icon.ico`（由 `build/make-icon.ps1` 生成，仓库已包含）
- `appId`: `com.jingting.player2027`，`productName`: `静听2027`

## 3. Android 手机版 APK

无 Gradle 构建链：`aapt2` 编译/链接资源 → `jar ufM` 追加 `assets/www` → `javac` → `d8` → `zipalign` → `apksigner`（v1+v2+v3）。

```bash
bash android/build.sh
```

产物：`dist/android/静听2027.apk`（包名 `com.jingting.player`，应用名「静听2027」，minSdk 24 / targetSdk 36）。

脚本行为（`android/build.sh`）：

1. **同步前端**：把 `src/renderer/{index.html,style.css,android.css,lrc.js,android-bridge.js,app.js}` 复制到 `android/assets/www`（每次构建覆盖，不要手改该目录）。
2. **图标与密钥**：若 `res/mipmap-xxxhdpi/ic_launcher.png` 不存在则调用 `android/tools/make-icons.ps1`；若 `android/keystore/jingting.keystore` 不存在则用 `keytool` 自动生成（别名 `jingting`，PKCS12）。
3. **编译资源与代码**：`aapt2 compile/link`（注意：不使用 `aapt2 -A`，Windows 下会写反斜杠条目名，因此在链接后用 `jar ufM` 追加 `assets`）→ `javac --release 11` → `d8 --min-api 24`。
4. **签名**：`apksigner sign --v1-signing-enabled true --v2 ... --v3 ...`。

**签名口令**：默认 `jingting2027`，可用环境变量覆盖：

```bash
JINGTING_KS_PASS=你的口令 bash android/build.sh
```

> 仓库不提交 keystore。首次构建生成的密钥仅适合本地测试；正式分发请备份并固定使用同一 keystore（Android 覆盖安装要求签名一致）。

依赖检查：脚本会校验 `aapt2.exe / zipalign.exe / lib/d8.jar / lib/apksigner.jar / platforms/android-37.0/android.jar / JDK bin` 是否存在，缺失时直接报错退出。

## 4. Android PAD / 旧设备版 APK

```bash
bash android-pad/build.sh
```

产物：`dist/android-pad/静听2027-PAD.apk`（包名 `com.jingting.player.pad`，应用名「静听2027 PAD」，可与手机版并存）。

与手机版的差异：

1. 先执行 `node android-pad/sync-www.js`：同步 `src/renderer` 到 `android-pad/assets/www`，向 `index.html` 注入 `<html class="pad">` 与 `pad.css`，并把 `pad-bridge.js` 以 `android-bridge.js` 文件名写入。
2. 把共享 Java 源码（`AudioEngine / Bridge / Id3Tags / Library / MediaServer / PlaybackService`）复制到 `android-pad/build/src/`，用 `sed` 把包名替换为 `com.jingting.player.pad`；`MainActivity.java` 使用 `android-pad/java/...` 下 PAD 专用版本。
3. 若 `android/keystore/jingting.keystore` 不存在会自动生成（与手机版共用签名密钥文件，但包名不同，二者共存不冲突）。
4. 同样为 aapt2 → javac → d8 → zipalign → apksigner（v1+v2+v3）。

## 5. iOS（需 macOS）

```bash
node ios/sync-www.js          # 同步前端到 ios/Jingting2027/www（含 CSP 放宽 file:、桥脚本改名）
python3 ios/gen_xcodeproj.py  # 生成/刷新 Jingting2027.xcodeproj 与共享 scheme
python3 ios/gen_xcodeproj.py --check   # 校验工程引用与 UUID 一致性
```

- **Xcode**：打开 `ios/Jingting2027.xcodeproj`，在 Signing & Capabilities 选择个人 Team（自动签名），选设备运行；Bundle ID 为 `com.jingting.player2027`，冲突时改成自己的前缀。
- **命令行**：

```bash
bash ios/build-ipa.sh                 # 未签名 IPA → dist/ios/Jingting2027-unsigned.ipa
bash ios/build-ipa.sh sim             # 模拟器 .app
TEAM_ID=XXXXXXXXXX bash ios/build-ipa.sh signed   # 自动签名导出
```

- **GitHub Actions**：`.github/workflows/ios.yml` 在 `macos-15` 上自动同步前端、校验 `Info.plist` 与工程、`xcodebuild` 出未签名 IPA，上传 artifact `Jingting2027-ios-unsigned`（含 `Jingting2027-unsigned.ipa`）。触发方式：push/PR 修改 `ios/**` 或 `src/renderer/**`，或在 Actions 页面手动 Run workflow。

## 6. HarmonyOS NEXT

**方式 A：DevEco Studio 5.0+**

1. 将 `harmony/Jingting2027` 复制/打开到纯英文路径（hvigor 拒绝中文路径）。
2. 等待 Sync（自动 `ohpm install`）。
3. File → Project Structure → Signing Configs，勾选自动签名（登录华为账号）→ 连真机/模拟器运行，或 Build Hap(s)。
4. 也可以先同步前端：`node harmony/sync-www.js`（把 `src/renderer` 同步到 `entry/src/main/resources/rawfile/www`，并写入 `harmony-bridge.js` 为 `android-bridge.js`、CSP 放行 `resource:`）。

**方式 B：Command Line Tools（Linux/macOS）**

```bash
export HARMONY_CLI_DIR=/path/to/command-line-tools   # 内含 sdk / hvigorw / ohpm / hdc
bash harmony/build-hap.sh                            # 默认 release，可传 debug
# 产物：dist/harmony/Jingting2027-unsigned-release.hap
```

等价的构建命令在 `harmony/Jingting2027` 目录下：

```bash
ohpm install --all
hvigorw assembleHap --mode module -p product=default -p module=entry@default -p buildMode=release --no-daemon
```

**方式 C：GitHub Actions**：`.github/workflows/harmony.yml` 包含 `validate`（重新 sync、`node test/harmony_static_check.js`、检查无 diff）与 `build-hap`（需在仓库 Settings → Secrets and variables → Actions → Variables 配置 `HARMONY_CLI_URL` 指向官方 Linux 版 Command Line Tools 压缩包）。未配置时 `validate` 仍会运行，`build-hap` 明确报错跳过。

> 未签名 HAP 只能安装到模拟器；真机需要 AGC 调试/发布证书与 Profile。

## 7. 修改共享前端后的同步清单

`src/renderer` 是所有端共用的源文件。任何改动后请按以下顺序同步并重打包：

```bash
node android-pad/sync-www.js      # → android-pad/assets/www（pad 版 index 注入 + pad.css + pad-bridge.js）
node ios/sync-www.js              # → ios/Jingting2027/www
node harmony/sync-www.js          # → harmony/.../rawfile/www
# 手机版 android/assets/www 由 android/build.sh 第 1 步自动复制
bash android/build.sh && bash android-pad/build.sh
npm run dist                      # 桌面 EXE
```

不同步会导致 `test/android_pad_static.js`、`test/ios_static_check.js`、`test/harmony_static_check.js`、`test/mobile_landscape_layout.js` 中的「www 与源码一致」断言失败。

## 8. 常见构建问题

| 现象 | 原因与处理 |
| --- | --- |
| Electron 启动即退 / 渲染进程崩溃 | 环境变量 `ELECTRON_RUN_AS_NODE=1`；使用 `env -u ELECTRON_RUN_AS_NODE -u NODE_OPTIONS` 启动 |
| `缺少构建组件: ...aapt2.exe` | 未安装 Android build-tools 36.0.0 或 `ANDROID_SDK` 路径不对；检查 `$ANDROID_SDK/build-tools/36.0.0`、`platforms/android-37.0` |
| `缺少构建组件: .../javac.exe` | 未设置 `JAVA_HOME` 或 JDK 版本过低（需 17/21，含 `bin/javac`） |
| adb / shell 路径被改写 | Git Bash 下先 `export MSYS_NO_PATHCONV=1` |
| 安卓 WebView 加载白屏（`ERR_CLEARTEXT_NOT_PERMITTED`） | 清单未声明 `usesCleartextTraffic="true"`（本仓库已声明，自建壳时注意） |
| PAD 版首次构建报缺 keystore | 新版脚本已自动生成；旧脚本请先跑一次 `bash android/build.sh` |
| hvigor 报路径非法 | 工程位于含中文/特殊字符的路径；移至纯英文路径 |
| GitHub Actions `build-hap` 报未配置变量 | 在仓库 Variables 增加 `HARMONY_CLI_URL` |
| npm 安装 Electron 二进制失败 | 可配置镜像后重试，或使用本机缓存 `%LOCALAPPDATA%\electron-builder\Cache\electron\electron-v44.4.5-win32-x64.zip` |

## 9. 发布检查清单

- [ ] 改动的共享前端已同步到 `android/assets/www`、`android-pad/assets/www`、`ios/.../www`、`harmony/.../www`
- [ ] 运行 [TESTING.md](TESTING.md) 中受影响端的测试并全部通过
- [ ] 重新打包桌面 EXE、手机版 APK、PAD 版 APK
- [ ] 核对 APK 内资源为新版（如 `unzip -p dist/android/静听2027.apk assets/www/app.js | md5sum` 与源码一致）
- [ ] 更新 `docs/CHANGELOG.md` 与各 README 中变化的测试项数/产物大小
- [ ] 打 tag（如 `v1.0.0`）并上传 Release 资产（EXE、APK；不要在仓库里提交二进制）
- [ ] 签名密钥不入库；`git status` 确认未包含 `node_modules/`、`dist/`、`test/shots/`、`android/keystore/`
