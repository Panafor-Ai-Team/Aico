# Panachat preview branch CI/CD

Staging stack on the **same VPS** as production, with its **own database** (and Redis / RustFS). Promote to prod by merging `preview` → `canary`.

## Why a separate DB

Preview runs real migrations and test traffic. Sharing prod Postgres/Redis/RustFS risks data loss and downtime. Preview volumes are always `panachat_preview_*` — never `panachat_*`.

## Git flow

```text
feature/*  →  preview  →  (smoke test)  →  canary  →  production VPS
                 │                              │
                 └─ deploy-preview.yml          └─ deploy-canary.yml
                    PANACHAT_ENV=preview           PANACHAT_ENV=canary
```

| Branch    | Workflow                                                              | Image tags                            | Stack                                             |
| --------- | --------------------------------------------------------------------- | ------------------------------------- | ------------------------------------------------- |
| `preview` | [`deploy-preview.yml`](../../../.github/workflows/deploy-preview.yml) | chat + control-plane `:preview` + SHA | `panachat-preview` + `panachat_preview_*` volumes |
| `canary`  | [`deploy-canary.yml`](../../../.github/workflows/deploy-canary.yml)   | chat + control-plane `:canary` + SHA  | `panachat` + `panachat_*` volumes                 |

## Isolation map

| Setting          | Preview                                                                 | Prod (canary)                                                      |
| ---------------- | ----------------------------------------------------------------------- | ------------------------------------------------------------------ |
| Compose project  | `panachat-preview`                                                      | `panachat`                                                         |
| Volumes          | `panachat_preview_postgres_data` (etc.)                                 | `panachat_postgres_data` (etc.)                                    |
| App ports        | `3220` / `3221`                                                         | `3210` / `3211`                                                    |
| RustFS host port | `9010` (example)                                                        | `9000`                                                             |
| App env          | `.env.preview`                                                          | `.env`                                                             |
| Infra env        | `docker-compose/deploy/.env.preview`                                    | `docker-compose/deploy/.env`                                       |
| State            | `/var/lib/panachat-preview/deploy.env`                                  | `/var/lib/panachat/deploy.env`                                     |
| Nginx upstream   | `panachat_preview_backend`                                              | `panachat_backend`                                                 |
| Control-plane    | `panachat-preview-control-plane` on `:3030`                             | `panachat-control-plane` on `:3020` (`https://adchat.panafor.com`) |
| Backup dir       | `~/…/panachat-preview-backups` (or `/var/lib/panachat-preview/backups`) | prod backup dir                                                    |

**Hard bans:** `docker compose down -v`, deleting `panachat_*` or `panachat_preview_*` volumes casually, pointing preview `DATABASE_URL` at prod.

## One-time server bootstrap (preview)

From the [operational bundle guide](../../../docker-compose/deploy/DEPLOY-BUNDLE.md), install the preview release and set `REVISION` and `IMAGE` to the matching preview commit and image. Use distinct credentials, ports and URLs for this stack.

```bash
cd ~/panachat
release=".panachat-deploy/preview/releases/$REVISION"
[[ -f .env.preview ]] || install -m 600 "$release/.env.example.preview" .env.preview
[[ -f docker-compose/deploy/.env.preview ]] || install -m 600 "$release/docker-compose/deploy/.env.example.preview" docker-compose/deploy/.env.preview
sudo cp "$release"/docker-compose/deploy/nginx/panachat-preview-upstream.blue.conf \
  /etc/nginx/conf.d/panachat-preview-upstream.conf
python3 .panachat-deploy/preview/manage run preview bootstrap "$REVISION" "$IMAGE"
```

On a development machine, create the long-lived GitHub branch once (from a good `canary`):

```bash
git fetch origin
git checkout canary
git pull --rebase origin canary
git checkout -b preview
git push -u origin preview
```

## Day-2 ops

```bash
python3 .panachat-deploy/preview/manage run preview status
python3 .panachat-deploy/preview/manage run preview rollback
python3 .panachat-deploy/preview/manage run preview deploy "$REVISION" "$IMAGE"
```

Promote to production after smoke tests:

```bash
# Open PR preview → canary (or merge locally) so deploy-canary.yml runs
gh pr create --base canary --head preview --title "Promote preview to canary"
```

## Version in the app

On the preview host, **Settings → About** shows SemVer, channel tag `preview`, short Git SHA (click to copy), and build time. Confirms you are not looking at the prod stack.

## Related

- Prod canary docs: [canary-cicd.md](canary-cicd.md)
- Deploy script: [`scripts/panachat-deploy-remote.sh`](../../../scripts/panachat-deploy-remote.sh)
- Compose: [`docker-compose.panachat.yml`](../../../docker-compose/deploy/docker-compose.panachat.yml)
