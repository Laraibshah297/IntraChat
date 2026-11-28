# IntraChat v2.0 — Self-Hosted Enterprise Team Messaging

[![CI](https://img.shields.io/badge/CI-GitHub%20Actions-2088FF?logo=githubactions&logoColor=white)](.github/workflows/ci.yml)
[![License: MIT](https://img.shields.io/badge/License-MIT-10b981.svg)](LICENSE)
[![Node.js](https://img.shields.io/badge/Node.js-20%2B-339933?logo=node.js&logoColor=white)](https://nodejs.org)
[![Docker Ready](https://img.shields.io/badge/Docker-Air--Gap%20Ready-2496ED?logo=docker&logoColor=white)](Dockerfile)

**Work conversations, kept inside.**  
IntraChat is a lightweight, zero-telemetry, self-hosted team messaging platform engineered for organizations that require complete data sovereignty, instant LAN/air-gapped deployment, and modern Slack-caliber collaboration—without per-seat SaaS fees or heavy database infrastructure.

---

## Why IntraChat v2.0?

Modern teams shouldn't have to choose between paying \$8–\$15/user/month for cloud chat or maintaining a multi-gigabyte MongoDB/Synapse cluster. IntraChat ships as a **single lightweight container** backed by **SQLite WAL + FTS5**, starting in under 2 seconds with zero external dependencies.

### Competitive Comparison

| Capability | **IntraChat v2.0** | **Slack** | **Mattermost (Team)** | **Rocket.Chat (CE)** | **Element (Matrix)** |
| :--- | :---: | :---: | :---: | :---: | :---: |
| **100% Self-Hosted & Air-Gap Ready** | ✅ Native | ❌ Cloud only | ✅ Yes | ✅ Yes | ✅ Yes |
| **Zero External DB Required** | ✅ SQLite WAL | N/A | ❌ PostgreSQL | ❌ MongoDB | ❌ Postgres/Synapse |
| **Channels, Groups & DMs** | ✅ Built-in | ✅ Yes | ✅ Yes | ✅ Yes | ✅ Yes |
| **Threaded Replies & Reactions** | ✅ Built-in | ✅ Yes | ✅ Yes | ✅ Yes | ✅ Yes |
| **Full-Text Search (FTS5)** | ✅ Instant | ✅ Paid history | ✅ Yes | ✅ Yes | ⚠️ Limited w/ E2EE |
| **Slack-Compatible Webhooks** | ✅ Built-in | ✅ Yes | ✅ Yes | ✅ Yes | ⚠️ Bridges |
| **Audit Logs & JSON Compliance Export** | ✅ Free / Built-in | 💰 Enterprise Grid | 💰 Enterprise | 💰 Enterprise | ⚠️ Custom |
| **Command Palette (`Ctrl+K`) & Dark Mode** | ✅ Built-in | ✅ Yes | ✅ Yes | ✅ Yes | ✅ Yes |
| **RAM Footprint (Idle)** | **~60 MB** | SaaS | ~350 MB+ | ~1.2 GB+ | ~500 MB+ |

---

## Key Features

### Real-Time Collaboration
- **Public & Private Channels, Groups, and DMs**: Auto-seeded `#general` and `#announcements`, channel discovery directory, topics, descriptions, and duplicate-free DMs.
- **Threaded Replies**: Keep channels clean with dedicated side-drawer threads and live reply counts.
- **Rich Formatting**: Markdown (`**bold**`, `*italic*`, `` `code` ``, fenced code blocks), auto-links, and `@mention` autocomplete.
- **Emoji Reactions & Pinned Messages**: Real-time emoji toggles, hover action bars, and a dedicated Pinned Messages drawer.
- **Live Presence & Custom Status**: Real-time online dots, availability modes (`Online`, `Away`, `Busy`, `Do Not Disturb`), custom status text, typing indicators, and read receipts.

### Productivity & UX
- **Command Palette (`Ctrl+K` / `Cmd+K`)**: Jump to channels, start DMs, or run instant **SQLite FTS5 full-text message search** across your entire history.
- **Protected Attachments**: Drag-and-drop or clipboard-paste uploads with inline image previews, full-screen lightbox, and strict MIME/size enforcement.
- **Dark & Light Themes + PWA**: Automatic system theme detection, desktop browser notifications, per-channel mute, and responsive mobile layout.

### Enterprise Governance & DevOps
- **Incoming Webhooks**: Create token-authenticated Slack-compatible webhooks (`POST /api/webhooks/:token`) for GitHub Actions, GitLab CI, Prometheus, Jira, or custom bots.
- **Admin Console**: Workspace analytics dashboard with 7-day message volume chart, user lifecycle management (create, promote/demote, activate/deactivate, reset passwords).
- **Security & Compliance**: Append-only **Audit Log**, one-click **Compliance JSON Export**, HTTP-only `SameSite=Strict` JWT sessions, bcrypt-12 hashing, Helmet CSP, rate limiting, and parameterized SQL.

---

## Quick Start

### Option 1: Docker Compose (Recommended)

```bash
cp .env.example .env
# Generate a strong 32+ char secret and update JWT_SECRET & ADMIN_PASSWORD in .env
docker compose up -d --build
```

Open `http://localhost:3000` and sign in with `ADMIN_EMAIL` / `ADMIN_PASSWORD` from `.env`.

### Option 2: Local Node.js (Node 20+)

```bash
cp .env.example .env
npm install
npm start
```

### Verify Health & Run Tests

```bash
curl http://localhost:3000/health
npm run check
npm test
```

---

## Incoming Webhook Example (CI/CD Integration)

Create a webhook in **Admin Console → Webhooks**, then post from any CI pipeline or monitoring script:

```bash
curl -X POST http://localhost:3000/api/webhooks/<YOUR_WEBHOOK_TOKEN> \
  -H "Content-Type: application/json" \
  -d '{"text": "**Deploy v2.0.0** succeeded on `prod-eu-1` 🚀", "username": "GitHub Actions"}'
```

---

## Documentation Suite

| Document | Description |
| :--- | :--- |
| [Architecture Guide](docs/ARCHITECTURE.md) | System design, SQLite WAL + FTS5 schema, Socket.IO topology, and scaling path |
| [API & Webhooks Reference](docs/API.md) | Complete REST API, Socket.IO events, and Incoming Webhook specification |
| [Deployment & Operations](docs/DEPLOYMENT.md) | Docker, Nginx/Caddy/Traefik TLS configs, air-gapped install, backups & recovery |
| [Security Policy](SECURITY.md) | Security architecture, RBAC controls, audit logging, and vulnerability disclosure |
| [Market Launch Playbook](docs/MARKET_LAUNCH.md) | Competitive analysis, ICP positioning, GTM channels, and launch checklist |
| [Contributing Guide](CONTRIBUTING.md) | Local development workflow, coding standards, and pull request guidelines |
| [Changelog](CHANGELOG.md) | Release history and v1 → v2 upgrade notes |

---

## License

Released under the [MIT License](LICENSE).
