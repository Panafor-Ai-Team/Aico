#!/usr/bin/env bash
# Backup / restore PanaChat / Aico deploy data (Postgres dump + RustFS uploads).
#
# Postgres/Redis/RustFS live in Docker named volumes (moz local deploys).
# Dumps go through `docker exec … pg_dump` and a volume tar for RustFS.
#
# Usage:
#   ./scripts/panachat-backup.sh                  # manual backup
#   ./scripts/panachat-backup.sh --reason daily
#   ./scripts/panachat-backup.sh --reason pre-deploy
#   ./scripts/panachat-backup.sh --restore FILE.sql.gz
#   ./scripts/panachat-backup.sh --install-cron    # daily 03:00 user crontab
#   ./scripts/panachat-backup.sh --list
#   ./scripts/panachat-backup.sh --prune-only
#
# Env (optional; also read from docker-compose/deploy/.env):
#   PANACHAT_DATA_DIR      default ~/.local/share/panachat-data
#   PANACHAT_BACKUP_DIR    default ~/.local/share/panachat-backups
#   LOBE_DB_NAME           default lobechat
#   POSTGRES_CONTAINER     default lobe-postgres
#   POSTGRES_VOLUME_NAME   default panachat_postgres_data
#   RUSTFS_VOLUME_NAME     default panachat_rustfs_data
#   RUSTFS_CONTAINER       default <POSTGRES_CONTAINER prefix>-rustfs (lobe-rustfs, panachat-rustfs)
#   PANACHAT_BACKUP_DOCKER_TIMEOUT=900  seconds before a hung docker exec/run is killed
#   PANACHAT_KEEP_DAILY=7        newest daily dumps kept
#   PANACHAT_KEEP_WEEKLY=4       newest Sunday daily dumps kept (extra)
#   PANACHAT_KEEP_MONTHLY=2      newest 1st-of-month daily dumps kept (extra)
#   PANACHAT_KEEP_PREDEPLOY=5    newest pre-deploy dumps kept
#   PANACHAT_KEEP_MANUAL=2       newest manual dumps kept
#   MOZ_SKIP_BACKUP=1              no-op exit 0 (used by moz)
#   MOZ_ALLOW_EMPTY_BACKUP=1       allow dump when live users=0 but fingerprint>0,
#                                  or when Postgres is down but fingerprint has users
#   MOZ_ALLOW_TMPFS_PGDATA=1       allow dump while PGDATA is tmpfs (dangerous)

set -euo pipefail

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
DEPLOY_DIR="$ROOT/docker-compose/deploy"
# shellcheck source=moz-pgdata-guards.sh
source "$ROOT/scripts/moz-pgdata-guards.sh"

PANACHAT_DATA_DIR="${PANACHAT_DATA_DIR:-$HOME/.local/share/panachat-data}"
PANACHAT_BACKUP_DIR="${PANACHAT_BACKUP_DIR:-$HOME/.local/share/panachat-backups}"
POSTGRES_CONTAINER="${POSTGRES_CONTAINER:-lobe-postgres}"
POSTGRES_VOLUME_NAME="${POSTGRES_VOLUME_NAME:-panachat_postgres_data}"
RUSTFS_VOLUME_NAME="${RUSTFS_VOLUME_NAME:-panachat_rustfs_data}"
LOBE_DB_NAME="${LOBE_DB_NAME:-lobechat}"

KEEP_DAILY="${PANACHAT_KEEP_DAILY:-7}"
KEEP_WEEKLY="${PANACHAT_KEEP_WEEKLY:-4}"
KEEP_MONTHLY="${PANACHAT_KEEP_MONTHLY:-2}"
KEEP_PREDEPLOY="${PANACHAT_KEEP_PREDEPLOY:-5}"
KEEP_MANUAL="${PANACHAT_KEEP_MANUAL:-2}"

REASON="manual"
DO_INSTALL_CRON=0
DO_LIST=0
DO_PRUNE_ONLY=0
STRICT=0
RESTORE_FILE=""

load_deploy_env() {
  # Honor PANACHAT_INFRA_ENV_FILE (set by panachat-deploy-remote.sh for the
  # active stack) so preview deploys never read prod's data dir / fingerprint.
  local envf="${PANACHAT_INFRA_ENV_FILE:-$DEPLOY_DIR/.env}"
  [[ -f "$envf" ]] || return 0
  local key val
  for key in PANACHAT_DATA_DIR PANACHAT_BACKUP_DIR LOBE_DB_NAME POSTGRES_CONTAINER POSTGRES_VOLUME_NAME RUSTFS_VOLUME_NAME RUSTFS_CONTAINER; do
    val="$(grep -E "^${key}=" "$envf" 2>/dev/null | cut -d= -f2- || true)"
    if [[ -n "$val" ]]; then
      printf -v "$key" '%s' "$val"
    fi
  done
}

usage() {
  cat <<EOF
Usage: panachat-backup.sh [options]

Options:
  --reason <daily|pre-deploy|manual>   Tag for this run (default: manual)
  --restore <file.sql.gz>              Restore into a separate, empty database created from template0
  --install-cron                       Install daily 03:00 user crontab entry
  --list                               List backup files
  --prune-only                         Only apply retention (no new dump)
  --strict                             Require Postgres and verify both named volumes before deploy
  -h, --help                           Show help

Postgres / Redis / RustFS storage (moz local):
  Postgres volume: ${POSTGRES_VOLUME_NAME}
  RustFS volume:   ${RUSTFS_VOLUME_NAME}
  Fingerprint:     \$PANACHAT_DATA_DIR/.moz-db-fingerprint

Retention (count-based per reason; keepers from the same files):
  daily:      newest ${KEEP_DAILY} daily dumps
  weekly:     newest ${KEEP_WEEKLY} Sunday daily dumps (extra)
  monthly:    newest ${KEEP_MONTHLY} 1st-of-month daily dumps (extra)
  pre-deploy: newest ${KEEP_PREDEPLOY} pre-deploy dumps
  manual:     newest ${KEEP_MANUAL} manual dumps

Skip: MOZ_SKIP_BACKUP=1
EOF
}

while [[ $# -gt 0 ]]; do
  case "$1" in
    --reason)
      REASON="${2:-}"
      shift 2
      ;;
    --reason=*)
      REASON="${1#*=}"
      shift
      ;;
    --restore)
      RESTORE_FILE="${2:-}"
      shift 2
      ;;
    --restore=*)
      RESTORE_FILE="${1#*=}"
      shift
      ;;
    --install-cron)
      DO_INSTALL_CRON=1
      shift
      ;;
    --list)
      DO_LIST=1
      shift
      ;;
    --prune-only)
      DO_PRUNE_ONLY=1
      shift
      ;;
    --strict)
      STRICT=1
      shift
      ;;
    -h|--help)
      usage
      exit 0
      ;;
    *)
      echo "Error: unknown option: $1 (try --help)" >&2
      exit 2
      ;;
  esac
done

case "$REASON" in
  daily|pre-deploy|manual) ;;
  *)
    echo "Error: --reason must be daily, pre-deploy, or manual (got: $REASON)" >&2
    exit 2
    ;;
esac

REQUIRE_DEPLOY_BACKUP=0
if [[ "$REASON" == pre-deploy && "$STRICT" == 1 && -z "$RESTORE_FILE" ]]; then
  REQUIRE_DEPLOY_BACKUP=1
  # Local recovery overrides must never turn a production backup into a no-op.
  if [[ "${MOZ_SKIP_BACKUP:-}" == 1 ]]; then
    echo "Error: cannot skip a required pre-deploy backup" >&2
    exit 1
  fi
  MOZ_ALLOW_EMPTY_BACKUP=0
  MOZ_ALLOW_TMPFS_PGDATA=0
elif [[ "${MOZ_SKIP_BACKUP:-}" == "1" && -z "$RESTORE_FILE" ]]; then
  echo "==> Backup skipped (MOZ_SKIP_BACKUP=1)"
  exit 0
fi

load_deploy_env
RUSTFS_CONTAINER="${RUSTFS_CONTAINER:-${POSTGRES_CONTAINER%-postgres}-rustfs}"
DOCKER_TIMEOUT="${PANACHAT_BACKUP_DOCKER_TIMEOUT:-900}"

stamp="$(date +%Y%m%d-%H%M%S)"
day="$(date +%Y-%m-%d)"
dow="$(date +%u)" # 1=Mon … 7=Sun
dom="$(date +%d)"

mkdir -p "$PANACHAT_BACKUP_DIR"

install_cron() {
  local script="$ROOT/scripts/panachat-backup.sh"
  local log="$PANACHAT_BACKUP_DIR/backup.log"
  # Capture the effective dirs/env: bare defaults (~/.local/share) are wrong
  # on the server, where deploys export /var/lib/panachat/* explicitly.
  local line="0 3 * * * PANACHAT_BACKUP_DIR=$PANACHAT_BACKUP_DIR PANACHAT_DATA_DIR=$PANACHAT_DATA_DIR PANACHAT_INFRA_ENV_FILE=${PANACHAT_INFRA_ENV_FILE:-$DEPLOY_DIR/.env} $script --reason daily >>$log 2>&1"
  local existing
  existing="$(crontab -l 2>/dev/null || true)"
  if printf '%s\n' "$existing" | grep -Fq "$script"; then
    echo "==> Cron already installed for $script"
    printf '%s\n' "$existing" | grep -F "$script" || true
    return 0
  fi
  {
    printf '%s\n' "$existing"
    echo "$line"
  } | grep -v '^$' | crontab -
  echo "==> Installed daily backup cron (03:00):"
  echo "    $line"
  echo "    Log: $log"
}

list_backups() {
  echo "Backup dir: $PANACHAT_BACKUP_DIR"
  if compgen -G "$PANACHAT_BACKUP_DIR/panachat-*" >/dev/null; then
    ls -lh "$PANACHAT_BACKUP_DIR"/panachat-* | sed 's|^|  |'
  else
    echo "  (empty)"
  fi
}

container_running() {
  [[ "$(docker inspect -f '{{.State.Status}}' "$1" 2>/dev/null || echo missing)" == "running" ]]
}

postgres_running() {
  container_running "$POSTGRES_CONTAINER"
}

# Check the configured named volume at the actual Docker mount point.
require_backup_volume() {
  local container="$1" destination="$2" expected="$3" actual
  actual="$(docker inspect --format "{{range .Mounts}}{{if eq .Destination \"$destination\"}}{{.Name}}{{end}}{{end}}" "$container")" || return 1
  if [[ -z "$actual" || "$actual" != "$expected" ]]; then
    echo "Error: unexpected storage at $container:$destination. Check the mounted volume before deploying." >&2
    return 1
  fi
}

# Prefer fast compression (-1) and parallel pigz when available on the host;
# keeps standard .sql.gz / .tar.gz output while avoiding single-threaded -6 stalls.
gzip_compress() {
  if command -v pigz >/dev/null 2>&1; then
    pigz -1 -c
  else
    gzip -1 -c
  fi
}

gzip_decompress() {
  if command -v pigz >/dev/null 2>&1; then
    pigz -dc -- "$@"
  else
    gzip -dc -- "$@"
  fi
}

# Archive the RustFS volume as rustfs/… into $1. Exit 2 = volume has no files.
# Prefer exec into the running RustFS container: no new container, no network.
# A wedged dockerd can drop docker0 and lose exit events of new containers, so
# `docker run` is only the fallback, and both are bounded by a timeout.
archive_rustfs_volume() {
  local out="$1"
  # shellcheck disable=SC2016
  local pack='first="$(find "$1" -type f ! -path "*/.*" -print -quit)" || exit 1
    [ -n "$first" ] || [ "${2:-0}" = 1 ] || exit 2
    d="$(mktemp -d)" && ln -s "$1" "$d/rustfs" && GZIP=-1 tar -C "$d" -chzf - rustfs; rc=$?; rm -rf "$d"; [ "$rc" = 0 ]'
  if container_running "$RUSTFS_CONTAINER"; then
    echo "    via: docker exec $RUSTFS_CONTAINER"
    timeout "$DOCKER_TIMEOUT" docker exec "$RUSTFS_CONTAINER" sh -c "$pack" sh /data "$REQUIRE_DEPLOY_BACKUP" >"$out"
    return
  fi
  # Only fall back to the legacy bind when Docker confirms the named volume is absent.
  local volumes
  volumes="$(docker volume ls --format '{{.Name}}')" || return 1
  if ! grep -Fxq "$RUSTFS_VOLUME_NAME" <<<"$volumes"; then
    if (( REQUIRE_DEPLOY_BACKUP )); then return 1; fi
    local legacy="$PANACHAT_DATA_DIR/rustfs" first_file
    [[ -d "$legacy" ]] || return 2
    first_file="$(find "$legacy" -type f ! -path '*/.*' -print -quit)" || return 1
    [[ -n "$first_file" ]] || return 2
    tar -C "$PANACHAT_DATA_DIR" -czf "$out" rustfs || return 1
    return 0
  fi
  echo "    via: docker run alpine (--network none)"
  timeout "$DOCKER_TIMEOUT" docker run --rm --network none -v "$RUSTFS_VOLUME_NAME:/rustfs:ro" \
    alpine sh -c "$pack" sh /rustfs "$REQUIRE_DEPLOY_BACKUP" >"$out"
}

fingerprint_file() {
  echo "$PANACHAT_DATA_DIR/.moz-db-fingerprint"
}

load_fingerprint_users() {
  local file
  file="$(fingerprint_file)"
  [[ -f "$file" ]] || return 1
  grep -E '^users=' "$file" 2>/dev/null | head -1 | cut -d= -f2-
}

postgres_pgdata_fstype() {
  docker exec "$POSTGRES_CONTAINER" sh -c \
    'df -T /var/lib/postgresql/data 2>/dev/null | awk "NR==2{print \$2}"' 2>/dev/null || echo unknown
}

postgres_user_count() {
  docker exec "$POSTGRES_CONTAINER" psql -U postgres -d "$LOBE_DB_NAME" -Atc \
    "SELECT count(*) FROM users;" 2>/dev/null || echo "?"
}

# Refuse dumps that would archive a known-bad empty/tmpfs DB as if it were healthy.
assert_postgres_safe_to_dump() {
  local fstype="$1" live_users="$2" fp_users

  if (( REQUIRE_DEPLOY_BACKUP )) && [[ ! "$live_users" =~ ^[0-9]+$ || -z "$fstype" || "$fstype" == unknown ]]; then
    echo "Error: could not verify the database user count or storage before deployment" >&2
    return 1
  fi
  if moz_should_refuse_tmpfs_dump "$fstype" "${MOZ_ALLOW_TMPFS_PGDATA:-0}"; then
    cat >&2 <<EOF
Error: refusing backup — Postgres PGDATA is on $fstype (empty RAM disk).

  A dump now would archive an empty DB and can look like "data was deleted".
  Fix the mount (moz -k && moz -d), then retry. Override only if intentional:
    MOZ_ALLOW_TMPFS_PGDATA=1 moz -B
EOF
    return 1
  fi
  if moz_is_tmpfs_pgdata "$fstype"; then
    echo "==> Warning: PGDATA is $fstype — dumping anyway (MOZ_ALLOW_TMPFS_PGDATA=1)"
  fi

  fp_users="$(load_fingerprint_users || true)"
  if moz_should_refuse_empty_backup "$live_users" "$fp_users" "${MOZ_ALLOW_EMPTY_BACKUP:-0}"; then
    cat >&2 <<EOF
Error: refusing backup — live users=0 but last healthy fingerprint had $fp_users users.

  This usually means Postgres is on a bad/empty mount. Do not treat this dump as recovery.
  Recover first (moz -k && moz -d), or override:
    MOZ_ALLOW_EMPTY_BACKUP=1 moz -B
EOF
    return 1
  fi
  if [[ "$fp_users" =~ ^[0-9]+$ && "$fp_users" -gt 0 ]] \
    && [[ "$live_users" =~ ^[0-9]+$ && "$live_users" -eq 0 ]]; then
    echo "==> Warning: live users=0 but fingerprint users=$fp_users — dumping anyway (MOZ_ALLOW_EMPTY_BACKUP=1)"
  fi

  echo "    PGDATA fs=$fstype  users=${live_users}  volume=${POSTGRES_VOLUME_NAME}"
}

restore_sql_dump() {
  local file="$1"
  local live_users fstype check_empty

  if [[ -z "$file" ]]; then
    echo "Error: --restore requires a .sql.gz path" >&2
    exit 2
  fi
  if [[ ! -f "$file" ]]; then
    echo "Error: restore file not found: $file" >&2
    exit 1
  fi
  if [[ "$file" != *.sql.gz && "$file" != *.sql ]]; then
    echo "Error: restore file must be .sql.gz or .sql (got: $file)" >&2
    exit 2
  fi
  if ! postgres_running; then
    echo "Error: Postgres '$POSTGRES_CONTAINER' is not running — start with: moz" >&2
    exit 1
  fi

  fstype="$(postgres_pgdata_fstype)"
  if moz_is_tmpfs_pgdata "$fstype"; then
    cat >&2 <<EOF
Error: refusing restore — PGDATA is on $fstype. Fix the mount first:
  moz -k && moz -d
EOF
    exit 1
  fi

  if [[ ! -s "$file" ]] || { [[ "$file" == *.sql.gz ]] && ! gzip -t -- "$file"; }; then
    echo "Error: missing data or invalid compressed SQL archive" >&2
    exit 1
  fi

  # The default ParadeDB template can already contain schemas in the dump.
  # Check inside the restore transaction. Never apply a partial dump to a
  # populated target or suggest deleting the current database to make it fit.
  check_empty="$(cat <<'SQL'
DO $guard$
BEGIN
  IF EXISTS (
    SELECT 1 FROM pg_namespace
    WHERE nspname NOT IN ('public', 'information_schema') AND nspname !~ '^pg_'
  ) OR EXISTS (
    SELECT 1 FROM pg_class WHERE relnamespace = 'public'::regnamespace
  ) OR EXISTS (
    SELECT 1 FROM pg_extension WHERE extname <> 'plpgsql'
  ) THEN
    RAISE EXCEPTION 'Restore needs a separate empty database created from template0. Keep the existing database intact.';
  END IF;
END
$guard$;
SQL
)"
  echo "==> Restoring into $POSTGRES_CONTAINER / db=$LOBE_DB_NAME"
  echo "    Volume: $POSTGRES_VOLUME_NAME (fs=$fstype)"
  local -a restore=(docker exec -i "$POSTGRES_CONTAINER" psql -X -U postgres -d "$LOBE_DB_NAME"
    -v ON_ERROR_STOP=1 --single-transaction --command="$check_empty" --file=-)
  if [[ "$file" == *.sql.gz ]]; then
    gzip -dc -- "$file" | "${restore[@]}"
  else
    "${restore[@]}" <"$file"
  fi

  live_users="$(postgres_user_count)"
  echo "==> Restore finished. Live users now: $live_users"
  echo "    Tip: moz -i   # refresh status / fingerprint on next healthy deploy"
}

# Parse panachat-YYYYMMDD-HHMMSS-<reason>.(sql.gz|rustfs.tar.gz|meta.txt)
# Sets: _ymd _reason_tag _kind  (kind=sql|rustfs|meta)
parse_backup_name() {
  local base="$1"
  _ymd=""
  _reason_tag=""
  _kind=""
  if [[ "$base" =~ ^panachat-([0-9]{8})-[0-9]{6}-([a-z-]+)\.sql\.gz$ ]]; then
    _ymd="${BASH_REMATCH[1]}"
    _reason_tag="${BASH_REMATCH[2]}"
    _kind="sql"
    return 0
  fi
  if [[ "$base" =~ ^panachat-([0-9]{8})-[0-9]{6}-([a-z-]+)\.rustfs\.tar\.gz$ ]]; then
    _ymd="${BASH_REMATCH[1]}"
    _reason_tag="${BASH_REMATCH[2]}"
    _kind="rustfs"
    return 0
  fi
  if [[ "$base" =~ ^panachat-([0-9]{8})-[0-9]{6}-([a-z-]+)\.meta\.txt$ ]]; then
    _ymd="${BASH_REMATCH[1]}"
    _reason_tag="${BASH_REMATCH[2]}"
    _kind="meta"
    return 0
  fi
  return 1
}

# Day-of-week (1=Mon..7=Sun) / day-of-month for a YYYYMMDD stamp.
stamp_dow() { date -d "${1:0:4}-${1:4:2}-${1:6:2}" +%u; }
stamp_dom() { date -d "${1:0:4}-${1:4:2}-${1:6:2}" +%d; }

# Keep the newest $2 stems (descending, deduped) of array $1.
keep_newest_group() {
  local -n _group="$1"
  local _n="$2" _i=0 _s
  ((${#_group[@]} > 0)) || return 0
  while IFS= read -r _s; do
    _i=$((_i + 1))
    (( _i > _n )) && break
    KEEP_STEMS+=("$_s")
  done < <(printf '%s\n' "${_group[@]}" | sort -ru)
}

# Build set of backup stems (panachat-YYYYMMDD-HHMMSS-reason) to keep.
# Count-based per reason: the old age/calendar rules applied to every
# reason, so pre-deploy dumps (several per day) were kept for the full
# daily window and accumulated unboundedly (173GB on prod by 2026-12-20).
compute_keep_stems() {
  local -a daily_all=() sunday_daily=() first_daily=() pre_deploy=() manual_all=()
  local f base stem
  KEEP_STEMS=()

  shopt -s nullglob
  # RustFS archives count too: a run without a SQL dump (Postgres down) must
  # not have its uploads archive pruned the moment it is written.
  for f in "$PANACHAT_BACKUP_DIR"/panachat-*.sql.gz "$PANACHAT_BACKUP_DIR"/panachat-*.rustfs.tar.gz; do
    base="$(basename "$f")"
    parse_backup_name "$base" || continue
    stem="${base%.sql.gz}"
    stem="${stem%.rustfs.tar.gz}"
    case "$_reason_tag" in
      daily)
        daily_all+=("$stem")
        if [[ "$(stamp_dow "$_ymd")" == "7" ]]; then sunday_daily+=("$stem"); fi
        if [[ "$(stamp_dom "$_ymd")" == "01" ]]; then first_daily+=("$stem"); fi
        ;;
      pre-deploy) pre_deploy+=("$stem") ;;
      *) manual_all+=("$stem") ;;
    esac
  done

  keep_newest_group daily_all "$KEEP_DAILY"
  keep_newest_group sunday_daily "$KEEP_WEEKLY"
  keep_newest_group first_daily "$KEEP_MONTHLY"
  keep_newest_group pre_deploy "$KEEP_PREDEPLOY"
  keep_newest_group manual_all "$KEEP_MANUAL"
}

stem_is_kept() {
  local needle="$1" s
  for s in "${KEEP_STEMS[@]:-}"; do
    [[ "$s" == "$needle" ]] && return 0
  done
  return 1
}

prune_backups() {
  compute_keep_stems

  local f base stem removed=0
  shopt -s nullglob
  for f in "$PANACHAT_BACKUP_DIR"/panachat-*.sql.gz \
    "$PANACHAT_BACKUP_DIR"/panachat-*.rustfs.tar.gz \
    "$PANACHAT_BACKUP_DIR"/panachat-*.meta.txt; do
    [[ -f "$f" ]] || continue
    base="$(basename "$f")"
    parse_backup_name "$base" || continue
    case "$_kind" in
      sql) stem="${base%.sql.gz}" ;;
      rustfs) stem="${base%.rustfs.tar.gz}" ;;
      meta) stem="${base%.meta.txt}" ;;
      *) continue ;;
    esac
    if stem_is_kept "$stem"; then
      continue
    fi
    rm -f "$f"
    removed=$((removed + 1))
    echo "  pruned: $base"
  done

  echo "==> Retention: removed $removed file(s) (daily≤${KEEP_DAILY}, weekly≤${KEEP_WEEKLY}, monthly≤${KEEP_MONTHLY}, pre-deploy≤${KEEP_PREDEPLOY}, manual≤${KEEP_MANUAL})"
  df -h "$PANACHAT_BACKUP_DIR" | tail -1
}

create_backup() {
  local base="panachat-${stamp}-${REASON}"
  local sql_path="$PANACHAT_BACKUP_DIR/${base}.sql.gz"
  local rustfs_path="$PANACHAT_BACKUP_DIR/${base}.rustfs.tar.gz"
  local live_users="?" fstype="?" fp_users="" rustfs_archived=0 rustfs_rc=0

  echo "==> Backup reason=$REASON"
  echo "    Data dir:   $PANACHAT_DATA_DIR"
  echo "    Backup dir: $PANACHAT_BACKUP_DIR"
  echo "    PG volume:     $POSTGRES_VOLUME_NAME"
  echo "    RustFS volume: $RUSTFS_VOLUME_NAME"

  if ! command -v docker >/dev/null 2>&1; then
    echo "Error: docker is required for SQL dumps" >&2
    exit 1
  fi

  if (( REQUIRE_DEPLOY_BACKUP )); then
    require_backup_volume "$POSTGRES_CONTAINER" /var/lib/postgresql/data "$POSTGRES_VOLUME_NAME"
    require_backup_volume "$RUSTFS_CONTAINER" /data "$RUSTFS_VOLUME_NAME"
  fi

  if ! postgres_running; then
    if (( STRICT == 1 )); then
      echo "Error: Postgres container '$POSTGRES_CONTAINER' is not running" >&2
      exit 1
    fi
    fp_users="$(load_fingerprint_users || true)"
    if [[ "$fp_users" =~ ^[0-9]+$ && "$fp_users" -gt 0 ]]; then
      if [[ "${MOZ_ALLOW_EMPTY_BACKUP:-}" == "1" ]]; then
        echo "==> Warning: Postgres not running but fingerprint users=$fp_users — continuing without SQL dump (MOZ_ALLOW_EMPTY_BACKUP=1)"
      else
        cat >&2 <<EOF
Error: refusing backup — Postgres is not running but last healthy fingerprint had $fp_users users.

  A pre-deploy dump would skip SQL and leave you without a recovery copy of the known-good DB.
  Start the stack (moz), then retry. Override only if intentional:
    MOZ_ALLOW_EMPTY_BACKUP=1 moz -B
EOF
        exit 1
      fi
    else
      echo "⚠️  Postgres not running — skipped SQL dump (start stack with: moz)"
    fi
  else
    live_users="$(postgres_user_count)"
    fstype="$(postgres_pgdata_fstype)"
    assert_postgres_safe_to_dump "$fstype" "$live_users"
    echo "==> Dumping database '$LOBE_DB_NAME' from $POSTGRES_CONTAINER"
    local sql_tmp
    sql_tmp="$(mktemp "${sql_path}.partial.XXXXXX")"
    if ! docker exec "$POSTGRES_CONTAINER" pg_dump -U postgres -d "$LOBE_DB_NAME" --no-owner --no-acl | gzip_compress >"$sql_tmp"; then
      rm -f "$sql_tmp"
      echo "Error: database dump failed" >&2
      return 1
    fi
    # Read to EOF to verify gzip's checksum as well as pg_dump's end marker.
    # PostgreSQL can append a short \unrestrict command after the marker.
    if (( REQUIRE_DEPLOY_BACKUP )) && ! gzip_decompress "$sql_tmp" | tail -c 4096 |
      LC_ALL=C grep -aFx -- '-- PostgreSQL database dump complete' >/dev/null; then
      rm -f "$sql_tmp"
      echo "Error: incomplete or unreadable pre-deploy database dump" >&2
      return 1
    fi
    mv "$sql_tmp" "$sql_path"
    echo "    SQL: $(basename "$sql_path") ($(du -h "$sql_path" | awk '{print $1}'))"
  fi

  archive_rustfs_volume "$rustfs_path" || rustfs_rc=$?
  if (( REQUIRE_DEPLOY_BACKUP && rustfs_rc == 2 )); then rustfs_rc=1; fi
  if [[ $rustfs_rc -eq 0 && ! -s "$rustfs_path" ]]; then rustfs_rc=1; fi
  if (( REQUIRE_DEPLOY_BACKUP && rustfs_rc == 0 )) && ! tar -tzf "$rustfs_path" rustfs/ >/dev/null; then
    echo "Error: unreadable pre-deploy RustFS archive or missing rustfs directory" >&2
    rustfs_rc=1
  fi
  if [[ $rustfs_rc -eq 0 ]]; then
    rustfs_archived=1
  else
    rm -f "$rustfs_path"
    if [[ $rustfs_rc -ne 2 ]]; then
      echo "Error: RustFS archive failed (exit $rustfs_rc) — uploads NOT backed up" >&2
    fi
  fi
  if [[ $rustfs_archived -eq 1 ]]; then
    echo "==> Archiving RustFS uploads"
    echo "    RustFS: $(basename "$rustfs_path") ($(du -h "$rustfs_path" | awk '{print $1}'))"
  elif [[ $rustfs_rc -eq 2 ]]; then
    echo "==> RustFS empty/missing — skipped"
  fi
  RUSTFS_FAILED=$(( rustfs_archived == 0 && rustfs_rc != 0 && rustfs_rc != 2 ))

  {
    echo "created_at=$(date -Iseconds)"
    echo "reason=$REASON"
    echo "day=$day dow=$dow dom=$dom"
    echo "data_dir=$PANACHAT_DATA_DIR"
    echo "postgres_volume=$POSTGRES_VOLUME_NAME"
    echo "rustfs_volume=$RUSTFS_VOLUME_NAME"
    echo "postgres_container=$POSTGRES_CONTAINER"
    echo "pgdata_fstype=$fstype"
    echo "users=$live_users"
    echo "db=$LOBE_DB_NAME"
    echo "host=$(hostname 2>/dev/null || echo unknown)"
  } >"$PANACHAT_BACKUP_DIR/${base}.meta.txt"
}

if [[ $DO_INSTALL_CRON -eq 1 ]]; then
  install_cron
  exit 0
fi

if [[ $DO_LIST -eq 1 ]]; then
  list_backups
  exit 0
fi

if [[ $DO_PRUNE_ONLY -eq 1 ]]; then
  prune_backups
  list_backups
  exit 0
fi

if [[ -n "$RESTORE_FILE" ]]; then
  restore_sql_dump "$RESTORE_FILE"
  exit 0
fi

RUSTFS_FAILED=0
create_backup
if [[ $RUSTFS_FAILED -eq 1 ]]; then
  echo "Error: backup incomplete — RustFS uploads were not archived (see above)" >&2
  exit 1
fi
prune_backups
list_backups
