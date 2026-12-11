# TAZKO AI — Release Status (Natural Voice Experience, Communication Intelligence & Secure Hands-Free Execution)

- **Remote Repository:** https://github.com/farkhundabbas-png/Tazkoai
- **Active Branch:** `develop/tazko-production`
- **Protected Baseline (`main`):** Untouched at `c852c4ffd34f56bcb5ba386e21618a66a27336e0`
- **Preserved Prototype:** `prototype/`
- **Preserved Original Repos:** `C:\Users\abnaqvi\AI-VOICE` & `C:\Users\abnaqvi\AI-VOICE-MOBILE` (100% unmodified)
- **Release Stage:** **Natural Conversational Voice, Directional Communication Intelligence & Secure Scoped Hands-Free Voice Sending Complete** (`Owner Subjective Audio Acceptance Pending`)
- **Last Updated:** 2026-12-12

## Active Running Local Preview Services
- **Web App (Next.js 15 + PWA):** http://localhost:3000 (Login: http://localhost:3000/login — `owner@tazko.demo` / `TazkoDemo!2026`)
- **REST API (NestJS + Fastify):** http://localhost:4000 (Health: http://localhost:4000/health | Docs: http://localhost:4000/docs)
- **PostgreSQL 17.4 (UTF-8, persistent `.tazko-pgdata`):** `127.0.0.1:5432`
- **Unified Background Worker:** Running (`FOR UPDATE SKIP LOCKED` PostgreSQL queue)

## Key Improvements Completed in This Round
1. **Natural Spoken vs Visual Split (`spokenResponse` vs `displayResponse`):** Spoken responses are concise, human-style, and free of robotic jargon (`Action Queue`, `v1`/`v2`, `SANDBOX_MODE`, tool names, IDs), while full structured details render in visual cards and diagnostics.
2. **Permanent Roman Urdu Language Consistency:** `UserVoicePreference` defaults to `autoDetect: false` when `aiResponseLanguage: 'ur-Latn'` so Roman Urdu conversations no longer switch unexpectedly to English on short words, tool replies, draft edits, or errors.
3. **Voice Personality, Voice Preview & Consistent Model Routing:** Added persisted `assistantStyle` (`NATURAL_FRIENDLY`, `PROFESSIONAL`, `EXECUTIVE`), `responseVerbosity`, `speakingSpeed`, `preferredVoice` (`coral` default + ▶ Preview button), and `voiceProviderPreference` (`AZURE_OPENAI` default so both conversation AND draft creation/editing use Azure OpenAI `gpt-5.6-luna` consistently while preserving Gemini).
4. **Incoming vs Outgoing vs Draft Direction Accuracy:** Fixed `getOverallBriefing`, `getChannelOrAccountBriefing`, and added `getConversationDirectionalView()` so `"Zainab ka kya message aaya tha?"` always returns the latest **INBOUND** customer message (never historical simulated outbound replies or internal notes), while `"Maine Zainab ko kya reply diya tha?"` returns the **OUTBOUND** reply with honest simulated vs live status.
5. **Timezone-Aware Platform Coverage & Accurate Counts:** `getPlatformCoverageAndCounts()` reports independent Today vs Last-7-Days incoming counts, outgoing today, unread, saved drafts, and full 8-channel coverage (`WHATSAPP`, `TELEGRAM`, `GMAIL`, `OUTLOOK`, `WEBCHAT`, `MESSENGER`, `INSTAGRAM`, `SMS`).
6. **Optional Secure Hands-Free Voice Sending (`VoiceApprovalChallenge`):** Added `approvalMode` (`VISUAL_ONLY` default, `VOICE_SCOPED`, `BOTH`) backed by server-side single-use SHA-256 `contentHash` + `nonce` + 2-minute TTL challenges bound to `(workspaceId, userId, sessionId, actionId, draftVersion)`. Generic `"Haan"`, `"Okay"`, `"Yes"`, `"Theek hai"`, `"Achha"` NEVER execute; unrelated turns, draft edits, or session close immediately invalidate active challenges.
7. **Legacy Confirmation Cleanup & Hardening:** Expired legacy messaging `VoiceProposedAction` cards (`EXPIRED`, audit history preserved) and hardened `POST /voice/actions/:actionId/confirm` to enforce 30-minute expiry, user ownership, and block legacy messaging bypass (`403 Forbidden`).
