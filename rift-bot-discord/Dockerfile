# syntax=docker/dockerfile:1
# Rift Bot (Discord). Node runs the TypeScript sources directly; no build step needed.

FROM node:26-alpine AS deps
WORKDIR /app
# Node 25+ no longer bundles corepack, so install the pinned pnpm from package.json.
RUN npm install -g pnpm@10.29.2
COPY package.json pnpm-lock.yaml ./
RUN pnpm install --frozen-lockfile --prod

FROM node:26-alpine
WORKDIR /app
ENV NODE_ENV=production \
    DATABASE_PATH=/app/data/rift-bot.db
COPY --from=deps /app/node_modules ./node_modules
COPY package.json ./
COPY src ./src
# The database (and generated encryption.key, if ENCRYPTION_KEY isn't set) live here.
RUN mkdir -p /app/data && chown node:node /app/data
VOLUME /app/data
USER node
CMD ["node", "src/index.ts"]
