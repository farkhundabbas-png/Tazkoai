# TAZKO — Three-Mode Unified Platform Capability Matrix

- **Branch:** `develop/tazko-production`
- **Last Verified:** 2026-12-18
- **Verification Legend:**
  - `AUTOMATED` — Verified via real PostgreSQL Vitest integration suite (`69/69`) and/or Playwright E2E (`9/9`)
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
| Google & Microsoft Calendar OAuth (PKCE, least-privilege scopes) | `GET /calendar/oauth/start`, `POST/DELETE /calendar/accounts` (`CalendarService`) | `get_calendar_schedule` | `Calendar` tab (Mail & Pro) | Honest `missingEnv` when OAuth credentials absent; `PRIVATE_USER` strict isolation | `AUTOMATED` + `SANDBOX` (Live OAuth blocked on `GOOGLE_CLIENT_ID` / `MICROSOFT_CLIENT_ID`) |
| Deterministic Working-Hours Availability & Free Slots | `GET /calendar/availability` (`computeDeterministicFreeSlots` reused from `AI-VOICE`) | `find_free_meeting_slots` | `Calendar` tab | Workspace/calendar timezone aware; respects Mon–Fri/configured working hours | `AUTOMATED` |
| Voice Meeting Proposal + Freshness Gate + Version Lock | `POST /calendar/proposals`, `POST /calendar/proposals/:id/approve`, `POST /calendar/proposals/:id/cancel` | `propose_meeting_invite` | `Calendar` tab | NEVER auto-books; re-checks slot conflicts at approval time (`409 STALE_CONFLICT`); `BOOKED_SANDBOX` vs `BOOKED` honesty | `AUTOMATED` |
| Pre-Meeting Voice Briefings | `GET /calendar/pre-meeting-briefing` | `get_pre_meeting_briefing` | `Calendar` tab | Filters related email threads by `PRIVATE_USER` ownership & `aiFirewallLocked = false` | `AUTOMATED` |
| Waiting-On Automatic Follow-Up Radar | `GET /executive-mail/waiting-on` | `get_waiting_on_radar` | `Talk` & `Smart Inbox` tabs | Detects unanswered outbound threads > SLA hours; drafts require explicit approval | `AUTOMATED` + `LIVE_AZURE` |
| Attachment & Contract X-Ray (Grounded Q&A + Verbatim Citations) | `GET /executive-mail/attachments`, `POST /executive-mail/attachments/:id/xray` | `ask_attachment_xray` | `Smart Inbox` tab | Blocks quarantined attachments (`403`) & unauthorized users (`404`); returns exact paragraph quotes | `AUTOMATED` |
| Three-Line Thread Summary (Action / Decisions / Open Questions) | `GET /executive-mail/threads/:threadId/three-line-summary` | `get_thread_three_line_summary` | `Smart Inbox` tab | Respects `PRIVATE_USER` mailbox boundary | `AUTOMATED` |
| Sender Impersonation & Suspicious Bank/IBAN Change Alerts | `GET /executive-mail/security-alerts` | `get_sender_screener_and_security` | `Talk` & `Smart Inbox` tabs | Flags display-name spoofing vs VIPs (`SENDER_IMPERSONATION_RISK`) and IBAN/bank changes (`SUSPICIOUS_BANK_CHANGE_RISK`) | `AUTOMATED` |
| Outbound Safeguards (Forgotten Attachment, Reply-All Blast, Tone Guard) | `POST /executive-mail/outbound-guardrails` (`evaluateOutboundEmailGuardrails`) | Guarded on outbound drafts | `Smart Inbox` tab | Returns `FORGOTTEN_ATTACHMENT`, `REPLY_ALL_BLAST`, `TONE_RISK` before approval | `AUTOMATED` (Vitest + Playwright Scenario 9) |
| First-Time Sender Gatekeeper & Noise/Unsubscribe Filter | `GET /executive-mail/screener`, `POST /executive-mail/screener/decide` | `get_sender_screener_and_security` | `Smart Inbox` & `My DNA` tabs | `APPROVED`, `SCREENER_PENDING`, `MUTED_NOISE`, `BLOCKED`, `UNSUBSCRIBED` per owner | `AUTOMATED` |
| Personal Vault (Travel, Bookings, Subscriptions & Bills) | `GET /executive-mail/vault` | `get_personal_vault` | `My DNA` tab | Strictly owner-scoped (`ownerUserId`); colleague gets 0 private items | `AUTOMATED` + `LIVE_AZURE` |
| Authorized Cross-Channel Relationship Memory | `GET /executive-mail/relationship-memory` | `get_contact_relationship_memory` | `My DNA` tab | Colleagues never see `PRIVATE_USER` emails in cross-channel history | `AUTOMATED` |
| Timezone-Aware Scheduled Sending | `POST /executive-mail/actions/:actionId/schedule` + Worker `SCHEDULED_COMM_DISPATCH` | Uses canonical Action Queue | Action Queue | Requires `approvedAt !== null` + exact `expectedVersion` lock; cancellable | `AUTOMATED` |
| Private Opt-In Offline Briefing Cache | `GET/POST/DELETE /executive-mail/offline-cache` + `POST /auth/logout` wipe | N/A | `Talk` tab + `TazkoShell` | Opt-in only, 4h TTL expiry, auto-wiped on logout & workspace/mode switch | `AUTOMATED` |

## 3. Preserved Platform & Dukan Completion (Features 0–8)

| Area | Details | Status |
| --- | --- | --- |
| All 15 Next-Gen Dukan & Commerce Feature Groups | Soundbox, 4-Layer Payment Shield, Mutual Trust Ledger, Negotiation Sync, Shaam Ka Hisab, Boss WhatsApp/Telegram, Reorder & Wasooli Radar, Cross-Language Voice Bridge, Inventory Lite, Public Shop Link, Quotations/PDF Invoices, Payment Allocation, Product Aliases, Business Pulse | `AUTOMATED` (Preserved — 0 regressions) |
| Dukan Mobile Camera Capture & Approval-Gated Wasooli | Added `capture="environment"` to `KhataView` Paper Khata OCR & `RateListView` Photo OCR; added 1-click `Queue for Approval` into Action Queue on `wasooliPreview` (never auto-sends) | `AUTOMATED` (Build + E2E verified) |
| Unified Voice AI Registry | Expanded from 35 to **45 typed tools** (`47` allowed orchestrator actions); `BusinessAnalyticsService` dashboard-to-voice parity preserved; bare `"Haan"`/`"Okay"`/`"Yes"` strictly blocked from auto-executing sends or bookings | `AUTOMATED` + `LIVE_AZURE` |
| Client-Side Chunk & Hydration Resilience | Added Next.js `apps/web/src/app/error.tsx` boundary with single-shot chunk recovery + `no-store` HTML headers + localhost SW cleanup | `AUTOMATED` (Playwright 9/9 with 0 `pageerror`) |
