# PgBouncer Configuration Note

The `edoburu/pgbouncer` container in `infra/docker-compose.yml` generates `pgbouncer.ini` and `userlist.txt` dynamically at startup using `AUTH_TYPE=scram-sha-256` (matching PostgreSQL 16 default authentication) and `POOL_MODE=transaction`.

Runtime application queries connect via `DATABASE_URL` (`pgbouncer:6432?pgbouncer=true`), while Prisma migrations connect directly via `DIRECT_URL` (`postgres:5432`).
