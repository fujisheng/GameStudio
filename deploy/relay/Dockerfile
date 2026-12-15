FROM node:22-alpine AS builder
WORKDIR /app

COPY package.json package-lock.json tsconfig.base.json ./
COPY packages/protocol/package.json packages/protocol/tsconfig.json ./packages/protocol/
COPY apps/relay/package.json apps/relay/tsconfig.json ./apps/relay/

RUN npm ci --workspace=@gamestudio/protocol --workspace=@gamestudio/relay --include-workspace-root=false

COPY packages/protocol/src ./packages/protocol/src
COPY apps/relay/src ./apps/relay/src

RUN npx tsc -b packages/protocol apps/relay

FROM node:22-alpine AS runner
WORKDIR /app
ENV NODE_ENV=production

COPY --from=builder /app/package.json /app/package-lock.json ./
COPY --from=builder /app/packages/protocol/package.json ./packages/protocol/
COPY --from=builder /app/packages/protocol/dist ./packages/protocol/dist
COPY --from=builder /app/apps/relay/package.json ./apps/relay/
COPY --from=builder /app/apps/relay/dist ./apps/relay/dist
COPY --from=builder /app/node_modules ./node_modules

RUN addgroup -S relay && adduser -S relay -G relay
USER relay

EXPOSE 3910
HEALTHCHECK --interval=30s --timeout=5s --start-period=10s --retries=3 \
  CMD wget -qO- http://127.0.0.1:3910/healthz || exit 1

CMD ["node", "apps/relay/dist/index.js"]
