# Install a PanaChat server release

The canary and preview workflows deliver two server images and a small gzip archive of Compose, nginx, backup and deployment files. Each channel installs its own release under `$DEPLOY_PATH/.panachat-deploy/<channel>/releases/<full-git-sha>`. The authoritative file list is in `scripts/panachat-deploy-bundle.py`. The runner reads regular files from the chosen commit, computes SHA-256 and sends the archive over SSH. The installer checks the digest, filenames, types and declared release before it makes the installation available. Git runs on the build machine.

## Prepare a host

Install Python 3, tar, gzip, sha256sum, Docker Engine, the Compose plugin and nginx. Create the stable configuration directory as the deploy user. The workflows default to `~/panachat`. When migrating an existing installation, use its current absolute `DEPLOY_PATH`.

```bash
umask 077
mkdir -p "${DEPLOY_PATH:-$HOME/panachat}/docker-compose/deploy"
```

From a trusted build machine with the intended release checked out, ship the bundle before first bootstrap. Set `IMAGE` and `CONTROL_PLANE_IMAGE` to the commit-tagged images already built by CI. The app and control-plane jobs publish their own resolved tags. Use the same ref for checkout and for those image builds.

```bash
git rev-parse HEAD
export PANACHAT_ENV=canary
export DEPLOY_SSH_TARGET="panachat@$DEPLOY_HOST"
export IMAGE CONTROL_PLANE_IMAGE
./scripts/panachat-ship-release.sh
```

For preview, select the preview commit and set `PANACHAT_ENV=preview`. `IMAGE_TRANSFER=auto` streams the images when the host cannot reach GHCR. Set `IMAGE_TRANSFER=registry` for registry-only pulls or `IMAGE_TRANSFER=ssh` to force streaming. The install log includes the full revision and SHA-256.

For manual delivery over a trusted transport, run `python3 scripts/panachat-deploy-bundle.py pack "$REVISION" "$ARCHIVE"` on the build machine and record `sha256sum "$ARCHIVE"`. Copy only that archive. On the host, set `REVISION`, the digest from the build machine, the chosen channel and the archive's absolute path, then run the following.

```bash
set -euo pipefail
cd "${DEPLOY_PATH:-$HOME/panachat}"
printf '%s  %s\n' "$EXPECTED_SHA256" "$ARCHIVE" | sha256sum --check --status
tar -xOzf "$ARCHIVE" scripts/panachat-deploy-bundle.py \
  | python3 - install "$PANACHAT_ENV" "$REVISION" "$EXPECTED_SHA256" "$ARCHIVE"
```

## Configure and start

Run the commands from the stable host root. Use the full revision printed by the installer. Keep the existing production/preview env files, backup paths, named volumes and operator skill ZIPs when migrating a running host. For a new host, create the files from the release examples and configure credentials as described in the server bootstrap guide. New installations need distinct canary and preview credentials, volumes, ports and public URLs.

```bash
cd "${DEPLOY_PATH:-$HOME/panachat}"
release=".panachat-deploy/$PANACHAT_ENV/releases/$REVISION"
manager=".panachat-deploy/$PANACHAT_ENV/manage"
if [[ "$PANACHAT_ENV" == preview ]]; then
  suffix=.preview
  template=preview
else
  suffix=
  template=panachat
fi
[[ -f ".env$suffix" ]] || install -m 600 "$release/.env.example.$template" ".env$suffix"
[[ -f "docker-compose/deploy/.env$suffix" ]] \
  || install -m 600 "$release/docker-compose/deploy/.env.example.$template" "docker-compose/deploy/.env$suffix"
```

Use nginx templates under `$release/docker-compose/deploy/nginx`. Once the environment, database configuration and nginx are ready, start a fresh stack with its commit-tagged images. For an existing live installation, use the regular workflow deploy, which performs a backup and verifies the inactive slot.

```bash
export PANACHAT_CONTROL_PLANE_IMAGE="$CONTROL_PLANE_IMAGE"
python3 "$manager" run "$PANACHAT_ENV" bootstrap "$REVISION" "$IMAGE"
python3 "$manager" run "$PANACHAT_ENV" status
```

## Health, rollback and backups

The deployment checks the inactive slot's HTTP endpoint and SPA asset before switching nginx. The control-plane health check completes before the manager publishes `active.json`. It records the current and previous bundle revision, chat image and effective control-plane image. A failed cutover after switching traffic triggers recovery of the previous release. A subsequent invocation reconciles a recorded interrupted cutover. Use the channel-specific status command to inspect the active slot and database fingerprint. Keep the previous release directory and its immutable image tags available for rollback.

```bash
cd "${DEPLOY_PATH:-$HOME/panachat}"
manager=".panachat-deploy/$PANACHAT_ENV/manage"
python3 "$manager" run "$PANACHAT_ENV" status
python3 "$manager" run "$PANACHAT_ENV" rollback
python3 "$manager" run "$PANACHAT_ENV" backup
```

For scheduled backups, an operator may replace the old checkout-based cron command with this entry, preserving their existing backup schedule and configured paths.

```cron
0 3 * * * cd /home/panachat/panachat && /usr/bin/python3 .panachat-deploy/canary/manage run canary backup
```

The legacy working tree can remain during cutover. New releases use their own immutable paths. Review any other scripts or cron jobs that still point to the old checkout before deciding whether to retire it.
