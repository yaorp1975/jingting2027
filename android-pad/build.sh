#!/usr/bin/env bash
# 静听2027 PAD（平板 / 旧设备）APK 构建脚本
# 不依赖 Gradle：aapt2 + javac + d8 + zipalign + apksigner（与手机版同一套无 Gradle 构建链）
# 用法：bash android-pad/build.sh
#
# 与手机版的差异：
#   - 包名 com.jingting.player.pad，应用名「静听2027 PAD」，可与手机版同时安装
#   - 前端额外打包 pad.css + pad-bridge.js（pad-bridge.js 以 android-bridge.js 文件名落盘）
#   - 复用 android/java 下 5 个核心类（构建时把包名替换为 .pad），仅 MainActivity 为 PAD 专用（渲染进程回收自愈）
set -euo pipefail

ROOT="$(cd "$(dirname "$0")" && pwd)"                 # .../android-pad
PROJ="$(cd "$ROOT/.." && pwd)"                        # .../jingting2027
SHARED_JAVA="$PROJ/android/java/com/jingting/player"
SDK="${ANDROID_SDK:-$LOCALAPPDATA/Android/Sdk}"
BT="$SDK/build-tools/36.0.0"
PLATFORM_JAR="$SDK/platforms/android-37.0/android.jar"
JAVA_HOME_DIR="${JAVA_HOME:-}"
JAVA_BIN="$JAVA_HOME_DIR/bin"
JDK_JAR="$JAVA_BIN/jar.exe"
KEYSTORE="$PROJ/android/keystore/jingting.keystore"
KS_PASS="${JINGTING_KS_PASS:-jingting2027}"   # 可用环境变量覆盖；keystore 不入库
OUT_DIR="$PROJ/dist/android-pad"
OUT_APK="$OUT_DIR/静听2027-PAD.apk"
BUILD="$ROOT/build"

for f in "$BT/aapt2.exe" "$BT/zipalign.exe" "$BT/lib/d8.jar" "$BT/lib/apksigner.jar" "$PLATFORM_JAR" "$JAVA_BIN/javac.exe" "$JDK_JAR"; do
  if [ ! -f "$f" ]; then echo "缺少构建组件: $f" >&2; exit 1; fi
done

# 签名密钥与手机版共用；仓库不提交 keystore，首次构建时自动生成（可用 JINGTING_KS_PASS 指定口令）
if [ ! -f "$KEYSTORE" ]; then
  mkdir -p "$(dirname "$KEYSTORE")"
  "$JAVA_BIN/keytool.exe" -genkeypair -keystore "$KEYSTORE" -alias jingting \
    -keyalg RSA -keysize 2048 -validity 10000 -storetype PKCS12 \
    -storepass "$KS_PASS" -keypass "$KS_PASS" \
    -dname "CN=Jingting2027, OU=Jingting, O=Jingting, C=CN" >/dev/null 2>&1
  echo "    已生成 keystore: $KEYSTORE"
fi

echo "==> 1/8 同步前端资源到 assets/www（含 pad.css / pad-bridge.js）"
node "$ROOT/sync-www.js"

echo "==> 2/8 生成共享 Java 源码的 PAD 包名副本"
rm -rf "$BUILD"
mkdir -p "$BUILD/gen" "$BUILD/classes" "$BUILD/dex" "$BUILD/src/com/jingting/player/pad"
for f in AudioEngine Bridge Id3Tags Library MediaServer PlaybackService; do
  src="$SHARED_JAVA/$f.java"
  if [ ! -f "$src" ]; then echo "缺少共享源码: $src" >&2; exit 1; fi
  sed 's/com\.jingting\.player/com.jingting.player.pad/g' "$src" > "$BUILD/src/com/jingting/player/pad/$f.java"
done
# PAD 专用 MainActivity
cp "$ROOT/java/com/jingting/player/pad/MainActivity.java" "$BUILD/src/com/jingting/player/pad/MainActivity.java"
grep -n "^package " "$BUILD/src/com/jingting/player/pad/"*.java | sed 's/^/    /'

echo "==> 3/8 准备图标与签名密钥"
if [ ! -f "$ROOT/res/mipmap-xxxhdpi/ic_launcher.png" ]; then
  echo "缺少图标资源: $ROOT/res/mipmap-xxxhdpi/ic_launcher.png" >&2; exit 1
fi
if [ ! -f "$KEYSTORE" ]; then
  echo "缺少签名密钥（可先运行 bash android/build.sh 生成）: $KEYSTORE" >&2; exit 1
fi

echo "==> 4/8 aapt2 编译资源"
"$BT/aapt2.exe" compile --dir "$ROOT/res" -o "$BUILD/res.zip"

echo "==> 5/8 aapt2 链接资源 + 打包 assets"
"$BT/aapt2.exe" link \
  -o "$BUILD/base.apk" \
  -I "$PLATFORM_JAR" \
  --manifest "$ROOT/AndroidManifest.xml" \
  --java "$BUILD/gen" \
  --min-sdk-version 24 \
  --target-sdk-version 36 \
  --version-code 1 \
  --version-name 1.0.0 \
  --auto-add-overlay \
  "$BUILD/res.zip"
# 不用 aapt2 -A：aapt2 36 在 Windows 上会写反斜杠条目名；改用 JDK jar 追加标准条目名
"$JDK_JAR" ufM "$BUILD/base.apk" -C "$ROOT" assets

echo "==> 6/8 javac 编译 Java 源码"
"$JAVA_BIN/javac.exe" -encoding UTF-8 --release 11 -nowarn \
  -cp "$PLATFORM_JAR" \
  -d "$BUILD/classes" \
  "$BUILD/gen/com/jingting/player/pad/R.java" \
  "$BUILD/src/com/jingting/player/pad/"*.java
"$JDK_JAR" cf "$BUILD/classes.jar" -C "$BUILD/classes" .

echo "==> 7/8 d8 转 dex 并装入 APK + zipalign"
"$JAVA_BIN/java.exe" -Xmx1g -cp "$BT/lib/d8.jar" com.android.tools.r8.D8 \
  --release --min-api 24 --lib "$PLATFORM_JAR" \
  --output "$BUILD/dex" "$BUILD/classes.jar"
cp "$BUILD/base.apk" "$BUILD/unsigned.apk"
"$JDK_JAR" ufM "$BUILD/unsigned.apk" -C "$BUILD/dex" classes.dex
"$BT/zipalign.exe" -f -p 4 "$BUILD/unsigned.apk" "$BUILD/aligned.apk"

echo "==> 8/8 apksigner 签名"
mkdir -p "$OUT_DIR"
"$JAVA_BIN/java.exe" -jar "$BT/lib/apksigner.jar" sign \
  --ks "$KEYSTORE" --ks-key-alias jingting \
  --ks-pass "pass:$KS_PASS" --key-pass "pass:$KS_PASS" \
  --v1-signing-enabled true --v2-signing-enabled true --v3-signing-enabled true \
  --out "$OUT_APK" "$BUILD/aligned.apk"
"$JAVA_BIN/java.exe" -jar "$BT/lib/apksigner.jar" verify --verbose "$OUT_APK" | sed -n '1,8p'

ls -la "$OUT_APK"
echo "BUILD OK: $OUT_APK"
