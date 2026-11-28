# IntraChat v2.0 — Market Launch & Go-To-Market Playbook

## 1. Executive Summary

IntraChat v2.0 transforms a basic intranet chat prototype into a **market-ready, self-hosted enterprise communication platform**. It targets the underserved gap between expensive cloud SaaS tools (Slack, Microsoft Teams) and heavy, ops-intensive self-hosted suites (Mattermost Enterprise, Rocket.Chat, Element/Matrix).

**Core Positioning Statement:**
> *For security-conscious engineering teams, regulated SMBs, and air-gapped organizations that need modern team messaging without SaaS lock-in or database sprawl, IntraChat is the single-container, zero-telemetry chat platform that deploys in 15 seconds with built-in channels, threads, full-text search, webhooks, and compliance audit logs.*

---

## 2. Competitive Landscape Analysis (2026)

| Competitor | Primary Strength | Key Friction / Weakness | IntraChat Advantage |
| :--- | :--- | :--- | :--- |
| **Slack** | Ubiquitous UX & app ecosystem | \$8.75–\$15+/user/mo; cloud-only; 90-day free history limit; US cloud residency | 100% self-hosted, unlimited history, \$0 per-seat cost, complete data sovereignty |
| **Microsoft Teams** | Bundled with M365 | Heavy client, complex admin, cloud dependency, poor air-gap story | Lightweight web/PWA client (~60 MB server RAM), runs completely offline on LAN |
| **Mattermost** | Mature DevOps & enterprise compliance | Locks SSO, audit logs, and compliance exports behind expensive Enterprise tiers; requires PostgreSQL | Audit logs, compliance export, and webhooks included out of the box with zero DB setup |
| **Rocket.Chat** | Omnichannel customer support + chat | Heavy MongoDB infrastructure (~1.2 GB+ RAM), complex upgrades, seat caps on CE | Single SQLite WAL file, trivial backups (`cp` / volume snapshot), instant upgrades |
| **Zulip** | Mandatory topic threading for async teams | Steep user learning curve; requires PostgreSQL + RabbitMQ + Redis + Memcached | Familiar Slack-like channels + optional side-drawer threads; 1 container vs 5 services |
| **Element (Matrix)** | Default E2EE & cross-org federation | Complex Synapse administration; E2EE breaks server-side full-text search & compliance | Instant FTS5 search, clean admin governance, and built-in e-discovery export |

---

## 3. Ideal Customer Profiles (ICPs)

1. **Regulated SMBs & Mid-Market (Healthcare, Legal, Finance, Gov Contractors)**
   - *Pain*: Compliance officers forbid putting sensitive client/patient discussions on third-party clouds; per-seat SaaS costs scale poorly.
   - *Hook*: Audit logs, compliance JSON export, protected attachments, and zero external telemetry.
2. **Air-Gapped, Industrial & On-Premise LAN Environments (Factories, Labs, Defense, Hospitals)**
   - *Pain*: Teams operate on isolated VLANs without internet access.
   - *Hook*: Single Docker image, zero CDN dependencies, works 100% offline.
3. **DevOps & Self-Hosting Engineering Teams**
   - *Pain*: Want a fast, hackable internal chat with CI/CD alerts without maintaining MongoDB/Postgres/Redis clusters.
   - *Hook*: Slack-compatible incoming webhooks, Markdown + code blocks, `Ctrl+K` command palette, MIT license.

---

## 4. Packaging & Monetization Strategy (Open-Core Path)

- **Community / Open Source (MIT — Current v2.0 Release)**
  - Full core platform: Channels, threads, reactions, pins, FTS5 search, attachments, webhooks, basic audit log, JSON export, Docker deployment.
  - *Goal*: Maximize GitHub stars, Docker pulls, community adoption, and word-of-mouth.
- **Planned Enterprise Add-On (v3.0 Commercial License)**
  - SAML 2.0 / OIDC SSO (Microsoft Entra ID, Okta, Google Workspace, Keycloak) & SCIM provisioning.
  - PostgreSQL + Redis horizontal clustering for 5,000+ concurrent users.
  - Automated retention policies, legal hold, SIEM log streaming, and ClamAV attachment scanning.
  - Priority SLA support & white-label branding.

---

## 5. Launch Channels & Rollout Plan

### Pre-Launch (T-7 Days)
- [x] Ship v2.0 feature set (Channels, Threads, Reactions, Pins, FTS5 Search, Webhooks, Admin Console, Dark Mode, PWA).
- [x] Verify automated end-to-end test suite (`npm test`) and GitHub Actions CI pipeline.
- [x] Publish complete documentation suite (`README`, `ARCHITECTURE`, `API`, `DEPLOYMENT`, `SECURITY`).
- [ ] Record a 60-second product walkthrough GIF/video showing `docker compose up`, `Ctrl+K` search, threads, and a live CI webhook post.
- [ ] Tag `v2.0.0` GitHub Release and publish Docker image to `ghcr.io`.

### Launch Week (T-0)
1. **GitHub**: Polish repository topics (`self-hosted`, `team-chat`, `slack-alternative`, `sqlite`, `docker`, `intranet`), pin issues for v3.0 roadmap.
2. **Hacker News ("Show HN")**: Title: *"Show HN: IntraChat v2 – Single-container self-hosted Slack alternative with SQLite FTS5, webhooks & audit logs"*.
3. **Reddit**: Share deployment story & architecture in `r/selfhosted`, `r/homelab`, and `r/devops`.
4. **Product Hunt**: Launch with comparison graphics highlighting RAM footprint (~60 MB) and 15-second Docker deploy.
5. **Awesome-Selfhosted PR**: Submit IntraChat to `awesome-selfhosted` under *Communication — Custom Communication Systems*.

---

## 6. Key Launch Metrics (North Star KPIs)

- **Time to First Message (TTFM)**: < 60 seconds from `git clone` / `docker compose up`.
- **GitHub Traction**: Stars, forks, issue engagement, and external PRs in first 30 days.
- **Deployment Adoption**: Docker image pulls and active self-hosted instances.
- **Quality Bar**: 100% CI pass rate, zero critical vulnerabilities, sub-50ms p95 API latency on LAN.
