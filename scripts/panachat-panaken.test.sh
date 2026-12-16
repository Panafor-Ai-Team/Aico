#!/usr/bin/env bash
# Render both slots and the management service without host settings or secrets.
set -euo pipefail
cd "$(dirname "$0")/../docker-compose/deploy"
env -i PATH="$PATH" HOME="$HOME" PANACHAT_APP_ENV_FILE=/dev/null PANACHAT_INFRA_ENV_FILE=/dev/null \
  PANACHAT_IMAGE=local:test AICO_MANAGED_INFERENCE_KEY=shared \
  docker compose --profile '*' -f docker-compose.panachat.yml -f docker-compose.panaken.yml \
  config --format json | python3 -c '
import json, sys
services = json.load(sys.stdin)["services"]
for service in ("panachat-blue", "panachat-green", "panachat-control-plane"):
    config = services[service]
    env = config["environment"]
    assert env.get("AICO_PANAKEN") == "1"
    assert env.get("AICO_MANAGED_INFERENCE_KEY") == "per_subject"
    for name in ("CHEAPVIBECODE_API_KEY", "CHEAPVIBECODE_MANAGEMENT_API_KEY", "AICO_SHARED_INFERENCE_API_KEY"):
        assert env.get(name) == ""
    mounts = [v for v in config.get("volumes", []) if v["target"] == "/run/secrets/panaken"]
    if service == "panachat-control-plane":
        assert len(mounts) == 1 and mounts[0]["read_only"] and not mounts[0]["bind"].get("create_host_path")
        assert config["user"].split(":")[0] not in ("0", "root")
    else:
        assert not mounts
'

# The release manager must not call a legacy script on restore or rollback.
python3 - <<'PY'
import os, runpy, tempfile
from pathlib import Path
from unittest.mock import patch

manager = runpy.run_path("../../scripts/panachat-deploy-bundle.py")
with tempfile.TemporaryDirectory() as folder:
    base = Path(folder)
    sha = "a" * 40
    target = base / "releases" / sha
    target.mkdir(parents=True)
    (target / "RELEASE").write_text(sha)
    (base / "panaken.enabled").touch()
    with patch.dict(os.environ, PANACHAT_STATE_DIR=folder), patch("subprocess.run") as run:
        try:
            manager["launch"](base, base, "canary", {"revision":sha,"image":"old"}, "deploy")
        except ValueError as exc:
            assert "Panaken" in str(exc)
        else:
            raise AssertionError("unprotected rollback")
        run.assert_not_called()
PY
