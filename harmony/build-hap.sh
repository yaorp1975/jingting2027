#!/usr/bin/env bash
# 静听2027 鸿蒙（HarmonyOS NEXT）构建脚本
#
# 前置条件（三选一）：
#   A. DevEco Studio（最简单）：直接用 DevEco Studio 打开 harmony/Jingting2027，
#      登录华为账号 → File > Project Structure > Signing Configs 勾选自动签名，
#      连上真机/模拟器后点 Run 或 Build > Build Hap(s)/APP(s)。
#   B. 官方 Command Line Tools（Linux / macOS，本脚本）：
#      1) 从华为开发者联盟下载 Command Line Tools（已内含 HarmonyOS SDK）并解压，
#         例如解压后得到 /opt/command-line-tools/{bin,sdk,hvigor,...}
#      2) 安装 JDK 17（26.0.0 以下工具链）或 JDK 21（26.0.0 及以上），设置 JAVA_HOME
#      3) export HARMONY_CLI_DIR=/opt/command-line-tools   # 或用 --cli 参数传入
#      4) bash harmony/build-hap.sh            # 默认 release 未签名 HAP → dist/harmony/
#         bash harmony/build-hap.sh debug      # debug 未签名 HAP
#   C. GitHub Actions：见 .github/workflows/harmony.yml（需配置仓库变量 HARMONY_CLI_URL）
#
# 说明：
#   - 本仓库在 Windows 上开发，本机没有 DevEco / hvigor / ohpm，因此仓库里不带现成 .hap；
#     本脚本用于在装有命令行工具的机器上出未签名包（entry-default-unsigned.hap）。
#   - 未签名 HAP 不能直接装到真机，需用 DevEco 自动签名，或用自己的证书 + Profile 签名：
#       java -jar $SDK/toolchains/lib/hap-sign-tool.jar sign-app \
#         -keyAlias <别名> -signAlg SHA256withECDSA -mode localSign \
#         -appCertFile <证书.cer> -profileFile <Profile.p7b> \
#         -inFile <xxx-unsigned.hap> -keystoreFile <密钥.p12> \
#         -keyPwd <口令> -keystorePwd <口令> -outFile <xxx-signed.hap>
#   - 模拟器可安装未签名 HAP：hdc install -r xxx-unsigned.hap
set -euo pipefail
cd "$(dirname "$0")/.."

MODE="release"
CLI_DIR="${HARMONY_CLI_DIR:-${COMMANDLINE_TOOL_DIR:-}}"
while [ $# -gt 0 ]; do
  case "$1" in
    debug|release) MODE="$1" ;;
    --cli) shift; CLI_DIR="${1:-}" ;;
    --cli=*) CLI_DIR="${1#--cli=}" ;;
    -h|--help) sed -n '2,28p' "$0"; exit 0 ;;
    *) echo "未知参数: $1（可用：debug | release | --cli <dir>）" >&2; exit 2 ;;
  esac
  shift
done

PROJ="harmony/Jingting2027"
OUT_DIR="dist/harmony"

echo "[1/5] 同步共享前端到 rawfile/www"
node harmony/sync-www.js

echo "[2/5] 静态校验（工程配置 / ArkTS 源码 / 桥 RPC 对齐 / www 同步）"
node test/harmony_static_check.js | tail -n 3

# 定位 command-line-tools 目录（可传入解压后的 command-line-tools 本身，或它的上级目录）
if [ -z "$CLI_DIR" ]; then
  for c in "$HOME/command-line-tools" "/opt/command-line-tools" "/opt/harmony/command-line-tools"; do
    [ -x "$c/bin/hvigorw" ] && CLI_DIR="$c" && break
  done
fi
if [ -n "$CLI_DIR" ] && [ ! -x "$CLI_DIR/bin/hvigorw" ] && [ -x "$CLI_DIR/command-line-tools/bin/hvigorw" ]; then
  CLI_DIR="$CLI_DIR/command-line-tools"
fi

if [ -z "$CLI_DIR" ] || [ ! -d "$CLI_DIR/bin" ]; then
  echo "ERROR: 未找到 HarmonyOS Command Line Tools（需要包含 bin/hvigorw 与 sdk/）。" >&2
  echo "       请安装后执行：export HARMONY_CLI_DIR=/path/to/command-line-tools" >&2
  echo "       或直接用 DevEco Studio 打开 $PROJ 构建（见 harmony/README.md）。" >&2
  exit 1
fi

export PATH="$CLI_DIR/bin:$PATH"
export DEVECO_SDK_HOME="${DEVECO_SDK_HOME:-$CLI_DIR/sdk}"
export HDC_HOME="${HDC_HOME:-$DEVECO_SDK_HOME/default/openharmony/toolchains}"
if [ -z "${JAVA_HOME:-}" ] && command -v java >/dev/null 2>&1; then
  JAVA_HOME="$(dirname "$(dirname "$(readlink -f "$(command -v java)" 2>/dev/null || command -v java)")")"
  export JAVA_HOME
fi
echo "CLI_DIR=$CLI_DIR  DEVECO_SDK_HOME=$DEVECO_SDK_HOME  MODE=$MODE"
hvigorw -v || true

# ohpm 仓库（oh-package.json5 目前无三方依赖，配好镜像防止 hvigor 依赖拉取失败）
export OHPM_HOME="${OHPM_HOME:-$CLI_DIR/ohpm}"
if command -v ohpm >/dev/null 2>&1; then
  ohpm config set registry https://ohpm.openharmony.cn/ohpm/ >/dev/null 2>&1 || true
fi

echo "[3/5] 安装 ohpm 依赖"
( cd "$PROJ" && ohpm install --all )

echo "[4/5] hvigorw assembleHap（mode=module, product=default, buildMode=$MODE）"
( cd "$PROJ" && hvigorw assembleHap --mode module -p product=default -p module=entry@default -p buildMode="$MODE" --no-daemon )

echo "[5/5] 收集产物 → $OUT_DIR"
HAP="$(find "$PROJ/entry/build" -name "*-unsigned.hap" -o -name "*.hap" 2>/dev/null | head -n 1)"
if [ -z "$HAP" ]; then
  echo "ERROR: 未找到生成的 .hap（检查上方 hvigorw 日志）" >&2
  exit 1
fi
mkdir -p "$OUT_DIR"
cp "$HAP" "$OUT_DIR/Jingting2027-unsigned-$MODE.hap"
ls -lh "$OUT_DIR/Jingting2027-unsigned-$MODE.hap"
echo "OK: $OUT_DIR/Jingting2027-unsigned-$MODE.hap（未签名，真机安装需先签名；见 README）"
