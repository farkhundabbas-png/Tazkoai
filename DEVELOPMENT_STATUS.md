# TAZKO AI — Release Status (Multi-Provider Azure OpenAI + Real-Time Voice Assistant + Live Gemini 6/6)

- **Remote Repository:** https://github.com/farkhundabbas-png/Tazkoai
- **Active Branch:** `develop/tazko-production`
- **Previous Verified Green CI Run:** https://github.com/farkhundabbas-png/Tazkoai/actions/runs/48747185314 (`completed` / `success`; new Azure + Voice CI verification pending push)
- **Protected Baseline (`main`):** Untouched at `c852c4ffd34f56bcb5ba386e21618a66a27336e0`
- **Preserved Prototype:** `prototype/`
- **Release Stage:** **Live Gemini AI Verified (6/6) + Multi-Provider Azure OpenAI & Real-Time Voice Assistant Ready** (`OWNER ACCEPTANCE PENDING`; Azure OpenAI live probe & external WhatsApp/Telegram/P1 channels remain credential-blocked)
- **Last Updated:** 2026-12-11

## Active Running Local Preview Services
- **Web App (Next.js 15 + PWA):** http://localhost:3000 (Login: http://localhost:3000/login)
- **REST API (NestJS + Fastify):** http://localhost:4000 (Health: http://localhost:4000/health)
- **OpenAPI / Swagger Docs:** http://localhost:4000/docs
- **PostgreSQL 17.4 (UTF-8, persistent `.tazko-pgdata`):** `127.0.0.1:5432`
- **Unified Background Worker:** Running (`FOR UPDATE SKIP LOCKED` PostgreSQL queue)
- **Live Webchat Widget:** `http://localhost:3000/widget/<workspaceId>`
- **Scoped Mobile Rider Portal:** `http://localhost:3000/rider/<token>`
- **4 Synthetic Pilot Workspaces (Local Dev Only, password `TazkoDemo!2026`):** `tazko-retail-demo` (live Gemini 6/6 + Voice Assistant verified), `tazko-wholesale-demo`, `tazko-business-pro-demo`, `tazko-agency-demo`

## Verification Status Matrix

| Area | Status | Evidence |
| :--- | :--- | :--- |
| **Google Gemini Live 6-Capability Suite (Preserved)** | **LIVE VERIFIED** | Preserved encrypted key on `tazko-retail-demo`: Text (`gemini-3.5-flash-lite`), Structured JSON, EN→UR Translation, Vision OCR (`gemini-3.5-flash`), Audio (`gemini-3.5-flash`), Embeddings (`gemini-embedding-001`, 768d) — **6/6 PASSED (`AI_ACTIVE`)** |
| **Multi-Provider Saved Profiles (`AiProviderProfile`)** | **LOCALLY VERIFIED** | Independent saved profiles per workspace (Gemini `PRIMARY` + Azure OpenAI + OpenAI + Anthropic + OpenAI-Compatible + Local) without overwriting working credentials; explicit approved fallback policy; cross-tenant 403 isolation verified |
| **Azure OpenAI 8-Capability Engine & WebRTC Realtime Broker** | **LOCALLY VERIFIED** / **EXTERNAL DEPENDENCY BLOCKED** | Implemented resource endpoint, region, API version, API Key & Microsoft Entra ID OAuth2 auth, exact Azure deployment names across 9 roles (Economy, Heavy, Structured, Translation, Vision, Whisper Audio, Embeddings, TTS, GA Realtime WebRTC), ephemeral `/openai/v1/realtime/client_secrets` session broker (zero long-lived keys in browser), deployment discovery with manual fallback, and Portal setup guide; live Azure test awaits owner's Azure endpoint, credentials & deployments (`az` CLI not installed locally) |
| **Native TAZKO Voice Assistant (Pro & Simple Dukan Mode)** | **LIVE VERIFIED** (Fallback Pipeline) / **EXTERNAL DEPENDENCY BLOCKED** (Azure WebRTC Realtime) | Global header mic button + full modal (`VoiceAssistantModal`) with animated listening orb & speaking waveform, 10 explicit voice states, barge-in interrupt, mute/stop/end, text fallback, language & voice selectors, and Urdu/Dukan copy; live turn verified against real PostgreSQL sales/khata via Gemini `gemini-3.5-flash-lite` |
| **Business-Aware Voice Tool Registry (24 Tools) & Safe Confirmations** | **LIVE VERIFIED** | 14 read-only tools + 10 proposed-action tools (`VoiceToolsService`) backed by real DB & deterministic `@tazko/commerce` math; rejects ambiguous multi-match customers; enforces `PENDING_CONFIRMATION` -> explicit human approval -> `EXECUTED` with idempotent replay & cross-tenant 403 protection |
| **Dynamic Model Discovery, Semantic RAG & Global AI Health** | **LIVE VERIFIED** | 70 live Gemini models discovered via paginated `v1beta/models`, 768d semantic RAG with citations, persistent `AiCapabilityHealth` header indicator & popover |
| **Full Monorepo Build (TS strict + Next.js 15)** | **LOCALLY VERIFIED** | Clean build across all 9 packages, 0 errors |
| **Unit, PostgreSQL Integration & Security Tests** | **LOCALLY VERIFIED** | `5/5` files, `30/30` tests passed locally (`4.69s`) covering Azure 8-capability routing, non-overwrite multi-provider profiles, 24 voice tools, ambiguity rejection, safe confirmation idempotency & tenant isolation |
| **Automated Playwright E2E (Desktop + 390×844 Mobile)** | **LOCALLY VERIFIED** | `4/4` scenarios passed locally (`11.0s`), including Global Voice Assistant modal & Multi-Provider Azure OpenAI panel, zero console errors, zero mobile horizontal overflow |
| **Docker Compose + Native `pgvector` + Backup/Restore** | **CI VERIFIED** | Verified on `ubuntu-latest` (`pgvector/pgvector:pg16`, `redis:7-alpine`, `pgsty/minio:latest`, `migrate-pgvector.sql` HNSW indexes) |
| **Website Live Chat Widget (`/widget/[workspaceId]`)** | **LIVE VERIFIED** | End-to-end messaging, per-visitor rate limit (20/min), zero internal `/note` leakage |
| **WhatsApp Business Cloud API & Telegram Bot API** | **SANDBOX VERIFIED** / **EXTERNAL DEPENDENCY BLOCKED** | HMAC/secret verification, status callbacks, 24h window guard, diagnostics probe implemented; live messaging requires Meta Business & BotFather credentials |
| **Messenger, Instagram, Gmail, Outlook, SMS, LinkedIn, X** | **EXTERNAL DEPENDENCY BLOCKED** | OAuth CSRF adapters implemented for P1 (`NOT_CONFIGURED`); LinkedIn & X remain approval-gated (`APPROVAL_REQUIRED`) |
