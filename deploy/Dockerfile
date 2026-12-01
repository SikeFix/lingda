# syntax=docker/dockerfile:1
FROM node:22-bookworm-slim AS build
ENV COREPACK_NPM_REGISTRY=https://registry.npmmirror.com \
    COREPACK_ENABLE_DOWNLOAD_PROMPT=0
RUN corepack enable && corepack prepare pnpm@9.15.0 --activate
WORKDIR /app

COPY package.json pnpm-workspace.yaml .npmrc ./
COPY pnpm-lock.yaml* ./
COPY apps/server/package.json apps/server/
COPY apps/console/package.json apps/console/
COPY packages/shared/package.json packages/shared/
COPY packages/widget/package.json packages/widget/
RUN --mount=type=cache,id=pnpm,target=/root/.local/share/pnpm/store pnpm install

COPY . .
ENV NODE_OPTIONS=--max-old-space-size=1536
RUN pnpm --filter @lingda/widget build \
 && pnpm --filter @lingda/console build \
 && pnpm --filter @lingda/server build \
 && pnpm --filter @lingda/server deploy --prod /out/server

FROM node:22-bookworm-slim
ENV NODE_ENV=production
WORKDIR /app/apps/server
COPY --from=build /out/server ./
COPY --from=build /app/apps/server/dist ./dist
COPY --from=build /app/apps/server/migrations ./migrations
COPY --from=build /app/apps/console/dist /app/apps/console/dist
COPY --from=build /app/packages/widget/dist /app/packages/widget/dist
COPY brand/logo-192.png /app/apps/console/dist/logo.png
COPY brand/favicon-64.png /app/apps/console/dist/favicon.png
COPY brand/og-cover.png /app/apps/console/dist/og-cover.png
RUN mkdir -p /data/files && chown -R node:node /data
USER node
EXPOSE 19501
CMD ["node", "--enable-source-maps", "dist/index.js"]
