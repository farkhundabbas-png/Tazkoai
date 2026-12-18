# TAZKO — Three-Mode Unified Platform Capability Matrix

- **Branch:** `develop/tazko-production`
- **Last Verified:** 2026-12-18
- **Verification Legend:**
  - `AUTOMATED` — Verified via real PostgreSQL Vitest integration suite (`74/74` across `13/13` suites) and/or Playwright E2E (`9/9`)
  - `CONTRACT` — Verified real provider HTTP request/response contract (Google Calendar v3, Microsoft Graph, RFC 8058 One-Click Unsubscribe) with deterministic transport harness
  - `SANDBOX` — Verified in local/sandbox execution mode (external OAuth or messaging provider credentials not configured in local env)
  - `LIVE_AZURE` — Verified against owner's configured encrypted Azure OpenAI (`gpt-5.6-luna`) deployment
  - `PENDING_OWNER` — Ready for owner's personal microphone, browser, and live external OAuth credential acceptance

## 1. Mode & Workspace Architecture

| Capability | PERSONAL_MAIL | DUKAN | PRO | Verification Status |
| --- | --- | --- | --- | --- |
| Primary Navigation Structure | **Strictly 4 tabs:** `Talk`, `Smart Inbox`, `Calendar`, `My DNA` | **Strictly 5 tabs:** `Aaj`, `Messages`, `Bills & Rider`, `Khata`, `Dukan` | Full Executive Command Center (Zero extra sidebar tabs added; Executive Mail embedded inside `Smart Email & DNA`) | `AUTOMATED` (Playwright Scenarios 5, 7, 9) |
| Mobile Bottom Navigation (375px, 0 overflow) | 4-tab mobile bottom nav | 5-tab mobile bottom nav | Responsive drawer + top bar | `AUTOMATED` (Playwright Scenarios 5, 6, 8, 9) |
| Private Personal Workspace (`isPersonalPrivate`, `ownerUserId`) | Enforced (`403 Forbidden` for any non-owner at `AuthGuard`) | Standard workspace RBAC | Standard workspace RBAC | `AUTOMATED` (Vitest `three-mode-executive-mail` Test 1) |
| Lossless 1-Click Mode Switching | `PERSONAL_MAIL ↔ DUKAN ↔ PRO` | `DUKAN ↔ PERSONAL_MAIL ↔ PRO` | `PRO ↔ PERSONAL_MAIL ↔ DUKAN` | `AUTOMATED` (Vitest Test 1 + Playwright Scenario 9) |
| Signup Onboarding Mode Selector | `Personal Mail & Executive Chief of Staff` (`PERSONAL`) | `Retail Shop`, `Wholesaler` | `Online Brand`, `Agency / Services` | `AUTOMATED` (Vitest `beforeAll` + Login UI) |

## 2. Executive Email, Calendar & Intelligence (Features 9–16)

| Feature | Backend API & Service | Voice Tool | UI Surface | Security & Privacy Boundary | Status |
| --- | --- | --- | --- | --- | --- |
| Voice-First Executive Briefing & Prioritization | `GET /executive-mail/...`, `CommunicationIntelligenceService`, `VoiceOrchestratorService` | `get_communication_briefing` | `Talk` tab hero + Business Pro `Executive Brief` | Respects `PRIVATE_USER` ownership & `aiFirewallLocked` | `AUTOMATED` + `LIVE_AZURE` |
| Google & Microsoft Calendar OAuth (PKCE persisted, callback exchange, refresh, revocation, sync) | `GET /calendar/oauth/start`, `GET /oauth/:provider/callback`, `POST /calendar/accounts/:id/sync`, `DELETE /calendar/accounts/:id` (`CalendarService`) | `get_calendar_schedule` | `Calendar` tab (Mail & Pro) | Persisted single-use `CalendarOAuthState` + encrypted `code_verifier`; real Google/Microsoft token exchange, refresh & revoke; honest `missingEnv` when unconfigured | `AUTOMATED` + `CONTRACT` + `SANDBOX` (Live external OAuth awaits env creds) |
| Deterministic Working-Hours Availability & Free Slots | `GET /calendar/availability` (`computeDeterministicFreeSlots` reused from `AI-VOICE`) | `find_free_meeting_slots` | `Calendar` tab | Workspace/calendar timezone aware; respects Mon–Fri/configured working hours | `AUTOMATED` |
| Voice Meeting Proposal + Live Freshness Gate + Version Lock + Concurrency Guard | `POST /calendar/proposals`, `POST /calendar/proposals/:id/approve`, `POST /calendar/proposals/:id/cancel` | `propose_meeting_invite` | `Calendar` tab | Mandatory `expectedVersion` + `expiresAt`; atomic `PENDING_APPROVAL -> BOOKING` CAS lock; live Google `freeBusy` / MS Graph `calendarView` revalidation (`409 STALE_CONFLICT`); ONLY uses real provider event `id` (never synthetic live IDs; `502` + `FAILED` on rejection) | `AUTOMATED` + `CONTRACT` |
| Pre-Meeting Voice Briefings | `GET /calendar/pre-meeting-briefing` | `get_pre_meeting_briefing` | `Calendar` tab | Filters related email threads by `PRIVATE_USER` ownership & `aiFirewallLocked = false` | `AUTOMATED` |
| Waiting-On Automatic Follow-Up Radar | `GET /executive-mail/waiting-on` | `get_waiting_on_radar` | `Talk` & `Smart Inbox` tabs | Detects unanswered outbound threads > SLA hours; drafts require explicit approval | `AUTOMATED` + `LIVE_AZURE` |
| Attachment & Contract X-Ray (Grounded Q&A + Verbatim Citations) | `GET /executive-mail/attachments`, `POST /executive-mail/attachments/:id/xray` | `ask_attachment_xray` | `Smart Inbox` tab | Blocks quarantined attachments (`403`) & unauthorized users (`404`); returns exact paragraph quotes | `AUTOMATED` |
| Three-Line Thread Summary (Action / Decisions / Open Questions) | `GET /executive-mail/threads/:threadId/three-line-summary` | `get_thread_three_line_summary` | `Smart Inbox` tab | Respects `PRIVATE_USER` mailbox boundary | `AUTOMATED` |
| Sender Impersonation & Suspicious Bank/IBAN Change Alerts | `GET /executive-mail/security-alerts` | `get_sender_screener_and_security` | `Talk` & `Smart Inbox` tabs | Flags display-name spoofing vs VIPs (`SENDER_IMPERSONATION_RISK`) and IBAN/bank changes (`SUSPICIOUS_BANK_CHANGE_RISK`) | `AUTOMATED` |
| Outbound Pre-Send Safeguards (Attachment, Reply-All, Recipient, Sensitive Content, Tone) | Enforced in `POST /email/compose`, `POST /communication/actions/:id/execute`, `voice-orchestrator`, `scheduleCommunicationAction`, and Worker | Enforced on scoped voice approvals | `Smart Inbox` composer + acknowledge banner | Blocks unacknowledged `HIGH` risks (`409 PRE_SEND_GUARDRAIL_BLOCK`) across all send pipelines | `AUTOMATED` + `E2E` |
| First-Time Sender Gatekeeper & Safe RFC 8058 Unsubscribe | `GET /executive-mail/screener`, `POST /screener/decide` (`LOCAL_MUTE_ONLY`), `POST /screener/unsubscribe` (`confirmUnsubscribe: true`) | `get_sender_screener_and_security` | `Smart Inbox` & `My DNA` tabs | SSRF-validated (`validateSafeExternalUrlWithDns`) RFC 8058 one-click POST (`PROVIDER_ACCEPTED`/`FAILED`), approval-gated `mailto:` draft (`MAILTO_DRAFT_CREATED`), honest `UNSUPPORTED` — never labels local mute as external unsubscribe | `AUTOMATED` + `CONTRACT` |
| Personal Vault (Travel, Bookings, Subscriptions & Bills) | `GET /executive-mail/vault` | `get_personal_vault` | `My DNA` tab | Strictly owner-scoped (`ownerUserId`); colleague gets 0 private items | `AUTOMATED` + `LIVE_AZURE` |
| Authorized Cross-Channel Relationship Memory | `GET /executive-mail/relationship-memory` | `get_contact_relationship_memory` | `My DNA` tab | Colleagues never see `PRIVATE_USER` emails in cross-channel history | `AUTOMATED` |
| Timezone-Aware Scheduled Sending | `POST /executive-mail/actions/:actionId/schedule` + Worker `SCHEDULED_COMM_DISPATCH` | Uses canonical Action Queue | Action Queue | Rejects `PENDING_REVIEW` (`403`); mandatory `expectedVersion`; SHA-256 approval binding hash; atomic CAS `APPROVED -> SCHEDULED -> EXECUTING`; worker tamper/expiry/guardrail verification | `AUTOMATED` |
| Private Opt-In Offline Spoken Briefing Cache | `GET/POST/DELETE /executive-mail/offline-cache` + `AiGateway.synthesizeSpeech` + `POST /auth/logout` wipe | N/A | `Talk` tab (`<audio controls>` when `PROVIDER_TTS`, honest unavailable panel otherwise) + `TazkoShell` | Synthesizes real spoken briefing audio in user's preferred language via configured Azure OpenAI / OpenAI TTS (`audioSource: 'PROVIDER_TTS'`); shows honest `UNAVAILABLE` state (zero chime!) when TTS unavailable; account+workspace-scoped key `tazko_offline_briefing_v2:${userId}:${workspaceId}`, auto-purges on TTL expiry, wipes on logout/switch, bypassed by `sw.js` | `AUTOMATED` + `CONTRACT` + `E2E` |

## 3. Preserved Platform & Dukan Completion (Features 0–8)

| Area | Details | Status |
| --- | --- | --- |
| All 15 Next-Gen Dukan & Commerce Feature Groups | Soundbox, 4-Layer Payment Shield, Mutual Trust Ledger, Negotiation Sync, Shaam Ka Hisab, Boss WhatsApp/Telegram, Reorder & Wasooli Radar, Cross-Language Voice Bridge, Inventory Lite, Public Shop Link, Quotations/PDF Invoices, Payment Allocation, Product Aliases, Business Pulse | `AUTOMATED` (Preserved — 0 regressions) |
| Dukan Mobile Camera Capture & Approval-Gated Wasooli | Added `capture="environment"` to `KhataView` Paper Khata OCR & `RateListView` Photo OCR; added 1-click `Queue for Approval` into Action Queue on `wasooliPreview` (never auto-sends) | `AUTOMATED` (Build + E2E verified) |
| Unified Voice AI Registry | Expanded from 35 to **45 typed tools** (`47` allowed orchestrator actions); `BusinessAnalyticsService` dashboard-to-voice parity preserved; bare `"Haan"`/`"Okay"`/`"Yes"` strictly blocked from auto-executing sends or bookings | `AUTOMATED` + `LIVE_AZURE` |
| Client-Side Chunk & Hydration Resilience | Added Next.js `apps/web/src/app/error.tsx` boundary with single-shot chunk recovery + `no-store` HTML headers + localhost SW cleanup | `AUTOMATED` (Playwright 9/9 with 0 `pageerror`) |
