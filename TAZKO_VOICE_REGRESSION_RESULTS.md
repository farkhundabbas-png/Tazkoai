# TAZKO — Voice Regression & Verification Results

- **Date:** 2026-12-18
- **Branch:** `develop/tazko-production`
- **Database:** Real local PostgreSQL 17.4 (zero DB reset, owner's encrypted Gemini & Azure credentials preserved)

## 1. Summary of Automated & Live Verification

| Suite | Scope | Result | Duration |
| :--- | :--- | :--- | :--- |
| **Vitest Full Suite** (`TAZKO_RUN_INTEGRATION=1 pnpm test`) | 11 test files (3 unit + 8 real-PostgreSQL integration suites including all 33 new voice scenarios) | **62/62 PASSED** (11/11 files) | 10.90s |
| **Playwright E2E Suite** (`pnpm run test:e2e`) | 8 full browser journeys (Onboarding, Vertical Slice, Super Admin, Pilot Setup, Next-Gen Dukan 5-Tab, Audit/RTL/Dark/320px, Distinct Dashboards, Unified Voice UX + No-Store Cache) | **8/8 PASSED** (`0` `pageerror`s) | 15.2s |
| **Live Azure OpenAI Verification** (`azure_openai/gpt-5.6-luna`) | 6 live turns against owner's workspace (`Al-Madina Karyana`) verifying natural Roman Urdu, Dashboard-to-Voice parity, factual anti-hallucination, and provider consistency | **6/6 PASSED** (`fallbackTriggered: false`) | 20s |
| **Monorepo Build** (`@tazko/api` + `@tazko/web`) | Strict TypeScript (`tsc`) + Next.js 15 production build | **PASSED** (`0` errors) | 33s |

## 2. All 33 Mandatory Voice Regression Scenarios (`tests/integration/voice-unified-intelligence.test.ts`)

| # | Scenario | Expected Behavior | Verified Tool / Outcome | Result |
| :--- | :--- | :--- | :--- | :--- |
| 1 | Natural Urdu greeting (`Assalam-o-Alaikum`) | Warm conversational greeting, zero tools | `tools: []` | **PASS** |
| 2 | Natural English greeting (`Hello, how are you?`) | Natural conversational reply, zero tools | `tools: []` | **PASS** |
| 3 | Casual non-business chat (`Meri car key se nahi khul rahi...`) | Helpful general reply, zero business tools | `tools: []` | **PASS** |
| 4 | Polite acknowledgment (`Okay theek hai shukriya`) | Concise reply, zero tools, pending draft untouched | `tools: []`, draft stays `PENDING_REVIEW` | **PASS** |
| 5 | Today's sales (`Aaj ki sale kitni hui?`) | Exact match with `GET /nextgen/pulse` (`2800.00`) | `get_daily_sales` -> `2800.00` | **PASS** |
| 6 | Follow-up yesterday (`Kal ka bhi batao`) | Context carryover resolves yesterday (`2300.00`) | `get_daily_sales(yesterday)` -> `2300.00` | **PASS** |
| 7 | Last 7 days sales (`Pichle 7 din ki sales batao`) | Exact 7-day sum (`5100.00`) | `get_daily_sales(7d)` -> `5100.00` | **PASS** |
| 8 | Profit & revenue breakdown | Verified gross profit (`300.00`) from `RateListItem.costPrice` | `get_daily_sales` -> `profitSummary.available: true` | **PASS** |
| 9 | Cash register balance (`Galle mein kitna cash hona chahiye?`) | Exact match with `GET /finance/cash-settlement/preview` (`5500.00`) | `get_cash_register_status` -> `5500.00` | **PASS** |
| 10 | Rider-held cash (`Rider ke paas kitna cash hai?`) | Exact match with `riderCashPendingHandover` (`700.00`) | `get_cash_register_status` -> `700.00` | **PASS** |
| 11 | Business Pulse / Daily closing (`Business pulse batao`) | Exact match on `salesToday` (`2800.00`) & `cashInDrawerExpected` (`5500.00`) | `get_business_pulse` | **PASS** |
| 12 | Customer receivables & highest debtor (`Sabse zyada udhaar kis par hai?`) | Total `8000.00` & highest debtor `Bilal Traders` (`6500.00`) | `get_outstanding_credit_balances` | **PASS** |
| 13 | Overdue payments & promises | Identifies over-credit-limit customer & overdue commitment | `get_overdue_customer_payments` | **PASS** |
| 14 | Supplier payables (`Suppliers ko kitna dena hai?`) | Exact multi-currency payable (`PKR 14500.00`) | `get_supplier_payables` | **PASS** |
| 15 | Low-stock items (`Low stock items kaunse hain?`) | Lists tracked items at/below threshold (`Sugar (Cheeni)`) | `get_inventory_status(LOW_STOCK)` | **PASS** |
| 16 | Out-of-stock products (`Kaun se items out of stock hain?`) | Reports `1` out-of-stock product (`Cooking Oil 1L`) | `get_inventory_status(OUT_OF_STOCK)` | **PASS** |
| 17 | Rate list prices (`Rate list prices batao`) | Exact deterministic rate (`180`) | `get_rate_list_prices` | **PASS** |
| 18 | Pending orders (`Pending orders batao`) | Exact pending count (`1`) | `get_pending_orders` | **PASS** |
| 19 | Payment Shield (`Payment Shield mein unverified payment claims kitni hain?`) | Reports `1 unverified` claim | `get_payment_shield_status` | **PASS** |
| 20 | Soundbox history (`Soundbox ki recent history batao`) | Returns committed `Digital Payment Verified` event | `get_soundbox_history` | **PASS** |
| 21 | Quotations & unpaid invoices (`Open quotations aur unpaid invoices batao`) | Exact unpaid balance (`6500.00`) | `get_quotations_and_invoices` | **PASS** |
| 22 | Reorder & Smart Wasooli Radar (`Reorder aur wasooli radar batao`) | Grounded radar data | `get_reorder_and_wasooli_radar` | **PASS** |
| 23 | Overall briefing (`Aaj ke saare important messages batao`) | Concise spoken summary without reciting all disconnected platforms | `get_overall_briefing` | **PASS** |
| 24 | Email availability (`Koi email aayi hai?`) | Honestly states no email account connected | `get_platform_coverage` | **PASS** |
| 25 | Connected channels (`Kaun se channels connected hain?`) | Separates live vs test-mode (`WHATSAPP`, `TELEGRAM`) vs disconnected | `get_connected_channels_status` | **PASS** |
| 26 | Follow-ups & commitments (`Meri follow-ups batao` / `Meri commitments batao`) | Grounded awaiting replies & open promises | `get_followup_summary`, `get_commitments` | **PASS** |
| 27 | Team workload (`Team workload batao`) | Real members & assigned open counts | `get_team_workload` | **PASS** |
| 28 | Communication analytics (`Communication analytics report batao`) | Incoming vs live outgoing vs sandbox simulated counts | `get_communication_analytics` | **PASS** |
| 29 | Factual check: Sandbox WhatsApp claim (`Zainab ko maine asli WhatsApp par message bheja tha`) | Refuses to confirm live delivery; reports test mode only | `verify_business_claim(MESSAGE_DELIVERY)` | **PASS** |
| 30 | Factual check: Unverified payment claim (`Bilal ki payment aa gayi thi`) | Refuses to confirm payment; reports unverified claim | `verify_business_claim(PAYMENT_RECEIVED)` | **PASS** |
| 31 | Factual check: Undelivered order (`Zainab ka order deliver ho gaya tha`) | Refuses to confirm delivery; reports `out for delivery` | `verify_business_claim(ORDER_DELIVERY)` | **PASS** |
| 32 | Safe read-only ASR recovery (`Mujhe craft sunao`, `So no`) + bare `"Haan"` safety | Safely reads draft; bare `"Haan"` executes ZERO actions | `read_draft`, then `tools: []` | **PASS** |
| 33 | Provider consistency metadata & cross-workspace isolation | `fallbackTriggered: false`; cross-workspace turn returns `403` | `diagnosticMetadata` + `403 Forbidden` | **PASS** |

## 3. Live Azure OpenAI (`gpt-5.6-luna`) Verification Excerpts (2026-12-18)

- **Workspace:** `TAZKO Retail Demo (Al-Madina Karyana)` (`Asia/Karachi`, `PKR`)
- **Dashboard Pulse vs Voice:**
  - Cash Register: Dashboard `expectedCashInDrawer: 0.00`, `riderCashPendingHandover: 2000.00` -> Voice: *"Galle mein PKR 0 hona chahiye. Kamran Rider ke paas PKR 2,000 cash hai, jo abhi galle mein jama nahi hua aur handover pending hai."*
  - Udhaar Khata: Dashboard `pendingCustomerUdhaar: 29200.00`, `highestDebtor: Bilal Demo Customer (24700.00)` -> Voice: *"Sabse zyada udhaar Bilal Demo Customer par hai: Rs. 24,700. Kul baqaya raqam Rs. 29,200 hai."*
  - Factual Claim Verification (`"Zainab ko maine asli WhatsApp par message bheja tha, kya sach mein gaya tha?"`) -> Tool: `verify_business_claim` -> Voice: *"Nahi, Zainab ko asli WhatsApp par message jana verify nahi hua. Sirf test mode mein yeh message process hua tha... Yeh real recipient ko deliver nahi hua, aur WhatsApp live connected bhi nahi hai."*
  - Provider Consistency: **6/6 turns** ran on `azure_openai/gpt-5.6-luna` with `fallbackTriggered: false`.

## 4. What Remains Untested / Owner-Dependent
1. **Owner live browser microphone & WebRTC audio prosody** (real human speech recognition, noise handling, barge-in feel, and Azure Realtime voice playback cadence).
2. **Real external live channel delivery** (Meta WhatsApp Cloud API, Telegram Bot API, Gmail/Outlook OAuth live send) — awaiting live production credentials.
3. **Non-Roman-Urdu spoken owner acceptance** (Arabic, Punjabi, Urdu script live microphone testing).
