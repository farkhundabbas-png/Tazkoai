# TAZKO AI — Release Status (Critical Voice Architecture Correction & Authorization Safety)

- **Remote Repository:** https://github.com/farkhundabbas-png/Tazkoai
- **Active Branch:** `develop/tazko-production`
- **Protected Baseline (`main`):** Untouched at `c852c4ffd34f56bcb5ba386e21618a66a27336e0`
- **Preserved Prototype:** `prototype/`
- **Preserved Original Repos:** `C:\Users\abnaqvi\AI-VOICE` & `C:\Users\abnaqvi\AI-VOICE-MOBILE` (100% unmodified)
- **Release Stage:** **Critical Voice Architecture Correction & Authorization Safety Complete** (`Gate 10: OWNER ACCEPTANCE PENDING` — awaiting owner live microphone verification)
- **Last Updated:** 2026-12-11

## Active Running Local Preview Services
- **Web App (Next.js 15 + PWA):** http://localhost:3000 (Login: http://localhost:3000/login — `owner@tazko.demo` / `TazkoDemo!2026`)
- **REST API (NestJS + Fastify):** http://localhost:4000 (Health: http://localhost:4000/health | Docs: http://localhost:4000/docs)
- **PostgreSQL 17.4 (UTF-8, persistent `.tazko-pgdata`):** `127.0.0.1:5432`
- **Unified Background Worker:** Running (`FOR UPDATE SKIP LOCKED` PostgreSQL queue)

## Confirmed Root Causes Fixed
1. **Critical Authorization Defect (`"Haan"` executing Zainab Ali's old draft):** Removed voice-triggered automatic outbound execution completely. Generic acknowledgments (`"Haan"`, `"Okay"`, `"Yes"`, `"Theek hai"`, `"Achha"`) now go to the conversational LLM with zero tools, unrelated turns clear any active verbal confirmation prompt, and outbound execution requires explicit visual **Approve & Send** bound to `(workspaceId, userId, actionId, expectedVersion, expiresAt)`.
2. **Dishonest `SANDBOX_MODE` Delivery Reporting:** Fixed `CommunicationIntelligenceService.executeActionItem()` so `SANDBOX_MODE` NEVER reports `status: 'SENT'` / `deliveryStatus: 'SENT'` — it records `SANDBOX_SIMULATED` (`externallyDelivered: false`), and disconnected accounts preserve `PENDING_REVIEW` (`UNCONFIGURED`) with zero fake outbound messages.
3. **Hardcoded `tazko/conversational-direct` & Regex Routing Replaced by Real Multi-Turn LLM:** Replaced scripted conversational replies with a Single-Brain multi-turn LLM orchestrator (`azure_openai / gpt-5.6-luna` preferred, `gemini` preserved as independently configurable) using structured JSON tool-calling with strict backend allowlist & zero outbound-send tool.
4. **Excessive `tazko/confidence-guard` Rejections & Broad Keyword Traps Removed:** Removed the `<= 3 words -> CLARIFICATION_REQUIRED` rule and the broad `oil -> get_rate_list_prices` regex trap so valid short words (`Hello`, `Okay`, `Haan`, `Achha`, `Thank you`, `Theek hai`) and general topics (car key / car battery) work naturally with zero irrelevant tools.
5. **Speech Capture, Acoustic Echo (`"Assalam-o-Alaikum"` -> `"Walaikum Assalam"`) & Turn Sequencing Fixed:** Enabled `{ echoCancellation: true, noiseSuppression: true, autoGainControl: true, channelCount: 1 }`, removed biasing `transcription.prompt` and forced single-language lock from `session.update` (matching verified `AI-VOICE` `realtime-commands.ts`), added `VoiceTurnTracker` + `AbortController` barge-in cancellation, and added an acoustic speaker-echo filter (`isLikelySpeakerEcho`).

## Verification Status Matrix

| Area | Status | Evidence |
| :--- | :--- | :--- |
| **Critical Outbound Authorization Safety & Scoped Visual Approval** | **LOCALLY VERIFIED** | `tests/integration/voice-authorization-and-conversation.test.ts` proves ZERO outbound executions on `"Haan"`/`"Okay"`/`"Yes"`/`"Theek hai"`/`"Achha"`, version binding (`v1->v2->v3`), edit/recipient invalidation, expiry 403, `SANDBOX_SIMULATED` honesty, disconnected preservation, sibling isolation & idempotent replay |
| **Live 15-Turn Conversational LLM (`azure_openai / gpt-5.6-luna`)** | **LIVE VERIFIED** | 15 continuous turns executed live against `gpt-5.6-luna` (avg `1726ms`, min `1282ms`, max `2792ms`), natural English + Roman Urdu, coherent multi-turn car key/battery follow-up with zero tools, accurate tool selection on inbox/WhatsApp/drafts/email, ZERO unauthorized sends |
| **Turn Sequencing, Clean `session.update` & Acoustic Echo Guard** | **LOCALLY VERIFIED** | Unit-tested `VoiceTurnTracker`, `buildCleanSessionUpdate`, `buildVerbatimSpeakCommand`, and `isLikelySpeakerEcho` (`"Walaikum Assalam"` echo blocked while real barge-in passes) |
| **Preserved Multi-Provider AI (Gemini 6/6 + Azure OpenAI/Realtime 6/6)** | **LIVE VERIFIED** | Both live provider profiles preserved intact in PostgreSQL without resetting or reseeding |
| **Automated Test Suites (Vitest `41/41` + Playwright E2E `4/4`)** | **LOCALLY VERIFIED** | `8/8` Vitest files (**`41/41` passed** in `5.54s`); `4/4` Playwright E2E passed (`12.9s`) |
| **Owner Live Microphone Retest (Gate 10)** | **OWNER ACCEPTANCE PENDING** | Local preview servers live on `http://localhost:3000` & `http://localhost:4000` ready for owner live mic acceptance |
| **Live External Messaging (WhatsApp Cloud, Telegram, Gmail/Outlook OAuth)** | **EXTERNAL DEPENDENCY BLOCKED** | Official adapters implemented; awaiting external provider credentials |
