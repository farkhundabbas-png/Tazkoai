# TAZKO AI — Release Status (Post-Execution State Sync, Canonical Communication History & Web Recovery)

- **Remote Repository:** https://github.com/farkhundabbas-png/Tazkoai
- **Active Branch:** `develop/tazko-production`
- **Protected Baseline (`main`):** Untouched at `c852c4ffd34f56bcb5ba386e21618a66a27336e0`
- **Preserved Prototype:** `prototype/`
- **Preserved Original Repos:** `C:\Users\abnaqvi\AI-VOICE` & `C:\Users\abnaqvi\AI-VOICE-MOBILE` (100% unmodified)
- **Release Stage:** **Post-Execution State Synchronization, Canonical Execution History Projection & Platform Briefing Parity Complete** (`43/43` Vitest + `4/4` Playwright E2E + Live Azure OpenAI `gpt-5.6-luna` Verified)
- **Last Updated:** 2026-12-12

## Active Running Local Preview Services
- **Web App (Next.js 15 + PWA):** http://localhost:3000 (Login: http://localhost:3000/login — `owner@tazko.demo` / `TazkoDemo!2026`)
- **REST API (NestJS + Fastify):** http://localhost:4000 (Health: http://localhost:4000/health | Docs: http://localhost:4000/docs)
- **PostgreSQL 17.4 (UTF-8, persistent `.tazko-pgdata`):** `127.0.0.1:5432`
- **Unified Background Worker:** Running (`FOR UPDATE SKIP LOCKED` PostgreSQL queue)

## Key Improvements Completed in This Round
1. **Canonical Execution-History Projection (Zero Fake `SENT` Rows):** `getConversationDirectionalView()`, `getOverallBriefing()`, `getProcessedExecutionsToday()`, and `GET /conversations/:conversationId` now project durable `CommunicationActionItem` executions (`SENT`, `SANDBOX_SIMULATED`, `FAILED`) alongside `Message` rows across all channels (WhatsApp, Telegram, Email, Messenger, Instagram, SMS, Webchat). Sandbox executions remain strictly `SANDBOX_SIMULATED` (`externallyDelivered: false`, 0 fake `Message.OUTBOUND` rows) while remaining immediately retrievable after voice or visual execution and across session restarts.
2. **Atomic Post-Execution State Synchronization:** `executeActionItem()` wraps execution persistence, `conversation.unreadCount: 0`, and `AuditLog` writes inside `prisma.$transaction(...)`. Voice and visual Approve & Send immediately sync `nextMemory`, render `SANDBOX SIMULATED` / `SENT` cards, invalidate React Query caches (`conversations`, `conversation`, `briefing`, `today`, `comm-actions`, `voice-caps`), and clear repetitive `"reply tayar karo"` suggestions when `hasSimulatedReplyAfterIncoming` or `hasLiveReplyAfterIncoming` is true (preserving `realExternalReplyStillOutstanding` honesty).
3. **Complete Platform Coverage Briefing & Natural Roman Urdu Speech:** `get_overall_briefing` now reports all channels including **Telegram** (`Connected`, `Test/Demo Mode`, `Not Connected`, `Sync Failed`, `Restricted`), separates incoming/outgoing/simulated/failed counts, speaks natural Roman Urdu without `"1 today / 16 last 7d"` shorthand, and removes redundant `WHATSAPP · WHATSAPP` badges.
4. **Unified Inbox Durable History Rendering:** `InboxView.tsx` now displays durable `SANDBOX_SIMULATED`, `FAILED`, and unsent draft execution records directly inside the conversation timeline.
5. **Web Client-Side Recovery & Safe Service Worker (`sw.js` v2):** Fixed `public/sw.js` so it never intercepts HTML or Next.js chunk URLs (and never passes `undefined` to `event.respondWith`), and added `app/error.tsx` + `app/global-error.tsx` with one-shot stale-chunk auto-reload recovery.
6. **Mandatory End-to-End Regression Suite (Scenarios A–F):** Verified `43/43` Vitest unit + PostgreSQL integration tests and `4/4` Playwright E2E scenarios, plus live `azure_openai / gpt-5.6-luna` reproduction against `http://localhost:4000`.
