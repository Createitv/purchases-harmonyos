#!/usr/bin/env bash
set -euo pipefail
SOURCE_ROOT="$(cd "$(dirname "$0")/.." && pwd)"
# Build HAR first and then install that packaged artifact as a consumer would.
bash "$SOURCE_ROOT/scripts/build-har.sh"
BUILD_ROOT="${HARMONY_BUILD_ROOT:-/tmp/purchases-harmonyos-build}"
DEVECO_ROOT="${DEVECO_ROOT:-/Applications/DevEco-Studio.app/Contents}"
export DEVECO_SDK_HOME="${DEVECO_SDK_HOME:-$DEVECO_ROOT/sdk}"
export JAVA_HOME="$DEVECO_ROOT/jbr/Contents/Home"
export PATH="$DEVECO_ROOT/tools/node/bin:$JAVA_HOME/bin:$PATH"
cd "$BUILD_ROOT"
cp "$SOURCE_ROOT/artifacts/purchases-harmonyos-0.1.0.har" ./purchases-harmonyos.har
"$DEVECO_ROOT/tools/node/bin/node" --input-type=module -e 'import fs from "node:fs";const p="example/oh-package.json5";const v=JSON.parse(fs.readFileSync(p,"utf8"));v.dependencies["@community/purchases-harmonyos"]="file:../purchases-harmonyos.har";fs.writeFileSync(p,JSON.stringify(v,null,2));'
# The local build copy is disposable; invalidate only its consumer dependency cache.
rm -rf example/oh_modules example/oh-package-lock.json5
"$DEVECO_ROOT/tools/ohpm/bin/ohpm" install --all
if [[ -n "${HARMONY_SANDBOX_BUILD_CONFIG:-}" ]]; then
    node "$SOURCE_ROOT/scripts/configure-sandbox-build.mjs" "$BUILD_ROOT" "$HARMONY_SANDBOX_BUILD_CONFIG"
fi
"$DEVECO_ROOT/tools/hvigor/bin/hvigorw" --mode module -p module=example@default -p product=default assembleHap --no-daemon
cp example/build/default/outputs/default/example-default-unsigned.hap "$SOURCE_ROOT/artifacts/purchases-example-unsigned.hap"
if [[ -n "${HARMONY_SANDBOX_BUILD_CONFIG:-}" ]]; then
    cp example/build/default/outputs/default/example-default-signed.hap "$SOURCE_ROOT/artifacts/purchases-example-sandbox-signed.hap"
fi
