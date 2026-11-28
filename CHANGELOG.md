# Changelog

All notable changes to IntraChat are documented in this file.

## [2.0.0] - 2026-11-28

### Added
- **Channels & Discovery**: Public and private `#channels` with topics, descriptions, channel directory (`/api/channels/discover`), join/leave, and auto-seeded `#general` and `#announcements`.
- **Threaded Replies**: Dedicated right-side thread drawer with live reply counts and real-time `thread:reply` synchronization.
- **Emoji Reactions & Pinned Messages**: Real-time emoji toggles, hover action bar, and Pinned Messages drawer.
- **Message Edit & Soft Delete**: Full UI and API support (`PATCH /api/messages/:id`, `DELETE /api/messages/:id`) with live updates and audit logging.
- **Full-Text Search (SQLite FTS5) & Command Palette (`Ctrl+K`)**: Sub-millisecond search across channels, people, and message history scoped to membership.
- **Rich Formatting & `@mentions`**: Markdown (`**bold**`, `*italic*`, inline & fenced code blocks), auto-links, and `@mention` autocomplete.
- **Attachments Upgrade**: Drag-and-drop & clipboard paste uploads, inline image previews with zoom lightbox, and expanded safe file allowlist.
- **Presence & Profiles**: Live online indicators, availability statuses (`Online`, `Away`, `Busy`, `DND`), custom status text, avatar colors, and self-service password changes.
- **Incoming Webhooks**: Slack-compatible CI/CD & bot webhooks (`POST /api/webhooks/:token`) managed from the Admin Console.
- **Enterprise Admin Console**: Workspace KPI analytics, 7-day activity chart, full user lifecycle controls (role, activate/deactivate, password reset), Audit Log viewer, and Compliance JSON Export.
- **Dark / Light Theme & PWA**: Theme toggle with system preference detection, desktop notifications, unread tab badge, mobile back navigation, and `manifest.json`.
- **Testing, CI & Docs**: End-to-end API test suite (`test/api.test.js`), GitHub Actions CI workflow, and complete documentation suite (`ARCHITECTURE.md`, `API.md`, `DEPLOYMENT.md`, `MARKET_LAUNCH.md`, `SECURITY.md`, `CONTRIBUTING.md`).

## [1.0.0] - Initial Production Rebuild
- Clean Node.js + Express + Socket.IO + SQLite web rebuild from the legacy Java Swing prototype.
- Basic authentication, DMs, private groups, real-time messaging, typing indicators, and protected file attachments.
