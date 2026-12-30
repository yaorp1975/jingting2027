#!/usr/bin/env bash
# 静听2027 iOS 构建脚本（需要 macOS + Xcode 15 及以上命令行工具）
#
# 用法：
#   bash ios/build-ipa.sh              # 构建未签名 IPA → dist/ios/Jingting2027-unsigned.ipa
#   bash ios/build-ipa.sh signed       # 用 TEAM_ID 自动签名并导出 IPA → dist/ios/Jingting2027-signed.ipa
#   bash ios/build-ipa.sh sim          # 构建模拟器版本（无需签名，可在模拟器里直接跑）
#
# 说明：
#   - 未签名 IPA 不能直接装到真机，需要用自己的 Apple ID 重签（AltStore / 爱思助手 / Sideloadly 等），
#     或者直接双击 ios/Jingting2027.xcodeproj 用 Xcode 选个人团队运行到手机。
#   - signed 模式需要：export TEAM_ID=你的10位团队ID，并在 Xcode 里登录过对应 Apple ID。
#     免费个人团队签名 7 天有效，且设备需先在 Xcode 里信任。
set -euo pipefail
cd "$(dirname "$0")/.."

MODE="${1:-unsigned}"
PROJ="ios/Jingting2027.xcodeproj"
SCHEME="Jingting2027"
OUT_DIR="dist/ios"
DERIVED="build/ios/DerivedData"

echo "[1/4] 同步前端 www 并生成 Xcode 工程"
node ios/sync-www.js
python3 ios/gen_xcodeproj.py

if ! command -v xcodebuild >/dev/null 2>&1; then
  echo "ERROR: 未找到 xcodebuild。iOS 构建必须在 macOS + Xcode 环境下进行。" >&2
  exit 1
fi
xcodebuild -version

rm -rf "$DERIVED" "$OUT_DIR"

if [ "$MODE" = "sim" ]; then
  echo "[2/4] 构建模拟器版本（x86_64/arm64 由本机决定）"
  xcodebuild -project "$PROJ" -scheme "$SCHEME" -configuration Debug \
    -sdk iphonesimulator -derivedDataPath "$DERIVED" \
    CODE_SIGNING_ALLOWED=NO build | tail -n 30
  APP="$DERIVED/Build/Products/Debug-iphonesimulator/$SCHEME.app"
  test -d "$APP"
  echo "OK: $APP"
  echo "可用 xcrun simctl boot 'iPhone 15' && xcrun simctl install booted \"$APP\" && xcrun simctl launch booted $(defaults read "$PWD/$APP/Info" CFBundleIdentifier 2>/dev/null || echo com.jingting.player2027)"
  exit 0
fi

if [ "$MODE" = "signed" ]; then
  if [ -z "${TEAM_ID:-}" ]; then
    echo "ERROR: signed 模式需要设置环境变量 TEAM_ID（Apple 开发者团队 ID）。" >&2
    exit 1
  fi
  echo "[2/4] Archive（自动签名，TEAM_ID=$TEAM_ID）"
  ARCHIVE="build/ios/Jingting2027.xcarchive"
  rm -rf "$ARCHIVE"
  xcodebuild -project "$PROJ" -scheme "$SCHEME" -configuration Release -sdk iphoneos \
    -archivePath "$ARCHIVE" -allowProvisioningUpdates \
    DEVELOPMENT_TEAM="$TEAM_ID" CODE_SIGN_STYLE=Automatic archive | tail -n 30

  echo "[3/4] 导出 IPA"
  mkdir -p "$OUT_DIR"
  cat > build/ios/ExportOptions.plist <<PLIST
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>method</key><string>development</string>
  <key>teamID</key><string>$TEAM_ID</string>
  <key>compileBitcode</key><false/>
  <key>signingStyle</key><string>automatic</string>
  <key>stripSwiftSymbols</key><true/>
</dict>
</plist>
PLIST
  xcodebuild -exportArchive -archivePath "$ARCHIVE" -exportOptionsPlist build/ios/ExportOptions.plist \
    -exportPath "$OUT_DIR" -allowProvisioningUpdates | tail -n 20
  mv "$OUT_DIR/$SCHEME.ipa" "$OUT_DIR/Jingting2027-signed.ipa" 2>/dev/null || true
  echo "[4/4] 完成：$OUT_DIR/Jingting2027-signed.ipa"
  ls -lh "$OUT_DIR"
  exit 0
fi

echo "[2/4] 构建未签名真机版本（Release / iphoneos）"
mkdir -p build/ios
xcodebuild -project "$PROJ" -scheme "$SCHEME" -configuration Release -sdk iphoneos \
  -derivedDataPath "$DERIVED" \
  CODE_SIGNING_ALLOWED=NO CODE_SIGNING_REQUIRED=NO CODE_SIGN_IDENTITY="" \
  build | tee build/ios-build.log | tail -n 30

APP="$DERIVED/Build/Products/Release-iphoneos/$SCHEME.app"
test -d "$APP"

echo "[3/4] 打包 Payload → IPA"
mkdir -p "$OUT_DIR/Payload"
cp -R "$APP" "$OUT_DIR/Payload/Jingting2027.app"
(cd "$OUT_DIR" && zip -qry Jingting2027-unsigned.ipa Payload)
rm -rf "$OUT_DIR/Payload"

echo "[4/4] 完成："
ls -lh "$OUT_DIR/Jingting2027-unsigned.ipa"
echo "提示：未签名 IPA 需用 AltStore / 爱思助手 / Sideloadly 等以你的 Apple ID 重签后再安装；"
echo "      或在 macOS 上打开 $PROJ，选择模拟器/真机直接运行。"
