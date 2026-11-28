# IntraChat v2.0 — Deployment & Operations Guide

## 1. Environment Configuration

Copy `.env.example` to `.env` and configure production values:

```bash
cp .env.example .env
openssl rand -hex 32   # Paste into JWT_SECRET
```

| Variable | Default | Production Requirement |
| :--- | :--- | :--- |
| `PORT` | `3000` | Internal container port behind reverse proxy |
| `NODE_ENV` | `production` | Must be `production` (enforces `Secure` cookies & 32+ char `JWT_SECRET`) |
| `APP_ORIGIN` | `http://localhost:3000` | Exact external HTTPS origin (e.g. `https://chat.company.internal`) |
| `WORKSPACE_NAME` | `IntraChat Workspace` | Displayed in browser title, sidebar, and compliance exports |
| `JWT_SECRET` | *(required)* | Minimum 32 random characters; rotating invalidates active sessions |
| `DATA_DIR` | `./data` | Persistent volume mount path for `intrachat.db` |
| `UPLOAD_DIR` | `./data/uploads` | Persistent volume mount path for encrypted/protected attachments |
| `MAX_UPLOAD_MB` | `25` | Per-file upload cap in megabytes |
| `ADMIN_EMAIL` | `admin@intrachat.local` | Initial seeded admin email |
| `ADMIN_PASSWORD` | `ChangeMe123!` | **Must be changed** before first boot |

---

## 2. Docker Compose Deployment

```bash
docker compose up -d --build
docker compose ps
docker compose logs -f intrachat
```

Verify health:
```bash
curl -fsS http://127.0.0.1:3000/health
```

---

## 3. Reverse Proxy & TLS Termination

Never expose port `3000` directly to untrusted networks. Terminate TLS at Caddy, Nginx, or Traefik with WebSocket upgrade support.

### Caddy (`Caddyfile`)
```caddy
chat.company.internal {
    reverse_proxy 127.0.0.1:3000
}
```

### Nginx
```nginx
server {
    listen 443 ssl http2;
    server_name chat.company.internal;

    ssl_certificate     /etc/ssl/certs/intrachat.crt;
    ssl_certificate_key /etc/ssl/private/intrachat.key;
    client_max_body_size 30M;

    location / {
        proxy_pass http://127.0.0.1:3000;
        proxy_http_version 1.1;
        proxy_set_header Upgrade $http_upgrade;
        proxy_set_header Connection "upgrade";
        proxy_set_header Host $host;
        proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto $scheme;
    }
}
```

---

## 4. Air-Gapped / Offline LAN Deployment

IntraChat has **zero runtime CDN dependencies** (no external fonts, scripts, or telemetry):
1. On a build machine with internet access:
   ```bash
   docker build -t intrachat:2.0.0 .
   docker save intrachat:2.0.0 | gzip > intrachat-2.0.0.tar.gz
   ```
2. Transfer `intrachat-2.0.0.tar.gz`, `docker-compose.yml`, and `.env` to the air-gapped host.
3. Load and start:
   ```bash
   docker load < intrachat-2.0.0.tar.gz
   docker compose up -d
   ```

---

## 5. Backups & Disaster Recovery

Because IntraChat uses SQLite in WAL mode, back up `/app/data` (which includes `intrachat.db`, `-wal`, `-shm`, and `uploads/`):

```bash
# Consistent hot backup of SQLite + uploads
docker exec intrachat-intrachat-1 node -e "const D=require('better-sqlite3'); new D('/app/data/intrachat.db').backup('/app/data/backup.db').then(()=>console.log('ok'))"
```

Or stop the container briefly and archive the Docker volume `intrachat-data`. Test restoration into a staging container quarterly.

---

## 6. Upgrading from v1.0 to v2.0

IntraChat v2.0 runs **automatic additive schema migrations** on startup (`src/db.js`). Simply pull the v2.0 image, verify `.env`, and restart the container—existing users, conversations, messages, and attachments are preserved.
