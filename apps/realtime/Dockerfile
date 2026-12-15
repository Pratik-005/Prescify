FROM node:22-alpine AS builder
WORKDIR /app
RUN apk add --no-cache openssl

COPY package.json package-lock.json* tsconfig.base.json ./
COPY packages/shared/package.json packages/shared/
COPY packages/db/package.json packages/db/
COPY apps/api/package.json apps/api/
COPY apps/realtime/package.json apps/realtime/
COPY apps/worker/package.json apps/worker/
COPY apps/web/package.json apps/web/

RUN npm ci --workspace=@priscify/shared --workspace=@priscify/db --workspace=@priscify/realtime --include-workspace-root

COPY packages/shared packages/shared
COPY packages/db packages/db
COPY apps/realtime apps/realtime

RUN npm --workspace=packages/shared run build && npm --workspace=packages/db run build && npm --workspace=apps/realtime run build

FROM node:22-alpine AS runner
WORKDIR /app
ENV NODE_ENV=production
RUN apk add --no-cache openssl

COPY --from=builder /app/package.json ./
COPY --from=builder /app/node_modules ./node_modules
COPY --from=builder /app/packages/shared ./packages/shared
COPY --from=builder /app/packages/db ./packages/db
COPY --from=builder /app/apps/realtime ./apps/realtime

EXPOSE 4001
CMD ["node", "apps/realtime/dist/index.js"]
