# TAZKO AI — Release Status (Voice Intelligence, Roman Urdu Normalization, Session Memory & Action Execution Closure)

- **Remote Repository:** https://github.com/farkhundabbas-png/Tazkoai
- **Active Branch:** `develop/tazko-production`
- **Verified Green CI Run:** https://github.com/farkhundabbas-png/Tazkoai/actions/runs/48771005736 (`completed` / **`success`** across both jobs on code commit `7772539f47899ed5c3f5bb5f043eb502347d4574`)
- **Protected Baseline (`main`):** Untouched at `c852c4ffd34f56bcb5ba386e21618a66a27336e0`
- **Preserved Prototype:** `prototype/`
- **Preserved Original Repos:** `C:\Users\abnaqvi\AI-VOICE` & `C:\Users\abnaqvi\AI-VOICE-MOBILE` (100% unmodified)
- **Release Stage:** **All 15 Owner-Reported Voice Defects Fixed & Verified (Dual-Provider Live Gemini 6/6 + Reused Azure OpenAI/Realtime 6/6)** (`OWNER ACCEPTANCE PENDING` — awaiting owner live microphone retest in Roman Urdu)
- **Last Updated:** 2026-12-11

## Active Running Local Preview Services
- **Web App (Next.js 15 + PWA):** http://localhost:3000 (Login: http://localhost:3000/login — `owner@tazko.demo` / `TazkoDemo!2026`)
- **REST API (NestJS + Fastify):** http://localhost:4000 (Health: http://localhost:4000/health | Docs: http://localhost:4000/docs)
- **PostgreSQL 17.4 (UTF-8, persistent `.tazko-pgdata`):** `127.0.0.1:5432`
- **Unified Background Worker:** Running (`FOR UPDATE SKIP LOCKED` PostgreSQL queue)

## Verification Status Matrix

| Area | Status | Evidence |
| :--- | :--- | :--- |
| **Roman Urdu Transcript Normalization & Script Enforcement** | **LIVE VERIFIED** (LLM + Deterministic) / **OWNER ACCEPTANCE PENDING** (Live Mic) | `TranscriptNormalizerService` detects Devanagari (`\u0900-\u097F`) & Urdu (`\u0600-\u06FF`), normalizes to Latin Roman Urdu preserving names/numbers/English terms (`WhatsApp`, `Gmail`, `Zainab Ali`), replaces user bubble before display; zero Devanagari/Urdu leakage |
| **Persisted Per-User Voice & Language Settings (`UserVoicePreference`)** | **LOCALLY VERIFIED** | Dedicated UI panel + `GET/PATCH/POST .../voice/preferences`; persists Spoken, Transcript Script, AI Text, AI Spoken & Outbound language across turns, reloads & sessions; voice commands actually persist DB record |
| **Typed Conversational Intent Router (31 Intents, Zero Sales-Default)** | **LOCALLY VERIFIED** | `routeVoiceIntent()` routes greetings, capabilities, language changes, diagnostics & low-confidence ASR (`"The heat"`) with ZERO unrelated business summary or order calls |
| **Authoritative VoiceSession Memory & Contextual Recipient Resolution** | **LOCALLY VERIFIED** | `VoiceOrchestratorService` persists active recipient/conversation/thread/draft IDs in `VoiceSession.memoryState`; `"Usko reply karo"` after Zainab Ali resolves Zainab Ali directly |
| **Unified Persistent Draft Store & Safe Confirmation State Machine** | **LOCALLY VERIFIED** | All voice drafts persist in `CommunicationActionItem` (`version`, `status`, `deliveryStatus`, `idempotencyKey`) BEFORE assistant confirms; recoverable across unrelated turns, reloads & new sessions; confirmation resolves exact draft, blocks ambiguous multi-draft send, invalidates approval on edit, reports disconnected channels honestly |
| **Platform Coverage Counts & Connection/Demo-Data Honesty** | **LOCALLY VERIFIED** | `getPlatformCoverageAndCounts()` returns total incoming counts per platform (not unread-only), explicitly flags `NOT_CONNECTED` email accounts & `DEMO_ONLY` sandbox data |
| **Redacted Voice Turn Diagnostics (`VoiceTurnDiagnostic`)** | **LOCALLY VERIFIED** | Per-turn traceability (`rawScript`, `normalizedTranscript`, `detectedIntent`, `selectedTools`, `draftId`, latency) with strict cross-tenant 403 isolation |
| **Google Gemini (6/6 PRIMARY) & Reused Azure OpenAI / Realtime (6/6)** | **LIVE VERIFIED** | Both live providers preserved intact in PostgreSQL without resetting or reseeding |
| **Full Monorepo Build + Vitest (`36/36`) + Playwright E2E (`4/4`)** | **LOCALLY VERIFIED** | 9/9 packages built (0 errors); `7/7` Vitest files, **`36/36` tests passed** (5.21s) including Scenarios A–L; `4/4` Playwright E2E passed (15.5s) |
| **Docker Compose + Native `pgvector` + Backup/Restore** | **CI VERIFIED** | Verified on `ubuntu-latest` (`pgvector/pgvector:pg16`, `redis:7-alpine`, `pgsty/minio:latest`) |
| **Live External Messaging (WhatsApp Cloud, Telegram, Gmail/Outlook OAuth)** | **EXTERNAL DEPENDENCY BLOCKED** | Official adapters implemented; awaiting external OAuth/provider tokens |
