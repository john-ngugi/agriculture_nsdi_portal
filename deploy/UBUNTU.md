# Production setup on Ubuntu with a QNAP NAS

Agric CoP runs in Docker on one Ubuntu server. Uploaded files are stored on a QNAP NAS shared folder, mounted
on the server over NFS at `/agric_cop_data`. If the NAS is not there, files are refused: they are never written to
the server's own disk. Every Docker volume is a folder on the server with an absolute path:

| Server folder | Container | Holds |
|---|---|---|
| `/agric_cop_data` (`NAS_MOUNT`) | api: `/data` | Uploaded files: the NAS share |
| `/agric_cop/pgdata` (`DATA_DIR`) | db | PostgreSQL database |
| `/agric_cop/cache` | api: `/cache` | Map previews, uploads in progress (can be deleted) |
| `/agric_cop/caddy` | caddy | HTTPS certificates |

```
              browser
                 │  HTTPS
   ┌─────────────▼──────────────────── Ubuntu server (Docker) ──┐
   │  caddy (HTTPS, optional) → web (nginx: app + /api proxy)   │
   │                              │                             │
   │                              ▼                             │
   │                 api (FastAPI) ───────► db (PostGIS)        │
   │                    │      │        /agric_cop/pgdata       │
   │   /agric_cop/cache ┘      │ /agric_cop_data (NFS mount)    │
   │    map previews,          │ uploaded files                 │
   │    uploads in progress    │                                │
   └───────────────────────────┼────────────────────────────────┘
                               ▼
                    QNAP shared folder "agric_cop_data"
                    (snapshots + off-site backup)
```

**How "reject when the NAS is not available" works**

| Situation | What happens |
|---|---|
| NAS unreachable when the API container starts | The automount can't attach the share, so reading `/agric_cop_data` fails. The API starts, but every upload, download and deletion gets `503` until the NAS is back; then the automount attaches it without a restart |
| NAS lost while running | Every file operation is checked first (marker file, test write, 3-second limit). Uploads, downloads and deletions get `503 File storage is unavailable`. `/api/health` returns 503 and Docker marks the container unhealthy. The catalogue, dashboard and map keep working: they only need the database |
| Wrong or empty folder mounted (for example the fstab line missing or mistyped) | The marker file `.agric-cop-storage` holding this installation's `STORAGE_ID` is missing, so nothing is written |
| NAS comes back | Uploads work again within seconds, without a restart |

Files are written to `.tmp` on the share first and renamed into place, so an interrupted upload never leaves a
half-written file under its real name.

---

## 1. What you need

- **Server:** Ubuntu Server 24.04 LTS, 4 vCPU, 8 GB RAM. Local disk: 40 GB plus room for the database, map
  previews, and uploads in progress (at most `MAX_UPLOAD_MB` for each upload running at once). A fixed IP address
  on a network that reaches the NAS.
- **NAS:** QNAP with QTS 5.x or QuTS hero, on a RAID volume, with a fixed IP address.
- **Network:** NFS (TCP 2049) open from the server to the NAS. For HTTPS with a public certificate, ports 80 and
  443 reachable from the internet and a DNS name pointing at the server.

## 2. Prepare the QNAP

Menu names below are from QTS 5; QuTS hero is similar.

1. **User.** *Control Panel → Privilege → Users → Create*: `agric_cop`. Note its UID and GID: with SSH turned on,
   `ssh admin@<nas> id agric_cop` prints them (for example `uid=1050 gid=1050`; group `everyone` is often 100).
2. **Shared folder.** *Control Panel → Privilege → Shared Folders → Create*: `agric_cop_data`, on the RAID volume.
   Give `agric_cop` read/write.
3. **NFS service.** *Control Panel → Network & File Services → NFS Service*: tick **Enable NFS v4 service**.
4. **NFS access.** *Shared Folders → `agric_cop_data` → Edit Shared Folder Permission → NFS host access*:
   - Access: **allow**, host: the Ubuntu server's **IP address only**, permission: **read/write**.
   - Squash: **Squash all users**, with anonymous UID/GID set to `agric_cop`'s IDs. Every write from the server
     then belongs to `agric_cop`. (Alternatively *No squash*, and the folder must be owned by `NAS_UID`.)
5. **Snapshots.** *Storage & Snapshots → the volume → Snapshot → Schedule*: hourly, keep 7 days at least.
6. **Off-site backup.** *Hybrid Backup Sync 3*: a daily job for `agric_cop_data` to another NAS or cloud storage.

## 3. Prepare the Ubuntu server

```bash
sudo apt update && sudo apt -y upgrade
sudo timedatectl set-timezone Africa/Nairobi
sudo apt -y install nfs-common uuid-runtime git ca-certificates curl

# Docker Engine and the compose plugin, from Docker's own repository
sudo install -m 0755 -d /etc/apt/keyrings
sudo curl -fsSL https://download.docker.com/linux/ubuntu/gpg -o /etc/apt/keyrings/docker.asc
echo "deb [arch=$(dpkg --print-architecture) signed-by=/etc/apt/keyrings/docker.asc] https://download.docker.com/linux/ubuntu $(. /etc/os-release && echo "$VERSION_CODENAME") stable" \
  | sudo tee /etc/apt/sources.list.d/docker.list
sudo apt update && sudo apt -y install docker-ce docker-ce-cli containerd.io docker-buildx-plugin docker-compose-plugin
sudo systemctl enable --now docker
sudo usermod -aG docker "$USER"      # log out and in again afterwards

# Firewall
sudo ufw allow OpenSSH && sudo ufw allow 80/tcp && sudo ufw allow 443/tcp && sudo ufw enable
```

## 4. Mount the NAS on the server

Do this before Docker is involved: it separates NAS problems from application problems.

**4.1 Test by hand.** `showmount -e` often lists nothing when only NFS v4 is on; mounting the NAS root shows the
exports instead.

```bash
NAS=192.168.1.50                      # the NAS's IP
nc -vz $NAS 2049                      # must succeed
sudo mkdir -p /mnt/nfs-test
sudo mount -t nfs4 $NAS:/ /mnt/nfs-test && ls -l /mnt/nfs-test && sudo umount /mnt/nfs-test   # lists agric_cop_data
sudo mount -t nfs4 -o nfsvers=4.1,hard $NAS:/agric_cop_data /mnt/nfs-test
# write as the user the API will run as (NAS_UID / NAS_GID): the file must end up owned by agric_cop's IDs
sudo setpriv --reuid=1050 --regid=1050 --clear-groups touch /mnt/nfs-test/hello && ls -ln /mnt/nfs-test
sudo rm /mnt/nfs-test/hello && sudo umount /mnt/nfs-test
```

`access denied by server` or `Permission denied` here means the QNAP NFS host access or squash settings (step 2.4)
need fixing.

**4.2 Mount it permanently at `/agric_cop_data`.** An *automount*: systemd mounts the share when it is first used,
and retries whenever the NAS comes back, so a NAS that starts after the server needs no action.

```bash
sudo mkdir -p /agric_cop_data
echo "$NAS:/agric_cop_data /agric_cop_data nfs4 nfsvers=4.1,rw,hard,noatime,timeo=600,_netdev,nofail,x-systemd.automount,x-systemd.mount-timeout=30 0 0" \
  | sudo tee -a /etc/fstab
sudo systemctl daemon-reload && sudo systemctl restart remote-fs.target
ls -la /agric_cop_data && findmnt /agric_cop_data   # shows the NAS (nfs4) after the ls
```

Don't copy anything into `/agric_cop_data` by hand unless `findmnt /agric_cop_data` shows the NAS: it would go to
the server's own disk. The portal never writes there without the marker file that only the NAS holds (step 6).

## 5. Install Agric CoP

```bash
sudo mkdir -p /opt/agric-cop && sudo chown "$USER" /opt/agric-cop
git clone https://github.com/john-ngugi/agriculture_nsdi_portal.git /opt/agric-cop
cd /opt/agric-cop/deploy
cp .env.example .env && chmod 600 .env
# The server folders for the database, cache and HTTPS certificates (DATA_DIR). The cache must belong to
# the user the API runs as (NAS_UID:NAS_GID); Docker creates the other two's contents itself.
sudo mkdir -p /agric_cop/pgdata /agric_cop/caddy
sudo install -d -o 1050 -g 1050 /agric_cop/cache
openssl rand -base64 32               # → DB_PASSWORD
uuidgen                               # → STORAGE_ID
nano .env
```

Set at least:

| Setting | Value |
|---|---|
| `DB_PASSWORD` | the random password |
| `DATA_DIR` | `/agric_cop` (database, cache, certificates) |
| `NAS_MOUNT` | `/agric_cop_data` (where step 4.2 mounts the NAS) |
| `NAS_UID`, `NAS_GID` | `agric_cop`'s IDs from step 2.1 |
| `STORAGE_ID` | the `uuidgen` value. Keep a copy: it identifies this installation's share |
| `SITE_ADDRESS` | the site's DNS name, for HTTPS |
| `PUBLIC_URL` | `https://` + that name: links in emails point here |
| `SMTP_*`, `MAIL_FROM` | the mail server for password resets (step 8) |

Build and start:

```bash
docker compose up -d --build
docker compose ps                     # db healthy; api "unhealthy" until the next step
```

## 6. Mark the share as this installation's file store

Once only. It writes `.agric-cop-storage` (holding `STORAGE_ID`) to the share and checks that the API can write.
First make sure the NAS really is mounted: otherwise the marker would land on the server's own disk.

```bash
ls /agric_cop_data >/dev/null && findmnt /agric_cop_data   # must show nfs4 and the NAS's address
docker compose exec api python manage.py init-storage
curl -s http://127.0.0.1/api/health   # {"status":"ok","database":true,"storage":true}
```

## 7. Create the first administrator

```bash
docker compose exec api python manage.py create-admin
```

## 8. Email for password resets

The portal sends email for one thing so far: the "Forgot your password?" link, and a notice when a password
changes. Without `SMTP_HOST` nothing is sent; the message, link included, only goes to the API log
(`docker compose logs api`), which is fine for testing and nowhere else.

### 8.1 Settings

In `deploy/.env`:

| Setting | Meaning |
|---|---|
| `PUBLIC_URL` | The address people open the portal at, e.g. `https://agric-cop.example.go.ke`. Links in emails point here. Required |
| `SMTP_HOST`, `SMTP_PORT` | The mail server |
| `SMTP_SECURITY` | `starttls` (port 587, the usual), `ssl` (port 465), or `none` (port 25, only for a relay on a trusted network) |
| `SMTP_USERNAME`, `SMTP_PASSWORD` | Leave empty when the server accepts this server by IP address instead |
| `MAIL_FROM` | Sender, e.g. `Agric CoP <no-reply@agric-cop.example.go.ke>`. Its domain must allow the mail server to send for it (8.3) |
| `PASSWORD_RESET_MINUTES` | How long a link works. Default 60 |

Apply and test:

```bash
docker compose up -d
docker compose exec api python manage.py send-test-email you@example.org
```

The command prints the server's own error if sending fails (wrong password, TLS refused, sender not allowed).

### 8.2 Which mail server

Pick one; the first two cost nothing extra if the organisation already has them.

| Option | Settings | Good for | Watch out for |
|---|---|---|---|
| **The organisation's own mail server** (Exchange, Zimbra, Postfix) | Ask IT for an SMTP relay for the server's IP, or a mailbox such as `no-reply@…` with SMTP access. Usually `starttls`, port 587 | Mail stays in-house; already trusted by recipients | IT must allow the server's IP or create the account |
| **Microsoft 365** | Preferred: a connector that accepts mail from the server's public IP, then `SMTP_HOST` = the domain's MX host, e.g. `example-go-ke.mail.protection.outlook.com`, port 25, `starttls`, no username. Or SMTP AUTH: `smtp.office365.com`, 587, `starttls`, mailbox and password | Organisations already on Microsoft 365 | Microsoft is retiring password (basic) authentication for SMTP AUTH: check its status before choosing it. Port 25 outbound must be open |
| **Google Workspace** | Preferred: SMTP relay service, allowed for the server's IP in the Admin console: `smtp-relay.gmail.com`, 587, `starttls`, no username. Or `smtp.gmail.com`, 587, with an app password (needs 2-step verification) | Organisations on Google Workspace | Daily sending limits; app passwords are tied to one person's account |
| **Transactional email service**: Amazon SES (`email-smtp.<region>.amazonaws.com`), SendGrid (`smtp.sendgrid.net`, user `apikey`), Mailgun (`smtp.mailgun.org`), Brevo (`smtp-relay.brevo.com`), Postmark (`smtp.postmarkapp.com`) | Port 587, `starttls`, the SMTP credentials the service generates | Best delivery rates; no in-house mail server needed | A paid third party abroad receives users' email addresses: clear it against the Data Protection Act 2019. You must verify the sender domain with them |
| **Mailpit** (testing only) | Run `docker run -d -p 127.0.0.1:8025:8025 --network agric-cop_default --name mailpit axllent/mailpit`, then `SMTP_HOST=mailpit`, `SMTP_PORT=1025`, `SMTP_SECURITY=none`. Read mail at `http://127.0.0.1:8025` | Staging servers: catches every message, delivers none | Never on the live server: nobody would get their link |

Avoid running your own outgoing mail server (Postfix sending straight to the internet) unless IT already does:
new servers are often blocked or sent to spam.

### 8.3 Getting delivered, not marked as spam

Whatever the option, the domain in `MAIL_FROM` needs DNS records that say the chosen server may send for it:

- **SPF**: include the mail server or service (e.g. `include:spf.protection.outlook.com`, `include:amazonses.com`)
- **DKIM**: sign with the key the mail server or service gives you
- **DMARC**: at least `v=DMARC1; p=none; rua=mailto:…` to start with

Send a test to a Gmail and an Outlook address and check that it lands in the inbox.

### 8.4 How the reset works

- Anyone can ask for a link; the answer is the same whether or not the address has an account.
- Per IP address at most 10 requests, and per account at most 3 emails, every 15 minutes.
- The link (`PUBLIC_URL/reset-password#…`) works once, until `PASSWORD_RESET_MINUTES`; asking again cancels the
  earlier link. Only a hash of it is stored.
- Resetting signs the person out on every device and emails them a notice. Changing the password on the Account
  page also cancels open links and sends the notice.
- Mail is sent after the reply, so a slow or failing mail server never makes the page hang; failures are logged
  (`docker compose logs api | grep -i email`).

## 9. HTTPS

The session cookie needs HTTPS (`COOKIE_SECURE=true`).

**Public DNS name** (automatic Let's Encrypt certificate): in `.env` set `SITE_ADDRESS`, `HTTP_BIND=127.0.0.1` and
`HTTP_PORT=8080` (Caddy takes ports 80 and 443), then:

```bash
docker compose --profile https up -d
```

**Internal name only:** add `tls internal` (Caddy's own certificate authority) or
`tls /certs/site.crt /certs/site.key` (your organisation's certificate, mounted into the `caddy` container) to
`deploy/Caddyfile`, then start the same way. With an existing reverse proxy instead, point it at the web
container's port and pass the `Host` and `X-Forwarded-Proto` headers.

## 10. Check that missing storage is refused

Worth doing once before going live.

1. **NAS unreachable at start:** turn off the NFS service on the QNAP and reboot the server. The site opens,
   uploads show "File storage is unavailable" and `/api/health` returns 503. Turn NFS back on: within a minute
   uploads work again, without a restart.
2. **NAS lost while running:** block the NAS (QNAP NFS host access: remove the server, or unplug its network).
   Within about 5 seconds an upload in the web app shows "File storage is unavailable", `/api/health` returns 503,
   and the catalogue still opens. Restore access: uploads work again without a restart.
3. **Check every stored file:** `docker compose exec api python manage.py check-storage`.

## 11. Start after a reboot

Docker restarts the containers at boot, and the automount (step 4.2) attaches the NAS whenever it is reachable.
This service also brings the stack up after a reboot, and retries every minute if something fails to start:

```bash
sudo tee /etc/systemd/system/agric-cop.service >/dev/null <<'EOF'
[Unit]
Description=Agric CoP (Docker Compose)
Requires=docker.service
After=docker.service network-online.target
Wants=network-online.target

[Service]
Type=oneshot
RemainAfterExit=yes
WorkingDirectory=/opt/agric-cop/deploy
ExecStart=/usr/bin/docker compose up -d --wait
ExecStop=/usr/bin/docker compose stop
Restart=on-failure
RestartSec=60

[Install]
WantedBy=multi-user.target
EOF
sudo systemctl daemon-reload && sudo systemctl enable agric-cop
```

If you use the `https` profile, add `--profile https` after `docker compose` in both lines.

## 12. Backups

- **Files:** QNAP snapshots and the Hybrid Backup Sync job (step 2).
- **Database:** a nightly dump, written onto the NAS share so the snapshots include it:

```bash
crontab -e
# 02:30 every night; keeps 14 days
30 2 * * * cd /opt/agric-cop/deploy && docker compose exec -T db pg_dump -U agric_cop -Fc agric_cop | docker compose exec -T api sh -c 'mkdir -p /data/backups && cat > /data/backups/db-$(date +\%F).dump && find /data/backups -name "db-*.dump" -mtime +14 -delete'
```

**Restore** (with the web app and API stopped, so nobody writes meanwhile):

```bash
docker compose stop web api
docker compose run --rm --no-deps -T api cat /data/backups/db-YYYY-MM-DD.dump \
  | docker compose exec -T db pg_restore -U agric_cop -d agric_cop --clean --if-exists
docker compose up -d && docker compose exec api python manage.py check-storage
```

Restore files and database from the same point in time, then run `check-storage`: it lists any record whose file
is missing.

## 13. Updates

```bash
cd /opt/agric-cop && git pull
cd deploy && docker compose up -d --build     # tables are created or upgraded on start (manage.py setup)
docker compose exec api python manage.py check-storage
```

Back up the database first.

## 14. Moving existing files onto the NAS

From an installation that kept files in `backend/storage`:

```bash
findmnt /agric_cop_data                # must show the NAS first
sudo rsync -a --info=progress2 /path/to/old/backend/storage/ /agric_cop_data/ --exclude 'datasets/*/map*'
sudo chown -R 1050:1050 /agric_cop_data
docker compose exec api python manage.py init-storage && docker compose exec api python manage.py check-storage
```

Map previews (`map1` folders) are left out: they are rebuilt in the local cache when first viewed.

## Troubleshooting

| Symptom | Cause and fix |
|---|---|
| `ls /agric_cop_data` hangs or `findmnt` shows no nfs4 | NAS unreachable: check the IP in `/etc/fstab`, the network (`nc -vz <NAS> 2049`) and that NFS v4 is on (step 4) |
| `access denied by server while mounting` | The QNAP NFS host access does not include the IP this server connects from (`ip route get <NAS>`) |
| api won't start: `bind source path does not exist` | `/agric_cop_data` (or `NAS_MOUNT`) is missing: step 4.2 |
| api logs `Permission denied: '/cache/...'` | `sudo chown 1050:1050 /agric_cop/cache` (your `NAS_UID`:`NAS_GID`) |
| `init-storage`: "can't write to /data" | Squash settings or folder owner on the QNAP; or `NAS_UID`/`NAS_GID` differ from the user the share allows |
| `init-storage`: "already belongs to STORAGE_ID ..." | The share was set up by another installation. Use its `STORAGE_ID`, or another share |
| Uploads say "File storage is unavailable" | `docker compose logs api | grep -i storage` gives the reason: marker missing, not answering, or not writable |
| Reset emails don't arrive | `docker compose exec api python manage.py send-test-email you@example.org` shows the mail server's answer; then check the spam folder and SPF/DKIM (step 8.3) |
| Reset links point to the wrong address | Set `PUBLIC_URL` in `.env`, then `docker compose up -d` |
| API exits with "Refusing to start in production: this database was used in demo mode" | The database holds the demo accounts (public passwords) or sample data. Production needs a database that never ran in demo mode: `docker compose down`, `sudo rm -rf /agric_cop/pgdata && sudo mkdir /agric_cop/pgdata` (this deletes the database), `docker compose up -d`, then steps 6–7 again |
| Status card shows a map service as "Down" | `docker compose logs api | grep -i status` gives the reason. The API must reach `VITE_OGC_BASE_URL` / `VITE_OGC_API_URL` from the server itself (through the proxy if there is one) |
| Status card shows map services as "Not configured" | `VITE_OGC_BASE_URL` / `VITE_OGC_API_URL` are empty in `.env`. Set them, then `docker compose up -d --build` |
| `/api/docs` returns 404 | The interactive API docs are off in production. Set `API_DOCS=true` in `.env` to serve them |
| Large uploads fail at the proxy | Raise `MAX_UPLOAD_MB` in `.env`, then `docker compose up -d` |
