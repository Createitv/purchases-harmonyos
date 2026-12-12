#!/usr/bin/env bash
set -euo pipefail
SOURCE_ROOT="$(cd "$(dirname "$0")/.." && pwd)"
# Hvigor rejects Chinese characters in a source path. Build an isolated ASCII copy.
BUILD_ROOT="${HARMONY_BUILD_ROOT:-/tmp/purchases-harmonyos-build}"
mkdir -p "$BUILD_ROOT"
rsync -a --exclude node_modules --exclude oh_modules --exclude .hvigor --exclude build --exclude artifacts --exclude .git --exclude dist "$SOURCE_ROOT/" "$BUILD_ROOT/"
cd "$BUILD_ROOT"
DEVECO_ROOT="${DEVECO_ROOT:-/Applications/DevEco-Studio.app/Contents}"
export DEVECO_SDK_HOME="${DEVECO_SDK_HOME:-$DEVECO_ROOT/sdk}"
export JAVA_HOME="$DEVECO_ROOT/jbr/Contents/Home"
export PATH="$DEVECO_ROOT/tools/node/bin:$JAVA_HOME/bin:$PATH"
mkdir -p artifacts
"$DEVECO_ROOT/tools/ohpm/bin/ohpm" install --all
"$DEVECO_ROOT/tools/hvigor/bin/hvigorw" --mode module -p module=purchases@default -p product=default -p buildMode=release assembleHar --no-daemon
mkdir -p "$SOURCE_ROOT/artifacts"
cp purchases/build/default/outputs/default/purchases.har "$SOURCE_ROOT/artifacts/purchases-harmonyos-0.1.0.har"
