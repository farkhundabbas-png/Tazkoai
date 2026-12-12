# TAZKO AI — Owner Acceptance Testing Guide (13 Workflows)

**Local Preview URLs (Running & Ready):**
- **Web App:** `http://localhost:3000`
- **API Health:** `http://localhost:4000/health`
- **API Docs (local dev only):** `http://localhost:4000/docs`

> **Note:** Your existing local PostgreSQL database and encrypted **Azure OpenAI** (`gpt-5.6-luna` / WebRTC Realtime) and **Google Gemini** (`gemini-3.5-flash-lite` / `gemini-2.5-flash`) credentials are preserved intact. Please refresh your browser tab (`Ctrl+Shift+R`) if an older tab was open before this build.

---

## Workflow 1: Adaptive Dukan 5-Tab Mode, Dark Mode & Auto-RTL
1. Sign in at `http://localhost:3000/login` (e.g., `🏪 Owner [DEMO]` or your workspace account).
2. Switch to **🏪 Dukan** in the sidebar. Confirm **exactly 5 primary tabs** (`Aaj`, `Messages`, `Bills & Rider`, `Khata`, `Dukan`) and **at most 2 proactive action cards** above `Aaj Ka Hisab`.
3. Click the **🌙 Dark Mode** toggle in the topbar — verify crisp high-contrast cards with zero unreadable white-on-white boxes.
4. Click **🇵🇰 اردو** — verify the entire shell flips cleanly to RTL (`dir="rtl"`), tabs localize to Urdu (`آج`, `پیغامات`, `بلز اور رائیڈر`, `کھاتہ`, `دکان`). Switch back to **Roman Urdu**.

## Workflow 2: Live Microphone Voice Assistant (Azure OpenAI Realtime + Scoped Hands-Free)
1. Click **🎙️ Bol Kar Kaam Karo** (or **Voice AI** in Pro mode).
2. Ask naturally in Roman Urdu: *"Aaj ka business pulse batao"* -> verify spoken reply uses real DB figures in natural Roman Urdu without technical jargon.
3. Ask: *"Bilal ko bolo samaan shaam tak pohanch jayega"* -> verify draft card appears.
4. Say an unrelated sentence + *"Haan"* -> verify **NOTHING** is sent automatically.
5. Say *"Haan, Bilal wala message bhej do"* (when Scoped Voice Approval is enabled) -> verify test-mode execution succeeds honestly, then ask *"Bilal ko kya message kiya hai?"* -> verify exact executed message text is read back.

## Workflow 3: TAZKO AI Soundbox (Counter Privacy & Quiet Hours)
1. Click **🔊 Soundbox** in the topbar.
2. Verify all 3 **Public Counter Privacy** toggles (`Hide total revenue`, `Hide customer names`, `Hide payment amounts`) are **ON by default**.
3. Adjust **Volume**, **Language**, and **Quiet Hours** time pickers, then click **▶ Test Chime**.

## Workflow 4: Four-Layer Payment Proof Shield & Bank Email Corroboration
1. Open **🏪 Dukan → 🛡️ Payment Shield**.
2. Upload/evaluate a customer payment proof (amount + TID/Ref) -> confirm it starts as `CLAIMED_UNVERIFIED` (never auto-confirmed).
3. Submit the same receipt/TID twice -> confirm duplicate fraud flag (`SUSPICIOUS`).
4. In **Layer 4: Ingest Independent Bank Alert Email**, enter a trusted bank sender (`alerts@meezanbank.com`), matching amount and TID -> evaluate proof -> confirm `BANK_EMAIL_CORROBORATED`.
5. Click **✓ Confirm** -> verify allocation updates cleanly; test **↩ Reverse** on a confirmed payment to verify ledger restoration.

## Workflow 5: Shaam Ka Hisab (Daily Cash Settlement)
1. Open **🌙 Shaam Ka Hisab**.
2. Record a cash drawer movement (e.g., `EXPENSE` Rs. 200 for chai/fuel) -> verify **Expected Drawer** updates immediately.
3. Enter **Actual cash counted** and click **✓ Close Shaam Ka Hisab** -> verify `MATCHED` / `SHORTAGE` / `SURPLUS` badge.
4. Try closing the same day a second time -> confirm duplicate closing is safely blocked.

## Workflow 6: Suppliers Ledger & Margin Guard
1. Open **🏭 Suppliers & Margin**.
2. Add a supplier (e.g., `Punjab Flour Mills`, `PKR`) and post an **Invoice** and a **Payment** -> verify payable balance updates accurately.
3. Try posting the same invoice number twice -> confirm duplicate supplier invoice is blocked.
4. If any **Margin Guard Alerts** appear, click **Approve Rate** (selling price never auto-changes without owner approval).

## Workflow 7: Smart Inventory Lite & Product Aliases
1. Open **📦 Inventory & Aliases**.
2. Select a product, choose `Stock In (+)` or `Stock Out (-)`, and apply -> verify `Available = Stock - Reserved`.
3. Add a local alias (e.g., `chini` or `daal`) and run **🔍 Test Alias** to verify matching and ambiguity detection.

## Workflow 8: Customer Digital Ordering Link (No App Needed)
1. Open **🔗 Passbook & Shop Link** and click **Open Ordering Page ↗** (`/shop/<slug>`).
2. Add products to cart and place a test order -> verify order enters `PENDING_CONFIRMATION`, reserves tracked stock, and never exposes supplier cost prices.

## Workflow 9: Orders, Rider Portal, Delivery Proof & Stock Fulfillment
1. Open **🧾 Bills & Rider** (`Orders`).
2. Create an order for a tracked product -> verify stock is reserved (`reservedQty` increases).
3. Assign a rider and open the generated `/rider/<token>` link -> upload a delivery photo proof and complete delivery -> verify `stockQty` decrements, `reservedQty` releases, and customer Khata updates atomically.
4. Click **⬇️ Export Orders CSV** -> confirm authenticated CSV downloads cleanly.

## Workflow 10: Mutual Trust Ledger (Customer Passbook)
1. Open **🔗 Passbook & Shop Link**, select a customer + scope (`ORDER` or `STATEMENT`), and click **+ Generate Passbook Link**.
2. Open the generated `/passbook/<token>` page in a new tab -> verify scoped details (and delivery proof image if `ORDER`-scoped) with zero visibility into other customers.
3. Click **✓ Confirm (Theek Hai)** -> confirm buttons lock as finalized and customer Khata balance is NOT altered directly.

## Workflow 11: Smart Quotations, Multi-Page PDF & Invoices
1. Open **📄 Quotes & Invoices**, create a quotation with optional discount/tax, click **📄 PDF** (authenticated blob download).
2. Click **Accept** -> **Convert → Invoice** -> click **📄 Invoice PDF** -> verify due date, payment account details, and totals.
3. Test **Credit Note** on an open invoice to verify balance reduction + immutable Khata refund row.

## Workflow 12: Unified Inbox, Chat-to-Ledger Proposals & Cross-Language Voice Bridge
1. Open **💬 Messages** (`Unified Inbox`) and select a customer thread.
2. Click **🤝 Extract Chat-to-Ledger Proposal** to review any discount/return/promise chip before approving.
3. In **🌐 Voice Bridge**, type a Roman Urdu message with prices/quantities (e.g., *"10 kg chawal PKR 4500"*), translate `From UR → To EN`, verify exact numbers are preserved via live AI, and click **🔊 Play**.

## Workflow 13: Boss on WhatsApp/Telegram, Smart Email & AI Firewall
1. Open **🤖 Boss & Radar**, link an owner phone/Telegram ID, verify with the 6-digit one-time code, and click **▶ Test Pulse** to verify private Boss response never leaks into customer Inbox.
2. Switch to **🏢 Pro → ✉️ Smart Email & DNA** to verify sandboxed HTML rendering and private account isolation.
3. In **Settings & AI**, verify your **Azure OpenAI** and **Google Gemini** profiles and toggle **AI Firewall** to confirm AI requests are immediately blocked when disabled.
