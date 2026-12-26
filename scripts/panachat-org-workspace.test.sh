#!/usr/bin/env bash
# Exercise actual Compose interpolation and Panaken merging without host config.
set -euo pipefail
cd "$(dirname "$0")/../docker-compose/deploy"
tmp="$(mktemp -d)"
trap 'rm -rf "$tmp"' EXIT
touch "$tmp/app" "$tmp/infra"
render_workspace() {
  local mode="$1"
  shift
  env -i PATH="$PATH" HOME="$HOME" PANACHAT_IMAGE=local:test \
    POSTGRES_PASSWORD='' PANACHAT_DB_NAME=fixture S3_ENDPOINT='' \
    RUSTFS_ACCESS_KEY='' RUSTFS_SECRET_KEY='' RUSTFS_LOBE_BUCKET=fixture \
    PANACHAT_APP_ENV_FILE="$tmp/app" PANACHAT_INFRA_ENV_FILE="$tmp/infra" \
    docker compose --env-file "$tmp/app" --env-file "$tmp/infra" --profile '*' \
    -f docker-compose.panachat.yml "$@" config --format json |
    python3 -c '
import json, sys
services = json.load(sys.stdin)["services"]
flags = ("WORKSPACE", "TEAM_ARCHIVE", "USAGE_ATTRIBUTION", "FINANCIAL_MUTATIONS",
         "REPORTS_ENABLED", "ASSISTANT_RUNS", "AI_MANAGER_ENABLED", "CLASSIFIER_ENABLED")
expected = {"AICO_ORG_" + name: "1" for name in flags}
expected.update(AICO_ORG_AI_MANAGER_MODEL_ENABLED="0", AICO_ORG_CLASSIFIER_MODEL_ENABLED="0")
if sys.argv[1] == "nightly":
    expected.update(AICO_ORG_CLASSIFIER_MODEL_ENABLED="1")
if sys.argv[1] == "overrides":
    expected.update(AICO_ORG_WORKSPACE="0", AICO_ORG_FINANCIAL_MUTATIONS="0",
                    AICO_ORG_TEAM_ARCHIVE="")
for name in ("panachat-blue", "panachat-green"):
    env = services[name]["environment"]
    for flag, value in expected.items():
        assert env.get(flag) == value, (name, flag, sys.argv[1])
    assert "AICO_BILLING_LEDGER_MODE" not in env, "deployment must not force ledger authority"
' "$mode"
}
render_workspace defaults
printf '%s\n' PANACHAT_NIGHTLY_CLASSIFIER_ENABLED=1 >"$tmp/infra"
render_workspace nightly
: >"$tmp/infra"
render_workspace defaults -f docker-compose.panaken.yml
# Operator kill switches win. Stale model opt-ins must not enable external calls.
printf '%s\n' AICO_ORG_FINANCIAL_MUTATIONS=0 AICO_ORG_WORKSPACE=1 AICO_ORG_AI_MANAGER_MODEL_ENABLED=1 >"$tmp/app"
printf '%s\n' AICO_ORG_WORKSPACE=0 AICO_ORG_TEAM_ARCHIVE= AICO_ORG_CLASSIFIER_MODEL_ENABLED=1 >"$tmp/infra"
render_workspace overrides
render_workspace overrides -f docker-compose.panaken.yml
echo "OK: organization workspace settings on both slots"
