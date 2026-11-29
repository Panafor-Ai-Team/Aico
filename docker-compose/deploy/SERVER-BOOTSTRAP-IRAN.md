# Panachat server bootstrap (ParsPack Tehran)

Runbook for the Iran-hosted Panachat server. Base host prep (sections 1–6) is **done** as of 2026-09-21; the app is **not** deployed yet. After host prep, continue with [SERVER-BOOTSTRAP.md](./SERVER-BOOTSTRAP.md) §2–§6 (repo, env, DNS, nginx). This file only covers what is different for this host.

| Setting   | Value                                                         |
| --------- | ------------------------------------------------------------- |
| Provider  | ParsPack cloud, Tehran DC (KVM, NVMe, live resize, snapshots) |
| Host      | `94.184.43.17` (`srv7465321388`)                              |
| OS        | Ubuntu 24.04.5 LTS                                            |
| Size      | 4 vCPU / 7.8 GB RAM / 290 GB disk + 4 GB swap                 |
| SSH user  | `panachat` (key only, passwordless sudo, `docker` group)      |
| Repo path | `/home/panachat/panachat` (canary)                            |
| Image     | `ghcr.io/panafor-ai-team/panachat` (private)                  |

**Hard bans:** these are the same as in SERVER-BOOTSTRAP.md. Never run `docker compose down -v`, and never `docker volume rm panachat_*`.

---

## What we need before the app can go live

- [x] Operator SSH key (`~/.ssh/id_ed25519` from Ali's workstation) on `root` and `panachat`
- [ ] **Rotate the root password** in the ParsPack panel. The original one was pasted in chat. Password login is disabled now, but the panel console still accepts it.
- [ ] GitHub Actions deploy key: add a `github-actions-panachat` public key to `/home/panachat/.ssh/authorized_keys`, then update the repo secrets `DEPLOY_HOST` / `DEPLOY_USER` / `DEPLOY_SSH_KEY` / `DEPLOY_PATH`
- [ ] `GHCR_READ_TOKEN` (PAT with `read:packages`). The image is private, and an anonymous manifest request returns `401`.
- [ ] Domain + DNS A records → `94.184.43.17`. They must be DNS-only (ArvanCloud "cloud" OFF) so certbot HTTP-01 reaches nginx.
- [ ] Production secrets for `.env` and `docker-compose/deploy/.env`. See SERVER-BOOTSTRAP.md §3.
- [ ] Answers to the ParsPack ticket:
  1. Does international traffic have a volume cap or separate pricing? (This decides the real monthly cost, because all LLM traffic leaves Iran.)
  2. Is there a private route between the Iran server and ParsPack's foreign (Germany/Hetzner) server, or does traffic go over the public internet?
  3. Does the foreign server allow outbound port 25 and rDNS? (Needed for Stalwart mail.)
- [ ] Decision on a **foreign relay** (ParsPack Germany/Hetzner) for LLM egress. See §8.
- [ ] `OPENROUTER_MANAGEMENT_BASE_URL` change so OpenRouter key allocation works from this host (open code item).
- [x] Off-site copy of prod (kamyar) backups on this host, with a weekly restore drill. See §8.
- [ ] Off-site target for **this** host's backups once it becomes production (ParsPack snapshots live on the same platform, so they are not an independent backup).

---

## 1. Swap

```bash
sudo fallocate -l 4G /swapfile && sudo chmod 600 /swapfile
sudo mkswap /swapfile && sudo swapon /swapfile
echo '/swapfile none swap sw 0 0' | sudo tee -a /etc/fstab
echo 'vm.swappiness=10' | sudo tee /etc/sysctl.d/99-swap.conf && sudo sysctl --system
swapon --show && free -h
```

---

## 2. Deploy user + SSH key

Run these as root. Replace `<pubkey>` with the operator's public key.

```bash
echo '<pubkey>' >> /root/.ssh/authorized_keys
adduser --disabled-password --gecos '' panachat
usermod -aG sudo panachat
echo 'panachat ALL=(ALL) NOPASSWD:ALL' > /etc/sudoers.d/90-panachat && chmod 440 /etc/sudoers.d/90-panachat
install -d -m 700 -o panachat -g panachat /home/panachat/.ssh
install -m 600 -o panachat -g panachat /root/.ssh/authorized_keys /home/panachat/.ssh/authorized_keys
```

Passwordless sudo is intentional: the deploy script runs non-interactively from Actions.

Check `ssh panachat@94.184.43.17` from a **second terminal** before continuing.

---

## 3. SSH hardening

The file name must sort **before** `50-cloud-init.conf`. ParsPack's cloud-init sets `PasswordAuthentication yes` there, and sshd keeps the first value it reads.

```bash
sudo tee /etc/ssh/sshd_config.d/00-hardening.conf << 'EOF'
PasswordAuthentication no
KbdInteractiveAuthentication no
PermitRootLogin prohibit-password
PubkeyAuthentication yes
MaxAuthTries 3
EOF
sudo sshd -t && sudo systemctl reload ssh
sudo sshd -T | grep -Ei '^(passwordauthentication|permitrootlogin) ' # expect: no / without-password
```

Check that password login is refused. The expected response is `Permission denied (publickey).`:

```bash
ssh -o PreferredAuthentications=password -o PubkeyAuthentication=no root@94.184.43.17 true
```

---

## 4. Packages, firewall, fail2ban

```bash
sudo apt-get update
sudo apt-get install -y ufw fail2ban unattended-upgrades ca-certificates curl gnupg \
  nginx certbot python3-certbot-nginx git jq

sudo ufw allow OpenSSH && sudo ufw allow 80/tcp && sudo ufw allow 443/tcp
sudo ufw --force enable

printf '[sshd]\nenabled = true\nmaxretry = 5\nbantime = 1h\n' | sudo tee /etc/fail2ban/jail.d/sshd.local
sudo systemctl enable --now fail2ban && sudo fail2ban-client status sshd
```

Do **not** open 3210/9000/5432 in ufw. Nginx proxies to `127.0.0.1` only.

> Docker-published ports bypass ufw. That is why the compose file binds app ports to `127.0.0.1`. Keep it that way.

---

## 5. Docker (official repo, reachable from this DC)

```bash
sudo install -m 0755 -d /etc/apt/keyrings
sudo curl -fsSL https://download.docker.com/linux/ubuntu/gpg -o /etc/apt/keyrings/docker.asc
sudo chmod a+r /etc/apt/keyrings/docker.asc
echo "deb [arch=$(dpkg --print-architecture) signed-by=/etc/apt/keyrings/docker.asc] https://download.docker.com/linux/ubuntu $(. /etc/os-release && echo $VERSION_CODENAME) stable" \
  | sudo tee /etc/apt/sources.list.d/docker.list
sudo apt-get update
sudo apt-get install -y docker-ce docker-ce-cli containerd.io docker-buildx-plugin docker-compose-plugin

sudo tee /etc/docker/daemon.json << 'EOF'
{
  "log-driver": "json-file",
  "log-opts": { "max-size": "10m", "max-file": "3" },
  "live-restore": true
}
EOF
sudo systemctl restart docker
sudo usermod -aG docker panachat # re-login to apply
```

Installed: Docker Engine 29.8.1, Compose v5.5.1.

GHCR login is needed for the private app image:

```bash
echo "$GHCR_READ_TOKEN" | docker login ghcr.io -u "$GITHUB_USER" --password-stdin
```

If Docker Hub starts throttling or gets blocked, add `"registry-mirrors": ["https://docker.iranserver.com"]` (or `https://focker.ir`) to `daemon.json` and restart Docker. GHCR has no Iranian mirror. If ghcr.io becomes blocked, pull through the foreign relay, or `docker save | ssh … docker load`.

---

## 6. Install the deployment files

Create the configuration root and follow the [deployment bundle guide](DEPLOY-BUNDLE.md) using the full canary revision and its commit-tagged server images.

```bash
mkdir -p /home/panachat/panachat/docker-compose/deploy
```

Then follow SERVER-BOOTSTRAP.md §3 (env), §5 (DNS, replacing the IP with `94.184.43.17`) and §6 (nginx + certbot).

---

## 7. Reachability from this DC (tested 2026-09-21)

`401` means the host answered with a login challenge, so it is **reachable**.

| Endpoint                                           | Result     | Notes                                  |
| -------------------------------------------------- | ---------- | -------------------------------------- |
| `download.docker.com`                              | 200, 0.37s | official apt repo works                |
| `registry-1.docker.io`                             | 401, 0.60s | pulls work (paradedb 15s, rustfs 7s)   |
| `ghcr.io` / `pkg-containers.githubusercontent.com` | 401 / 400  | reachable; app image needs login       |
| `github.com` / `codeload.github.com`               | 200 / 301  | clone works                            |
| `openrouter.ai/api/v1/models`                      | 200, 0.53s | listing only, inference not tested yet |
| `api.openai.com`                                   | 401, 0.38s | reachable                              |
| `registry.npmjs.org`, `archive.ubuntu.com`         | 200        |                                        |
| `docker.iranserver.com`, `focker.ir`               | 401        | usable fallback Docker Hub mirrors     |
| `docker.arvancloud.ir`                             | 502        | down at test time                      |
| `mirror.arvancloud.ir/docker-ce`                   | 503        | down at test time                      |

**Decision:** use the official Docker repo and pull directly from Docker Hub and GHCR. No mirror is configured. Re-run the probe below if pulls start failing, because Iranian filtering changes without notice:

```bash
for u in https://download.docker.com/linux/ubuntu/gpg https://registry-1.docker.io/v2/ https://ghcr.io/v2/ \
  https://openrouter.ai/api/v1/models https://docker.iranserver.com/v2/ https://focker.ir/v2/; do
  printf '%-50s ' "$u"
  curl -s -o /dev/null -m 12 -w '%{http_code} %{time_total}s\n' "$u" || echo FAIL
done
```

### 7a. DNS: do not rely on the DC resolvers (2026-11-09)

The netplan config from cloud-init points the host at the DC resolvers (`85.208.255.182`, `85.208.255.71`). On 2026-11-09 they started answering **REFUSED** for foreign domains (model gateway, `openrouter.ai`, `github.com`, `ghcr.io`), while `1.1.1.1`, `8.8.8.8` and `178.22.122.100` still resolved them from this host. Every chat and task failed with `getaddrinfo EAI_AGAIN`, and deploys failed at `git fetch`.

Two layers keep this from coming back:

1. **Host** — a systemd-resolved drop-in (cloud-init does not rewrite it) routes all lookups to public resolvers:

   ```ini
   # /etc/systemd/resolved.conf.d/panachat-dns.conf
   [Resolve]
   DNS=1.1.1.1 8.8.8.8 178.22.122.100
   FallbackDNS=9.9.9.9
   Domains=~.
   ```

   Apply with `systemctl restart systemd-resolved`. Docker's embedded DNS picked the new upstream list up without restarting containers.

2. **Containers** — `docker-compose.panachat.yml` sets `dns:` on the services that call out (app slots, control plane, searxng), overridable with `PANACHAT_DNS_1..3` in the infra `.env`. This holds even if the host drop-in is lost.

Check both:

```bash
for s in 85.208.255.182 1.1.1.1 8.8.8.8 178.22.122.100; do
  printf '%-16s ' $s
  dig +time=3 +tries=1 @$s ru.cheapvibecode.ru A +short | head -1 || echo FAIL
done
resolvectl query ru.cheapvibecode.ru
docker exec panachat-blue node -e "require('dns').lookup('ru.cheapvibecode.ru',(e,a)=>console.log(e?e.code:a))"
```

---

## 8. Backups: off-site copy of kamyar + restore drill

This host already works as the off-site backup for current production (kamyar, `5.135.244.12`).

| What          | Where / when                                                                                         |
| ------------- | ---------------------------------------------------------------------------------------------------- |
| Prod backup   | kamyar cron `03:00 UTC` → `scripts/panachat-backup.sh --reason daily` → `/var/lib/panachat/backups`  |
| Off-site pull | this host, cron `03:30 UTC` → `panachat-offsite-pull` → `/var/lib/panachat-offsite/kamyar` (90 days) |
| Restore drill | this host, cron `Sun 05:00 UTC` → `panachat-restore-drill` → `/var/lib/panachat-offsite/drill.log`   |
| Logs          | `/var/lib/panachat-offsite/pull.log`, `drill.log`                                                    |

The scripts are included in each operational release as `scripts/panachat-offsite-pull.sh` and `scripts/panachat-restore-drill.sh`, and are installed into `/usr/local/bin`. The pull fails loudly if the newest dump is older than 30 hours, which catches a broken prod cron.

**Pull key.** `~/.ssh/offsite_pull` on this host. On kamyar it is locked in `~panachat/.ssh/authorized_keys` to read-only rsync of the backup folder from this IP only:

```text
command="/usr/bin/rrsync -ro /var/lib/panachat/backups/",restrict,from="94.184.43.17" ssh-ed25519 … panachat-offsite-pull@parspack
```

It gets no shell, can't write, and can't use `..`. The pull never uses `--delete`, so a wipe on prod does not propagate here.

**Setup from scratch:**

```bash
# on this host
ssh-keygen -t ed25519 -N '' -C panachat-offsite-pull@parspack -f ~/.ssh/offsite_pull
ssh-keyscan -t ed25519 5.135.244.12 >> ~/.ssh/known_hosts
sudo install -d -o panachat -g panachat -m 750 /var/lib/panachat-offsite/kamyar
sudo install -m 755 ~/panachat/scripts/panachat-offsite-pull.sh /usr/local/bin/panachat-offsite-pull
sudo install -m 755 ~/panachat/scripts/panachat-restore-drill.sh /usr/local/bin/panachat-restore-drill
# add the authorized_keys line above on kamyar, then:
panachat-offsite-pull && panachat-restore-drill
crontab -e # 30 3 * * * panachat-offsite-pull …   /   0 5 * * 0 panachat-restore-drill …
```

**Restoring into a fresh database.** The `paradedb` image pre-installs its extensions into `POSTGRES_DB` and `template1`. A dump restored into them fails with `schema "paradedb" already exists`. That includes `panachat-backup.sh --restore` against a brand-new stack. Create the target from `template0` instead:

```bash
docker exec panachat-postgres createdb -U postgres -T template0 lobechat_restore
gunzip -c panachat-….sql.gz | docker exec -i panachat-postgres psql -U postgres -d lobechat_restore -v ON_ERROR_STOP=1
```

Then point `PANACHAT_DB_NAME` at it, or rename the databases while the app is stopped. RustFS archives contain `rustfs/…` = the contents of the RustFS `/data` volume. Restore with `tar -xzf … --strip-components=1` into the new `panachat_rustfs_data` volume.

Drill on 2026-09-21: restore OK, users=15, messages=506, topics=52, files=71, 230 upload files. These match live prod exactly.

---

## 9. Open items (not done)

- **LLM egress:** `openrouter.ai` answers from this DC, but providers can geo-block **inference** from Iranian IPs. Before go-live, run one real completion with a test key. If it is refused, route LLM traffic through the foreign relay: a ParsPack Germany/Hetzner server with a WireGuard tunnel, or an HTTP proxy via `HTTPS_PROXY` on the app container.
- **`OPENROUTER_MANAGEMENT_BASE_URL`:** code change needed so key allocation goes through the relay.
- **Backups when this host is prod:** configure the [scheduled backup command](DEPLOY-BUNDLE.md#health-rollback-and-backups), then ship its backups off this platform (for example, reverse the pull above so kamyar or the foreign server pulls from here).
- **Mail (Stalwart):** belongs on the foreign server if it provides outbound port 25 and rDNS (ticket question 3).
