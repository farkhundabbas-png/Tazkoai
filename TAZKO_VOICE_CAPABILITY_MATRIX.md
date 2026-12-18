# TAZKO — Unified Voice Capability Matrix

- **Branch:** `develop/tazko-production`
- **Authoritative Shared Layer:** `BusinessAnalyticsService` (`apps/api/src/modules/analytics/business-analytics.service.ts`) + `workspace-time.ts` (`apps/api/src/common/workspace-time.ts`)
- **Voice Brain:** Azure OpenAI (`gpt-5.6-luna` live verified) with strict workspace `aiFallbackPolicy` enforcement + Gemini independently preserved
- **Total Voice Orchestrator Tools Exposed:** **37 LLM-accessible tools** (`ALLOWED_LLM_TOOL_NAMES`) + **10 explicit-confirmation proposed-action tools** in `VoiceToolsService` (**35 schemas** in `BUSINESS_VOICE_TOOL_SCHEMAS`)

## 1. Dukan Mode Modules -> Voice Tool Mapping

| Dukan Capability | Authoritative Backend Service | Voice Tool Name | Access / Permission | Dashboard Parity Source | Status |
| :--- | :--- | :--- | :--- | :--- | :--- |
| Today / Yesterday / 7d / 30d / Custom Sales & Revenue | `BusinessAnalyticsService.getSalesAndRevenueSummary` | `get_daily_sales` | `orders:read` | `GET /nextgen/pulse` (`salesToday`) | Implemented & Parity Verified |
| Verified Gross Profit & Payment Breakdown | `BusinessAnalyticsService.getSalesAndRevenueSummary` | `get_daily_sales` | `orders:read` | `RateListItem.costPrice` (honest partial/missing cost disclosure) | Implemented & Verified |
| Cash Register (`Galla`) & Expected Closing Cash | `BusinessAnalyticsService.getCashRegisterAndRiderStatus` -> `FinanceService.previewDailyCashSettlement` | `get_cash_register_status` | `khata:read` | `GET /finance/cash-settlement/preview` | Implemented & Parity Verified |
| Rider-Held Cash & Pending Rider Handovers | `BusinessAnalyticsService.getCashRegisterAndRiderStatus` | `get_cash_register_status` | `khata:read` | `GET /finance/cash-settlement/preview` | Implemented & Parity Verified |
| Daily Closing (`Shaam Ka Hisab`) History | `BusinessAnalyticsService.getCashRegisterAndRiderStatus` | `get_cash_register_status` | `khata:read` | `DailyCashSettlement` | Implemented & Verified |
| Business Pulse (Full Operational Snapshot) | `BusinessAnalyticsService.getBusinessPulse` | `get_business_pulse` | `inbox:read` | `GET /nextgen/pulse` (same function) | Implemented & Parity Verified |
| Daily Business Overview | `BusinessAnalyticsService.getBusinessPulse` | `get_daily_business_summary` | `inbox:read` | `GET /nextgen/pulse` | Implemented & Parity Verified |
| Orders, Overdue Deliveries & Public Shop Orders | `VoiceToolsService` (`Order`) | `get_pending_orders`, `get_delivery_status` | `orders:read` | `GET /orders` | Implemented & Verified |
| Smart Inventory Lite (Low Stock & Out of Stock) | `BusinessAnalyticsService.getInventoryStatus` | `get_inventory_status` | `orders:read` | `RateListItem` (`stockQty - reservedQty`) | Implemented & Verified |
| Rate List Prices & Multilingual Aliases | `VoiceToolsService` (`RateListItem`) | `get_rate_list_prices` | `orders:read` | `GET /rate-list` | Implemented & Verified |
| Supplier Balances, Multi-Currency Payables & Overdue Bills | `BusinessAnalyticsService.getSupplierPayablesSummary` | `get_supplier_payables` | `khata:read` | `Supplier` + `SupplierLedgerEntry` | Implemented & Verified |
| Customer Receivables, Highest Debtor, Promises & Partials | `VoiceToolsService` (`Customer`, `Commitment`, `KhataTransaction`) | `get_outstanding_credit_balances`, `get_overdue_customer_payments` | `khata:read` | `GET /khata` + `GET /nextgen/pulse` | Implemented & Parity Verified |
| Payment Proof Verification Shield | `BusinessAnalyticsService.getPaymentShieldSummary` | `get_payment_shield_status` | `khata:read` | `PaymentRecord` (`VERIFIED` vs `CLAIMED_UNVERIFIED` vs `SUSPICIOUS`) | Implemented & Verified |
| TAZKO AI Soundbox History & Privacy State | `BusinessAnalyticsService.getSoundboxHistory` | `get_soundbox_history` | `khata:read` | `SoundboxEvent` + `FinanceService.getSoundboxConfig` | Implemented & Verified |
| Quotations & Invoices (Unpaid Balances) | `BusinessAnalyticsService.getQuotationsAndInvoicesSummary` | `get_quotations_and_invoices` | `orders:read` | `Quotation` + `Invoice` | Implemented & Verified |
| Predictive Reorder Radar & Smart Wasooli | `BusinessAnalyticsService.getReorderRadar` + `getSmartWasooliRadar` | `get_reorder_and_wasooli_radar` | `khata:read` | `GET /nextgen/reorder-radar`, `GET /nextgen/wasooli-radar` | Implemented & Verified |

## 2. Business Pro Modules -> Voice Tool Mapping

| Business Pro Capability | Authoritative Backend Service | Voice Tool Name | Access / Permission | Parity / Honesty Guarantee | Status |
| :--- | :--- | :--- | :--- | :--- | :--- |
| Executive Multi-Platform Briefing | `CommunicationIntelligenceService.getOverallBriefing` + `getPlatformCoverageAndCounts` | `get_overall_briefing` | `inbox:read` | Concise spoken summary (no long disconnected-channel recitation aloud); full breakdown in visual cards | Implemented & Verified |
| Channel / Account-Specific Briefing | `CommunicationIntelligenceService.getChannelOrAccountBriefing` | `get_channel_briefing` | `inbox:read` | Strict `PRIVATE_USER` vs `WORKSPACE_SHARED` isolation | Implemented & Verified |
| Email Availability & Connected Mailboxes | `CommunicationIntelligenceService.getPlatformCoverageAndCounts` | `get_email_availability` | `inbox:read` | Explicitly states when no Gmail/Outlook/IMAP mailbox is connected | Implemented & Verified |
| Connected Channels Status (Live vs Test Mode vs Disconnected) | `VoiceToolsService` (`ChannelConnection`, `CommunicationAccount`) | `get_connected_channels_status` | `inbox:read` | Separates `CONNECTED` (`!sandboxMode`) vs `SANDBOX_MODE` vs `NOT_CONFIGURED` | Implemented & Verified |
| Follow-Up Deck | `VoiceToolsService` (`Conversation`, `Commitment`, `CommunicationActionItem`) | `get_followup_summary` | `inbox:read` | Grounded awaiting-reply conversations & pending drafts | Implemented & Verified |
| Commitment Radar | `VoiceToolsService` (`Commitment`) | `get_commitments` | `inbox:read` | Evidence-quoted commitments only | Implemented & Verified |
| Team Workload & Open Assignments | `VoiceToolsService` (`WorkspaceMembership`, `Conversation`) | `get_team_workload` | `inbox:read` | Real workspace members & active counts | Implemented & Verified |
| Customer Profile Lookup | `VoiceToolsService` (`Customer`, `Order`) | `get_customer_profile` | `inbox:read` | Ambiguity protection blocks duplicate-name guesses | Implemented & Verified |
| Communication Analytics & Reports | `VoiceToolsService` (`Message`, `CommunicationActionItem`) | `get_communication_analytics` | `inbox:read` | Separates incoming, live outgoing, sandbox simulated, pending drafts, failed | Implemented & Verified |
| Message Inspection (Incoming / Outgoing / Draft / History) | `CommunicationIntelligenceService` | `get_message_details`, `get_processed_today`, `search_communications` | `inbox:read` | Strict incoming vs outgoing vs sandbox vs draft separation | Implemented & Verified |
| Persistent Draft Lifecycle (Create / Batch / List / Read / Edit / Cancel / Approval Challenge) | `VoiceOrchestratorService` + `CommunicationIntelligenceService` | `prepare_reply_draft`, `prepare_batch_drafts`, `list_pending_drafts`, `read_draft`, `edit_pending_draft`, `cancel_pending_draft`, `request_approval_challenge` | `inbox:reply` | Scoped single-use nonce challenge; bare `Haan`/`Okay`/`Yes` NEVER executes sends | Implemented & Verified |
| Knowledge Base & Policies | `VoiceToolsService` (`KnowledgeDoc`) | `search_knowledge_base` | `ai:use` | Tenant-scoped workspace knowledge retrieval | Implemented & Verified |
| Voice Language & Script Preferences | `VoiceOrchestratorService` (`UserVoicePreference`) | `update_voice_preferences` | `ai:use` | Persisted per authenticated user across sessions | Implemented & Verified |

## 3. Factual Verification & Anti-Hallucination Engine

| Claim Type | Voice Tool | Verification Logic | Status |
| :--- | :--- | :--- | :--- |
| `MESSAGE_DELIVERY` | `verify_business_claim` | Requires BOTH live `ChannelConnection` (`status === 'CONNECTED' && !sandboxMode`) AND genuine non-sandbox `providerMessageId` before `liveExternalDeliveryVerified = true`; historical/sandbox records return `SANDBOX_SIMULATED` (`liveExternalDeliveryVerified: false`) | Implemented & Live Azure Verified |
| `PAYMENT_RECEIVED` | `verify_business_claim` | Separates `BANK_EMAIL_CORROBORATED` / `MANUALLY_CONFIRMED` / `PROVIDER_VERIFIED` and recorded `PAYMENT_COLLECTION` entries from `CLAIMED_UNVERIFIED` / `SUSPICIOUS` claims | Implemented & Verified |
| `ORDER_DELIVERY` | `verify_business_claim` | Inspects authoritative `Order.status`, `deliveredAt`, `rider`, and `paymentStatus`; never agrees an `OUT_FOR_DELIVERY` or `PENDING` order is delivered | Implemented & Verified |

## 4. Explicit Verification Boundaries (Not Claimed Completed)
- **Live external WhatsApp/Telegram/Email sending:** Blocked on owner's live Meta/Telegram/OAuth credentials (currently verified cleanly in `SANDBOX_MODE` with honest disclosure).
- **Owner personal browser microphone & speaker prosody acceptance:** Ready for owner live testing at `http://localhost:3000`; not marked owner-accepted until the owner completes personal testing.
