FROM node:22-alpine AS builder
RUN apk add --no-cache python3 make g++
WORKDIR /app

COPY package.json package-lock.json tsconfig.base.json tsconfig.json ./
COPY packages/protocol/package.json ./packages/protocol/package.json
COPY packages/studio-mcp/package.json ./packages/studio-mcp/package.json
COPY apps/server/package.json ./apps/server/package.json
COPY apps/runner/package.json ./apps/runner/package.json

RUN npm ci

COPY packages ./packages
COPY apps ./apps

RUN npx tsc -b --force packages/protocol packages/studio-mcp apps/server \
  && npm run copy-assets -w @gamestudio/server \
  && if [ -f apps/web/package.json ]; then npm ci && npm run build -w apps/web; else mkdir -p apps/web/dist; fi \
  && npm prune --omit=dev \
  && rm -rf node_modules/@gamestudio/runner node_modules/@gamestudio/studio-mcp

FROM node:22-alpine AS runtime
WORKDIR /app

ENV NODE_ENV=production \
    STUDIO_HOST=0.0.0.0 \
    STUDIO_PORT=3900 \
    STUDIO_DATA_DIR=/data

COPY --from=builder --chown=node:node /app/package.json ./package.json
COPY --from=builder --chown=node:node /app/node_modules ./node_modules
COPY --from=builder --chown=node:node /app/packages/protocol/package.json ./packages/protocol/package.json
COPY --from=builder --chown=node:node /app/packages/protocol/dist ./packages/protocol/dist
COPY --from=builder --chown=node:node /app/apps/server/package.json ./apps/server/package.json
COPY --from=builder --chown=node:node /app/apps/server/dist ./apps/server/dist
COPY --from=builder --chown=node:node /app/apps/web/dist ./apps/web/dist

RUN mkdir -p /data && chown node:node /data

USER node
EXPOSE 3900
VOLUME ["/data"]

HEALTHCHECK --interval=30s --timeout=5s --start-period=15s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:3900/healthz').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"

CMD ["node", "apps/server/dist/index.js"]
