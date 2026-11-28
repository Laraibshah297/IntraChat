# IntraChat - Product Handoff

## Product decision

The supplied material describes a Java desktop chat proof of concept. The archive also contains an unrelated/partial servlet encryption project. Because the legacy application has no cohesive build, deployable server, durable message store, or safe authentication boundary, this release is a clean web implementation of the core product concept.

## Release scope

### Delivered

- Admin-seeded organization workspace
- Admin account creation for members and administrators
- Secure login/logout with 12-hour, HTTP-only sessions
- Direct conversations with duplicate prevention
- Named group conversations with selected members
- Live Socket.IO messaging
- Typing and presence events
- Message persistence and history pagination endpoint
- Unread counts and read-state persistence
- Protected attachments (JPEG, PNG, WebP, PDF, TXT, DOCX, XLSX)
- Responsive desktop/mobile interface
- Input validation, parameterized queries, rate limits and security headers
- Docker image, health check, persistent volume and environment template

### Recommended phase 2

- Password reset/invite emails and forced first-login password change
- Admin UI for deactivation, group membership and retention rules
- Message edit/delete UI (schema already supports it)
- Organization SSO (Microsoft Entra ID, Google Workspace or Keycloak)
- Push/email notifications
- Attachment antivirus/CDR pipeline
- End-to-end encryption only if the organization accepts its search, moderation and recovery trade-offs
- PostgreSQL + Redis for horizontal scaling
- Mobile apps if browser/PWA usage is insufficient

## Security findings in the legacy archive

- Plaintext SMTP password embedded in source
- Root database connection with blank password
- SQL assembled through string concatenation
- Fixed ports, localhost addresses and hard-coded user identities
- Exceptions suppressed without logging or recovery
- No authorization around socket clients
- No reliable encryption key lifecycle or secure secret storage
- No dependency/build manifest and inconsistent Java package names

Any exposed legacy credentials should be treated as compromised and rotated. They were not copied into this release.

## Acceptance test

1. Start the container and confirm `/health` returns `{"status":"ok"}`.
2. Sign in with the admin values from `.env`.
3. Create two member accounts.
4. Open two browsers/private sessions and sign in as different users.
5. Create a direct chat; confirm instant two-way messages and typing state.
6. Create a group; confirm only selected members see it.
7. Upload each allowed file type and verify unauthorized users cannot download it.
8. Restart the service; confirm users, conversations and messages persist.
9. Confirm HTTP is redirected to HTTPS at the reverse proxy.
10. Restore a backup into a separate environment and verify data integrity.
