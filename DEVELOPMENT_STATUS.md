# TAZKO AI — Development Status

- **Current Branch:** `develop/tazko-production` (`main` untouched at verified baseline `c852c4ffd34f56bcb5ba386e21618a66a27336e0`)
- **Baseline Prototype Preserved:** `prototype/` (`index.html`, `app.js`, `data.js`, `languages.js`, `styles.css`)
- **Current Sprint:** Sprints 1–4 Vertical Slice + AI Brain + Platform Super Admin Foundation
- **Last Updated:** 2026-12-09

## Active Local Preview Services
- **Production Web App (Next.js 15):** http://localhost:3000 (Login: http://localhost:3000/login)
- **Production REST API (NestJS + Fastify):** http://localhost:4000
- **OpenAPI / Swagger Docs:** http://localhost:4000/docs
- **WebSockets:** `ws://localhost:4000/ws` (tenant-scoped rooms)
- **PostgreSQL 17.4 (UTF-8, persistent `.tazko-pgdata`):** `127.0.0.1:5432` (db: `tazko`)
- **Background Worker:** Running (PostgreSQL persistent job queue; BullMQ/Redis ready via `REDIS_URL`)
- **Local Dev Demo Accounts (Synthetic Data Only, password `TazkoDemo!2026`):** `owner@tazko.demo`, `agent@tazko.demo`, `admin@tazko.demo`

## Module Implementation Status

| Module | Status | Verification & Notes |
| :--- | :--- | :--- |
| Monorepo Scaffold (`pnpm`, TS strict, Docker Compose, CI) | TESTED | Full `pnpm -r build` passes cleanly |
| Security Package (`@tazko/security`) | TESTED | scrypt passwords, AES-256-GCM secret encryption, HMAC webhook verify, SSRF guard, log redactor (5/5 unit tests) |
| Shared Package (`@tazko/shared`) | TESTED | 25 languages (4 RTL), RBAC matrix (8 roles), slash command parser, `decimal.js` arithmetic |
| Database Schema & Seed (`@tazko/database`) | TESTED | 25+ PostgreSQL models, `@db.Decimal(14,2)`, 3 synthetic demo workspaces seeded |
| Auth, Sessions & Multi-Tenant RBAC (`apps/api`) | TESTED | Register, login, logout, password reset, email verification, 403 cross-workspace isolation verified |
| Official Connectors (`@tazko/connectors`) | SANDBOX VERIFIED | Webchat (live locally), WhatsApp Cloud API & Telegram Bot API (sandbox verified + HMAC/secret contracts); P1 (Messenger/IG/Gmail/Outlook/SMS) `NOT_CONFIGURED`; P2 (LinkedIn/X) `APPROVAL_REQUIRED` |
| Unified Inbox & Slash Commands | TESTED | Real DB threads, `/whatsapp /tg /note`, internal notes strictly blocked from external send, provisional customer auto-save, verified customer merge with audit |
| AI Intelligence Engine (`@tazko/ai`) | SANDBOX VERIFIED | Provider-independent gateway (Gemini, OpenAI, Anthropic, OpenAI-compatible, Local), cost/token tracking, AI Firewall enforced server-side & in worker, Tone Guard, deterministic fallback when live key absent |
| Dukan Commerce & Rate List (`@tazko/commerce`) | TESTED | Deterministic multilingual alias matcher, `decimal.js` billing, CSV export, WhatsApp receipt |
| Scoped Rider Portal & Udhaar Khata | TESTED | Expiring scoped `/rider/:token` (no Khata/chat leakage), atomic & idempotent partial cash + udhaar delivery, reversal-based ledger, Polite AI Wasooli |
| AI Brain, Knowledge Base & Team Collaboration | IMPLEMENTED | Copilot/After-Hours/Smart Autopilot modes, plain-language rules + dry-run tester, SSRF-protected KB, team invites |
| Platform Super Admin Portal | IMPLEMENTED | Workspace suspend/unsuspend, subscription tiers, feature flags, AI usage/costs, audit logs (no unrestricted message access) |
| Production Next.js UI (`apps/web`) | TESTED | Porcelain & Indigo + Obsidian Dark + Dukan Mode, RTL briefing, mobile-safe responsive header, verified live in browser (0 console errors, 0 failed HTTP requests) |

## Automated Test Results
- **Vitest Unit & Real PostgreSQL Vertical-Slice Integration:** `4/4` test files passed, **`17/17` tests passed** (`tests/unit/security.test.ts`, `tests/unit/commerce.test.ts`, `tests/unit/connectors-and-ai.test.ts`, `tests/integration/vertical-slice.test.ts`).
- **Live Browser E2E Verification (`http://localhost:3000`):** `7/7` end-to-end steps passed with `0` console errors and `0` failed HTTP requests (Login -> Today Briefing -> Pro/Dukan Mode -> Inbox Sandbox Webhook + AI Draft -> Deterministic Rate-List Order `TZ-1001` -> Scoped Rider Portal Partial Cash + Udhaar Delivery -> Udhaar Khata live balance `PKR 5800.00` -> Dark/Light Mode + `390x844` Mobile).

## External Credential Requirements (Live Verification Blockers)
- **Live AI LLM:** Add `GEMINI_API_KEY`, `OPENAI_API_KEY`, or `ANTHROPIC_API_KEY` in `.env` or Workspace Settings (currently uses honest deterministic fallback).
- **WhatsApp Business Cloud API:** Meta permanent `accessToken`, `phoneNumberId`, `appSecret` (currently `SANDBOX_MODE`).
- **Telegram Bot API:** BotFather `botToken` + `webhookSecret` (currently `SANDBOX_MODE`).
- **P1 Connectors (Messenger, IG, Gmail, Outlook, Twilio SMS):** OAuth/API credentials required (`NOT_CONFIGURED`).
- **P2 Connectors (LinkedIn, X DM):** Official provider partner approval required (`APPROVAL_REQUIRED`).
- **Docker Infrastructure (Optional locally):** Docker not installed on current host; `docker-compose.yml` is ready for Postgres (`pgvector/pgvector:pg16`), Redis 7, and MinIO.

## Known Limitations & Next Tasks
- Prototype sample phone numbers in `prototype/` were flagged during security audit as valid PK carrier formats (synthetic demo data); production seed uses clearly reserved `+92 300 00001xx` synthetic patterns.
- Next sprint tasks: Wire live Gemini Audio/Vision multipart uploads for voice note audio files & Easypaisa receipt OCR (tagging results `EXTRACTED_UNVERIFIED`), enable `pgvector` cosine similarity search when running on `pgvector/pgvector:pg16`, and verify live WhatsApp/Telegram webhooks once owner provides provider credentials.
