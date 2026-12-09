# TAZKO AI — Development Status (MVP Release Candidate — Round 3)

- **Remote Repository:** https://github.com/farkhundabbas-png/Tazkoai
- **Active Branch:** `develop/tazko-production` (pushed to `origin`)
- **Protected Baseline Branch (`main`):** Untouched at `c852c4ffd34f56bcb5ba386e21618a66a27336e0`
- **Preserved Clickable Prototype:** `prototype/`
- **Release Stage:** **Local MVP Release Candidate — Controlled Pilot Ready (Subject to External Credentials & Managed Hosting)**
- **Last Updated:** 2026-12-09

## Active Running Local Preview Services
- **Production Web App (Next.js 15 + PWA):** http://localhost:3000 (Login: http://localhost:3000/login)
- **Production REST API (NestJS + Fastify):** http://localhost:4000 (Health: http://localhost:4000/health)
- **OpenAPI / Swagger Docs:** http://localhost:4000/docs
- **PostgreSQL 17.4 (UTF-8, persistent `.tazko-pgdata`):** `127.0.0.1:5432` (db: `tazko`)
- **Unified Background Worker:** Running (`PostgreSQL FOR UPDATE SKIP LOCKED` queue with exponential backoff & stale-lock recovery)
- **Embeddable Website Live Chat Widget:** `http://localhost:3000/widget/<workspaceId>`
- **Scoped Mobile Rider Portal:** `http://localhost:3000/rider/<expiringToken>`
- **4 Synthetic Pilot Workspaces Seeded (Local Dev Only — NEVER seed in production, password `TazkoDemo!2026`):**
  1. `tazko-retail-demo` — Retail Shop (Dukan Mode)
  2. `tazko-wholesale-demo` — Wholesale Distributor (Dukan Mode)
  3. `tazko-business-pro-demo` — Online Brand (Pro Mode)
  4. `tazko-agency-demo` — Agency Services (Pro Mode)
  - Test Accounts: `owner@tazko.demo` (Owner), `agent@tazko.demo` (Agent), `admin@tazko.demo` (Platform Super Admin)

## Round 3 Feature & Verification Matrix

| Capability / Module | Status | Evidence & Notes |
| :--- | :--- | :--- |
| Production Startup Env Guard (`@tazko/security/env-guard`) | AUTOMATED TEST PASSED | Rejects dev secrets, weak keys, `COOKIE_SECURE!=true`, localhost CORS, and demo seed in `NODE_ENV=production` |
| Auth, Sessions, Atomic Password Reset & RBAC | AUTOMATED TEST PASSED | Salted `scrypt`, single-use `updateMany` reset token claim, session revocation, 403 cross-tenant & admin escalation blocks |
| SaaS Plan Entitlements (`FREE_DUKAN`..`ENTERPRISE`) | AUTOMATED TEST PASSED | Server-enforced limits on `maxUsers`, `maxChannels`, `maxAiRules`, `maxKnowledgeDocs`, `maxMonthlyOrders` + UI usage panel; manual pilot billing adapter (no simulated payments) |
| Real Notification Center (DB-backed) | AUTOMATED TEST PASSED | Real writes on inbound msg, agent assignment, rider delivery, Khata payment & credit-limit exceeded; unread filter + mark-read + mark-all-read |
| 10-Step DB-Computed Pilot Setup Checklist | AUTOMATED TEST PASSED | Computed strictly from live PostgreSQL records (`GET .../setup-checklist`) with click-to-open links (zero fake toggles) |
| AI Provider Management & 6-Capability Live Suite | SANDBOX VERIFIED | Gemini, OpenAI, Anthropic, Azure OpenAI, OpenAI-compatible, Local; `/ai/test-capabilities` probes text/JSON/translation/vision/audio/embeddings honestly (`NOT_CONFIGURED` without key) |
| Full Knowledge Base, Hybrid RAG & `pgvector` Migration | AUTOMATED TEST PASSED | Multipart PDF/DOCX/XLSX/CSV/TXT, DNS-SSRF-safe URL ingest, hybrid keyword+cosine retrieval integrated into Drafts/Ask/Rules; `infrastructure/docker/migrate-pgvector.sql` ready for `pgvector/pg16` |
| Unified Inbox, Slash Commands & Ambiguous Recipient Guard | AUTOMATED TEST PASSED | Blocks ambiguous `/whatsapp Ali ...` matches with `400` listing candidates; internal `/note` strictly isolated from external channels & public widget |
| Channel Connection Wizard & Diagnostics (`POST .../channels/:p/test`) | SANDBOX VERIFIED | Live probe for Webchat, Meta Graph (WhatsApp), Telegram `getMe`, webhook URL, last inbound/outbound & failed counts |
| Website Live Chat Widget (`/widget/[workspaceId]`) | LIVE VERIFIED | Auto-provisioned per workspace; live visitor messaging verified with zero `/note` leakage |
| WhatsApp Cloud API & Telegram Bot API | EXTERNAL DEPENDENCY BLOCKED | `SANDBOX VERIFIED` locally; live external delivery requires Meta Business & BotFather credentials |
| P1 (Messenger, IG, Gmail, Outlook, SMS) & P2 (LinkedIn, X) | EXTERNAL DEPENDENCY BLOCKED | Official adapters & honest `NOT_CONFIGURED` / `APPROVAL_REQUIRED` statuses; no unofficial scraping |
| Dukan Commerce, Bill Parchi, Bulk Rate Import & Concurrent-Safe Khata | AUTOMATED TEST PASSED | `decimal.js`, `SELECT ... FOR UPDATE` row locks, 5+2 concurrent Khata & 3 concurrent Rider deliveries verified exact (`620`, `nonReplays === 1`), immutable reversals & CSV statements |
| Mobile Rider Portal (Maps Navigation + Permission GPS) | AUTOMATED TEST PASSED | Expiring scoped link, Google Maps link, permission-based `navigator.geolocation`, partial cash/udhaar split, duplicate-submit protection |
| Installable PWA (`manifest.json`, SVG icon, `sw.js`, Offline Banner) | AUTOMATED TEST PASSED | Safe network-first shell SW (never caches `/api/` or queues financial/outbound actions offline), verified HTTP 200 in Playwright |
| Platform Super Admin Portal & Unified Queue Worker | AUTOMATED TEST PASSED | Single PostgreSQL `FOR UPDATE SKIP LOCKED` queue with exponential backoff, failed job retry/cancel, plan management, feature flags, audit logs |
| Controlled Pilot Owner Acceptance | OWNER ACCEPTANCE PENDING | Local MVP release candidate ready for owner walkthrough; live production launch requires external keys & managed Docker/Postgres/R2 hosting |

## Automated Test Results (All Executed & Verified)
- **Vitest Unit Tests (`tests/unit/*`):** `3/3` files, **`14/14` tests passed**
- **Vitest Real PostgreSQL Integration & Security Hardening (`tests/integration/*`, `TAZKO_RUN_INTEGRATION=1`):** `2/2` files, **`12/12` tests passed** — **Total Vitest: `5/5` files, `26/26` passed in `3.05s`**
- **Automated Playwright E2E (`pnpm run test:e2e --reporter=list`):** **`4/4` scenarios passed in `9.0s`** against live `localhost:3000` + `localhost:4000` + PostgreSQL 17.4.

## How to Obtain & Configure Missing External Credentials (Never Paste Secrets in Chat)
1. **AI Provider (Choose one or more in `.env` or Settings & AI):**
   - **Google Gemini (Recommended for Urdu/Roman Urdu Audio + Vision OCR):** Google AI Studio -> Create API Key -> set `GEMINI_API_KEY` in `.env` (or Workspace Settings, encrypted via AES-256-GCM).
   - **OpenAI:** platform.openai.com -> API Keys -> set `OPENAI_API_KEY`.
   - **Anthropic:** console.anthropic.com -> API Keys -> set `ANTHROPIC_API_KEY`.
2. **WhatsApp Business Cloud API:**
   - Meta for Developers -> Create Business App -> Add WhatsApp Product -> generate System User permanent Access Token, Phone Number ID, App Secret, and configure Webhook URL `https://<your-api-domain>/api/v1/webhooks/whatsapp/<workspaceId>` with verify token. Enter via **Channels -> Configure API**.
3. **Telegram Bot API:**
   - Message `@BotFather` -> `/newbot` -> copy Bot Token -> configure via **Channels -> Configure API** with a random `webhookSecret`.
4. **Cloud Object Storage (Production):**
   - Cloudflare R2 or AWS S3 bucket -> set `S3_ENDPOINT`, `S3_BUCKET`, `S3_ACCESS_KEY_ID`, `S3_SECRET_ACCESS_KEY` in `.env`.
5. **Managed PostgreSQL (`pgvector/pg16`):**
   - Docker Compose (`docker compose up -d`) or Supabase/Neon -> run `pnpm --filter @tazko/database exec prisma migrate deploy` and `psql "$DATABASE_URL" -f infrastructure/docker/migrate-pgvector.sql`.
