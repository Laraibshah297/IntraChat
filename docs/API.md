# IntraChat v2.0 — API, Webhooks & Socket.IO Reference

All authenticated endpoints accept either the `session` HTTP-only cookie set by `/api/auth/login` or an `Authorization: Bearer <token>` header.

---

## 1. System & Health

| Method | Endpoint | Auth | Description |
| :--- | :--- | :---: | :--- |
| `GET` | `/health` | Public | Returns `{ status, version, workspaceName, uptime }` for container healthchecks. |

---

## 2. Authentication & Profile

| Method | Endpoint | Auth | Body / Query | Description |
| :--- | :--- | :---: | :--- | :--- |
| `POST` | `/api/auth/login` | Public | `{ email, password }` | Authenticates active user, sets `session` cookie, logs `auth.login`. |
| `POST` | `/api/auth/logout` | Public | — | Clears `session` cookie (`204`). |
| `GET` | `/api/me` | User | — | Returns current user profile & `workspaceName`. |
| `PATCH` | `/api/me` | User | `{ name?, title?, department?, status?, statusText?, avatarColor? }` | Updates own profile and broadcasts `user:updated`. |
| `POST` | `/api/me/password` | User | `{ currentPassword, newPassword }` | Changes own password (min 10 chars). |

---

## 3. Users Directory & Administration

| Method | Endpoint | Auth | Body / Query | Description |
| :--- | :--- | :---: | :--- | :--- |
| `GET` | `/api/users` | User | `?includeInactive=1` (admin) | Lists users with live `online` status. |
| `POST` | `/api/users` | Admin | `{ name, email, password, role?, title?, department? }` | Creates user and auto-enrolls into public channels. |
| `PATCH` | `/api/users/:id/status` | Admin | `{ active: boolean }` | Activates/deactivates user; disconnects active sockets if deactivated. |
| `PATCH` | `/api/users/:id/role` | Admin | `{ role: "admin" \| "member" }` | Changes user role (blocks demoting last active admin). |
| `POST` | `/api/users/:id/reset-password` | Admin | `{ password }` | Resets a user's password. |

---

## 4. Conversations & Channels

| Method | Endpoint | Auth | Body / Query | Description |
| :--- | :--- | :---: | :--- | :--- |
| `GET` | `/api/conversations` | User | — | Lists user's channels, groups, and DMs with unread counts and last message. |
| `GET` | `/api/channels/discover` | User | — | Lists all public channels with member count and `joined` flag. |
| `POST` | `/api/conversations` | User | `{ kind, name?, topic?, description?, isPrivate?, memberIds[] }` | Creates a `channel`, `group`, or duplicate-checked `direct` chat. |
| `PATCH` | `/api/conversations/:id` | Member | `{ name?, topic?, description?, muted? }` | Toggles mute (any member) or updates details (owner/admin). |
| `POST` | `/api/conversations/:id/join` | User | — | Joins a public channel. |
| `POST` | `/api/conversations/:id/leave` | Member | — | Leaves a channel or group. |
| `GET` | `/api/conversations/:id/members` | Member | — | Lists members with channel roles and live online state. |
| `POST` | `/api/conversations/:id/members` | Member | `{ userIds[] }` | Adds users to a channel or group. |
| `POST` | `/api/conversations/:id/read` | Member | — | Marks conversation read up to latest message. |

---

## 5. Messages, Threads, Reactions, Pins & Search

| Method | Endpoint | Auth | Body / Query | Description |
| :--- | :--- | :---: | :--- | :--- |
| `GET` | `/api/conversations/:id/messages` | Member | `?before=<id>&limit=50` | Paginated top-level messages (hydrated with reactions & reply counts) + read receipts. |
| `GET` | `/api/conversations/:id/pins` | Member | — | Lists all pinned messages in conversation. |
| `GET` | `/api/messages/:id/thread` | Member | — | Returns `{ parent, replies }` for a message thread. |
| `PATCH` | `/api/messages/:id` | Author | `{ body }` | Edits message body and sets `editedAt`. |
| `DELETE` | `/api/messages/:id` | Author/Admin | — | Soft-deletes message, unpins, and writes audit log. |
| `POST` | `/api/messages/:id/pin` | Member | — | Toggles pin state on a message. |
| `POST` | `/api/messages/:id/reactions` | Member | `{ emoji }` | Toggles an emoji reaction for the current user. |
| `GET` | `/api/search` | User | `?q=<query>&conversationId?` | Full-text FTS5 search scoped strictly to conversations the user belongs to. |
| `POST` | `/api/conversations/:id/attachments` | Member | `multipart/form-data` (`file`, `body?`, `parentId?`) | Uploads an allowed file attachment. |
| `GET` | `/api/messages/:id/attachment` | Member | `?inline=1` | Streams protected attachment (`inline` permitted for images only). |

---

## 6. Incoming Webhooks (Slack-Compatible)

| Method | Endpoint | Auth | Body | Description |
| :--- | :--- | :---: | :--- | :--- |
| `GET` | `/api/webhooks` | Admin | — | Lists configured webhooks. |
| `POST` | `/api/webhooks` | Admin | `{ name, conversationId }` | Creates a new webhook token for a channel or group. |
| `DELETE` | `/api/webhooks/:id` | Admin | — | Revokes a webhook. |
| `POST` | `/api/webhooks/:token` | Token | `{ text, username? }` | Posts a bot/integration message into the target channel (rate-limited: 60 req/min). |

---

## 7. Admin Analytics, Audit Logs & Compliance

| Method | Endpoint | Auth | Description |
| :--- | :--- | :---: | :--- |
| `GET` | `/api/admin/stats` | Admin | Workspace KPIs (users, online, channels, messages, attachment bytes, webhooks, 7-day chart). |
| `GET` | `/api/admin/audit-logs` | Admin | Latest 100 security & governance audit events. |
| `GET` | `/api/admin/export` | Admin | Downloads full workspace compliance JSON (excludes password hashes). |

---

## 8. Socket.IO Events

### Client → Server
- `conversation:join` (`conversationId: number`) — Subscribe socket to a newly joined conversation room.
- `message:send` (`{ conversationId, body, parentId? }`, `ack`) — Persist and broadcast a message or thread reply.
- `typing` (`{ conversationId, active: boolean }`) — Broadcast typing indicator to other room members.

### Server → Client
- `presence:list` (`number[]`) — Initial array of currently online user IDs on connect.
- `presence` (`{ userId, online }`) — Real-time user online/offline transition.
- `user:updated` (`User`) — Profile, availability status, or new user broadcast.
- `message:new` (`Message`) — New top-level message in a joined conversation.
- `message:updated` (`Message`) — Edited or pinned/unpinned message.
- `message:deleted` (`Message`) — Soft-deleted message.
- `thread:reply` (`{ reply, parent }`) — New thread reply + updated parent `replyCount`.
- `reaction:updated` (`{ messageId, conversationId, parentId, reactions }`) — Updated reaction counts.
- `messages:read` (`{ conversationId, userId, name, messageId }`) — Read receipt update.
- `conversation:new` / `conversation:updated` / `channel:new` — Sidebar & channel synchronization.
- `typing` (`{ conversationId, userId, name, active }`) — Live typing state.
