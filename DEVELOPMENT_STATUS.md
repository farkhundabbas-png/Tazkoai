# TAZKO AI — Release Status (Round 4 — CI Verified Pilot Release Candidate)

- **Remote Repository:** https://github.com/farkhundabbas-png/Tazkoai
- **Active Branch:** `develop/tazko-production`
- **Verified Green CI Run:** https://github.com/farkhundabbas-png/Tazkoai/actions/runs/48316947662 (`completed` / **`success`** on code commit `b699125f48dee71473c8533e31fb025787f0f308`)
- **Protected Baseline (`main`):** Untouched at `c852c4ffd34f56bcb5ba386e21618a66a27336e0`
- **Preserved Prototype:** `prototype/`
- **Release Stage:** **CI-Verified Local & Pilot Release Candidate** (`OWNER ACCEPTANCE PENDING`; not yet live-verified with external AI/WhatsApp/Telegram credentials)
- **Last Updated:** 2026-12-09

## Active Running Local Preview Services
- **Web App (Next.js 15 + PWA):** http://localhost:3000 (Login: http://localhost:3000/login)
- **REST API (NestJS + Fastify):** http://localhost:4000 (Health: http://localhost:4000/health)
- **OpenAPI / Swagger Docs:** http://localhost:4000/docs
- **PostgreSQL 17.4 (UTF-8, persistent `.tazko-pgdata`):** `127.0.0.1:5432`
- **Unified Background Worker:** Running (`FOR UPDATE SKIP LOCKED` PostgreSQL queue)
- **Live Webchat Widget:** `http://localhost:3000/widget/<workspaceId>`
- **Scoped Mobile Rider Portal:** `http://localhost:3000/rider/<token>`
- **4 Synthetic Pilot Workspaces (Local Dev Only, password `TazkoDemo!2026`):** `tazko-retail-demo`, `tazko-wholesale-demo`, `tazko-business-pro-demo`, `tazko-agency-demo` (`owner@tazko.demo`, `agent@tazko.demo`, `admin@tazko.demo`)

## Verification Status Matrix

| Area | Status | Evidence |
| :--- | :--- | :--- |
| GitHub Actions CI (`verify` + `docker-compose-verify`) | **CI VERIFIED** | Run `48316947662` — BOTH jobs green (`pnpm install --frozen-lockfile`, monorepo build, `pgvector` migration, 26 Vitest tests, prod env guard check, 4 Playwright E2E tests, Docker Compose startup, backup/restore & restart persistence) |
| Docker Compose + Native `pgvector` + HNSW + Backup/Restore | **CI VERIFIED** | Verified on `ubuntu-latest` (`pgvector/pgvector:pg16`, `redis:7-alpine`, `pgsty/minio:latest`); native `<=>` cosine retrieval wired in `AiController` with local JSON fallback on Windows |
| Full Monorepo Build (TypeScript strict + Next.js 15) | **CI VERIFIED** | Local & CI clean builds with zero errors |
| Unit, PostgreSQL Integration & Security Tests | **CI VERIFIED** | `5/5` files, `26/26` tests passed locally & in CI (including DNS-SSRF, concurrent reset replay, tenant storage/RAG isolation, OAuth CSRF state check, concurrent Khata & Rider delivery locks, ambiguous slash rejection, SaaS entitlements, prod startup guard) |
| Automated Playwright E2E (Desktop + `390x844` Mobile) | **CI VERIFIED** | `4/4` scenarios passed locally (`13.2s`) & in CI |
| Website Live Chat Widget (`/widget/[workspaceId]`) | **LIVE VERIFIED** | Auto-provisioned per workspace, per-visitor rate-limited (20 msgs/min), zero internal `/note` leakage |
| AI Provider Gateway & 6-Capability Suite | **SANDBOX VERIFIED** / **EXTERNAL DEPENDENCY BLOCKED** | Gemini, OpenAI, Anthropic, Azure OpenAI, OpenAI-compatible, Local configured & tested for honest `NOT_CONFIGURED` reporting; live LLM/Audio/Vision/Embeddings verification blocked until API key is provided |
| WhatsApp Business Cloud API & Telegram Bot API | **SANDBOX VERIFIED** / **EXTERNAL DEPENDENCY BLOCKED** | HMAC/secret verification, delivery/read status callbacks (`statuses[]`), 24h window guard, diagnostics probe (`POST .../test`), granular verification badges; live messaging requires Meta Business & BotFather credentials |
| Messenger, Instagram, Gmail, Outlook, SMS | **EXTERNAL DEPENDENCY BLOCKED** | Official OAuth start/CSRF-state callback & credential adapters implemented (`NOT_CONFIGURED`) |
| LinkedIn & X Direct Messages | **EXTERNAL DEPENDENCY BLOCKED** | Strictly approval-gated (`APPROVAL_REQUIRED`); no unofficial scraping |
| Pilot Readiness & Owner Walkthrough | **OWNER ACCEPTANCE PENDING** | 4 synthetic pilot workspaces, 10-step DB-computed Setup Checklist, manual pilot plan management via Super Admin |
