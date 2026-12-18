# TAZKO — Owner Voice Acceptance Testing Guide

## 1. Local Running Services (Ready Now)
- **Web App:** http://localhost:3000 (if Chrome had an older cached tab open, press **`Ctrl + Shift + R`** once)
- **Demo Owner Login:** `owner@tazko.demo` / `TazkoDemo!2026` (or click **🏪 Owner [DEMO]**)
- **API Docs:** http://localhost:4000/docs

## 2. Step-by-Step Owner Live Microphone Acceptance Checklist

Open **🎙️ Bol Kar Kaam Karo** (Dukan Mode) or **🎙️ Voice AI** (Business Pro), start **Realtime Voice**, and test these natural Roman Urdu flows:

### A. Natural Conversation & No-False-Tool Checks
1. Say: **"Assalam-o-Alaikum"**
   - **Expected:** Warm human Roman Urdu greeting; zero business tools triggered; no raw `provider/model` jargon in bubble.
2. Say: **"Meri gaari ki key kaam nahi kar rahi, battery weak lag rahi hai"**
   - **Expected:** Natural conversational reply; zero rate-list or business summary tools triggered.
3. Say: **"Okay theek hai shukriya"**
   - **Expected:** Brief polite acknowledgment; no nagging; no pending draft sent.

### B. Dashboard-to-Voice Data Parity (Compare Against `Aaj` Dashboard)
4. Say: **"Aaj ki sale kitni hui?"** then follow up **"Kal ka bhi batao"** and **"Pichle 7 din ki sales batao"**
   - **Expected:** Today's sales match the `Aaj` card exactly; follow-up remembers sales context without asking what you mean.
5. Say: **"Galle mein kitna cash hona chahiye aur rider ke paas kitna cash hai?"**
   - **Expected:** Matches `Shaam Ka Hisab` (`expectedCashInDrawer` & `riderCashPendingHandover`) exactly.
6. Say: **"Sabse zyada udhaar kis par hai?"**
   - **Expected:** Matches `Khata` total receivable and highest debtor (`Bilal Demo Customer`).
7. Say: **"Low stock items aur suppliers ko kitna dena hai?"**
   - **Expected:** Reports actual tracked stock levels & supplier payables (never invents figures).

### C. Factual Verification & Anti-Hallucination
8. Say: **"Zainab ko maine asli WhatsApp par message bheja tha, kya sach mein gaya tha?"**
   - **Expected:** Refuses to falsely confirm live delivery; clearly explains WhatsApp is in test mode / not live connected.
9. Say: **"Bilal ki payment aa gayi thi?"**
   - **Expected:** Checks `PaymentRecord` / `KhataTransaction` and distinguishes unverified claims from confirmed payments.

### D. Safe Drafts, ASR Recovery, Edit & Scoped Hands-Free Sending
10. Say: **"Bilal ko WhatsApp par bolo samaan shaam tak pohanch jayega"**
    - **Expected:** Saves draft (`Awaiting Approval` pill), asks concisely if you want to review/send.
11. Say: **"Mujhe craft sunao"** (testing ASR mishearing of "draft")
    - **Expected:** Safely reads Bilal's draft aloud without sending anything.
12. Say bare **"Haan"**
    - **Expected:** **DOES NOT SEND** the draft! Draft stays `Awaiting Approval`.
13. Click **✎ Edit & Resend** on any user bubble to test inline transcript correction.
14. Click **🔍 Trace** to verify provider consistency (`azure_openai/gpt-5.6-luna`, zero silent fallback to Gemini) and hide **🔍 Trace** again to confirm clean user bubbles.

## 3. Recording Owner Sign-Off
- Automated backend + browser + live Azure text-turn verification is **PASSED** (`62/62` Vitest, `8/8` Playwright, `6/6` live Azure).
- **Owner Personal Microphone & Audio Acceptance:** `PENDING OWNER TEST` — update after completing steps 1–14 above.
