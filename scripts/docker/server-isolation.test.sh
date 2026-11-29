#!/usr/bin/env bash
# Exercise Docker's real ignore-file parser without downloading base images.
set -euo pipefail
repo="$(cd "$(dirname "$0")/../.." && pwd)"
fixture="$(mktemp -d)"
test_image=""
test_container=""
cleanup() {
  if [[ -n "$test_container" ]]; then docker rm "$test_container" >/dev/null; fi
  if [[ -n "$test_image" ]]; then docker image rm "$test_image" >/dev/null; fi
  rm -rf -- "$fixture"
}
trap cleanup EXIT
context="$fixture/context"
mkdir -p "$context/apps/aico-control-plane"
cp "$repo/.dockerignore" "$repo/Dockerfile.prebuilt.dockerignore" "$context/"

private=(
  'openbot/source.ts'
  'vendor/OpenBot/native.bin'
  'apps/desktop/src/main/modules/panabot/repository.ts'
  'apps/desktop/src/common/panabot/contracts.ts'
  'apps/desktop/src/main/controllers/PanabotBrowserCtr.ts'
  'apps/desktop/src/main/controllers/PanabotDeviceCtr.ts'
  'apps/desktop/src/main/modules/panabot/speech/voices.ts'
  'src/features/PanaBot/workspaceTools/WorkspaceToolsPanel.tsx'
  'apps/desktop/resources/panabot/native.bin'
  'apps/desktop/dist/app.asar'
  'src/features/PanaBot/Screen.tsx'
  'src/routes/(desktop)/panabot/index.tsx'
  'src/features/Electron/navigation/DesktopModeEntry.desktop.tsx'
  'src/features/Electron/navigation/DesktopModeEntry.test.tsx'
  'src/spa/router/desktopRouter.config.desktop.tsx'
  'src/spa/router/desktopRouter.sync.test.tsx'
  'src/utils/i18n/loadI18nNamespaceModule.desktop.test.ts'
  'src/types/i18next.d.ts'
  'src/utils/i18n/loadI18nNamespaceModule.desktop.ts'
  'packages/locales/src/default/desktop/panabot.ts'
  'packages/locales/src/default/desktop/panabot-tools.ts'
  'packages/locales/src/default/desktop/panabot-speech.ts'
  'locales/fa-IR/desktop/panabot-integrations.json'
  'locales/en-US/desktop/panabot-device.json'
  'locales/fa-IR/desktop/panabot.json'
  'locales/fr-FR/desktop/panabot/strings.json'
  '.env'
  '.git/objects/history'
  'nested/worktree/.git/objects/history'
  '.claude/worktrees/developer-branch/private-source.ts'
)
source=('apps/desktop/src/main/package.json' 'apps/desktop/tsconfig.json' 'apps/server/src/index.ts' 'src/features/Electron/navigation/DesktopModeEntry.tsx')
artifacts=('.next/standalone/server.js' '.next/static/chunk.js' 'public/_spa/assets/index.js' 'scripts/docker/assert-server-artifacts.mjs')
cd "$context"
for entry in "${private[@]}" "${source[@]}" "${artifacts[@]}"; do
  mkdir -p "$(dirname "$entry")"
  echo fixture >"$entry"
done
for dockerfile in Dockerfile apps/aico-control-plane/Dockerfile Dockerfile.prebuilt; do
  printf 'FROM scratch\nCOPY . /payload/\n' >"$dockerfile"
  out="$fixture/result-${dockerfile//\//-}"
  if docker buildx version >/dev/null 2>&1; then
    docker buildx build --network=none --output "type=local,dest=$out" -f "$dockerfile" . >"$fixture/build.log" 2>&1 || {
      cat "$fixture/build.log" >&2
      exit 1
    }
  else
    # The classic builder only supports a root ignore file. Run its real
    # context filter with the corresponding BuildKit ignore file for each image.
    if [[ "$dockerfile" == Dockerfile.prebuilt ]]; then cp Dockerfile.prebuilt.dockerignore .dockerignore; fi
    printf 'LABEL panachat.isolation.test="%s"\n' "$(basename "$fixture")" >>"$dockerfile"
    DOCKER_BUILDKIT=0 docker build --network none --iidfile "$fixture/image" -f "$dockerfile" . >"$fixture/build.log" 2>&1 || {
      cat "$fixture/build.log" >&2
      exit 1
    }
    test_image="$(cat "$fixture/image")"
    test_container="$(docker create "$test_image" unused)"
    mkdir -p "$out"
    docker cp "$test_container:/payload" "$out/"
    docker rm "$test_container" >/dev/null
    test_container=""
    docker image rm "$test_image" >/dev/null
    test_image=""
  fi
  for entry in "${private[@]}"; do
    if [[ -e "$out/payload/$entry" ]]; then echo "Unexpected $dockerfile build input: $entry" >&2; exit 1; fi
  done
  if [[ "$dockerfile" == Dockerfile.prebuilt ]]; then
    for entry in "${artifacts[@]}"; do test -f "$out/payload/$entry"; done
    for entry in "${source[@]}"; do test ! -e "$out/payload/$entry"; done
  else
    for entry in "${source[@]}"; do test -f "$out/payload/$entry"; done
  fi
done

output="$fixture/server"
mkdir "$output"
printf '/* web chunk */\n' >"$output/9aef.js"
node "$repo/scripts/docker/assert-server-artifacts.mjs" "$output"
# A marker split across stream chunks in a hashed file is still detected.
python3 - "$output/9aef.js" <<'PY'
from pathlib import Path
import sys
Path(sys.argv[1]).write_bytes(b" " * 65534 + b"/me/panabot")
PY
if node "$repo/scripts/docker/assert-server-artifacts.mjs" "$output" 2>/dev/null; then exit 1; fi
rm "$output/9aef.js"
for marker in '"panabot-speech"' '"panabot-tools"' 'PanabotDeviceCtr'; do
  echo "$marker" >"$output/9aef.js"
  if node "$repo/scripts/docker/assert-server-artifacts.mjs" "$output" 2>/dev/null; then exit 1; fi
done
rm "$output/9aef.js"
for name in panabot-tools.js panabot-speech.json panabot-integrations.json panabot-device.ts; do
  touch "$output/$name"
  if node "$repo/scripts/docker/assert-server-artifacts.mjs" "$output" 2>/dev/null; then exit 1; fi
  rm "$output/$name"
done
mkdir "$output/openbot"
if node "$repo/scripts/docker/assert-server-artifacts.mjs" "$output" 2>/dev/null; then exit 1; fi
rmdir "$output/openbot"
ln -s ../vendor/OpenBot "$output/backend"
if node "$repo/scripts/docker/assert-server-artifacts.mjs" "$output" 2>/dev/null; then exit 1; fi
echo 'OK: server Docker contexts and build outputs'
