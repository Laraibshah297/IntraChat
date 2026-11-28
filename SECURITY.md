# Security Policy

## Security Architecture

IntraChat v2.0 is designed for defense-in-depth on internal and air-gapped networks:

- **Authentication & Sessions**: Passwords hashed with `bcryptjs` (cost factor 12). Sessions use signed JWTs (`HS256`, 12-hour TTL, `issuer: 'intrachat'`) stored in `HttpOnly`, `SameSite=Strict`, `Secure` (in production) cookies.
- **Active-User Enforcement**: Every authenticated REST request and WebSocket handshake validates that the user account is still `active = 1`. Deactivating a user in the Admin Console immediately disconnects their active Socket.IO sessions.
- **Role-Based Access Control (RBAC)**: Administrative endpoints (`/api/users` creation/status/role/reset, `/api/webhooks`, `/api/admin/*`) enforce `admin` role checks and prevent self-deactivation or demoting the last active administrator.
- **Conversation Authorization**: All message reads, edits, deletes, pins, reactions, threads, FTS5 search results, and file attachment downloads strictly verify conversation membership (`isMember`).
- **Injection & XSS Prevention**: All SQL queries are parameterized via `better-sqlite3`. All user-generated text is HTML-escaped prior to Markdown rendering, and Helmet enforces a strict Content Security Policy (CSP).
- **Upload Protection**: Files are stored outside `public/` with random UUID filenames, strict MIME-type allowlist, size limits, and `Content-Disposition` headers.
- **Rate Limiting**: Dedicated rate limits protect `/api/auth` (brute-force protection) and `/api/webhooks` (abuse protection).
- **Audit Trail**: Authentication events, user lifecycle changes, channel creations, message deletions, webhook changes, and workspace exports are logged to `audit_logs` with actor, target, timestamp, and client IP.

## Production Hardening Checklist

1. Set `NODE_ENV=production` and a 32+ byte random `JWT_SECRET`.
2. Rotate `ADMIN_PASSWORD` immediately after initial login.
3. Terminate TLS at a reverse proxy and restrict network access via VPN / Zero Trust / VLAN firewall.
4. Add ClamAV or ICAP malware scanning if external/untrusted file uploads are permitted.
5. Schedule encrypted off-host backups of `/app/data`.

## Reporting a Vulnerability

If you discover a security vulnerability in IntraChat, **do not open a public GitHub issue**. Please report it privately via GitHub Security Advisories or contact the repository maintainers directly with reproduction steps. We aim to acknowledge reports within 48 hours and provide a patched release promptly.
