# TAZKO AI — Next-Gen Unified Major Release Status

- **Remote Repository:** https://github.com/farkhundabbas-png/Tazkoai
- **Active Branch:** `develop/tazko-production`
- **Protected Baseline (`main`):** Untouched at `c852c4ffd34f56bcb5ba386e21618a66a27336e0`
- **Preserved Prototype:** `prototype/`
- **Preserved Original Repos:** `C:\Users\abnaqvi\AI-VOICE` & `C:\Users\abnaqvi\AI-VOICE-MOBILE` (100% unmodified)
- **Release Stage:** **Three-Mode Unified Platform (`PERSONAL_MAIL` + `DUKAN` + `PRO`) Complete** — `69/69` Vitest (`12/12` suites) + `9/9` Playwright E2E + Live Azure OpenAI (`gpt-5.6-luna`) verified (`Owner Personal Microphone & Live OAuth Acceptance: PENDING`)
- **Last Updated:** 2026-12-18

## Active Running Local Preview Services
- **Web App (Next.js 15 + PWA):** http://localhost:3000 (Login: http://localhost:3000/login — `owner@tazko.demo` / `TazkoDemo!2026`)
- **Public Shop Ordering Link:** http://localhost:3000/shop/tazko-retail-demo
- **REST API (NestJS + Fastify):** http://localhost:4000 (Health: http://localhost:4000/health | Docs: http://localhost:4000/docs)
- **PostgreSQL 17.4 (UTF-8, persistent `.tazko-pgdata`):** `127.0.0.1:5432`
- **Unified Background Worker:** Running (`FOR UPDATE SKIP LOCKED` PostgreSQL queue with Next-Gen automations)

## 15 Feature Groups Implemented & Verified
1. **Dukan Foundation & Anti-Bloat UX:** Strictly 5 primary Dukan tabs (`Aaj`, `Messages`, `Bills & Rider`, `Khata`, `Dukan`), mobile 5-tab bottom nav, localized copy dictionary (`dukanCopy.ts`), max-2 proactive cards on `Aaj`, persistent `Bol Kar Kaam Karo`, read-aloud summaries, 375px mobile, RTL & dark mode.
2. **TAZKO AI Soundbox:** Committed-event Socket.IO broadcast + Web Audio API chimes + SpeechSynthesis fallback, BroadcastChannel + localStorage multi-tab deduplication, quiet hours, volume/silent controls, and counter-privacy defaults ON (`hideRevenuePublic`, `hideCustomerNamePublic`, `hideAmountPublic`).
3. **Four-Layer Payment Proof Verification Shield:** SHA-256 + 64-bit perceptual duplicate detection, business/partial-payment validation, editing-tool EXIF/XMP indicators (never definitive fraud claims), and independent trusted bank/wallet email corroboration with spoofed-sender detection and strict non-promotion (never promotes email corroboration to `PROVIDER_VERIFIED`).
4. **Mutual Trust Ledger:** Entry-scoped opaque hashed customer Passbook links (`/passbook/[token]`), Confirm/Dispute without mutating Khata balances, expiry/revocation enforcement, shopkeeper dispute notifications & resolution.
5. **Chat-to-Ledger Negotiation Sync:** Extracts `DISCOUNT_REQUEST`, `AGREED_DISCOUNT`, `RETURN`, `PAYMENT_PROMISE`, and `PARTIAL_PAYMENT_CLAIM` proposals with evidence quotes, optimistic `targetEntityVersion` locking (409 on stale), and strict rule that payment promises never become received cash.
6. **Daily Cash Settlement (`Shaam Ka Hisab`) & Supplier Intelligence:** Decimal.js cash drawer reconciliation separating counter sales from rider cash collected vs handed over (zero double-counting), shortage/surplus detection, immutable supplier ledger with currency isolation, cost history, and Margin Guard rate suggestions (never silently auto-applied).
7. **Boss on WhatsApp/Telegram & Durable Worker Automations:** Verified owner channel bindings (one-time verification code hash, private routing via existing `VoiceOrchestratorService`, zero Inbox leakage, third-party sends require visual approval) + 7 worker jobs enforcing tenant isolation, AI Firewall, quiet hours, opt-outs, and version integrity.
8. **Predictive Reorder Radar & Smart Wasooli Timing:** Deterministic interval suggestions & evidence-based payment timing (requires >=3 historical payments, never fabricates salary dates, respects `wasooliOptOut`).
9. **Cross-Language Voice-to-Voice Communication:** Preserves all numbers, prices, quantities, and dates via `verifyNumericPreservation` with mandatory outbound approval.
10. **Smart Inventory Lite:** Decimal weight/volume stock quantities, atomic `FOR UPDATE` reservation preventing overselling, immutable `StockMovement` ledger, and low-stock alerts.
11. **Customer Digital Ordering Link:** Public mobile catalog (`/shop/[slug]`) with server-side price/stock validation, idempotent order submission, and zero wholesale cost/supplier/customer leakage.
12. **Smart Quotation & Invoice:** Itemized quotations with deterministic Decimal.js totals/tax/discount, conversion to Order & Invoice, and real downloadable `%PDF-1.4` generation.
13. **Payment Allocation Engine:** Atomic partial payments, multi-invoice allocations, overpayments/advances, refunds, and audited reversals synced with Orders, Invoices, and Khata.
14. **Product Alias Intelligence:** Multilingual/Roman Urdu aliases with explicit user approval and ambiguity detection (never silently merges incompatible brands/units).
15. **Business Pulse:** Real-time deterministic financial & operational health integrated across Today (`Aaj`), Voice Assistant (`get_business_pulse`), and Boss commands.

## Pre-Owner Acceptance Audit & Defect Closure (2026-12-12)
- **Audit Deliverables:** [`TAZKO_FULL_PRODUCT_AUDIT.md`](./TAZKO_FULL_PRODUCT_AUDIT.md), [`TAZKO_DEFECT_REGISTER.md`](./TAZKO_DEFECT_REGISTER.md), [`TAZKO_REQUIREMENTS_TRACEABILITY.md`](./TAZKO_REQUIREMENTS_TRACEABILITY.md), [`TAZKO_OWNER_ACCEPTANCE_GUIDE.md`](./TAZKO_OWNER_ACCEPTANCE_GUIDE.md).
- **Defects Closed:** **10/10 P0**, **13/13 P1**, and **10/10 P2** closed at root cause (3 non-blocking P3 items documented).
- **Highlights:** Boss `workspace:manage` + `actorUserId` enforcement; worker `claimed.workspaceId` tenant lock + strict payload schema; workspace-scoped idempotency keys; email XSS `<iframe sandbox>` + slash-attribute hardening; `NextGenService` AI credential decryption fixed (live Gemini Voice Bridge verified); `FOR UPDATE` locks across payments, partial refunds, staff orders, quotations, suppliers, and proposals; workspace-timezone Daily Cash Settlement with partial unique indexes (`infrastructure/docker/migrate-nextgen-v1.sql`); multi-page paginated PDF 1.4 + authenticated Bearer blob downloads; global Auto-RTL (`<html dir="rtl">`), Dark Mode contrast, 320px/375px zero overflow, `X-Robots-Tag: noindex`, and Next.js `error.tsx` client recovery boundary.

## Three-Mode Platform, Personal Mail & Executive Intelligence Release (2026-12-18)
- **Deliverables:** [`TAZKO_THREE_MODE_CAPABILITY_MATRIX.md`](./TAZKO_THREE_MODE_CAPABILITY_MATRIX.md), [`TAZKO_THREE_MODE_IMPLEMENTATION_REPORT.md`](./TAZKO_THREE_MODE_IMPLEMENTATION_REPORT.md), [`TAZKO_THREE_MODE_REGRESSION_RESULTS.md`](./TAZKO_THREE_MODE_REGRESSION_RESULTS.md), [`TAZKO_THREE_MODE_OWNER_ACCEPTANCE_GUIDE.md`](./TAZKO_THREE_MODE_OWNER_ACCEPTANCE_GUIDE.md).
- **Capabilities Delivered:** `PERSONAL_MAIL` strictly 4-tab mode (`Talk`, `Smart Inbox`, `Calendar`, `My DNA`), private personal workspaces (`403` non-owner guard), lossless 3-mode switching (`Mail ↔ Dukan ↔ Pro`), Google/Microsoft Calendar PKCE OAuth + deterministic working-hours availability + Freshness-Gated approval-locked meeting booking (`409 STALE_CONFLICT`), Pre-Meeting Voice Briefings, Waiting-On Radar, Grounded Attachment & Contract X-Ray with verbatim citations, 3-Line Thread Summary, VIP Impersonation & Suspicious Bank/IBAN Alerts, Outbound Guardrails (Forgotten Attachment, Reply-All Blast, Tone Risk), First-Time Sender Gatekeeper, Personal Vault, Authorized Cross-Channel Relationship Memory, Timezone-Aware Scheduled Sending, Private Opt-In Offline Briefing Cache with auto-wipe on logout/switch, Business Pro zero-bloat integration, Dukan mobile `capture="environment"` + 1-click approval-gated Wasooli queuing, and 10 new executive voice tools (**45 total voice tools**).
