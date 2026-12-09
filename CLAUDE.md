# CLAUDE.md — TAZKO Production Engineering Guide

## Project Overview
**TAZKO** is an AI Communication Chief of Staff & Adaptive Business OS (`Pro Mode` + `Dukan Mode`) built as a modular TypeScript monorepo.
- Baseline prototype is preserved untouched in `prototype/` and on branch `main` (`c852c4ffd34f56bcb5ba386e21618a66a27336e0`).
- Active production development branch: `develop/tazko-production`.

## Repository Layout
- `apps/api` — NestJS + Fastify REST API (`/api/v1`), OpenAPI Swagger (`/docs`), Socket.io WebSocket gateway
- `apps/web` — Next.js App Router (TypeScript strict, Tailwind CSS, TanStack Query, Zustand, PWA, RTL, Porcelain & Indigo + Obsidian Dark tokens)
- `apps/worker` — Background jobs worker (BullMQ + Redis when `REDIS_URL` is configured, PostgreSQL persistent job queue fallback locally)
- `packages/database` — Prisma ORM + PostgreSQL schema (`pgvector` ready) + seed workspaces
- `packages/shared` — Shared types, Zod schemas, 25-language pack, RBAC matrix, slash command parser, deterministic decimal money utilities
- `packages/security` — AES-256-GCM secret encryption, scrypt password hashing, session token hashing, SSRF guard, webhook HMAC verifier + replay protection, log redactor
- `packages/connectors` — Universal official channel connector framework (WhatsApp Cloud API, Telegram, Website Live Chat, Messenger, Instagram, Gmail, Outlook, SMS, LinkedIn, X)
- `packages/ai` — Provider-independent AI Gateway & Model Router (Gemini, OpenAI, Anthropic, OpenAI-compatible, local models) with cost/token tracking, AI Firewall enforcement, prompt-injection safeguards
- `packages/commerce` — Deterministic Dukan Commerce Engine (Rate List matching, decimal billing, transactional & idempotent Udhaar Khata ledger, Bill Parchi & CSV export)
- `prototype/` — Original clickable HTML/CSS/JS prototype

## Non-Negotiable Architecture & Security Rules
1. **Strict Tenant Isolation:** Every API query, DB access, background job, real-time room, and storage lookup must scope by `workspaceId` verified from the authenticated session or scoped rider token.
2. **Server-Side RBAC:** Roles (`SUPER_ADMIN`, `OWNER`, `ADMIN`, `MANAGER`, `AGENT`, `SHOPKEEPER`, `RIDER`, `VIEWER`) are enforced server-side on every endpoint.
3. **Zero Floating-Point Money Math:** All prices, order totals, cash collections, and Udhaar Khata balances use integer paisas (`BigInt`/`number` minor units) or `decimal.js` — never JS binary floats.
4. **Immutable/Reversal Ledger & Idempotency:** Every delivery cash/credit update runs inside a single PostgreSQL `$transaction` with an idempotency key so ledger updates happen exactly once.
5. **AI Firewall Enforcement:** When `aiFirewallLocked` is enabled on a conversation or workspace, block ALL AI calls (briefing, drafting, translation, transcription, OCR, embeddings, automation) server-side, including re-checking before queued jobs execute.
6. **Internal Notes Never Leak:** Messages with `direction: 'NOTE'` are strictly blocked from external channel connectors.
7. **Honest External Connector & AI Status:** Never fake live delivery or payment verification when credentials are absent. Clearly distinguish `NOT_CONFIGURED`, `SANDBOX_VERIFIED`, `APPROVAL_REQUIRED`, and `CONNECTED`.
8. **No Secrets in Frontend or Git:** Encrypt connector credentials and workspace AI keys with AES-256-GCM at rest (`@tazko/security`).

## Development Commands
- Start local PostgreSQL (if Docker unavailable): `npm run dev:pg`
- Start full Docker infra: `docker compose up -d`
- Generate Prisma client & push schema: `npm run db:generate && npm run db:push`
- Seed demo workspaces: `npm run db:seed`
- Run API (`http://localhost:4000`, Swagger `/docs`): `npm run dev:api`
- Run Web (`http://localhost:3000`): `npm run dev:web`
- Run Worker: `npm run dev:worker`
- Run unit/integration tests: `npm test`
- Run E2E tests: `npm run test:e2e`
- Typecheck & Build: `npm run typecheck && npm run build`
