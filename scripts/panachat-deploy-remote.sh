#!/usr/bin/env bash
# Panachat blue-green remote deploy (canary / preview CI-CD).
#
# Usage:
#   PANACHAT_ENV=canary  ./scripts/panachat-deploy-remote.sh deploy <image-ref>
#   PANACHAT_ENV=preview ./scripts/panachat-deploy-remote.sh deploy <image-ref>
#   ./scripts/panachat-deploy-remote.sh rollback
#   ./scripts/panachat-deploy-remote.sh bootstrap <image-ref>
#   ./scripts/panachat-deploy-remote.sh status     # moz -i equivalent (containers, users, health)
#
# Safety:
#   - First install only on a fresh stack. Use deploy for existing slots.
#   - Canary requires a backup before deploy. Preview may skip it.
#   - Never runs `docker compose down -v` or removes named volumes
#   - Only starts/stops app slots; data plane stays up
#   - On failure, traffic stays on the current slot
#   - preview and canary use separate volumes / state / nginx upstreams
#
# Env:
#   PANACHAT_ENV                  canary (default) | preview
#   PANACHAT_ROOT                 installed release (default: parent of scripts/)
#   PANACHAT_HOST_ROOT            stable .env and skill ZIP directory (default: PANACHAT_ROOT)
#   PANACHAT_STATE_DIR            override state dir
#   PANACHAT_NGINX_UPSTREAM_FILE  override nginx upstream path
#   PANACHAT_PUBLIC_URL           for post-flip verify
#   PANACHAT_HEALTH_TIMEOUT_SEC   default 180
#   PANACHAT_IMAGE_KEEP           keep last N SHA images (default 5)
#   PANACHAT_CONTROL_PLANE_IMAGE  ghcr.io/<owner>/panachat-control-plane:<sha> (wins over the infra .env)
#   PANACHAT_CONTROL_PLANE_IMAGE_KEEP  keep last N control-plane images (default 2)
#   PANACHAT_PULL_TIMEOUT_SEC     per-attempt `docker pull` limit (default 600)
#   PANACHAT_PULL_ATTEMPTS        pull attempts before the deploy fails (default 3)
#   PANACHAT_PULL_BACKOFF_SEC     wait before retry n is n × this (default 15)
#   PANACHAT_PRUNE_TIMEOUT_SEC    limit for each untagged-image prune (default 300)
#   PANACHAT_SKIP_BACKUP=1
#   PANACHAT_SKIP_NGINX=1
#   PANACHAT_ASSET_ARCHIVE_DIR    where outgoing builds' hashed SPA chunks are kept (default: <state dir>/spa-asset-archive)
#   PANACHAT_ASSET_ARCHIVE_DAYS   prune archived chunks older than N days (default 30)
#   PANACHAT_SKIP_ASSET_ARCHIVE=1
#   PANACHAT_ALLOW_DB_DRIFT=1     allow deploy when live user count dropped vs fingerprint
#   COMPOSE_PROFILES              e.g. control-plane

set -euo pipefail

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
ROOT="${PANACHAT_ROOT:-$ROOT}"
# shellcheck source=moz-pgdata-guards.sh
source "$ROOT/scripts/moz-pgdata-guards.sh"
HOST_ROOT="${PANACHAT_HOST_ROOT:-$ROOT}"
HOST_DEPLOY_DIR="$HOST_ROOT/docker-compose/deploy"
DEPLOY_DIR="$ROOT/docker-compose/deploy"
COMPOSE_FILE="$DEPLOY_DIR/docker-compose.panachat.yml"
HEALTH_TIMEOUT="${PANACHAT_HEALTH_TIMEOUT_SEC:-180}"
IMAGE_KEEP="${PANACHAT_IMAGE_KEEP:-5}"
CONTROL_PLANE_IMAGE_KEEP="${PANACHAT_CONTROL_PLANE_IMAGE_KEEP:-2}"
PULL_TIMEOUT="${PANACHAT_PULL_TIMEOUT_SEC:-600}"
PULL_ATTEMPTS="${PANACHAT_PULL_ATTEMPTS:-3}"
PULL_BACKOFF="${PANACHAT_PULL_BACKOFF_SEC:-15}"
PRUNE_TIMEOUT="${PANACHAT_PRUNE_TIMEOUT_SEC:-300}"
# org.opencontainers.image.title of the images CI builds (deploy-*.yml labels).
IMAGE_TITLES=(panachat panachat-control-plane)
APP_ALIAS="panachat-app"

# --- Environment mode (canary vs preview) ---------------------------------
PANACHAT_ENV="${PANACHAT_ENV:-canary}"
case "$PANACHAT_ENV" in
  canary|prod|production)
    PANACHAT_ENV=canary
    export PANACHAT_STACK="${PANACHAT_STACK:-panachat}"
    export PANACHAT_VOLUME_PREFIX="${PANACHAT_VOLUME_PREFIX:-panachat}"
    APP_ENV_FILE="${PANACHAT_APP_ENV_FILE:-$HOST_ROOT/.env}"
    INFRA_ENV_FILE="${PANACHAT_INFRA_ENV_FILE:-$HOST_DEPLOY_DIR/.env}"
    STATE_DIR="${PANACHAT_STATE_DIR:-/var/lib/panachat}"
    NGINX_UPSTREAM="${PANACHAT_NGINX_UPSTREAM_FILE:-/etc/nginx/conf.d/panachat-upstream.conf}"
    NGINX_TEMPLATE_PREFIX="panachat-upstream"
    PORT_BLUE="${PANACHAT_PORT_BLUE:-3210}"
    PORT_GREEN="${PANACHAT_PORT_GREEN:-3211}"
    CONTROL_PLANE_PORT="${PANACHAT_CONTROL_PLANE_PORT:-3020}"
    DEFAULT_BACKUP_DIR="${HOME}/.local/share/panachat-backups"
    ;;
  preview)
    export PANACHAT_STACK="${PANACHAT_STACK:-panachat-preview}"
    export PANACHAT_VOLUME_PREFIX="${PANACHAT_VOLUME_PREFIX:-panachat_preview}"
    APP_ENV_FILE="${PANACHAT_APP_ENV_FILE:-$HOST_ROOT/.env.preview}"
    INFRA_ENV_FILE="${PANACHAT_INFRA_ENV_FILE:-$HOST_DEPLOY_DIR/.env.preview}"
    STATE_DIR="${PANACHAT_STATE_DIR:-/var/lib/panachat-preview}"
    NGINX_UPSTREAM="${PANACHAT_NGINX_UPSTREAM_FILE:-/etc/nginx/conf.d/panachat-preview-upstream.conf}"
    NGINX_TEMPLATE_PREFIX="panachat-preview-upstream"
    PORT_BLUE="${PANACHAT_PORT_BLUE:-3220}"
    PORT_GREEN="${PANACHAT_PORT_GREEN:-3221}"
    CONTROL_PLANE_PORT="${PANACHAT_CONTROL_PLANE_PORT:-3030}"
    DEFAULT_BACKUP_DIR="${HOME}/.local/share/panachat-preview-backups"
    ;;
  *)
    echo "Error: PANACHAT_ENV must be canary or preview (got: $PANACHAT_ENV)" >&2
    exit 1
    ;;
esac

export PANACHAT_APP_ENV_FILE="$APP_ENV_FILE"
export PANACHAT_INFRA_ENV_FILE="$INFRA_ENV_FILE"

STATE_FILE="$STATE_DIR/deploy.env"
ASSET_ARCHIVE_DIR="${PANACHAT_ASSET_ARCHIVE_DIR:-$STATE_DIR/spa-asset-archive}"
ASSET_ARCHIVE_DAYS="${PANACHAT_ASSET_ARCHIVE_DAYS:-30}"
# Folders under /app/public whose `assets/` hold content-hashed chunks.
SPA_ASSET_DIRS=(_spa _spa-auth _spa-workbench)
NETWORK_NAME="${PANACHAT_STACK}-network"

usage() {
  sed -n '2,35p' "$0" | sed 's/^# \?//'
  exit "${1:-0}"
}

log() { printf '==> [%s] %s\n' "$PANACHAT_ENV" "$*"; }
err() { printf 'Error: [%s] %s\n' "$PANACHAT_ENV" "$*" >&2; }

ensure_state_dir() {
  mkdir -p "$STATE_DIR"
}

load_infra_defaults() {
  # The workflow exports the control-plane image built from this commit; the
  # infra .env holds the one the last deploy persisted (on older hosts, the
  # moving :canary tag). Sourcing the file must not override the export.
  local cp_image="${PANACHAT_CONTROL_PLANE_IMAGE:-}"
  if [[ -f "$INFRA_ENV_FILE" ]]; then
    # shellcheck disable=SC1090
    set -a
    # shellcheck disable=SC1090
    source "$INFRA_ENV_FILE"
    set +a
  fi
  if [[ -n "$cp_image" ]]; then
    export PANACHAT_CONTROL_PLANE_IMAGE="$cp_image"
  fi
  # Compose resolves bind mounts against its immutable release directory.
  # Skill ZIPs are installed by the operator under the stable host config root.
  # Let Compose parse the app file (including quotes and interpolation). Never
  # source arbitrary app settings or print its expanded environment.
  if [[ -z "${PANACHAT_SKILL_ZIP_DIR:-}" && -f "$APP_ENV_FILE" ]] &&
    grep -Eq '^[[:space:]]*(export[[:space:]]+)?PANACHAT_SKILL_ZIP_DIR[[:space:]]*=' "$APP_ENV_FILE"; then
    PANACHAT_SKILL_ZIP_DIR="$(compose config --environment | sed -n 's/^PANACHAT_SKILL_ZIP_DIR=//p')" || return 1
    [[ -n "$PANACHAT_SKILL_ZIP_DIR" ]] || { err "Configured archive directory is empty"; return 1; }
    export PANACHAT_SKILL_ZIP_DIR
  fi
  case "${PANACHAT_SKILL_ZIP_DIR:-./skill-zips}" in
    /*) ;;
    *) export PANACHAT_SKILL_ZIP_DIR="$HOST_DEPLOY_DIR/${PANACHAT_SKILL_ZIP_DIR:-skill-zips}" ;;
  esac
  if [[ -z "${PANACHAT_DESKTOP_RELEASES_DIR:-}" ]]; then
    export PANACHAT_DESKTOP_RELEASES_DIR="$STATE_DIR/desktop-releases"
  fi
  case "$PANACHAT_DESKTOP_RELEASES_DIR" in
    /*) ;;
    *) export PANACHAT_DESKTOP_RELEASES_DIR="$HOST_DEPLOY_DIR/$PANACHAT_DESKTOP_RELEASES_DIR" ;;
  esac
  mkdir -p "$PANACHAT_DESKTOP_RELEASES_DIR" 2>/dev/null || true
  PORT_BLUE="${PANACHAT_PORT_BLUE:-$PORT_BLUE}"
  PORT_GREEN="${PANACHAT_PORT_GREEN:-$PORT_GREEN}"
  CONTROL_PLANE_PORT="${PANACHAT_CONTROL_PLANE_PORT:-$CONTROL_PLANE_PORT}"
}

# Do not let Docker silently create an empty directory for a missing archive.
verify_skill_archive_dir() {
  [[ "$PANACHAT_SKILL_ZIP_DIR" != "$HOST_DEPLOY_DIR/skill-zips" ]] || return 0
  local sample
  sample="$(find -H "$PANACHAT_SKILL_ZIP_DIR" -maxdepth 1 -type f -name '*.zip' -size +0c -print -quit)" || return 1
  [[ -n "$sample" && -r "$sample" ]] || { err "Configured skill archives unavailable"; return 1; }
  if [[ -n "${1:-}" ]]; then
    docker exec "$1" node -e '
      const fs = require("node:fs");
      const path = "/app/skill-zips/" + process.argv[1];
      const header = Buffer.alloc(4);
      const file = fs.openSync(path, "r");
      if (fs.readSync(file, header) !== 4 || header.readUInt32LE() !== 0x04034b50) process.exit(1);
    ' -- "${sample##*/}" || { err "New slot cannot read the configured archive"; return 1; }
  fi
}

load_state() {
  CURRENT_SLOT=blue
  DEPLOYED_SHA=
  PREVIOUS_SHA=
  PREVIOUS_SLOT=
  if [[ -f "$STATE_FILE" ]]; then
    # shellcheck disable=SC1090
    source "$STATE_FILE"
  fi
  CURRENT_SLOT="${CURRENT_SLOT:-blue}"
}

write_state() {
  ensure_state_dir
  local pending
  pending="$(mktemp "$STATE_DIR/.deploy.env.XXXXXXXX")"
  cat >"$pending" <<EOF
CURRENT_SLOT=$1
DEPLOYED_SHA=$2
PREVIOUS_SLOT=${3:-}
PREVIOUS_SHA=${4:-}
PANACHAT_ENV=$PANACHAT_ENV
UPDATED_AT=$(date -u +%Y-%m-%dT%H:%M:%SZ)
EOF
  mv -f -- "$pending" "$STATE_FILE"
}

slot_service() {
  case "$1" in
    blue) echo "${PANACHAT_STACK}-blue" ;;
    green) echo "${PANACHAT_STACK}-green" ;;
    *) err "unknown slot: $1"; return 1 ;;
  esac
}

slot_compose_service() {
  case "$1" in
    blue) echo panachat-blue ;;
    green) echo panachat-green ;;
    *) return 1 ;;
  esac
}

slot_profile() {
  case "$1" in
    blue) echo slot-blue ;;
    green) echo slot-green ;;
    *) return 1 ;;
  esac
}

slot_port() {
  case "$1" in
    blue) echo "$PORT_BLUE" ;;
    green) echo "$PORT_GREEN" ;;
    *) return 1 ;;
  esac
}

other_slot() {
  case "$1" in
    blue) echo green ;;
    green) echo blue ;;
    *) return 1 ;;
  esac
}

compose() {
  local -a files=(-f docker-compose.panachat.yml)
  # Persist activation outside the immutable release, only on the production host.
  if [[ "$PANACHAT_ENV" == canary && -f "$STATE_DIR/panaken.enabled" ]]; then
    files+=(-f docker-compose.panaken.yml)
  fi
  (
    cd "$DEPLOY_DIR"
    docker compose \
      -p "$PANACHAT_STACK" \
      --env-file "$APP_ENV_FILE" \
      --env-file "$INFRA_ENV_FILE" \
      "${files[@]}" \
      "$@"
  )
}

compose_with_profile() {
  local profile="$1"
  shift
  compose --profile "$profile" "$@"
}

set_image_env() {
  local image="$1"
  export PANACHAT_IMAGE="$image"
  persist_infra_kv "PANACHAT_IMAGE" "$image"
  persist_infra_kv "PANACHAT_STACK" "$PANACHAT_STACK"
  persist_infra_kv "PANACHAT_VOLUME_PREFIX" "$PANACHAT_VOLUME_PREFIX"
  persist_infra_kv "PANACHAT_APP_ENV_FILE" "$APP_ENV_FILE"
  persist_infra_kv "PANACHAT_INFRA_ENV_FILE" "$INFRA_ENV_FILE"
  # PANACHAT_CONTROL_PLANE_IMAGE is persisted by deploy_control_plane only once
  # that image runs healthy, so the infra .env never names an image that is not
  # on disk (compose would try the registry for it on the next `up`).
}

persist_infra_kv() {
  local key="$1"
  local val="$2"
  local envf="$INFRA_ENV_FILE"
  mkdir -p "$(dirname "$envf")"
  if [[ ! -f "$envf" ]]; then
    printf '%s=%s\n' "$key" "$val" >"$envf"
    return 0
  fi
  if grep -qE "^${key}=" "$envf"; then
    sed -i.bak "s|^${key}=.*|${key}=${val}|" "$envf"
    rm -f "${envf}.bak"
  else
    printf '%s=%s\n' "$key" "$val" >>"$envf"
  fi
}

fingerprint_file() {
  echo "${PANACHAT_DATA_DIR:-$STATE_DIR/data}/.moz-db-fingerprint"
}

postgres_user_count() {
  local container="${POSTGRES_CONTAINER:-${PANACHAT_STACK}-postgres}"
  local db="${LOBE_DB_NAME:-${PANACHAT_DB_NAME:-lobechat}}"
  docker exec "$container" psql -U postgres -d "$db" -Atc "SELECT count(*) FROM users;" 2>/dev/null || echo "?"
}

postgres_admin_count() {
  local container="${POSTGRES_CONTAINER:-${PANACHAT_STACK}-postgres}"
  local db="${LOBE_DB_NAME:-${PANACHAT_DB_NAME:-lobechat}}"
  # Operator logins live in platform_admin_users (separate password from chat users).
  docker exec "$container" psql -U postgres -d "$db" -Atc "SELECT count(*) FROM platform_admin_users;" 2>/dev/null || echo "?"
}

# Same safety as moz: refuse deploy if live users dropped vs last healthy fingerprint.
assert_db_fingerprint_matches() {
  if [[ "${PANACHAT_ALLOW_DB_DRIFT:-0}" == "1" ]]; then
    log "Skipping DB fingerprint check (PANACHAT_ALLOW_DB_DRIFT=1)"
    return 0
  fi
  local file fp_users live_users
  file="$(fingerprint_file)"
  [[ -f "$file" ]] || return 0
  fp_users="$(grep -E '^users=' "$file" 2>/dev/null | head -1 | cut -d= -f2- || true)"
  live_users="$(postgres_user_count)"
  if [[ "$fp_users" =~ ^[0-9]+$ && "$live_users" =~ ^[0-9]+$ ]] && ((live_users < fp_users)); then
    err "refusing deploy — live users ($live_users) < fingerprint ($fp_users)"
    err "Fingerprint: $file"
    err "Override only if intentional: PANACHAT_ALLOW_DB_DRIFT=1"
    return 1
  fi
}

save_db_fingerprint() {
  local file live_users
  file="$(fingerprint_file)"
  mkdir -p "$(dirname "$file")"
  live_users="$(postgres_user_count)"
  # Do not stamp users=0 as healthy — that would hide a later wipe.
  [[ "$live_users" =~ ^[0-9]+$ && "$live_users" -gt 0 ]] || return 0
  cat >"$file" <<EOF
saved_at=$(date -u +%Y-%m-%dT%H:%M:%SZ)
stack=${PANACHAT_STACK}
users=${live_users}
EOF
  log "DB fingerprint saved users=${live_users} ($file)"
}

wait_control_plane() {
  local deadline=$((SECONDS + HEALTH_TIMEOUT))
  local svc="${PANACHAT_STACK}-control-plane"
  log "Waiting for $svc on 127.0.0.1:${CONTROL_PLANE_PORT} (timeout ${HEALTH_TIMEOUT}s)"
  while ((SECONDS < deadline)); do
    if docker inspect -f '{{.State.Running}}' "$svc" 2>/dev/null | grep -q true; then
      local code
      code=$(curl -sS -o /dev/null -w '%{http_code}' --max-time 5 "http://127.0.0.1:${CONTROL_PLANE_PORT}/health" || echo 000)
      if [[ "$code" == "200" ]]; then
        log "$svc is healthy (HTTP $code)"
        return 0
      fi
    fi
    sleep 3
  done
  err "$svc did not become healthy within ${HEALTH_TIMEOUT}s"
  docker logs "$svc" 2>&1 | tail -n 80 || true
  return 1
}

# A stalled registry transfer must fail the deploy cleanly, not hang it until the
# SSH step's timeout cuts the script off. Only the client is killed; the daemon
# is never restarted.
#
# A commit-tagged image already on disk is that build: CI streams the images over
# SSH when this host cannot reach the registry (scripts/panachat-ship-release.sh),
# and a re-run or rollback finds them here. Moving tags are always pulled.
pull_with_retry() {
  local ref="$1" attempt
  if ! is_moving_tag "$ref" && docker image inspect "$ref" >/dev/null 2>&1; then
    log "$ref is already on this host; not pulling"
    return 0
  fi
  for ((attempt = 1; attempt <= PULL_ATTEMPTS; attempt++)); do
    log "Pulling $ref (attempt $attempt/$PULL_ATTEMPTS, limit ${PULL_TIMEOUT}s)"
    if timeout -k 30 "$PULL_TIMEOUT" docker pull "$ref"; then
      return 0
    fi
    if ((attempt < PULL_ATTEMPTS)); then
      sleep $((attempt * PULL_BACKOFF))
    fi
  done
  err "docker pull $ref failed after $PULL_ATTEMPTS attempts"
  return 1
}

# Tags CI moves to every new build (deploy-*.yml); anything else names one build.
is_moving_tag() {
  local ref="$1" tag
  [[ "${ref##*/}" == *:* ]] || return 0 # no tag means :latest
  tag="${ref##*:}"
  [[ "$tag" == canary || "$tag" == preview || "$tag" == latest ]]
}

# The ref pull_control_plane_image already fetched in this run.
CONTROL_PLANE_PULLED=""

# cmd_deploy calls this before it touches any slot. A registry that fails here
# aborts the deploy with chat and admin panel both still on the previous
# release; pulling only after the nginx flip (as before 2026-11-08) left chat
# on the new commit and the control plane on the old one.
pull_control_plane_image() {
  [[ -n "${PANACHAT_CONTROL_PLANE_IMAGE:-}" ]] || return 0
  [[ "$CONTROL_PLANE_PULLED" == "$PANACHAT_CONTROL_PLANE_IMAGE" ]] && return 0
  pull_with_retry "$PANACHAT_CONTROL_PLANE_IMAGE"
  CONTROL_PLANE_PULLED="$PANACHAT_CONTROL_PLANE_IMAGE"
}

deploy_control_plane() {
  if [[ -z "${PANACHAT_CONTROL_PLANE_IMAGE:-}" ]]; then
    log "Skipping control-plane (PANACHAT_CONTROL_PLANE_IMAGE unset)"
    return 0
  fi
  persist_infra_kv "PANACHAT_CONTROL_PLANE_PORT" "$CONTROL_PLANE_PORT"
  pull_control_plane_image
  log "Starting ${PANACHAT_STACK}-control-plane"
  # Just pulled: --pull never skips the service's pull_policy: always, which
  # would make a second, unbounded registry round trip. The exported
  # PANACHAT_CONTROL_PLANE_IMAGE wins over the infra .env for interpolation.
  compose_with_profile control-plane up -d --no-deps --force-recreate --pull never panachat-control-plane
  wait_control_plane
  persist_infra_kv "PANACHAT_CONTROL_PLANE_IMAGE" "$PANACHAT_CONTROL_PLANE_IMAGE"
  prune_repo_images "$PANACHAT_CONTROL_PLANE_IMAGE" "$CONTROL_PLANE_IMAGE_KEEP"
}

# Until DNS, APP_URL may be http://IP:3210 or :3211. Rewrite to the slot we are starting
# so auth redirects do not send browsers to the stopped color. HTTPS domains are left alone.
sync_app_url_to_slot() {
  local slot="$1"
  local port envf current new
  port="$(slot_port "$slot")"
  envf="$APP_ENV_FILE"
  [[ -f "$envf" ]] || return 0
  current="$(grep -E '^APP_URL=' "$envf" | head -1 | cut -d= -f2- || true)"
  case "$current" in
    http://*:${PORT_BLUE} | http://*:${PORT_GREEN} | https://*:${PORT_BLUE} | https://*:${PORT_GREEN} | \
    http://*:${PORT_BLUE}/* | http://*:${PORT_GREEN}/* | https://*:${PORT_BLUE}/* | https://*:${PORT_GREEN}/*) ;;
    *) return 0 ;;
  esac
  new="${current/:$PORT_BLUE/:$port}"
  new="${new/:$PORT_GREEN/:$port}"
  if [[ "$new" == "$current" ]]; then
    return 0
  fi
  log "Rewriting APP_URL ${current} → ${new} for slot ${slot}"
  sed -i.bak "s|^APP_URL=.*|APP_URL=${new}|" "$envf"
  rm -f "${envf}.bak"
}

# Share only image references and the flip milestone with the release manager.
# The transition directory is private, lives on the host and is never packaged.
record_deploy_inputs() {
  local slot="$1" running service
  [[ -n "${PANACHAT_TRANSITION_DIR:-}" ]] || return 0
  for service in chat control; do
    if [[ "$service" == chat ]]; then
      running="$(slot_service "$slot")"
    else
      running="${PANACHAT_STACK}-control-plane"
    fi
    docker inspect -f '{{.Config.Image}}' "$running" 2>/dev/null \
      >"$PANACHAT_TRANSITION_DIR/old-$service" || true
  done
  printf '%s' "${PANACHAT_CONTROL_PLANE_IMAGE:-}" >"$PANACHAT_TRANSITION_DIR/control"
}

record_traffic_change() {
  [[ -z "${PANACHAT_TRANSITION_DIR:-}" ]] || touch "$PANACHAT_TRANSITION_DIR/switched"
}

# The application uses Compose's PANACHAT_DB_NAME. A legacy LOBE_DB_NAME
# pointing at a second database on the same volume can pass a row-count check.
resolve_canary_storage() {
  local db
  db="$(compose config --environment | sed -n 's/^PANACHAT_DB_NAME=//p')" || return 1
  if [[ -z "$db" || "$db" == *$'\n'* || "${LOBE_DB_NAME:-$db}" != "$db" ||
        "${POSTGRES_CONTAINER:-$PANACHAT_STACK-postgres}" != "$PANACHAT_STACK-postgres" ||
        "${RUSTFS_CONTAINER:-$PANACHAT_STACK-rustfs}" != "$PANACHAT_STACK-rustfs" ||
        "${POSTGRES_VOLUME_NAME:-${PANACHAT_VOLUME_PREFIX}_postgres_data}" != "${PANACHAT_VOLUME_PREFIX}_postgres_data" ||
        "${RUSTFS_VOLUME_NAME:-${PANACHAT_VOLUME_PREFIX}_rustfs_data}" != "${PANACHAT_VOLUME_PREFIX}_rustfs_data" ]]; then
    err "Cannot match backup storage to the production Compose stack. Verify the database and mounts."
    return 1
  fi
  export LOBE_DB_NAME="$db"
  export RUSTFS_CONTAINER="$PANACHAT_STACK-rustfs"
}

run_backup() {
  if [[ "${PANACHAT_SKIP_BACKUP:-0}" == "1" ]]; then
    log "Skipping backup (PANACHAT_SKIP_BACKUP=1)"
    return 0
  fi
  log "Backup (dir=${PANACHAT_BACKUP_DIR:-$DEFAULT_BACKUP_DIR})"
  export POSTGRES_CONTAINER="${POSTGRES_CONTAINER:-${PANACHAT_STACK}-postgres}"
  export POSTGRES_VOLUME_NAME="${POSTGRES_VOLUME_NAME:-${PANACHAT_VOLUME_PREFIX}_postgres_data}"
  export RUSTFS_VOLUME_NAME="${RUSTFS_VOLUME_NAME:-${PANACHAT_VOLUME_PREFIX}_rustfs_data}"
  export LOBE_DB_NAME="${LOBE_DB_NAME:-${PANACHAT_DB_NAME:-lobechat}}"
  export PANACHAT_BACKUP_DIR="${PANACHAT_BACKUP_DIR:-$DEFAULT_BACKUP_DIR}"
  export PANACHAT_DATA_DIR="${PANACHAT_DATA_DIR:-$STATE_DIR/data}"
  # Backup script must load stack values from THIS env (preview ≠ prod .env).
  local backup_env="${PANACHAT_INFRA_ENV_FILE:-$INFRA_ENV_FILE}"
  local -a options=(--reason "${1:-pre-deploy}")
  if [[ "$PANACHAT_ENV" == canary && "${1:-pre-deploy}" == pre-deploy ]]; then
    options+=(--strict)
    # load_infra_defaults already loaded these values. A second parse with
    # grep could replace the verified names with raw expressions or quotes.
    backup_env=/dev/null
  fi
  PANACHAT_INFRA_ENV_FILE="$backup_env" "$ROOT/scripts/panachat-backup.sh" "${options[@]}"
}

wait_healthy() {
  local slot="$1"
  local port
  port="$(slot_port "$slot")"
  local deadline=$((SECONDS + HEALTH_TIMEOUT))
  local service
  service="$(slot_service "$slot")"
  log "Waiting for $service on 127.0.0.1:$port (timeout ${HEALTH_TIMEOUT}s)"

  while ((SECONDS < deadline)); do
    if ! docker inspect -f '{{.State.Running}}' "$service" 2>/dev/null | grep -q true; then
      sleep 2
      continue
    fi
    if docker logs "$service" 2>&1 | tail -n 200 | grep -qE 'database migration pass|Ready in |started server'; then
      local code
      code=$(curl -sS -o /dev/null -w '%{http_code}' --max-time 5 "http://127.0.0.1:${port}/signin" || echo 000)
      if [[ "$code" == "200" || "$code" == "302" || "$code" == "307" ]]; then
        log "$service is healthy (HTTP $code)"
        return 0
      fi
      code=$(curl -sS -o /dev/null -w '%{http_code}' --max-time 5 "http://127.0.0.1:${port}/" || echo 000)
      if [[ "$code" == "200" || "$code" == "302" || "$code" == "307" ]]; then
        log "$service is healthy (HTTP $code)"
        return 0
      fi
    fi
    sleep 3
  done

  err "$service did not become healthy within ${HEALTH_TIMEOUT}s"
  docker logs "$service" 2>&1 | tail -n 80 || true
  return 1
}

verify_slot_spa() {
  local port="$1"
  local code
  code=$(curl -sS -o /dev/null -w '%{http_code}' --max-time 10 "http://127.0.0.1:${port}/_spa/app-icons/icon-192x192.png" || echo 000)
  if [[ "$code" != "200" ]]; then
    err "SPA icon check failed on :$port → HTTP $code"
    return 1
  fi
  log "SPA icon OK on :$port"
}

set_network_alias() {
  local service="$1"
  docker network disconnect "$NETWORK_NAME" "$service" 2>/dev/null || true
  docker network connect --alias "$APP_ALIAS" "$NETWORK_NAME" "$service"
}

clear_network_alias() {
  local service="$1"
  if docker inspect "$service" >/dev/null 2>&1; then
    docker network disconnect "$NETWORK_NAME" "$service" 2>/dev/null || true
    docker network connect "$NETWORK_NAME" "$service" 2>/dev/null || true
  fi
}

run_nginx() {
  # Prefer the bootstrap wrapper (/usr/local/bin/nginx → sudo /usr/sbin/nginx).
  if [[ -x /usr/local/bin/nginx ]]; then
    /usr/local/bin/nginx "$@"
    return $?
  fi
  if sudo -n /usr/sbin/nginx "$@" 2>/dev/null; then
    return 0
  fi
  if command -v nginx >/dev/null 2>&1; then
    nginx "$@"
    return $?
  fi
  if [[ -x /usr/sbin/nginx ]]; then
    /usr/sbin/nginx "$@"
    return $?
  fi
  err "nginx binary not found"
  return 1
}

write_nginx_upstream() {
  local src="$1"
  local dest="$2"
  if cp "$src" "$dest" 2>/dev/null; then
    return 0
  fi
  if sudo -n cp "$src" "$dest" 2>/dev/null; then
    sudo -n chown "$(id -un):$(id -gn)" "$dest" 2>/dev/null || true
    return 0
  fi
  err "Cannot write $dest (permission denied)"
  err "Run docker-compose/deploy/SERVER-BOOTSTRAP.md section 6 on the VPS (chown upstream + nginx sudo wrapper)"
  return 1
}

# Keep the outgoing build's hashed SPA chunks reachable after its slot stops.
#
# Why: a browser tab opened before a deploy keeps requesting the chunk names of
# the build it loaded. Without this, those 404 the moment the old slot stops,
# and the client's chunk-error handler reloads the page — which used to kill a
# message the user had just sent (T-031). nginx serves this archive only when
# the live slot answers 404 (see docker-compose/deploy/nginx/panachat-site.example.conf).
#
# Best effort: an archive failure is logged and never fails the deploy.
archive_slot_assets() {
  local service="$1" dir dest
  if [[ "${PANACHAT_SKIP_ASSET_ARCHIVE:-0}" == "1" ]]; then
    log "Skipping SPA asset archive (PANACHAT_SKIP_ASSET_ARCHIVE=1)"
    return 0
  fi
  for dir in "${SPA_ASSET_DIRS[@]}"; do
    dest="$ASSET_ARCHIVE_DIR/$dir/assets"
    if ! mkdir -p "$dest" 2>/dev/null; then
      err "Cannot create $dest — outgoing SPA chunks not archived"
      return 0
    fi
    # `docker cp` keeps the image's file times (the build time), which is what
    # the age-based prune below measures.
    if ! docker cp "$service:/app/public/$dir/assets/." "$dest/" >/dev/null 2>&1; then
      log "No $dir/assets archived from $service (missing or copy failed)"
    fi
  done
  chmod -R a+rX "$ASSET_ARCHIVE_DIR" 2>/dev/null || true
  find "$ASSET_ARCHIVE_DIR" -type f -mtime +"$ASSET_ARCHIVE_DAYS" -delete 2>/dev/null || true
  log "Archived SPA chunks from $service → $ASSET_ARCHIVE_DIR (older than ${ASSET_ARCHIVE_DAYS}d pruned)"
}

flip_nginx() {
  local slot="$1"
  if [[ "${PANACHAT_SKIP_NGINX:-0}" == "1" ]]; then
    log "Skipping nginx flip (PANACHAT_SKIP_NGINX=1)"
    return 0
  fi
  local src="$DEPLOY_DIR/nginx/${NGINX_TEMPLATE_PREFIX}.${slot}.conf"
  if [[ ! -f "$src" ]]; then
    err "Missing nginx template: $src"
    return 1
  fi
  if [[ ! -d "$(dirname "$NGINX_UPSTREAM")" ]]; then
    err "Nginx upstream dir missing: $(dirname "$NGINX_UPSTREAM") — set PANACHAT_NGINX_UPSTREAM_FILE or PANACHAT_SKIP_NGINX=1"
    return 1
  fi
  log "Flipping nginx upstream → $slot ($src → $NGINX_UPSTREAM)"
  if ! write_nginx_upstream "$src" "$NGINX_UPSTREAM"; then
    return 1
  fi
  if ! run_nginx -t; then
    err "nginx -t failed — upstream not switched"
    return 1
  fi
  if ! run_nginx -s reload; then
    err "nginx reload failed — upstream file updated but traffic may be stale"
    return 1
  fi
}

# Keep the newest <keep> images of <image-ref>'s repository (docker images lists
# newest first). Rows are one per tag, so count distinct IDs: an image tagged
# both :canary and :<sha> is one image. `docker rmi` refuses an image that a
# container (running or stopped slot) still uses, so those survive.
prune_repo_images() {
  local repo="${1%:*}" keep="$2" id ref
  [[ -n "$repo" ]] || return 0
  local -A rank=()
  local -a stale=()
  while read -r id ref; do
    [[ -n "$id" ]] || continue
    [[ -v "rank[$id]" ]] || rank[$id]=${#rank[@]}
    if ((rank[$id] >= keep)); then
      # An untagged row can only be removed by ID.
      [[ "$ref" == *:"<none>" ]] && ref="$id"
      stale+=("$ref")
    fi
  done < <(docker images "$repo" --format '{{.ID}} {{.Repository}}:{{.Tag}}' 2>/dev/null)
  ((${#stale[@]} > 0)) || return 0
  log "Pruning old $repo images (keep $keep)"
  for ref in "${stale[@]}"; do
    docker rmi "$ref" 2>/dev/null || true
  done
}

# prune_repo_images only sees tagged rows: the containerd image store does not
# list an untagged image under `docker images <repo>`, so every image left behind
# when a tag moved to a newer build (the old :canary control plane) stayed on
# disk (11 images on prod, 2026-09-23). `docker image prune` without -a removes
# only untagged images that no container, running or stopped, references; the
# title label limits it to our images, never postgres, redis, stalwart, …
# Cleanup must not fail a deploy that already moved traffic.
prune_dangling_images() {
  local title out
  for title in "${IMAGE_TITLES[@]}"; do
    if out="$(timeout -k 10 "$PRUNE_TIMEOUT" docker image prune -f \
      --filter "label=org.opencontainers.image.title=$title" 2>&1)"; then
      log "Untagged $title images: ${out##*$'\n'}"
    else
      err "Pruning untagged $title images failed (ignored): ${out##*$'\n'}"
    fi
  done
}

image_sha_tag() {
  local image="$1"
  if [[ "$image" == *:* ]]; then
    echo "${image##*:}"
  else
    echo "$image"
  fi
}

require_env_files() {
  if [[ ! -f "$APP_ENV_FILE" ]]; then
    err "Missing app env file: $APP_ENV_FILE (copy from .env.example.panachat or .env.example.preview)"
    exit 1
  fi
  if [[ ! -f "$INFRA_ENV_FILE" ]]; then
    err "Missing infra env file: $INFRA_ENV_FILE"
    exit 1
  fi
}

cmd_status() {
  load_infra_defaults
  load_state
  if [[ -f "$APP_ENV_FILE" ]]; then
    # shellcheck disable=SC1090
    set -a
    # shellcheck disable=SC1090
    source "$APP_ENV_FILE"
    set +a
  fi
  local live_port live_http cp_code cp_name fp_file fp_users
  live_port="$(slot_port "${CURRENT_SLOT:-blue}")"
  live_http="$(curl -sS -o /dev/null -w '%{http_code}' --max-time 5 "http://127.0.0.1:${live_port}/signin" 2>/dev/null || echo 000)"
  cp_name="${PANACHAT_STACK}-control-plane"
  cp_code="$(curl -sS -o /dev/null -w '%{http_code}' --max-time 5 "http://127.0.0.1:${CONTROL_PLANE_PORT}/health" 2>/dev/null || echo 000)"
  fp_file="$(fingerprint_file)"
  fp_users="$(grep -E '^users=' "$fp_file" 2>/dev/null | head -1 | cut -d= -f2- || echo none)"

  echo "PANACHAT_ENV=$PANACHAT_ENV"
  echo "PANACHAT_STACK=$PANACHAT_STACK"
  echo "PANACHAT_VOLUME_PREFIX=$PANACHAT_VOLUME_PREFIX"
  echo "APP_ENV_FILE=$APP_ENV_FILE"
  echo "INFRA_ENV_FILE=$INFRA_ENV_FILE"
  echo "State file: $STATE_FILE"
  echo "CURRENT_SLOT=${CURRENT_SLOT:-}"
  echo "DEPLOYED_SHA=${DEPLOYED_SHA:-}"
  echo "PREVIOUS_SLOT=${PREVIOUS_SLOT:-}"
  echo "PREVIOUS_SHA=${PREVIOUS_SHA:-}"
  echo "PANACHAT_IMAGE=${PANACHAT_IMAGE:-}"
  echo "PORTS blue=$PORT_BLUE green=$PORT_GREEN control-plane=$CONTROL_PLANE_PORT"
  echo "HTTP /signin (slot ${CURRENT_SLOT:-?} :${live_port}): $live_http"
  echo "Control plane /health (:${CONTROL_PLANE_PORT}): $cp_code  container=$(docker inspect -f '{{.State.Status}}' "$cp_name" 2>/dev/null || echo missing)"
  echo "Users: $(postgres_user_count)"
  echo "Platform admins: $(postgres_admin_count)"
  echo "DB fingerprint users: $fp_users  ($fp_file)"
  echo ""
  docker ps --filter "name=${PANACHAT_STACK}-" --format 'table {{.Names}}\t{{.Status}}\t{{.Ports}}' || true
}

# Bootstrap starts migrations without an active image for the compatibility
# check. A missing state file alone cannot prove that this is a new stack.
require_fresh_stack() {
  local containers volumes name
  if [[ -e "$STATE_FILE" ]]; then
    err "Deployment state already exists. Use deploy for an existing stack."
    return 1
  fi
  containers="$(docker ps -a --format '{{.Names}}')" || {
    err "Cannot verify existing containers. Bootstrap stopped."
    return 1
  }
  for name in "$PANACHAT_STACK-blue" "$PANACHAT_STACK-green" "$PANACHAT_STACK-postgres"; do
    if grep -Fxq -- "$name" <<<"$containers"; then
      err "Existing stack container $name. Check the active release and use deploy."
      return 1
    fi
  done
  volumes="$(docker volume ls --format '{{.Name}}')" || {
    err "Cannot verify existing volumes. Bootstrap stopped."
    return 1
  }
  if grep -Fxq -- "${PANACHAT_VOLUME_PREFIX}_postgres_data" <<<"$volumes"; then
    err "Existing database volume. Preserve it and verify the release and backup before recovery."
    return 1
  fi
}

cmd_bootstrap() {
  local image="${1:-}"
  if [[ -z "$image" ]]; then
    image="${PANACHAT_IMAGE:-}"
  fi
  if [[ -z "$image" ]]; then
    err "bootstrap requires image: PANACHAT_ENV=$PANACHAT_ENV $0 bootstrap ghcr.io/<owner>/panachat:<sha>"
    exit 1
  fi
  require_env_files
  load_infra_defaults
  require_fresh_stack || exit 1
  verify_skill_archive_dir
  ensure_state_dir
  record_deploy_inputs blue
  set_image_env "$image"
  log "Starting data plane + ${PANACHAT_STACK}-blue"
  compose up -d postgresql redis rustfs rustfs-init searxng
  compose_with_profile slot-blue up -d --no-deps panachat-blue
  set_network_alias "$(slot_service blue)"
  wait_healthy blue
  verify_slot_spa "$PORT_BLUE"
  verify_skill_archive_dir "$(slot_service blue)"
  flip_nginx blue
  write_state blue "$(image_sha_tag "$image")" "" ""
  record_traffic_change
  save_db_fingerprint
  deploy_control_plane
  log "Bootstrap complete — active slot=blue stack=$PANACHAT_STACK"
}

# 0147 replaces the workspace-wide unique index with partial indexes.
# Both slots use one database, including while a failed rollout is unwinding.
# The bridge understands both shapes and is the oldest safe rollback target.
check_panaken_images() {
  [[ "$PANACHAT_ENV" == canary && -f "$STATE_DIR/panaken.enabled" ]] || return 0
  local image
  for image in "$1" "$2"; do
    if [[ -z "$image" || "$(docker image inspect --format '{{index .Config.Labels "io.panafor.panaken"}}' "$image")" != 1 ]]; then
      err "A Panaken-capable chat and control-plane image are both required"
      return 1
    fi
  done
}

check_permission_transition() {
  local active incoming label='{{index .Config.Labels "io.panafor.permission-schema"}}'
  active="$(docker inspect -f "$label" "$1")" || return 1
  incoming="$(docker image inspect -f "$label" "$2")" || return 1
  [[ "$active" != '<no value>' ]] || active=''
  [[ "$incoming" != '<no value>' ]] || incoming=''
  case "${active:-legacy}:${incoming:-legacy}" in
    legacy:legacy|legacy:bridge|bridge:bridge|bridge:member|member:bridge|member:member) return 0 ;;
    *) err "Incompatible permission schema transition ($active to $incoming). Deploy the 0147 bridge release first."
       return 1 ;;
  esac
}

cmd_deploy() {
  local image="${1:-}"
  if [[ -z "$image" ]]; then
    err "deploy requires image ref"
    usage 1
  fi

  require_env_files
  load_infra_defaults
  load_state
  local active="$CURRENT_SLOT"
  local inactive
  inactive="$(other_slot "$active")"
  local active_svc inactive_svc
  active_svc="$(slot_service "$active")"
  inactive_svc="$(slot_service "$inactive")"
  local inactive_profile inactive_compose
  inactive_profile="$(slot_profile "$inactive")"
  inactive_compose="$(slot_compose_service "$inactive")"
  local prev_sha="${DEPLOYED_SHA:-}"

  record_deploy_inputs "$active"
  log "Active=$active → deploying $image onto $inactive (stack=$PANACHAT_STACK)"

  if [[ "$PANACHAT_ENV" == canary ]]; then
    PANACHAT_IMAGE="$image" resolve_canary_storage || exit 1
  fi
  assert_db_fingerprint_matches
  verify_skill_archive_dir
  if [[ "$PANACHAT_ENV" == canary && "${PANACHAT_SKIP_BACKUP:-0}" == 1 ]]; then
    err "A pre-deploy backup is required on canary"
    exit 1
  fi
  # Pull both images while the pre-deploy backup runs: a pull only touches
  # the local image store, and no slot starts (migrations included) until
  # the backup and both pulls have succeeded. A registry failure must abort
  # before the infra .env or any slot changes, so chat and the control
  # plane stay on one release.
  pull_with_retry "$image" &
  local app_pull_pid=$!
  local cp_pull_pid=""
  if [[ -n "${PANACHAT_CONTROL_PLANE_IMAGE:-}" ]]; then
    ( pull_with_retry "$PANACHAT_CONTROL_PLANE_IMAGE" ) &
    cp_pull_pid=$!
  fi
  if ! run_backup; then
    kill "$app_pull_pid" ${cp_pull_pid:+"$cp_pull_pid"} 2>/dev/null || true
    err "Pre-deploy backup failed. Leaving both slots untouched."
    exit 1
  fi
  if ! wait "$app_pull_pid"; then
    err "App image pull failed. Leaving both slots untouched."
    exit 1
  fi
  if [[ -n "$cp_pull_pid" ]]; then
    if ! wait "$cp_pull_pid"; then
      err "Control-plane image pull failed. Leaving both slots untouched."
      exit 1
    fi
    # Set here, in the parent shell: the background subshell's copy is lost,
    # and deploy_control_plane must not pull the same image a second time.
    CONTROL_PLANE_PULLED="$PANACHAT_CONTROL_PLANE_IMAGE"
  fi
  check_panaken_images "$image" "${PANACHAT_CONTROL_PLANE_IMAGE:-}" || exit 1
  check_permission_transition "$active_svc" "$image" || exit 1

  export PANACHAT_IMAGE="$image"
  sync_app_url_to_slot "$inactive"
  trap "sync_app_url_to_slot $active" EXIT

  log "Starting inactive slot $inactive_svc"
  compose_with_profile "$inactive_profile" up -d --no-deps --force-recreate --pull never "$inactive_compose"

  if ! wait_healthy "$inactive"; then
    err "New slot unhealthy — leaving traffic on $active; stopping $inactive_svc"
    compose_with_profile "$inactive_profile" stop "$inactive_compose" || true
    exit 1
  fi

  # Read-only migration-ledger evidence (docker.cjs): what the dual-journal runner would do.
  local ledger_preview
  ledger_preview="$(docker logs "$inactive_svc" 2>&1 | grep -F '[Database] dual-journal' | tail -n 1 || true)"
  log "Migration ledger: ${ledger_preview:-no dual-journal line in $inactive_svc logs}"

  if ! verify_slot_spa "$(slot_port "$inactive")" || ! verify_skill_archive_dir "$inactive_svc"; then
    err "Slot verification failed — leaving traffic on $active; stopping $inactive_svc"
    compose_with_profile "$inactive_profile" stop "$inactive_compose" || true
    exit 1
  fi

  # Before the flip, while the outgoing slot still serves its chunks: open tabs
  # on that build fall back to the archive once nginx points at the new slot.
  archive_slot_assets "$active_svc"

  set_network_alias "$inactive_svc"
  if ! flip_nginx "$inactive"; then
    err "Nginx flip failed — restoring $active and clearing the new alias"
    flip_nginx "$active" || err "Could not restore the previous nginx upstream file"
    clear_network_alias "$inactive_svc" || true
    set_network_alias "$active_svc" || true
    compose_with_profile "$inactive_profile" stop "$inactive_compose" || true
    exit 1
  fi

  trap - EXIT
  write_state "$inactive" "$(image_sha_tag "$image")" "$active" "$prev_sha"
  record_traffic_change
  set_image_env "$image"

  log "Stopping old slot $active_svc"
  local active_profile active_compose
  active_profile="$(slot_profile "$active")"
  active_compose="$(slot_compose_service "$active")"
  compose_with_profile "$active_profile" stop "$active_compose" || true
  clear_network_alias "$active_svc" || true

  save_db_fingerprint
  prune_repo_images "$image" "$IMAGE_KEEP"
  deploy_control_plane
  prune_dangling_images

  if [[ -n "${PANACHAT_PUBLIC_URL:-}" ]]; then
    local verify="$ROOT/.agents/skills/self-host-deploy/scripts/verify-deployment.sh"
    if [[ -x "$verify" ]]; then
      log "Verifying public URL ${PANACHAT_PUBLIC_URL}"
      bash "$verify" "$PANACHAT_PUBLIC_URL" "$inactive_svc" || true
    fi
  fi

  log "Deploy complete — active slot=$inactive image=$image"
}

cmd_rollback() {
  require_env_files
  load_infra_defaults
  load_state
  if [[ -z "${PREVIOUS_SHA:-}" ]]; then
    err "No PREVIOUS_SHA in $STATE_FILE — cannot rollback"
    exit 1
  fi

  local image_repo
  image_repo="$(grep -E '^PANACHAT_IMAGE=' "$INFRA_ENV_FILE" 2>/dev/null | cut -d= -f2- | sed 's/:.*//' || true)"
  if [[ -z "$image_repo" ]]; then
    err "Cannot resolve image repository from $INFRA_ENV_FILE"
    exit 1
  fi
  local image="${image_repo}:${PREVIOUS_SHA}"
  log "Rolling back to $image"
  cmd_deploy "$image"
}

main() {
  local cmd="${1:-}"
  shift || true
  case "$cmd" in
    deploy) cmd_deploy "${1:-}" ;;
    rollback) cmd_rollback ;;
    bootstrap) cmd_bootstrap "${1:-}" ;;
    status) cmd_status ;;
    backup) require_env_files; load_infra_defaults; run_backup daily ;;
    -h|--help|help) usage 0 ;;
    *) usage 1 ;;
  esac
}

# Sourced by scripts/panachat-deploy-remote.test.sh for its functions.
if [[ "${BASH_SOURCE[0]}" == "$0" ]]; then
  main "$@"
fi
