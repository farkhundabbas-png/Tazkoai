# TAZKO AI — Release Status (Live Gemini AI Verified + Global AI Health)

- **Remote Repository:** https://github.com/farkhundabbas-png/Tazkoai
- **Active Branch:** `develop/tazko-production`
- **Verified Green CI Run:** https://github.com/farkhundabbas-png/Tazkoai/actions/runs/48747185314 (`completed` / **`success`** on code commit `500bb0e0482b31188e2dfaf5bf23592b4060d45f`)
- **Protected Baseline (`main`):** Untouched at `c852c4ffd34f56bcb5ba386e21618a66a27336e0`
- **Preserved Prototype:** `prototype/`
- **Release Stage:** **Live Gemini AI Verified (6/6 Capabilities) & Pilot Release Candidate** (`OWNER ACCEPTANCE PENDING`; external WhatsApp/Telegram/P1 messaging channels remain credential-blocked)
- **Last Updated:** 2026-12-11

## Active Running Local Preview Services
- **Web App (Next.js 15 + PWA):** http://localhost:3000 (Login: http://localhost:3000/login)
- **REST API (NestJS + Fastify):** http://localhost:4000 (Health: http://localhost:4000/health)
- **OpenAPI / Swagger Docs:** http://localhost:4000/docs
- **PostgreSQL 17.4 (UTF-8, persistent `.tazko-pgdata`):** `127.0.0.1:5432`
- **Unified Background Worker:** Running (`FOR UPDATE SKIP LOCKED` PostgreSQL queue)
- **Live Webchat Widget:** `http://localhost:3000/widget/<workspaceId>`
- **Scoped Mobile Rider Portal:** `http://localhost:3000/rider/<token>`
- **4 Synthetic Pilot Workspaces (Local Dev Only, password `TazkoDemo!2026`):** `tazko-retail-demo` (live Gemini 6/6 verified), `tazko-wholesale-demo`, `tazko-business-pro-demo`, `tazko-agency-demo`

## Verification Status Matrix

| Area | Status | Evidence |
| :--- | :--- | :--- |
| **Google Gemini Live 6-Capability Suite** | **LIVE VERIFIED** | Verified using owner's encrypted workspace key on `tazko-retail-demo`: Text (`gemini-3.5-flash-lite`), Structured JSON (`gemini-3.5-flash-lite`), EN→UR Translation (`gemini-3.5-flash-lite`), Vision OCR (`gemini-3.5-flash` read `"RS 450 450"` from synthetic PNG), Audio (`gemini-3.5-flash` WAV PCM), Embeddings (`gemini-embedding-001`, 768d numeric vector) — **6/6 PASSED (`AI_ACTIVE`)** |
| **Dynamic Model Discovery & Routing** | **LIVE VERIFIED** | Discovered 70 live Gemini models via official paginated `v1beta/models` API (`x-goog-api-key` header) including 3 embedding models (`gemini-embedding-001`, `gemini-embedding-2`, `gemini-embedding-2-preview`); independent 7-role capability routing + model retirement classifier & recommendations |
| **Live Semantic RAG & Knowledge Base** | **LIVE VERIFIED** | Indexed policy doc with live `gemini-embedding-001` (768d), retrieved top result on paraphrased query (`score 0.6001`), zero cross-tenant leakage, controlled `reindex-all` dry-run & execution, Ask TAZKO cited exact policy rules |
| **Global AI Health Header & Persistence** | **LIVE VERIFIED** | Persistent `AiCapabilityHealth` DB table, `GET .../ai/health` (zero external calls on navigation), header badge (`AI Active (6/6)`) + popover persisted across reloads, workspace isolation & AI Firewall (`AI_DISABLED` -> HTTP 403) |
| **Full Monorepo Build (TS strict + Next.js 15)** | **CI VERIFIED** | Clean build across all 9 packages locally & in CI run `48747185314`, 0 errors |
| **Unit, PostgreSQL Integration & Security Tests** | **CI VERIFIED** | `5/5` files, `29/29` tests passed locally (`5.60s`) & in CI run `48747185314` (model routing, retirement classifier, secret redaction, SSRF endpoint guard, persistent AI health isolation, embedding migration & AI Firewall) |
| **Automated Playwright E2E (Desktop + 390×844 Mobile)** | **CI VERIFIED** | `4/4` scenarios passed locally (`14.7s`) & in CI run `48747185314`, zero console errors, zero mobile horizontal overflow |
| **Docker Compose + Native `pgvector` + Backup/Restore** | **CI VERIFIED** | Verified on `ubuntu-latest` (`pgvector/pgvector:pg16`, `redis:7-alpine`, `pgsty/minio:latest`, `migrate-pgvector.sql` HNSW indexes) |
| **Website Live Chat Widget (`/widget/[workspaceId]`)** | **LIVE VERIFIED** | End-to-end messaging, per-visitor rate limit (20/min), zero internal `/note` leakage |
| **WhatsApp Business Cloud API & Telegram Bot API** | **SANDBOX VERIFIED** / **EXTERNAL DEPENDENCY BLOCKED** | HMAC/secret verification, status callbacks, 24h window guard, diagnostics probe implemented; live messaging requires Meta Business & BotFather credentials |
| **Messenger, Instagram, Gmail, Outlook, SMS, LinkedIn, X** | **EXTERNAL DEPENDENCY BLOCKED** | OAuth CSRF adapters implemented for P1 (`NOT_CONFIGURED`); LinkedIn & X remain approval-gated (`APPROVAL_REQUIRED`) |
