# TAZKO — Three-Mode Unified Platform Regression Results

- **Date:** 2026-12-18
- **Branch:** `develop/tazko-production`
- **Environment:** Local PostgreSQL 17.4 (`127.0.0.1:5432`), NestJS/Fastify API (`:4000`), Unified Worker, Next.js 15 Production Build (`:3000`)

## 1. Automated Verification Summary

| Suite | Command | Result | Details |
| --- | --- | --- | --- |
| Monorepo Build (`@tazko/api`, `@tazko/worker`, `@tazko/web`) | `pnpm --filter @tazko/api run build`, `@tazko/worker`, `@tazko/web` | **PASS (0 errors)** | Clean TypeScript strict compilation & Next.js 15 production build |
| Full Vitest Unit + Real PostgreSQL Integration Suite | `TAZKO_RUN_INTEGRATION=1 pnpm test` | **PASS (`13/13` files, `74/74` tests)** | Includes all 62 prior tests + 7 `three-mode-executive-mail.test.ts` + 5 new negative/positive `three-mode-security-closure.test.ts` (`14.68s`) |
| Full Playwright Automated Browser E2E Suite | `pnpm run test:e2e -- --reporter=list` | **PASS (`9/9` scenarios)** | `0` console/page errors across desktop, `375px`/`390px`/`320px` mobile, RTL, Dark Mode, Dukan 5-tab, Personal Mail 4-tab + Full Mailbox + Offline Audio + Cache Wipe, and Business Pro (`30.6s`) |
| Live Azure OpenAI (`gpt-5.6-luna`) Executive Voice Verification | Live `POST /api/v1/workspaces/:id/voice/turn` on owner workspace | **PASS (`3/3` turns)** | Natural Roman Urdu replies grounded in `get_calendar_schedule`, `get_waiting_on_radar`, and `get_personal_vault` with `provider=azure_openai/gpt-5.6-luna` and zero fallback |

## 2. New Three-Mode Integration Tests (`tests/integration/three-mode-executive-mail.test.ts`)

1. **Private Personal Workspace Isolation & 3-Mode Switching:** Verified non-owner receives `403 Forbidden` on `PERSONAL_MAIL` private workspace; verified owner switches `PERSONAL_MAIL -> DUKAN -> PRO -> PERSONAL_MAIL` with zero data loss.
2. **Strict `PRIVATE_USER` Mailbox, Attachment, Vault & Relationship Memory Isolation:** Verified workspace colleague (`AGENT`) in the same shared company workspace cannot list or X-Ray the owner's private attachment (`403`/`404`), sees `0` private vault items, and receives `authorizedEmailsCount: 0` in relationship memory.
3. **Calendar OAuth Start, Working-Hours Free Slots, Proposal & Freshness Gate (`409`):** Verified least-privilege PKCE OAuth start metadata, `PRIVATE_USER` calendar isolation from colleagues, deterministic Mon–Fri working-hours slots, approval-required proposal (`PENDING_APPROVAL`), **AI-VOICE Freshness Gate rejecting stale slot booking with `409 Conflict` (`STALE_CONFLICT`)**, clean sandbox booking (`deliveryMode: SANDBOX_LOCAL`, `status: BOOKED_SANDBOX`), and pre-meeting briefing pulling owner's related threads.
4. **3-Line Thread Summary, Grounded Attachment X-Ray, Waiting-On Radar & Personal Vault:** Verified structured 3-line summary, verbatim paragraph citations (`grounded: true`, exact USD 15,000 penalty extracted from PDF text), overdue `>24h` Waiting-On follow-up detection, and automatic flight `EK-601` extraction into owner's Personal Vault.
5. **Security Alerts, Outbound Guardrails & Sender Screener:** Verified `SENDER_IMPERSONATION_RISK` (VIP display-name spoof from lookalike domain), `SUSPICIOUS_BANK_CHANGE_RISK` (new IBAN/wire request), outbound guardrails (`FORGOTTEN_ATTACHMENT`, `REPLY_ALL_BLAST`, `TONE_RISK`), and first-time sender screener `MUTED_NOISE` rule persistence.
6. **Timezone-Aware Scheduled Sending & Opt-In Offline Cache Logout Wipe:** Verified version-locked `SCHEDULED` action persistence and confirmed `POST /api/v1/auth/logout` automatically deletes `OfflineBriefingCache` rows for the logging-out user.
7. **Voice AI 10-Tool Registry & Anti-Auto-Execution Safety:** Verified all 10 new executive voice tools are exposed in `/voice/capabilities` and confirmed bare `"Haan"` NEVER triggers `execute_scoped_voice_approval` or `approve_and_book_meeting`.

## 3. New Playwright E2E Scenario (`tests/e2e/production-smoke.spec.ts` — Scenario 9)

- Logged in on `http://127.0.0.1:3000/login` (`0` page errors).
- Switched to **`PERSONAL_MAIL`** -> asserted `mail-primary-nav` visible with **exact count = 4** (`Talk`, `Smart Inbox`, `Calendar`, `My DNA`), hero Voice CTA, and opt-in Offline Cache card.
- Tested **Outbound Guardrails** in `Smart Inbox` (`"Please see the attached invoice ASAP!"`) -> asserted `FORGOTTEN_ATTACHMENT` warning rendered.
- Verified `Calendar` tab OAuth + sandbox connect UI and `My DNA` tab Vault & Relationship Memory UI.
- Verified **`375px` mobile viewport** renders 4-tab `mail-mobile-bottom-nav` with **zero horizontal overflow**.
- Switched **`PERSONAL_MAIL -> DUKAN`** (asserted exact 5-tab `dukan-primary-nav`) **`-> PRO`** (asserted `Executive Brief & Guardrails`, `Calendar & Slots`, and `Vault & Screener` tabs inside `Smart Email & DNA` with zero extra Pro sidebar items) **`-> DUKAN`** cleanly.

## 4. Live Azure OpenAI (`gpt-5.6-luna`) Executive Voice Transcripts

- **Query 1:** `"Aaj ka calendar schedule batao"` -> `azure_openai/gpt-5.6-luna` -> *"Aaj, 18 December ko aapke calendar mein koi event ya pending proposal nahi hai. Calendar filhal kisi account se connected nahi hai."*
- **Query 2:** `"Kin logon ke email reply ka intezar hai?"` -> `azure_openai/gpt-5.6-luna` -> *"Filhal kisi ke email reply ka intezar nahi hai; 24 ghanton se zyada purana bhi koi pending reply nahi."*
- **Query 3:** `"Meri bookings ya bills vault mein kya hai?"` -> `azure_openai/gpt-5.6-luna` -> *"Aap ke personal vault mein filhaal koi booking ya bill mojood nahi hai."*

## 5. Security & Functional Closure Regression Suite (`tests/integration/three-mode-security-closure.test.ts`)

1. **Calendar OAuth PKCE & Authoritative Booking:** Verified single-use PKCE state persistence & replay rejection (`401`), cross-provider callback rejection (`401`), real Google token exchange (`code_verifier` sent), event sync, missing `expectedVersion` (`400`), provider rejection (`502` + `FAILED`, NEVER synthetic live event ID), live `freeBusy` conflict (`409`), 2x simultaneous booking lock (`[201, 409]`), real provider `id` persistence, and Google token revocation on disconnect.
2. **Scheduled Send Authorization & Tamper Detection:** Verified `PENDING_REVIEW` scheduling blocked (`403`, `approvedAt` remains `null`), missing/stale `expectedVersion` rejected (`400`/`409`), and post-schedule DB body tamper blocked by worker binding-hash verification (never executed).
3. **Actual Pre-Send Guardrail Enforcement:** Verified forgotten attachment & CNIC/password secret leaks block direct composer (`409 PRE_SEND_GUARDRAIL_BLOCK`) and Action Queue execute (`409`), while explicit `acknowledgeWarnings: true` succeeds cleanly.
4. **Honest Safe Unsubscribe (RFC 8058 + SSRF + `mailto:`):** Verified local mute never reports external unsubscribe (`LOCAL_MUTE_ONLY`), missing `confirmUnsubscribe: true` fails (`400`), no header reports `UNSUPPORTED`, loopback SSRF blocked (`403`), valid RFC 8058 POST returns `PROVIDER_ACCEPTED`, and `mailto:` creates an approval-gated `PENDING_REVIEW` draft (`MAILTO_DRAFT_CREATED`).
5. **Offline Spoken Briefing (Real TTS + Honest Unavailable + Privacy), Thread Operations & Rider Proof Upload:** Verified honest `UNAVAILABLE` (`audio: null`, `audioBase64: null`, zero synthetic chime!) when no TTS provider is configured or AI Firewall is locked; verified real `PROVIDER_TTS` spoken audio synthesis from `spokenScript` in user's preferred language (`ur` Roman Urdu & `en` English) with `audio/mpeg` payload; verified colleague isolation (`cached: false, audio: null`), expired auto-purge, thread mark-unread/mark-read/archive, and public rider multipart PNG upload (`201`, `proofUploaded: true`, zero `workspaceId` leakage, DB `proofPhotoUrl` persisted).

## 6. Pending Owner Acceptance

- Live browser microphone walkthrough of `PERSONAL_MAIL` mode (`Talk`, `Smart Inbox`, `Calendar`, `My DNA`) in Roman Urdu & English.
- Live Google Calendar / Microsoft Outlook Calendar OAuth connection once `GOOGLE_CLIENT_ID`/`SECRET` or `MICROSOFT_CLIENT_ID`/`SECRET` are supplied in `.env`.
