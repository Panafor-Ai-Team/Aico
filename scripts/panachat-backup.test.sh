#!/usr/bin/env bash
# Regression tests for the RustFS archive step of panachat-backup.sh.
# Bug (prod, 2026-09-20): docker0 was missing on a wedged dockerd, so the
# networked `docker run alpine tar …` failed and the script logged
# "RustFS empty/missing — skipped". Daily backups silently lost uploads.
# The archive container must not need a network, and a real failure must
# fail the run instead of being reported as an empty volume.

set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
BACKUP="$SCRIPT_DIR/panachat-backup.sh"

fail() {
  echo "FAIL: $*" >&2
  exit 1
}

tmp="$(mktemp -d)"
trap 'rm -rf "$tmp"' EXIT

# Fake docker. FAKE_DOCKER_MODE:
#   exec        RustFS container is running; `docker exec` streams the archive
#   no-bridge   RustFS container is down; `docker run` without --network none
#               fails like a missing docker0
#   hang        RustFS container is down; `docker run` never returns (lost exit event)
#   empty       RustFS container is running but the volume has no files
#   broken      RustFS container is down; every `docker run` fails
mkdir -p "$tmp/bin"
cat >"$tmp/bin/docker" <<'EOF'
#!/usr/bin/env bash
archive() { printf 'fake-archive\n'; }
case "$1" in
  inspect)
    if [[ "$*" == *'.Mounts'* ]]; then
      case "${!#}" in
        *-postgres) echo "${FAKE_PG_MOUNT:-panachat_postgres_data}" ;;
        *-rustfs) echo "${FAKE_FILES_MOUNT:-panachat_rustfs_data}" ;;
      esac
      exit
    fi
    if [[ "${!#}" == *-postgres && "$FAKE_DOCKER_MODE" =~ ^(pg-good|pg-fail)$ ]]; then echo running; exit; fi
    if [[ "${!#}" == *-rustfs && "$FAKE_DOCKER_MODE" =~ ^(exec|empty|find-error|zero-output)$ ]]; then echo running; else echo exited; fi
    ;;
  volume) echo "${RUSTFS_VOLUME_NAME:-panachat_rustfs_data}"; exit 0 ;;
  exec)
    case "$FAKE_DOCKER_MODE" in
      empty) exec sh -c "$5" sh "$PANACHAT_DATA_DIR" ;;
      find-error) exec sh -c "$5" sh "$PANACHAT_DATA_DIR/unreadable-volume" ;;
      zero-output) exit 0 ;;
    esac
    if [[ "$*" == *'psql'* && "$*" == *'--file=-'* ]]; then
      [[ "$*" == *'--single-transaction'* && "$*" == *'ON_ERROR_STOP=1'* && "$*" == *'pg_namespace'* && "$*" == *'pg_class'* ]] || exit 1
      if [[ "$FAKE_DOCKER_MODE" == pg-fail ]]; then exit 1; fi
      cat > "$PANACHAT_DATA_DIR/restored.sql"
      exit
    fi
    if [[ "$*" == *'count(*)'* ]]; then echo "${FAKE_USER_COUNT:-7}"; exit; fi
    if [[ "$*" == *'df -T'* ]]; then echo ext4; exit; fi
    if [[ "$*" == *'pg_dump'* && "$FAKE_DOCKER_MODE" == pg-fail ]]; then echo partial; exit 1; fi
    if [[ "$*" == *'pg_dump'* && "$FAKE_DOCKER_MODE" == pg-good ]]; then
      echo '-- PostgreSQL database dump'
      if [[ "${FAKE_SHORT_SQL:-0}" == 0 ]]; then echo '-- PostgreSQL database dump complete'; fi
      exit 0
    fi
    archive
    ;;
  run)
    if [[ "${FAKE_ARCHIVE_RC:-0}" != 0 ]]; then exit "$FAKE_ARCHIVE_RC"; fi
    if [[ "$FAKE_DOCKER_MODE" == pg-good && "${FAKE_CORRUPT_TAR:-0}" == 0 ]]; then
      mkdir -p "$PANACHAT_DATA_DIR/rustfs"
      tar -C "$PANACHAT_DATA_DIR" -czf - rustfs
      exit
    fi
    case "$FAKE_DOCKER_MODE" in
      broken) echo "docker: Error response from daemon: boom" >&2; exit 125 ;;
      hang) sleep 30; exit 0 ;;
    esac
    if [[ " $* " != *" --network none "* ]]; then
      echo "docker: Error response from daemon: adding interface veth0 to bridge docker0 failed: Device does not exist" >&2
      exit 125
    fi
    archive
    ;;
esac
exit 0
EOF
chmod +x "$tmp/bin/docker"

run_backup() {
  local mode="$1" dir="$tmp/$1"
  mkdir -p "$dir/backups" "$dir/data"
  FAKE_DOCKER_MODE="$mode" PATH="$tmp/bin:$PATH" PANACHAT_BACKUP_DOCKER_TIMEOUT=2 \
    PANACHAT_INFRA_ENV_FILE="$dir/none.env" \
    PANACHAT_BACKUP_DIR="$dir/backups" PANACHAT_DATA_DIR="$dir/data" \
    "$BACKUP" --reason manual >"$dir/out.log" 2>&1
}

assert_archived() {
  local f
  f="$(compgen -G "$tmp/$1/backups/panachat-*-manual.rustfs.tar.gz" || true)"
  [[ -n "$f" ]] || fail "$1: RustFS archive missing: $(cat "$tmp/$1/out.log")"
  grep -q fake-archive "$f" || fail "$1: RustFS archive has wrong content"
}

assert_failed_loudly() {
  grep -q 'RustFS archive failed' "$tmp/$1/out.log" || fail "$1: failure must be logged: $(cat "$tmp/$1/out.log")"
  if grep -q 'RustFS empty/missing' "$tmp/$1/out.log"; then
    fail "$1: a docker failure must not be reported as an empty volume"
  fi
  if compgen -G "$tmp/$1/backups/*.rustfs.tar.gz" >/dev/null; then
    fail "$1: a failed archive must not be left behind"
  fi
}

# 1. Running RustFS container: archive via exec, no new container.
run_backup exec || fail "exec path failed: $(cat "$tmp/exec/out.log")"
assert_archived exec
grep -q 'via: docker exec lobe-rustfs' "$tmp/exec/out.log" || fail "exec path should use the RustFS container"

# 2. Missing docker0 must not stop the fallback archive.
run_backup no-bridge || fail "backup failed without docker0: $(cat "$tmp/no-bridge/out.log")"
assert_archived no-bridge

# 3. A genuinely empty volume is still a clean skip.
run_backup empty || fail "empty volume should not fail the backup"
grep -q 'RustFS empty/missing — skipped' "$tmp/empty/out.log" || fail "empty volume should log a skip"

for mode in find-error zero-output; do
  if run_backup "$mode"; then fail "$mode: backup reported success"; fi
  assert_failed_loudly "$mode"
done

# 4. A docker failure must fail the run, not pretend the volume is empty.
mkdir -p "$tmp/broken/data/rustfs"
echo stale > "$tmp/broken/data/rustfs/old-upload"
if run_backup broken; then
  fail "backup must exit non-zero when the RustFS archive fails"
fi
assert_failed_loudly broken

# 5. A hung docker run (lost exit event) is killed by the timeout instead of hanging cron.
start=$SECONDS
if run_backup hang; then
  fail "backup must exit non-zero when docker run hangs"
fi
(( SECONDS - start < 20 )) || fail "hung docker run was not bounded by the timeout"
assert_failed_loudly hang

# 6. Retention counts a pre-deploy run once, even with both .sql.gz and .rustfs.tar.gz.
ret="$tmp/retention"
mkdir -p "$ret"
for i in 1 2 3 4 5 6 7; do
  for ext in sql.gz rustfs.tar.gz meta.txt; do
    touch "$ret/panachat-2025010$i-120000-pre-deploy.$ext"
  done
done
PANACHAT_INFRA_ENV_FILE="$ret/none.env" PANACHAT_BACKUP_DIR="$ret" "$BACKUP" --prune-only >/dev/null
kept="$(find "$ret" -name '*.rustfs.tar.gz' | wc -l)"
[[ "$kept" -eq 5 ]] || fail "expected 5 pre-deploy RustFS archives kept, got $kept"
[[ ! -e "$ret/panachat-20250102-120000-pre-deploy.sql.gz" ]] || fail "6th-newest pre-deploy dump should be pruned"

mkdir -p "$tmp/pg-good/data"
echo -e 'users=10\nadmins=3' >"$tmp/pg-good/data/.moz-db-fingerprint"
run_backup pg-good || fail "SQL backup failed"
grep -Fxq 'users=10' "$tmp/pg-good/data/.moz-db-fingerprint" || fail "backup replaced the deployment fingerprint"
if run_backup pg-fail; then fail "partial dump reported success"; fi
if compgen -G "$tmp/pg-fail/backups/*.sql.gz" >/dev/null; then fail "partial SQL published"; fi

# Production must verify both stores before a new image can migrate the database.
production_backup() {
  local dir="$tmp/strict-$1"
  mkdir -p "$dir/data"
  FAKE_DOCKER_MODE=pg-good PATH="$tmp/bin:$PATH" PANACHAT_INFRA_ENV_FILE="$dir/none.env" \
    PANACHAT_BACKUP_DIR="$dir/backups" PANACHAT_DATA_DIR="$dir/data" \
    POSTGRES_CONTAINER=panachat-postgres RUSTFS_CONTAINER=panachat-rustfs \
    POSTGRES_VOLUME_NAME=panachat_postgres_data RUSTFS_VOLUME_NAME=panachat_rustfs_data \
    "$BACKUP" --reason pre-deploy --strict > "$dir/log" 2>&1
}
if MOZ_SKIP_BACKUP=1 production_backup skip; then fail "production backup was silently skipped"; fi
if FAKE_USER_COUNT='?' production_backup unreadable; then fail "unreadable production user count accepted"; fi
if FAKE_PG_MOUNT=other_pg production_backup pg; then fail "wrong PostgreSQL volume accepted"; fi
if FAKE_FILES_MOUNT=other_files production_backup files; then fail "wrong RustFS volume accepted"; fi
prior="$tmp/strict-no-files/backups/panachat-20200101-120000-manual.sql.gz"
mkdir -p "$(dirname "$prior")"
touch "$prior"
if FAKE_ARCHIVE_RC=2 production_backup no-files; then fail "missing production archive accepted"; fi
[[ -f "$prior" ]] || fail "failed backup pruned a previous recovery copy"
if FAKE_SHORT_SQL=1 production_backup truncated; then fail "unfinished database dump accepted"; fi
if FAKE_CORRUPT_TAR=1 production_backup corrupt; then fail "invalid uploads archive accepted"; fi
production_backup matching || fail "matching production storage rejected"
compgen -G "$tmp/strict-matching/backups/*.sql.gz" >/dev/null || fail "missing production SQL"
compgen -G "$tmp/strict-matching/backups/*.rustfs.tar.gz" >/dev/null || fail "missing production uploads"

# Restore only into an empty target. Corrupt archives never reach the SQL client.
run_restore() {
  FAKE_DOCKER_MODE="$1" PATH="$tmp/bin:$PATH" PANACHAT_INFRA_ENV_FILE="$tmp/none.env" \
    PANACHAT_DATA_DIR="$tmp" PANACHAT_BACKUP_DIR="$tmp/backups" \
    "$BACKUP" --restore "$2" >"$tmp/restore.log" 2>&1
}
echo 'SELECT 1;' > "$tmp/safe.sql"
gzip -c "$tmp/safe.sql" > "$tmp/safe.sql.gz"
head -c -5 "$tmp/safe.sql.gz" > "$tmp/corrupt.sql.gz"
if run_restore pg-fail "$tmp/safe.sql.gz"; then fail "ignored nonempty target error"; fi
if run_restore pg-good "$tmp/corrupt.sql.gz"; then fail "corrupt gzip accepted"; fi
[[ ! -e "$tmp/restored.sql" ]] || fail "unsafe restore reached SQL"
for suffix in sql sql.gz; do
  run_restore pg-good "$tmp/safe.$suffix" || fail "safe restore failed"
  cmp "$tmp/safe.sql" "$tmp/restored.sql" || fail "incorrect SQL input"
done

# Pull retention keeps old monthly backups locally while pruning other 90-day files.
offsite="$tmp/offsite"
mkdir -p "$offsite"
echo -e '#!/bin/sh\nexit 0' > "$tmp/bin/rsync"
chmod +x "$tmp/bin/rsync"
touch "$offsite/panachat-20240101-010000-daily.sql.gz" "$offsite/panachat-20240102-010000-daily.sql.gz"
touch -d '120 days ago' "$offsite"/*
touch "$offsite/panachat-20250210-010000-daily.sql.gz"
PATH="$tmp/bin:$PATH" PANACHAT_OFFSITE_DEST="$offsite" bash "$SCRIPT_DIR/panachat-offsite-pull.sh" >/dev/null
[[ -e "$offsite/panachat-20240101-010000-daily.sql.gz" && ! -e "$offsite/panachat-20240102-010000-daily.sql.gz" ]] || fail "monthly retention"

echo "OK: panachat-backup"
