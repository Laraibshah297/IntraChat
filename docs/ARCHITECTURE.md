# IntraChat v2.0 — System Architecture

## 1. High-Level Overview

IntraChat is designed around **operational simplicity** and **strict data sovereignty**. A single Node.js 20+ process serves the REST API, Socket.IO WebSocket gateway, static PWA frontend, and protected file downloads, backed by an embedded **SQLite 3** database running in Write-Ahead Logging (**WAL**) mode with **FTS5** full-text indexing.

```mermaid
flowchart LR
  subgraph Client["Browser / PWA Clients"]
    UI["HTML5 + Vanilla ES Modules"]
    WSClient["Socket.IO Client"]
  end

  subgraph Proxy["Reverse Proxy (TLS Termination)"]
    RP["Caddy / Nginx / Traefik"]
  end

  subgraph App["IntraChat Container (Node.js 20+)"]
    Express["Express 5 REST API\n(Helmet, Rate Limit, Zod)"]
    SIO["Socket.IO Real-Time Engine\n(Rooms & Presence)"]
    Auth["JWT Cookie Auth + RBAC"]
    Uploads["Multer Protected Storage"]
  end

  subgraph Data["Persistent Volume (/app/data)"]
    DB[("SQLite WAL + FTS5\nintrachat.db")]
    Files["/app/data/uploads"]
  end

  CICD["CI/CD & Monitoring\n(GitHub, GitLab, Prometheus)"]

  UI --> RP
  WSClient <--> RP
  RP --> Express
  RP <--> SIO
  CICD -->|"POST /api/webhooks/:token"| RP
  Express --> Auth
  SIO --> Auth
  Express --> DB
  SIO --> DB
  Express --> Uploads --> Files
```

---

## 2. Codebase Structure

| Path | Responsibility |
| :--- | :--- |
| `src/db.js` | SQLite WAL initialization, relational schema, additive migrations, FTS5 virtual table & triggers, message hydration (reactions + thread reply counts), audit logger, and default workspace seeding. |
| `src/auth.js` | JWT signing/verification (`12h` expiry, `intrachat` issuer), HTTP-only cookie / Bearer extraction, active-user check, and `admin` RBAC middleware. |
| `src/server.js` | Express 5 HTTP server, Helmet CSP, rate limiters, all REST endpoints, Multer attachment pipeline, Incoming Webhooks, Admin Analytics/Export, and Socket.IO event handlers. |
| `public/index.html` | Semantic 4-region app shell (rail, sidebar, chat workspace, contextual right drawer) + modals (Command Palette, Admin Console, Profile, Discover, Lightbox). |
| `public/styles.css` | Responsive design system with CSS custom properties for Light & Dark themes. |
| `public/app.js` | Zero-framework ES module client handling state, Markdown rendering, drag-and-drop uploads, `@mentions`, threads, reactions, notifications, and live Socket.IO synchronization. |
| `public/manifest.json` | Progressive Web App (PWA) manifest for desktop & mobile installation. |
| `test/api.test.js` | End-to-end integration tests covering auth, RBAC, channels, DMs, webhooks, reactions, pins, edit/delete, FTS5 search, audit logs, and compliance export. |

---

## 3. Data Model (SQLite WAL + FTS5)

```mermaid
erDiagram
  users ||--o{ members : joins
  conversations ||--o{ members : has
  conversations ||--o{ messages : contains
  users ||--o{ messages : sends
  messages ||--o{ messages : "parent_id (threads)"
  messages ||--o{ reactions : receives
  users ||--o{ reactions : toggles
  conversations ||--o{ reads : tracks
  conversations ||--o{ webhooks : integrates
  users ||--o{ audit_logs : triggers
```

### Key Tables
- **`users`**: Identity, bcrypt-12 hash, RBAC `role` (`admin` | `member`), profile metadata (`title`, `department`, `status`, `status_text`, `avatar_color`), `active` flag, `last_seen_at`.
- **`conversations`**: Supports `direct`, `group`, and `channel` (`is_private` 0/1, `topic`, `description`, `archived`).
- **`members`**: Composite primary key `(conversation_id, user_id)`, per-channel `role` (`owner` | `member`), and per-user `muted` flag.
- **`messages`**: Supports text, protected attachments (`attachment_name/path/type/size`), threads (`parent_id`), pins (`pinned`, `pinned_by`, `pinned_at`), webhooks (`webhook_name`), edits (`edited_at`), and soft deletes (`deleted_at`).
- **`messages_fts`**: SQLite FTS5 virtual table kept automatically in sync via `AFTER INSERT / UPDATE / DELETE` triggers for sub-millisecond full-text search.
- **`reactions`**, **`reads`**, **`webhooks`**, **`audit_logs`**: First-class relational tables with cascading foreign keys.

---

## 4. Socket.IO Room Topology

- Every authenticated socket joins:
  - `user:<userId>` — receives direct invitations, new conversation alerts, and admin forced-disconnects on account deactivation.
  - `conversation:<conversationId>` — for every joined channel/group/DM; receives `message:new`, `message:updated`, `message:deleted`, `thread:reply`, `reaction:updated`, `messages:read`, `conversation:updated`, and `typing`.
- Global workspace broadcasts: `presence`, `user:updated`, and `channel:new` (public channels only).

---

## 5. Horizontal Scaling Path

SQLite WAL comfortably handles **hundreds of concurrent users** and **tens of thousands of messages per day** on a single modest VM. For organizations scaling beyond 1,000+ concurrent active connections or requiring active-active high availability:
1. Swap `src/db.js` to **PostgreSQL** (`pg` / Drizzle) using `tsvector` GIN indexes in place of SQLite FTS5.
2. Attach `@socket.io/redis-adapter` to `io` in `src/server.js` and store presence state in Redis.
3. Move `UPLOAD_DIR` to S3-compatible object storage (MinIO on-prem or AWS S3) with signed short-lived URLs.
