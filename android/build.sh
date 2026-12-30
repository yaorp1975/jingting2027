#!/usr/bin/env bash
# 静听2027 Android APK 构建脚本（不依赖 Gradle：aapt2 + javac + d8 + zipalign + apksigner）
# 用法：bash android/build.sh
set -euo pipefail

ROOT="$(cd "$(dirname "$0")" && pwd)"                 # .../android
PROJ="$(cd "$ROOT/.." && pwd)"                        # .../jingting2027
RENDERER="$PROJ/src/renderer"
SDK="${ANDROID_SDK:-$LOCALAPPDATA/Android/Sdk}"
BT="$SDK/build-tools/36.0.0"
PLATFORM_JAR="$SDK/platforms/android-37.0/android.jar"
JAVA_HOME_DIR="${JAVA_HOME:-}"
JAVA_BIN="$JAVA_HOME_DIR/bin"
JDK_JAR="$JAVA_BIN/jar.exe"
KEYSTORE="$ROOT/keystore/jingting.keystore"
KS_PASS="${JINGTING_KS_PASS:-jingting2027}"   # 可用环境变量覆盖；keystore 不入库，缺失时自动生成
OUT_DIR="$PROJ/dist/android"
OUT_APK="$OUT_DIR/静听2027.apk"
BUILD="$ROOT/build"

for f in "$BT/aapt2.exe" "$BT/zipalign.exe" "$BT/lib/d8.jar" "$BT/lib/apksigner.jar" "$PLATFORM_JAR" "$JAVA_BIN/javac.exe" "$JDK_JAR"; do
  if [ ! -f "$f" ]; then echo "缺少构建组件: $f" >&2; exit 1; fi
done

echo "==> 1/7 同步前端资源到 assets/www"
rm -rf "$ROOT/assets/www"
mkdir -p "$ROOT/assets/www"
for f in index.html style.css android.css lrc.js android-bridge.js app.js; do
  cp "$RENDERER/$f" "$ROOT/assets/www/$f"
done

echo "==> 2/7 准备图标与签名密钥"
if [ ! -f "$ROOT/res/mipmap-xxxhdpi/ic_launcher.png" ]; then
  powershell.exe -NoProfile -ExecutionPolicy Bypass -File "$ROOT/tools/make-icons.ps1"
fi
if [ ! -f "$KEYSTORE" ]; then
  mkdir -p "$(dirname "$KEYSTORE")"
  "$JAVA_BIN/keytool.exe" -genkeypair -keystore "$KEYSTORE" -alias jingting \
    -keyalg RSA -keysize 2048 -validity 10000 -storetype PKCS12 \
    -storepass "$KS_PASS" -keypass "$KS_PASS" \
    -dname "CN=Jingting2027, OU=Jingting, O=Jingting, C=CN" >/dev/null 2>&1
  echo "    已生成 keystore: $KEYSTORE"
fi

echo "==> 3/7 aapt2 编译资源"
rm -rf "$BUILD/classes" "$BUILD/dex" "$BUILD/gen" "$BUILD/res.zip" "$BUILD/base.apk" "$BUILD/classes.jar" "$BUILD/unsigned.apk" "$BUILD/aligned.apk"
mkdir -p "$BUILD/gen" "$BUILD/classes" "$BUILD/dex"
"$BT/aapt2.exe" compile --dir "$ROOT/res" -o "$BUILD/res.zip"

echo "==> 4/7 aapt2 链接资源 + 打包 assets"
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
# 注意：不用 aapt2 的 -A 打包 assets —— 本机 build-tools 36.0.0 的 aapt2 在 Windows 上
# 会把 assets 条目名写成 "assets/www\xxx"（反斜杠），设备端 AssetManager 按 "/" 查不到。
# 改用 JDK jar 追加，条目名是标准的 "assets/www/xxx"。
"$JDK_JAR" ufM "$BUILD/base.apk" -C "$ROOT" assets

echo "==> 5/7 javac 编译 Java 源码"
"$JAVA_BIN/javac.exe" -encoding UTF-8 --release 11 -nowarn \
  -cp "$PLATFORM_JAR" \
  -d "$BUILD/classes" \
  "$BUILD/gen/com/jingting/player/R.java" \
  "$ROOT/java/com/jingting/player/"*.java
"$JDK_JAR" cf "$BUILD/classes.jar" -C "$BUILD/classes" .

echo "==> 6/7 d8 转 dex 并装入 APK + zipalign"
"$JAVA_BIN/java.exe" -Xmx1g -cp "$BT/lib/d8.jar" com.android.tools.r8.D8 \
  --release --min-api 24 --lib "$PLATFORM_JAR" \
  --output "$BUILD/dex" "$BUILD/classes.jar"
cp "$BUILD/base.apk" "$BUILD/unsigned.apk"
"$JDK_JAR" ufM "$BUILD/unsigned.apk" -C "$BUILD/dex" classes.dex
"$BT/zipalign.exe" -f -p 4 "$BUILD/unsigned.apk" "$BUILD/aligned.apk"

echo "==> 7/7 apksigner 签名"
mkdir -p "$OUT_DIR"
"$JAVA_BIN/java.exe" -jar "$BT/lib/apksigner.jar" sign \
  --ks "$KEYSTORE" --ks-key-alias jingting \
  --ks-pass "pass:$KS_PASS" --key-pass "pass:$KS_PASS" \
  --v1-signing-enabled true --v2-signing-enabled true --v3-signing-enabled true \
  --out "$OUT_APK" "$BUILD/aligned.apk"
"$JAVA_BIN/java.exe" -jar "$BT/lib/apksigner.jar" verify --verbose "$OUT_APK" | sed -n '1,8p'

ls -la "$OUT_APK"
echo "BUILD OK: $OUT_APK"
