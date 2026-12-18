# TAZKO — Three-Mode Owner Acceptance Testing Guide

Local servers are running live at **http://localhost:3000** (API: **http://localhost:4000**).
*(If your browser had an older tab open from before the rebuild, do one hard refresh `Ctrl+Shift+R` — the new `error.tsx` boundary and `no-store` headers will keep future reloads clean.)*

## Test Accounts (Local Development)

- **Seeded Owner Workspace (has your encrypted Gemini + Azure OpenAI keys):** `owner@tazko.demo` / `TazkoDemo!2026`
- **Create Fresh Personal Mail Account:** Click **Create Account & Workspace** on http://localhost:3000/login and pick **✉️ Personal Mail & Executive Chief of Staff**.

## 1. Three-Mode Switching & Anti-Bloat Verification

1. Sign in as `owner@tazko.demo`.
2. In the top-left sidebar switcher, click **`✉️ Mail`**, **`🏪 Dukan`**, and **`🏢 Pro`**:
   - **Personal Mail (`✉️ Mail`)** MUST show **exactly 4 primary tabs**: `🎙️ Talk`, `📥 Smart Inbox`, `📅 Calendar`, `🧬 My DNA`.
   - **Dukan (`🏪 Dukan`)** MUST show **exactly 5 primary tabs**: `Aaj`, `Messages`, `Bills & Rider`, `Khata`, `Dukan`.
   - **Business Pro (`🏢 Pro`)** keeps its executive command center and adds `Executive Brief & Guardrails`, `Calendar & Slots`, and `Vault & Screener` inside **Smart Email & DNA** (no extra sidebar bloat).
3. Confirm switching modes never deletes orders, Khata balances, emails, or AI provider credentials.

## 2. Personal Mail Mode Walkthrough (`Talk`, `Smart Inbox`, `Calendar`, `My DNA`)

1. **`🎙️ Talk` Tab:**
   - Click the hero **Talk to TAZKO** button (or top-bar `🎙️ Voice AI`) and try asking via microphone in Roman Urdu or English:
     - *"Aaj ka calendar schedule batao"*
     - *"Kal ke liye free slots check karo"*
     - *"Kin logon ke email reply ka intezar hai?"*
     - *"Meri bookings ya bills vault mein kya hai?"*
   - Verify the **Private Offline Briefing Cache** card is opt-in (off by default), shows expiry TTL when enabled, and clears immediately when you click **Wipe Cache** or **Logout**.
2. **`📥 Smart Inbox` Tab:**
   - Test **Outbound Safeguards**: type `"Please see the attached invoice ASAP"` with 0 attachments and click **Check Guardrails** -> confirm `FORGOTTEN_ATTACHMENT` warning appears.
   - Inspect **3-Line Thread Summary**, **Attachment X-Ray**, **Waiting-On Radar**, **Security Alerts**, and **First-Time Sender Screener**.
3. **`📅 Calendar` Tab:**
   - Click **Connect Google Calendar** or **Connect Outlook Calendar** to verify honest OAuth credential instructions (when `GOOGLE_CLIENT_ID` / `MICROSOFT_CLIENT_ID` are not yet set in `.env`).
   - Add a **Local/Sandbox Calendar**, check deterministic free slots, create a **Meeting Proposal** (`PENDING_APPROVAL`), and verify **Approve & Book** saves to local sandbox calendar (never fakes external invites) and rejects conflicting slots (`STALE_CONFLICT`).
4. **`🧬 My DNA` Tab:**
   - Review **Personal Vault** (Flights/Hotels/Subscriptions/Bills) and **Authorized Cross-Channel Relationship Memory** search.

## 3. Security & Privacy Verification

- Confirm saying bare **`"Haan"`**, **`"Okay"`**, or **`"Yes"`** in Voice AI NEVER executes an outbound email/WhatsApp send or books a meeting.
- Confirm in **Dukan -> Khata**, clicking **🙏 Roman Urdu** Wasooli generates a draft and **✓ Queue for Approval** places it in the Action Queue (never auto-sends).

## 4. Enabling Live Google / Microsoft Calendar OAuth (Optional)

Add these keys to `.env` when ready for live external calendar syncing, then restart the API:

```env
GOOGLE_CLIENT_ID=your-google-oauth-client-id
GOOGLE_CLIENT_SECRET=your-google-oauth-client-secret
MICROSOFT_CLIENT_ID=your-azure-ad-app-client-id
MICROSOFT_CLIENT_SECRET=your-azure-ad-app-client-secret
```
