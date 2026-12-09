# TAZKO AI — Development Status

- **Remote Repository:** https://github.com/farkhundabbas-png/Tazkoai
- **Active Branch:** `develop/tazko-production` (pushed to `origin`)
- **Protected Baseline Branch (`main`):** Untouched at `c852c4ffd34f56bcb5ba386e21618a66a27336e0`
- **Preserved Clickable Prototype:** `prototype/`
- **Current Milestone:** Round 2 — Complete Functional MVP, Multimodal AI/RAG, Live Webchat, Security Hardening & Automated Playwright E2E
- **Last Updated:** 2026-12-09

## Active Running Local Preview Services
- **Production Web App (Next.js 15):** http://localhost:3000 (Login: http://localhost:3000/login)
- **Production REST API (NestJS + Fastify):** http://localhost:4000
- **OpenAPI / Swagger Docs:** http://localhost:4000/docs
- **Health Check:** http://localhost:4000/health
- **WebSockets:** `ws://localhost:4000/ws` (authenticated tenant-scoped rooms)
- **PostgreSQL 17.4 (UTF-8, persistent `.tazko-pgdata`):** `127.0.0.1:5432` (db: `tazko`)
- **Unified Background Worker:** Running (`PostgreSQL FOR UPDATE SKIP LOCKED` transactional queue with exponential backoff, stale-lock recovery & dead-letter tracking)
- **Embeddable Website Live Chat Widget:** `http://localhost:3000/widget/<workspaceId>`
- **Scoped Mobile Rider Portal:** `http://localhost:3000/rider/<expiringToken>`
- **Local Dev Seeded Accounts (synthetic data only — NEVER seed in production, password `TazkoDemo!2026`):** `owner@tazko.demo`, `agent@tazko.demo`, `admin@tazko.demo`

## Feature & Module Status Matrix

| Capability / Module | Status | Evidence & Notes |
| :--- | :--- | :--- |
| Monorepo Scaffold, Docker Compose, Caddy HTTPS, CI (`docs/DEPLOYMENT.md`) | AUTOMATED TEST PASSED | Full `pnpm -r build` passes; GitHub Actions CI includes Postgres + Vitest + Playwright |
| Auth, Sessions, Atomic Password Reset & Multi-Tenant RBAC | AUTOMATED TEST PASSED | Salted `scrypt`, single-use `updateMany` reset token claim (concurrent replay tested), 403 cross-tenant isolation, 403 admin escalation block |
| Object Storage (`StorageService` S3/R2 + local disk) & Multipart Uploads | AUTOMATED TEST PASSED | `@fastify/multipart` + `@aws-sdk/client-s3` + tenant-isolated download endpoint; cross-tenant 403 & `.exe` MIME 400 verified |
| DNS-Resolving SSRF Guard & Redirect Validation (`@tazko/security`) | AUTOMATED TEST PASSED | Blocks `localhost`, RFC1918, `169.254.169.254` both statically and via DNS lookup |
| Website Live Chat Widget (Embeddable Public API + `/widget/[workspaceId]`) | LIVE VERIFIED | Auto-provisioned per workspace; inbound/outbound tested end-to-end; internal `/note` messages verified never exposed to public thread |
| Official WhatsApp Cloud API & Telegram Bot API Connectors | SANDBOX VERIFIED | HMAC/secret verification, webhook normalization, 24h window guard, encrypted credentials; live send blocked on provider tokens |
| P1 Connectors (Messenger, IG, Gmail, Outlook, Twilio SMS) | EXTERNAL DEPENDENCY BLOCKED | Official adapters, credential config UI, and honest `NOT_CONFIGURED` / `SANDBOX_MODE` statuses implemented; live OAuth/API tokens required |
| P2 Connectors (LinkedIn, X DM) | EXTERNAL DEPENDENCY BLOCKED | Capability/approval-gated adapters honestly marked `APPROVAL_REQUIRED` (no unofficial scraping) |
| Multimodal AI Engine (`@tazko/ai`: Audio, Vision OCR, Capabilities, Connection Test) | SANDBOX VERIFIED | Provider capability matrix (Gemini, OpenAI, Anthropic, OpenAI-compatible, Local), `/ai/transcribe`, `/ai/analyze-image` (receipts strictly `EXTRACTED_UNVERIFIED`), `/ai/test-connection`, daily USD budget guard; live LLM calls require provider API key |
| Full Knowledge Base & Hybrid RAG (PDF/DOCX/XLSX/CSV/URL) | AUTOMATED TEST PASSED | `pdf-parse`, `mammoth`, `xlsx`, DNS-SSRF-safe URL ingestor, chunking + embeddings + hybrid keyword/cosine retrieval integrated into Drafts, Ask TAZKO & Rule Tester; cross-tenant isolation & AI Firewall 403 verified |
| Today Dashboard (Date Ranges, Channel/Agent Filters) & Follow-Up Deck | AUTOMATED TEST PASSED | Real PostgreSQL briefing with source links, `today/yesterday/7d/30d`, actionable Follow-Up Deck (Approve & Send, Edit, Snooze, Dismiss) |
| Unified Inbox, Slash Commands, Attachments, Retry & AI Firewall | AUTOMATED TEST PASSED | Status/unread/search filters, agent assignment, file/audio/image uploads, failed message retry, saved replies, `/whatsapp /tg /note /multi`, server+worker AI Firewall enforcement |
| Dukan Commerce Engine (Rate List, CSV/Excel Import, Draft Edit, Bill Parchi) | AUTOMATED TEST PASSED | `decimal.js` arithmetic, multilingual alias matcher, bulk CSV/Excel import, printable/copyable Bill Parchi, CSV export |
| Scoped Rider Portal & Concurrent-Safe Udhaar Khata Ledger | AUTOMATED TEST PASSED | Row-locked `SELECT ... FOR UPDATE` inside `$transaction`; 5+2 concurrent Khata updates & 3 concurrent Rider deliveries verified exact with zero drift/duplicates; immutable reversals + customer CSV statement export |
| AI Brain (Rules, Versioning, Dry-Run, Emergency Pause) | AUTOMATED TEST PASSED | Plain-language structured policies (no arbitrary code execution), version bump, pause toggle, emergency Copilot reset |
| Platform Super Admin Portal & Queue Monitor | AUTOMATED TEST PASSED | Workspaces, subscription tier switcher, suspend/unsuspend, feature flags, message/storage/AI telemetry, failed job retry/cancel, audit logs |
| Real Automated Playwright E2E Suite (Desktop + Mobile `390x844`) | AUTOMATED TEST PASSED | 3/3 Playwright tests pass (`5.6s`) against live Next.js + NestJS + PostgreSQL stack with zero horizontal mobile overflow |
| Production Customer Launch Readiness | OWNER ACCEPTANCE PENDING | Pending live provider credentials (AI key, Meta WhatsApp, Telegram), managed Postgres (`pgvector/pg16`) + S3/R2 deployment, and real payment-provider billing integration |

## Automated Test Evidence
- **Vitest Unit Tests (`tests/unit/*`):** `3/3` files passed, **`13/13` tests passed** (security, commerce decimal math, connectors, slash commands, 25 languages/RTL, AI Firewall, Tone Guard).
- **Vitest Real PostgreSQL Integration & Security Hardening (`tests/integration/*`, `TAZKO_RUN_INTEGRATION=1`):** `2/2` files passed, **`11/11` tests passed** — **Total Vitest: `5/5` files, `24/24` tests passed in `2.76s`**.
- **Automated Playwright E2E (`pnpm run test:e2e --reporter=list` against live `localhost:3000` + `localhost:4000`):** **`3/3` tests passed in `5.6s`** (Registration + Onboarding + Pro/Dukan + Urdu RTL + Dark Mode + Logout; Full Demo Vertical Slice Inbox -> Note -> AI Brain RAG -> Orders -> Parchi -> Rider Portal Partial Cash+Udhaar -> Khata; Super Admin Portal + `390x844` Mobile Responsiveness).

## Remaining Gaps & External Blockers
1. **External Credentials Required for Live Provider Verification:**
   - AI Provider API Key (`GEMINI_API_KEY`, `OPENAI_API_KEY`, or `ANTHROPIC_API_KEY`) for live LLM drafting, live audio transcription, live vision OCR, and live embeddings.
   - Meta WhatsApp Business Cloud API (`accessToken`, `phoneNumberId`, `appSecret`, Meta Embedded Signup app review).
   - Telegram Bot API (`botToken`, `webhookSecret`).
   - P1 OAuth/API credentials: Meta Messenger/Instagram, Google Gmail OAuth, Microsoft Graph Outlook OAuth, Twilio SMS (`accountSid`, `authToken`, `fromNumber`).
   - P2 Provider Approvals: LinkedIn Messaging Partner API, X Direct Messages API.
2. **Infrastructure / Remaining Production Hardening:**
   - Local Windows host lacks Docker; production `pgvector` native `vector` column index migration should be run on `pgvector/pgvector:pg16` (currently stores JSON float vectors with exact cosine similarity scoring so hybrid search works identically locally and in CI).
   - Subscription billing provider (Stripe / Paddle / local PK gateway) is not wired — plan entitlements are managed by Platform Super Admin without simulating fake payments.
