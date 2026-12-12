# Tazko — Complete Product, UI/UX & Engineering Bible

> **Purpose of this Document:** This is the single source of truth ("Bible") for **Tazko** — an AI-native Unified Communication Chief of Staff & Smart Commerce OS. It captures our full market research, product differentiation, adaptive UI philosophy, clickable prototype inventory, technical architecture, database blueprint, monetization strategy, and phased V1/V2 build roadmap so development can resume seamlessly on any machine with zero lost context.

---

## 1. Core Vision & Market Positioning

### The Brutal Market Reality (2025–2026)
Simply building a *"Unified Inbox + AI Summary"* is **no longer a differentiator**:
- **Beeper** already merges 15+ personal messaging networks and ships a local Desktop API + native MCP server that connects directly to Claude/ChatGPT.
- **Respond.io, Wati, SleekFlow, Trengo, Intercom** already serve B2C customer support with basic AI summaries and chatbots.

### Where Every Existing Competitor Still Fails (Our Moat)
1. **Chat-List Mentality:** Competitors still dump raw chat lists with a bolted-on summarizer. Users still drown in unread noise and forget commitments.
2. **Voice Note & Screenshot Blindness:** In Pakistan, India, MENA, and LATAM, 40–60% of real commerce happens via **Voice Notes** (Urdu, Roman Urdu, Hinglish, Punjabi, Pashto, Arabic code-switching) and **Payment Screenshots** (Easypaisa, JazzCash, bank transfers). Almost no unified inbox turns voice notes + receipts into structured orders and credit entries.
3. **Cross-App Identity Duplication:** The same customer chats on WhatsApp, follows up on Telegram, and asks on Instagram/Messenger. Existing apps treat them as separate threads.
4. **Heavy Enterprise UI & Complex Flowcharts:** Non-technical shopkeepers, wholesalers, and small teams are overwhelmed by complex CRM pipelines, webhook configs, and node-based bot builders.
5. **No Built-In Local Commerce Loop:** None of the omnichannel inboxes integrate **Shop Rate List → Auto-Bill Calculator → Rider Delivery + Payment/Photo Proof → Auto-Saved Customer Profile & Udhaar Khata (Credit Ledger)**.

### Our Positioning
**Tazko is NOT just a chat inbox — it is an AI Communication Chief of Staff & Adaptive Business OS** that shapes itself to the user's business type:
- **Track Chosen:** **Track B (Business, Shops, Wholesalers, Online Brands & Agencies)** — highest growth, clear revenue ROI, and official account-safe APIs (zero ban risk from fragile unofficial personal-account scrapers).

---

## 2. Adaptive Workspace Architecture (1 Platform, 2 Tailored Modes)

At onboarding (60-Second Setup Wizard), the user picks their work via **4 Picture-Based Cards** — and Tazko adapts its entire UI automatically so users **never see buttons they don't need**:

| Business Type Card | Auto-Activated Mode | Core Focus |
| :--- | :--- | :--- |
| 🏪 **Parchun / Medical / Bakery / Mart** | **🏪 Simple Dukan Mode** | Voice Orders, Rate List Auto-Bill, Rider Parchi & Delivery Proof, Udhaar Khata, Polite Wasooli, Floating Voice Mic (`Bol Kar Chalao`), Zero English Jargon |
| 🏭 **Wholesaler / Distributor / Mandi** | **🏪 Dukan / Trade Mode** | Bulk Quotes, Party Credit Ledger (high-value udhaar), Credit Limit & Overdue Guards, Dispatch Slips |
| 🛍️ **Online Brand / Instagram / E-Com** | **🏢 Business Pro Mode** | IG Reels / FB DM / WhatsApp Orders, Payment Screenshot Parser, Orders Pipeline + CSV Export, Meta 24h Window Protection |
| 💼 **Agency / Real Estate / Services** | **🏢 Business Pro Mode** | Full 8-App Unified Inbox, Cross-App Person Timelines, Team Agent Assignment, Private Team Notes, Plain-Language AI Brain, Commitment Radar |

Users can also switch live anytime via the **1-Click `🏢 Pro` ↔ `🏪 Dukan`** toggle in the left sidebar.

---

## 3. Complete Feature Blueprint (What Makes Tazko Stand Out)

### A. Unified Omnichannel Communication
- **All 8 Messaging Integrations** (with 1-Click OAuth / Meta Embedded Signup — zero API keys or webhook setup exposed to users):
  1. **WhatsApp Business** (Official Meta Cloud API — `/whatsapp`)
  2. **Telegram** (Official Telegram API — `/tg`)
  3. **Facebook Messenger** (Meta Page Messaging — `/fb`)
  4. **Instagram DM** (Meta IG Messaging API — `/ig`)
  5. **Business Email** (Gmail / Outlook OAuth — `/email`)
  6. **SMS & Website Live Chat** (Twilio / Widget — `/sms`)
  7. **LinkedIn Messaging** (`/linkedin`)
  8. **X (Twitter) DM** (`/x`)
- **Person-Wise Unified Timeline:** Messages from WhatsApp, Telegram, Messenger, Instagram, and Email for the same customer merge into ONE chronological timeline with clear source app badges (`via WhatsApp`, `via Telegram`, etc.).
- **True Cross-Contact Slash Routing:** From any chat or the global `Ctrl + K` Command Bar, typing `/whatsapp Usman Final quote ready hai` or `/tg Bilal Tracking #TCS-9921` shows a live **Smart Route Preview Banner** and delivers directly to that contact on that platform.
- **Multi-App Action Command (`/multi`):** One natural instruction (*"Bilal ko WhatsApp pe order confirm bolo aur Dev Team ko Telegram pe dispatch ka bata do"*) generates editable **Preview Cards** for each app → 1-click **Approve & Send All** (Human-in-the-loop safety).
- **Meta 24-Hour Free Reply Window Lifesaver:** Shows live remaining free reply window (`Free reply: 21h left`). When expired, replaces risky failed sends with a 1-click **Pre-Approved Meta Utility Template** modal.
- **Per-Chat AI Firewall (Privacy Moat):** Toggle `🛡️ AI On` / `🔒 AI Paused` per conversation so sensitive/private chats never touch cloud AI models.

### B. Proactive "Chief of Staff" AI
- **60-Second Structured Tabular Morning Briefing:** No messy paragraphs! Displays a crisp, clickable table (`Status | Contact & App | AI Summary | Deal Value | 1-Click Action`) with optional 42s audio playback and collapse toggle.
- **25+ Global & Regional Languages (Auto-RTL):**
  - Supports **25 languages** via a custom searchable Language Picker modal: `Roman Urdu, English, اردو (RTL), العربية (RTL), हिन्दी, ਪੰਜਾਬੀ, پښتو (RTL), فارسی (RTL), বাংলা, Türkçe, Español, Français, Deutsch, Português, Italiano, Русский, 中文, 日本語, 한국어, Bahasa Indonesia, Bahasa Melayu, Nederlands, Polski, Tiếng Việt, ไทย`.
  - Switching language live-updates the **Briefing Table (with automatic RTL alignment)**, **Inbox `✨ AI Draft`**, **Inline 1-Click `🌐 Translate` on incoming messages**, **Global Ask AI (`Ctrl + K`)**, and **AI Brain Rule Tester**.
- **60-Second Follow-Up Deck & Money at Risk Tracker:** Aggregates value of silent hot leads (`Money at Risk`) into an interactive 1-click **Approve & Send** card deck.
- **Commitment & Promise Radar:** Tracks *"You Promised"* vs *"They Promised"* across all apps with overdue flags and clickable jump-to-message evidence links.
- **AI Whisper (Tone Guard):** Softly detects abrupt/harsh phrases while typing (e.g., *"no refund"*, *"wait karo"*) and offers a 1-click calmer, higher-converting rewrite.
- **3-Level Trust & Safety Mode:**
  - `🛡️ Copilot Mode` (Default — AI drafts only; human clicks Send)
  - `🌙 After-Hours Mode` (Auto-replies 10 PM – 9 AM; escalates urgent/payment chats)
  - `🚀 Smart Autopilot` (Handles approved FAQs only; hands VIP/angry clients to humans)
- **Zero-Flowchart AI Brain:** Users write automation rules in plain English or Roman Urdu (no node builders) and test them immediately in an **Instant Rule Tester** mini-chat, backed by a 5-minute Business Knowledge Base (Website URL / Price List PDF).

### C. Local Commerce, Rate List, Rider Proof & Udhaar Khata Loop (Unfair Regional Advantage)
- **Voice Note & Payment Screenshot Intelligence:** Auto-transcribes Roman Urdu / Urdu / Punjabi / Pashto voice notes and parses Easypaisa/JazzCash/bank transfer screenshots into verified **Auto-Extracted Order Cards**.
- **Shop Rate List → Auto-Bill Calculator:**
  - **Day-1 Setup:** Snap a photo / upload PDF or Excel of the shop's price list → AI extracts items & rates.
  - **Daily 2-Second Voice Update:** Shopkeeper speaks *"Aaj se aata 135 aur chini 160 kar do"* → rates update instantly.
  - When a customer messages *"2 kilo aata, 1 kilo chawal, 1 litre oil"*, AI auto-calculates line-by-line subtotals and Grand Total for the shopkeeper.
- **Missing Address AI Prompt (V1):** If a customer orders without giving an address, AI automatically prepares a 1-tap reply asking for their address or WhatsApp 📍 location pin.
- **Zero-Typing New Customer → Auto-Save on First Delivery:**
  - When an unknown number messages (`+92 315 8840291`), Inbox displays a smart banner: **"🆕 New Contact — Can we add Zainab Ali as a customer?"** (`✓ Save Customer` | `📒 Save + Khata` | `🛵 Send Rider`).
  - Even if the shopkeeper doesn't click Save and dispatches immediately, **completing First Delivery automatically saves the customer's Name, Phone, Rider-Verified Address (+ silent GPS pin link), and opens their Udhaar Khata** if any balance remains!
- **🛵 Rider Delivery + Payment & Photo Proof (Resolves Cash/Udhaar Disputes):**
  - Ultra-simple mobile view for the rider (no complex app): Address, Items, Total, Payment Collected (`💵 Full Cash` | `⚡ Partial Cash + Baqi Udhaar` | `📒 Full Udhaar` | `📱 Easypaisa/JazzCash`), **📷 Optional Doorstep/Cash Photo Proof**, and **`✅ Mark Delivered`**.
  - On tap: Order marks `Delivered ✓`, **Shop Cash Box + Customer Udhaar Khata auto-update**, silent GPS pin updates address, and **Customer receives an instant WhatsApp delivery & payment proof receipt** (eliminating rider-vs-customer disputes!).
- **📒 Udhaar Khata & Polite AI Wasooli:**
  - Traffic-light KPIs (`🔴 Total Lena Hai`, `🟢 Aaj Wasool Hua`, `⚠️ Credit Limit / Overdue Alert`).
  - **🎙️ Voice-to-Khata (`Bol Kar Likhein`):** Speak *"Tariq sahab ne 2,000 cash de diya"* → deducts balance + sends WhatsApp receipt.
  - **📸 Paper Register Scanner:** Snap photo of handwritten paper khata register → imports old balances automatically.
  - **🙏 Polite AI Wasooli:** Respectful Roman Urdu & Urdu script payment reminders with Easypaisa/JazzCash details (removes awkwardness of asking regulars for money).
  - **🧾 1-Tap Visual WhatsApp Bill / Rider Parchi:** Clean branded digital receipt card (no printer needed) with subtle viral *"Powered by Tazko"* footer on free shop tier.

### D. Team Collaboration (Pro Mode)
- **Agent Assignment** per chat (`Unassigned / Ahmed / Sara / Rawish`).
- **Private Internal Team Notes (`/note`):** Warm-yellow whisper bubbles inside the timeline visible only to team members, never to customers.
- **Orders Pipeline + Real CSV Export:** Track `New → Confirmed → Delivered ✓` and export to Excel / Google Sheets in 1 click.

---

## 4. UI / UX Design System & Visual Standards

### Color Palette ("Porcelain & Indigo" Light Mode + "Obsidian & Electric Indigo" Dark Mode)
- **Light Mode (Default — Trustworthy, Airy, Fresh-User Friendly):**
  - Canvas Background: `#F6F7FB`
  - Elevated Surface / Cards: `#FFFFFF` with `1px solid #E6EAF2` borders
  - Primary Accent (Indigo): `#4F46E5` (hover `#4338CA`, soft `#EEF2FF`)
  - Success / Money / Dukan Mode (Emerald): `#059669` (soft `#ECFDF5`)
  - Warning / Due / Team Note (Amber): `#D97706` (soft `#FFFBEB`, Note `#FEF9C3`)
  - Risk / Overdue / Urgent (Rose): `#E11D48` (soft `#FFF1F2`)
  - Typography: `Plus Jakarta Sans` (headings), `Inter` (UI & body), `JetBrains Mono` (commands & IDs)
- **Dark Mode (1-Click Toggle):**
  - Canvas `#0B0F1A`, Surface `#111827`, Subtle `#182133`, Border `#1F2937`, Accent `#6366F1`.
- **Traffic-Light Simplicity Rule:** Non-technical users read **colors before text** (`🔴 Urgent/Overdue`, `🟢 Paid/Confirmed`, `🟡 Pending Today`).
- **Responsive Design:** Clean desktop 3-column WhatsApp-familiar layout + slim icon-rail responsive layout below `960px` (stacked `🏢/🏪` mode toggle, centered avatar, horizontally scrollable data tables, custom modal pickers instead of fragile native `<select>`).

---

## 5. Clickable Prototype File Inventory (Current Repo)

This repository currently contains the complete, zero-dependency, interactive web prototype:
- `index.html` — Full 6-view SPA shell (`Today`, `Unified Inbox`, `Orders & Parchi`, `Udhaar Khata`, `AI Brain`, `Channels`) + 11 interactive modals (`Ctrl+K Ask AI`, `Multi-App Send`, `60s Setup Wizard`, `25-Language Picker`, `Rider Delivery Proof`, `Visual Bill Parchi`, `Polite Wasooli`, `Paper Register Scanner`, `Manual Khata`, `1-Click Channel Connect`, `Meta 24h Template`).
- `styles.css` — Complete Porcelain & Indigo + Midnight Dark design system, responsive breakpoints, RTL briefing table styling, and Dukan Mode visual system.
- `data.js` — Realistic bilingual business & karyana store seed data (8 channels, 6 contacts including unsaved first-time buyer `+92 315 8840291`, voice notes, verified Easypaisa receipt, Orders, Udhaar Khata, Store Rate List, Promises, AI Rules, Knowledge Base).
- `languages.js` — Full 25-language multilingual AI pack with native scripts, flags, RTL flags, translated briefings, AI drafts, inline message translations, and rule replies.
- `app.js` — Interactive controller powering every view, slash command routing, voice dictation simulation, Auto-Bill rate-list parser, Rider Delivery Proof + Auto-Save Customer & Udhaar Khata loop, CSV export, and live incoming message simulator.

### Running the Prototype Locally
```bash
# Inside the Tazko folder:
python -m http.server 4173
# Open http://localhost:4173 in your browser
```

---

## 6. Production MVP Tech Stack & Architecture (Next Phase Blueprint)

When transitioning from this clickable prototype to the **real production SaaS**, follow this clean, scalable, low-cost architecture:

### Recommended Tech Stack
- **Frontend:** Next.js (App Router, TypeScript) + Tailwind CSS (reusing our exact Porcelain & Indigo tokens) + PWA support (so shopkeepers can "Add to Home Screen" & use offline-safe Dukan Mode!).
- **Backend & Real-Time:** Next.js API Routes / NestJS or Fastify worker service + **WebSockets (Socket.io / Supabase Realtime)** for instant live incoming messages.
- **Database:** **PostgreSQL (Supabase or Neon)** with `pgvector` for semantic search across past chats, voice transcripts, and business price lists.
- **Queue / Webhooks:** **Redis + BullMQ** (critical so Meta/Telegram webhooks return `200 OK` in <100ms while AI transcription, receipt OCR, and order extraction run reliably in background workers!).
- **File Storage:** Cloudflare R2 or Supabase Storage (for voice notes, payment screenshots, paper register scans, and rider delivery proof photos).
- **AI Engine:**
  - **LLM & Vision & Audio:** Gemini 2.5 Flash / Flash-Lite (ultra-low cost + native multimodal audio transcription for Urdu/Roman Urdu/Arabic/Punjabi + image OCR for Easypaisa receipts & handwritten rate lists!).
  - **Structured Output (JSON Mode):** Strict schemas for `OrderExtraction`, `ReceiptVerification`, `RateListItem`, `CommitmentExtraction`, and `AutoBillCalculation`.

### Official Channel Integration Strategy (Zero Ban Risk!)
| Channel | Official API | Setup Experience | Key Compliance Rule |
| :--- | :--- | :--- | :--- |
| **WhatsApp Business** | Meta WhatsApp Cloud API | Meta Embedded Signup (1-click OAuth) | Respect 24-hour customer service window; use pre-approved Utility templates after 24h |
| **Instagram DM & FB Messenger** | Meta Graph / Messenger API | Same Meta Login OAuth flow | 24-hour messaging window + Human Agent tag where applicable |
| **Telegram** | Telegram Bot API (Business/Support) + optional MTProto user opt-in | Bot token / 1-click connect | Respect Telegram data & AI consent guidelines |
| **Email** | Gmail API / Microsoft Graph OAuth | 1-click Google/Microsoft sign-in | Thread by `Message-ID` & customer email |
| **SMS / Webchat** | Twilio / Local PK SMS Gateway + lightweight JS widget | Auto-provisioned | Optional add-on |

### Core PostgreSQL Schema (High-Level)
1. `workspaces` (`id`, `name`, `mode` [`dukan` | `pro`], `business_type`, `default_lang`, `ai_mode` [`copilot` | `afterhours` | `autopilot`], `easypaisa_info`)
2. `channel_connections` (`id`, `workspace_id`, `provider`, `external_account_id`, `encrypted_tokens`, `status`)
3. `customers` (`id`, `workspace_id`, `name`, `phone`, `email`, `saved_address`, `gps_pin_url`, `is_saved`, `verified_by_rider`, `credit_limit`, `khata_balance`, `assigned_agent_id`, `ai_firewall_locked`)
4. `customer_identities` (`id`, `customer_id`, `channel`, `external_user_id`) — *stitches WhatsApp + Telegram + IG + Messenger into ONE person!*
5. `messages` (`id`, `workspace_id`, `customer_id`, `channel`, `direction` [`in` | `out` | `note`], `content_type` [`text` | `voice` | `image` | `receipt`], `body`, `media_url`, `transcript`, `detected_lang`, `meta_window_expires_at`, `created_at`)
6. `rate_list_items` (`id`, `workspace_id`, `name`, `aliases[]`, `unit`, `price`, `updated_at`)
7. `orders` (`id`, `workspace_id`, `customer_id`, `source_message_id`, `items_json`, `total_amount`, `payment_status`, `delivery_status`, `rider_token`, `cash_collected`, `udhaar_added`, `proof_photo_url`, `delivered_gps_pin`)
8. `khata_transactions` (`id`, `workspace_id`, `customer_id`, `order_id`, `type` [`udhaar` | `wasooli`], `amount`, `note`, `source` [`voice` | `rider` | `scan` | `manual`], `created_at`)
9. `commitments` (`id`, `workspace_id`, `customer_id`, `source_message_id`, `owner` [`mine` | `theirs`], `summary`, `due_at`, `status`)
10. `ai_rules` & `knowledge_docs` (`id`, `workspace_id`, `plain_text_rule`, `enabled`, `embedding`)

---

## 7. Brand Identity, Dual-Funnel GTM & Monetization Strategy

### Official Brand Name: **Tazko**
- **Why Tazko:** 5 letters, globally crisp (*Task + Go*), effortless to pronounce in English, Urdu, Hindi, and Arabic, and verified free of competing unified inbox / CRM / khata apps.

### Critical GTM Rule: One Engine, Separate Landing Pages (Avoid Marketing Confusion!)
- **Product:** One single adaptive platform (**Tazko**) where onboarding shapes the UI (`Dukan Mode` vs `Pro Mode`).
- **Marketing & Landing Pages (Never mix both personas on one homepage!):**
  - **`tazko.ai`** → Global Agencies, Online Brands & Teams (*"AI Unified Inbox & Chief of Staff — All 8 Channels, 25 Languages, Zero Missed Deals"*)
  - **`tazko.ai/shops`** → Local Stores, Pharmacies, Marts & Wholesalers (*"WhatsApp Voice Orders, Auto-Bill from Rate List, Rider Proof & Udhaar Khata"*)
- **Validation Launch Rule:** Demo to 10 local shops/wholesalers + 5 online brands/agencies in Week 1 — double down 80% of marketing on whichever segment pulls the product fastest and pays first, while keeping both modes alive on the shared core engine.

### Pricing Tiers (Freemium Viral Flywheel)
1. **Free / Starter Dukan Tier (Rs. 0 – Rs. 499/mo):**
   - WhatsApp orders, basic Udhaar Khata, Visual Bill Parchi (with *"Powered by Tazko"* subtle viral footer).
   - **Goal:** Massive word-of-mouth adoption across Pakistan, India, and MENA local stores.
2. **Dukan Plus / Wholesale Tier (Rs. 1,500 – Rs. 4,999/mo or \$15–\$29/mo):**
   - Unlimited Voice-to-Bill & Voice-to-Khata, Rider Delivery Proof links, Paper Register Scanner, Polite AI Wasooli automation, Custom Branded Bill Parchi (no watermark).
3. **Business & Agency Pro Tier (\$49 – \$149/mo):**
   - All 8 Messaging Channels, Unlimited Team Seats & Agent Assignment, AI Brain Rules, 25-Language Auto-Translate, Targeted Broadcasts (V2), High-Volume API throughput, Priority SLA.

---

## 8. Phased Build Roadmap (Keep V1 Razor-Sharp!)

### Phase 1 — V1 Production MVP (First 4–6 Weeks)
- [ ] Workspace Auth + 60s Adaptive Setup Wizard (`Dukan` vs `Pro` mode)
- [ ] Official **WhatsApp Business Cloud API** + **Telegram** live webhooks & send pipeline
- [ ] Unified Person Timeline Inbox + Slash Commands (`/whatsapp`, `/tg`, `/note`) + AI Firewall toggle
- [ ] Gemini Multimodal Worker: **Voice Note Transcription + Receipt OCR + Shop Rate List Auto-Bill + Missing Address AI Prompt**
- [ ] **Zero-Typing New Customer Banner** + **Rider Mobile Web Link** (`Delivered` + Cash/Udhaar split + Photo Proof + Silent GPS Pin → Auto-Save Customer & Udhaar Khata)
- [ ] **Udhaar Khata** + Polite WhatsApp Wasooli + 1-Tap Visual Bill Parchi + Orders CSV Export
- [ ] 25-Language Structured Morning Briefing Table + Multilingual AI Drafts & Inline Translate

### Phase 2 — V2 Growth & Revenue Engine (Post-Launch)
- [ ] Add **Facebook Messenger, Instagram DM, Gmail/Outlook, SMS** connectors
- [ ] **AI-Targeted Promotional Broadcasts** (Meta Marketing Templates + opt-out compliance)
- [ ] **Personal WhatsApp Boss Bot** (control daily summary & khata directly from owner's WhatsApp without opening dashboard)
- [ ] **Offline-First Mobile App (PWA / Flutter)** for Pakistan low-internet reliability
- [ ] Multi-branch Wholesale Analytics & Accounting Software Sync

---

## 9. Handover Instructions for Next PC / New Agent Session

When resuming on another PC:
1. Clone/pull this repository: `git clone <YOUR_REPO_URL> Tazko`
2. Open `TAZKO_BIBLE.md` first so the AI assistant has 100% product & architectural context.
3. Preview the existing clickable prototype anytime via `python -m http.server 4173` inside the repo root.
4. Keep the prototype in `/prototype` (or current root) while initializing the Next.js + PostgreSQL production MVP in `/app` or a new branch (`feat/mvp-backend`).


---

## 10. Extended Architecture: Unified Smart Email, Personal Communication DNA & Conversational Chief of Staff (Approved)

### 10.1 Multiple Email Accounts & Strict Mailbox Privacy
- **Multi-Account Support:** Unlimited accounts per workspace across **Personal Gmail**, **Google Workspace**, **Outlook / Microsoft 365**, **Shared Departmental Mailboxes**, and **Custom TLS-enforced IMAP/SMTP** (`CommunicationAccount`).
- **Private-by-Default Isolation:** `PRIVATE_USER` accounts are strictly visible, searchable, and actionable ONLY by `ownerUserId` — never exposed to workspace admins, agents, or shared briefings. `WORKSPACE_SHARED` accounts enforce explicit user permissions.
- **Structured Email Envelopes (`EmailThread`, `EmailMessage`, `EmailAttachment`):** Preserves RFC822 headers (`Message-ID`, `In-Reply-To`, `References`, To/CC/BCC), splits quoted historical replies (`latestVisibleText`) from new requests, sanitizes HTML (stripping scripts/iframes/handlers and blocking remote 1×1 tracking pixels), and prevents duplicate signatures.

### 10.2 Channel-Aware Adaptive AI, Personal Communication DNA & Recipient Intelligence
- **6-Level Preference Precedence:** (1) Explicit current user instruction → (2) Safety, AI Firewall & provider restrictions (never overridden) → (3) Approved Recipient Relationship Profile (`SENIOR_MANAGEMENT`, `MANAGER`, `TEAM_MEMBER`, `VIP_CUSTOMER`, `CUSTOMER`, etc.) → (4) Account-specific preferences & signature → (5) Channel DNA (`CommunicationDnaProfile`) → (6) Workspace defaults.
- **Channel-Native Generation:** Email produces structured subject, greeting, paragraphs, closing & single signature; WhatsApp/Telegram produce concise chat; SMS enforces GSM-7/UCS-2 character & segment accounting; `/multi` generates independent tailored drafts per channel.
- **Opt-In Style Learning:** Analyzes strictly authorized **outbound sent** messages of the user; inbound untrusted emails can never poison or alter writing DNA.

### 10.3 Real-Time Azure Voice Assistant & Advanced Conversational Chief of Staff
- **Verified AI-VOICE Reuse:** Reuses verified GPT-5 temperature/token capability rules (`gpt-5.6-luna`, `gpt-5.6-terra`), zero-secret server-side Azure GA WebRTC SDP negotiation (`POST /openai/v1/realtime/client_secrets` → `/openai/v1/realtime/calls?webrtcfilter=on`), and "One Brain" grounding (`create_response: false`, `conversation: 'none'`, `output_modalities: ['audio']`).
- **Hierarchical 3-Level Briefing & Session Memory:** Level 1 Overall Cross-Channel Briefing → Level 2 Platform/Account Briefing → Level 3 Thread/Conversation Drill-Down, Topic-Based Search, Explainable Priority Intelligence (blocking promo urgency traps), Contextual Next-Action Suggestions, Batch Reply Drafting, Voice Editing (auto-invalidating prior approvals), Persistent Idempotent Action Queue (`CommunicationActionItem`), Simple (Dukan) & Advanced (Executive) Voice Modes, and User-Controlled Daily Briefing Preferences.


---

## Next-Gen Unified Major Release Addendum (Implemented on `develop/tazko-production`)

All 15 Next-Gen Conversation-to-Cash Operating System feature groups have been implemented on the shared TAZKO architecture (PostgreSQL + Prisma Decimal(14,2)/Decimal(14,3) + NestJS Fastify + Unified PostgreSQL Worker + Next.js 15 App Router):

- **Preserved Core Platform & Security:** Single-brain Azure OpenAI (`gpt-5.6-luna`) + Azure Realtime + Gemini multi-provider architecture, Roman Urdu consistency, secure scoped hands-free voice confirmation (`VISUAL_ONLY` / `VOICE_SCOPED` / `BOTH`), canonical communication execution history (`SANDBOX_SIMULATED` vs `SENT`), AI Firewall, and strict multi-tenant isolation.
- **Anti-Bloat Dukan Mode (5 Primary Tabs):** `Aaj`, `Messages`, `Bills & Rider`, `Khata`, and `Dukan` (plus mobile 5-tab bottom bar, max-2 proactive action cards on `Aaj`, `Bol Kar Kaam Karo`, and counter-private TAZKO AI Soundbox).
- **Financial Foundation:** Four-Layer Payment Proof Verification Shield (`PaymentRecord`, `PaymentAllocation`, `PaymentEvidenceRecord`), Daily Cash Settlement (`DailyCashSettlement`, `CashDrawerMovement`) with zero rider/counter double-counting, Supplier Ledger & Margin Guard (`Supplier`, `SupplierLedgerEntry`), Smart Inventory Lite & Product Aliases (`StockMovement`, `ProductAlias`), Smart Quotations & Invoices (`Quotation`, `Invoice`, real multi-page `%PDF-1.4` export), Mutual Trust Ledger (`/passbook/[token]`), Customer Digital Ordering Link (`/shop/[slug]`), Chat-to-Ledger Proposals (`CommercialProposal`), Boss on WhatsApp/Telegram (`BossChannelBinding`), Cross-Language Voice Bridge (`VoiceTranslationRecord`), Predictive Reorder Radar, Smart Wasooli Timing, and Business Pulse.
- **Pre-Owner Acceptance Audit & Hardening (2026-12-12):** All 10 P0, 13 P1, and 10 P2 security, financial-concurrency, AI-Firewall, dark-mode, Auto-RTL, and mobile audit findings closed and verified (`51/51` Vitest, `6/6` Playwright E2E, live Azure OpenAI + live Gemini verified). Full evidence in `TAZKO_FULL_PRODUCT_AUDIT.md`, `TAZKO_DEFECT_REGISTER.md`, `TAZKO_REQUIREMENTS_TRACEABILITY.md`, and `TAZKO_OWNER_ACCEPTANCE_GUIDE.md`.
