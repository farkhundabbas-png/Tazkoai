# TAZKO — Production Installation, Deployment & Operations Guide

## 1. Local Development Quickstart (No Docker Required)

```bash
# 1. Install workspace dependencies
pnpm install

# 2. Create local environment file (never commit .env!)
cp .env.example .env

# 3. Terminal 1 — Start persistent local UTF-8 PostgreSQL 17.4 on 127.0.0.1:5432
pnpm run dev:pg

# 4. Push Prisma schema & seed synthetic demo workspaces
pnpm run db:generate
pnpm run db:push
pnpm run db:seed

# 5. Build all packages
pnpm run build

# 6. Terminal 2 — Start NestJS + Fastify API (http://localhost:4000, Swagger /docs)
node apps/api/dist/main.js

# 7. Terminal 3 — Start unified PostgreSQL transactional job worker
node apps/worker/dist/main.js

# 8. Terminal 4 — Start Next.js production Web App (http://localhost:3000)
pnpm --filter @tazko/web run start
```

> **WARNING:** Never run `pnpm run db:seed` in production. Seeded demo accounts (`owner@tazko.demo`, `agent@tazko.demo`, `admin@tazko.demo`) are strictly for local development/testing.

## 2. Production Docker Compose Deployment

1. Copy `.env.example` to `.env` and replace **every** secret:
   - `SESSION_SECRET`: 64-char cryptographically random string (`openssl rand -hex 32`)
   - `ENCRYPTION_KEY`: 64-char hex key (`openssl rand -hex 32`) for AES-256-GCM at-rest encryption
   - `COOKIE_SECURE=true`
   - `CORS_ORIGIN=https://app.tazko.ai`
   - `DATABASE_URL`: PostgreSQL 16+ with `pgvector` (`pgvector/pgvector:pg16`)
   - `S3_ENDPOINT`, `S3_BUCKET`, `S3_ACCESS_KEY_ID`, `S3_SECRET_ACCESS_KEY` (Cloudflare R2 or MinIO)
2. Start core infrastructure:
   ```bash
   docker compose up -d
   ```
3. Run schema migrations:
   ```bash
   pnpm --filter @tazko/database exec prisma migrate deploy
   ```
4. Create the initial Platform Super Admin safely (via registration + single DB promotion):
   ```sql
   UPDATE "User" SET "isSuperAdmin" = true WHERE email = 'founder@your-domain.com';
   ```
5. Put Caddy (`infrastructure/docker/Caddyfile`) or Nginx in front of `apps/web` (`:3000`) and `apps/api` (`:4000`) for automatic HTTPS TLS certificates.

## 3. Health Checks
- API & PostgreSQL connectivity: `GET http://localhost:4000/health`
- OpenAPI Specification: `GET http://localhost:4000/docs`
- Web Frontend: `GET http://localhost:3000/login`

## 4. Database Backup, Restore & Rollback
- **Backup:**
  ```bash
  pg_dump "$DATABASE_URL" --format=custom --file="tazko_backup_$(date +%Y%m%d_%H%M%S).dump"
  ```
- **Restore:**
  ```bash
  pg_restore --clean --if-exists --dbname="$DATABASE_URL" tazko_backup_YYYYMMDD_HHMMSS.dump
  ```
- **Upgrade & Rollback:**
  1. Take a `pg_dump` snapshot before deploying any Prisma migration.
  2. Deploy new container/build, run `prisma migrate deploy`, verify `GET /health`.
  3. On failure, roll back application image/branch and restore the pre-upgrade database dump.
