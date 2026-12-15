# Priscify — Healthcare Appointment, Live Queue & Prescription Platform

Production-style multi-clinic appointment booking, horizontal real-time queue fan-out, and asynchronous prescription PDF delivery system.

## Architecture

- **`apps/web`** — Next.js 16 frontend (`/`, `/forgot-password`, `/reset-password`, `/super-admin`, `/admin`, `/reception`, `/doctor`, `/queue/[token]`)
- **`apps/api`** — Express.js + TypeScript Core Clinic API (`bcrypt`, HttpOnly rotating cookies, RBAC+ABAC, `SELECT ... FOR UPDATE` slot capacity locking, optimistic locking, `Idempotency-Key`, Transactional Outbox, OpenAPI docs at `/api/v1/docs`)
- **`apps/realtime`** — Socket.IO + `@socket.io/redis-adapter` (deployed as `realtime-1` & `realtime-2` behind NGINX `ip_hash` for horizontal fan-out)
- **`apps/worker`** — BullMQ workers (`appointment-reminders`, `prescription-pdf` via PDFKit + private ImageKit + SMTP, `auth-emails`) & `FOR UPDATE SKIP LOCKED` Outbox Relay
- **`packages/shared`** — Zod contracts, RBAC matrix, queue transitions, JWT/HMAC tokens, Pino logger, Redis Lua sliding-window rate limiter, ImageKit helper
- **`packages/db`** — PostgreSQL 16 + Prisma ORM schema, migrations (`CHECK` constraints & partial indexes), and dev seed
- **`infra/`** — NGINX gateway (`infra/nginx/nginx.conf`), PgBouncer (`transaction` pooling), Redis 7 (`appendonly yes --maxmemory-policy noeviction`), and Docker Compose (`infra/docker-compose.yml`)

## Quick Start (Docker Desktop)

1. Configure `.env` (already created from `.env.example`) with:
   - `SUPER_ADMIN_EMAIL`
   - `IMAGEKIT_PUBLIC_KEY`, `IMAGEKIT_PRIVATE_KEY`, `IMAGEKIT_URL_ENDPOINT`
   - `SMTP_HOST`, `SMTP_PORT`, `SMTP_USER`, `SMTP_PASS`, `SMTP_FROM`
2. **Development mode (instant hot reload via `next dev` & `tsx watch` without rebuilding images):**
   ```bash
   npm run dev:docker
   ```
   Or **Production-build mode**:
   ```bash
   docker compose --env-file .env -f infra/docker-compose.yml up -d --build
   ```
3. Run PostgreSQL migrations (and optional sample clinic seed):
   ```bash
   docker compose --env-file .env -f infra/docker-compose.yml exec api npm --prefix /app run db:migrate
   docker compose --env-file .env -f infra/docker-compose.yml exec api npm --prefix /app run db:seed
   ```
4. Open `http://localhost`:
   - Click **Forgot password?** and enter your `.env` `SUPER_ADMIN_EMAIL` to receive the activation link and sign into `/super-admin`.
   - In `dev:docker` mode, Mailpit captures all outgoing test emails at `http://localhost:8025`.
   - OpenAPI Swagger UI is available at `http://localhost/api/v1/docs`.
