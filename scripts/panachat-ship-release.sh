#!/usr/bin/env bash
# CI sends a versioned allowlist of deployment files over SSH and optionally
# streams images when the host cannot reach the container registry.
# Set DEPLOY_SSH_TARGET, IMAGE and PANACHAT_ENV (canary or preview).
# Optional: DEPLOY_PATH (host config root, default ~/panachat), DEPLOY_SSH_KEY_FILE,
# CONTROL_PLANE_IMAGE, IMAGE_TRANSFER (auto/registry/ssh), SHIP_TIMEOUT_SEC.

set -euo pipefail

: "${DEPLOY_SSH_TARGET:?DEPLOY_SSH_TARGET is required}"
: "${IMAGE:?IMAGE is required}"
IMAGE_TRANSFER="${IMAGE_TRANSFER:-auto}"
SHIP_TIMEOUT="${SHIP_TIMEOUT_SEC:-2700}"

log() { printf '==> [ship] %s\n' "$*"; }
err() { printf 'Error: [ship] %s\n' "$*" >&2; }

case "$IMAGE_TRANSFER" in
  auto | ssh | registry) ;;
  *)
    err "IMAGE_TRANSFER must be auto, ssh or registry (got: $IMAGE_TRANSFER)"
    exit 1
    ;;
esac

SSH_OPTS=(-o BatchMode=yes -o ServerAliveInterval=30 -o ServerAliveCountMax=6)
if [[ -n "${DEPLOY_SSH_KEY_FILE:-}" ]]; then
  SSH_OPTS+=(-i "$DEPLOY_SSH_KEY_FILE" -o IdentitiesOnly=yes)
fi

# Every remote command starts in the host configuration root. The path travels quoted;
# an empty DEPLOY_PATH resolves to ~/panachat on the host, as the deploy step does.
REMOTE_CD="DEPLOY_PATH=$(printf '%q' "${DEPLOY_PATH:-}"); cd \"\${DEPLOY_PATH:-\$HOME/panachat}\""

remote() {
  ssh "${SSH_OPTS[@]}" "$DEPLOY_SSH_TARGET" "$REMOTE_CD && $1"
}

# --- 1. Deploy scripts -----------------------------------------------------

ship_deploy_bundle() (
  set -euo pipefail
  local sha archive checksum channel installer
  channel="${PANACHAT_ENV:?PANACHAT_ENV is required}"
  case "$channel" in
    canary | preview) ;;
    *) err "unsupported deployment channel"; return 1 ;;
  esac
  sha="$(git rev-parse --verify HEAD)"
  archive="$(mktemp)"
  trap 'rm -f -- "$archive"' EXIT
  installer="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)/panachat-deploy-bundle.py"
  python3 "$installer" pack "$sha" "$archive"
  checksum="$(sha256sum "$archive" | cut -d' ' -f1)"
  log "Shipping $channel release $sha (sha256 $checksum)"
  # Check the authenticated runner's digest before even loading the installer.
  # The installer subsequently validates every member before publishing a release.
  remote "set -eu
    umask 077
    mkdir -p .panachat-deploy/$channel
    incoming=\$(mktemp .panachat-deploy/$channel/.incoming.XXXXXXXX)
    trap 'rm -f -- \"\$incoming\"' EXIT
    cat >\"\$incoming\"
    printf '%s  %s\\n' '$checksum' \"\$incoming\" | sha256sum --check --status
    tar -xOzf \"\$incoming\" scripts/panachat-deploy-bundle.py | python3 - install '$channel' '$sha' '$checksum' \"\$incoming\"" <"$archive"
)

# --- 2. Images ---------------------------------------------------------------

host_has_image() {
  remote "docker image inspect $(printf '%q' "$1") >/dev/null 2>&1"
}

# HTTP 401 from /v2/ means the registry answered (it wants a token). A DNS
# failure or connect timeout gives curl's 000.
host_reaches_registry() {
  local code
  code="$(remote "curl -sS -o /dev/null -w '%{http_code}' --max-time 15 https://ghcr.io/v2/ 2>/dev/null || true")" || code=000
  log "Registry probe from the host: HTTP ${code:-000}"
  [[ "$code" == 401 || "$code" == 200 ]]
}

ship_image() {
  local ref="$1"
  if host_has_image "$ref"; then
    log "$ref already on the host"
    return 0
  fi
  log "Pulling $ref on the runner"
  docker pull --quiet "$ref" >/dev/null
  log "Streaming $ref to the host (limit ${SHIP_TIMEOUT}s)"
  local start=$SECONDS
  timeout -k 30 "$SHIP_TIMEOUT" bash -c '
    set -euo pipefail
    docker save "$1" | gzip -1 | ssh "${@:3}" "$2" "gunzip | docker load"
  ' _ "$ref" "$DEPLOY_SSH_TARGET" "${SSH_OPTS[@]}" || {
    err "streaming $ref to the host failed after $((SECONDS - start))s"
    return 1
  }
  host_has_image "$ref" || {
    err "$ref is still missing on the host after docker load"
    return 1
  }
  log "$ref loaded on the host in $((SECONDS - start))s"
}

free_runner_disk_space() {
  [[ "${GITHUB_ACTIONS:-}" == true ]] || return 0
  log "Freeing GitHub Actions runner disk space before SSH image transfer"
  sudo rm -rf /usr/share/dotnet /usr/local/lib/android /opt/ghc /opt/az /opt/hostedtoolcache/CodeQL
}

ship_images() {
  local mode="$IMAGE_TRANSFER"
  if [[ "$mode" == auto ]]; then
    if host_reaches_registry; then
      mode=registry
    else
      mode=ssh
    fi
  fi
  if [[ "$mode" == registry ]]; then
    log "Host pulls the images from the registry"
    return 0
  fi
  free_runner_disk_space
  ship_image "$IMAGE"
  if [[ -n "${CONTROL_PLANE_IMAGE:-}" ]]; then
    ship_image "$CONTROL_PLANE_IMAGE"
  fi
}

main() {
  ship_deploy_bundle
  ship_images
}

# Sourced by scripts/panachat-ship-release.test.sh for its functions.
if [[ "${BASH_SOURCE[0]}" == "$0" ]]; then
  main "$@"
fi
