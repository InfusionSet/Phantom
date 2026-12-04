# syntax=docker/dockerfile:1
# Phantom: one container, configured by environment variables, state under /config.

ARG NODE_VERSION=26

# --- build: compile the model and server, bundle the web UI -------------------
FROM node:${NODE_VERSION}-alpine AS build
WORKDIR /app
COPY package.json package-lock.json ./
COPY packages/model/package.json packages/model/
COPY packages/cli/package.json packages/cli/
COPY packages/clientcontrol/package.json packages/clientcontrol/
COPY packages/server/package.json packages/server/
COPY packages/web/package.json packages/web/
RUN npm ci --no-audit --no-fund
COPY tsconfig.base.json ./
COPY packages packages
RUN npm run build

# --- deps: production dependencies only ---------------------------------------
FROM node:${NODE_VERSION}-alpine AS deps
WORKDIR /app
COPY package.json package-lock.json ./
COPY packages/model/package.json packages/model/
COPY packages/cli/package.json packages/cli/
COPY packages/clientcontrol/package.json packages/clientcontrol/
COPY packages/server/package.json packages/server/
COPY packages/web/package.json packages/web/
RUN npm ci --omit=dev --no-audit --no-fund

# --- runtime -------------------------------------------------------------------
FROM node:${NODE_VERSION}-alpine
RUN apk add --no-cache tzdata
LABEL org.opencontainers.image.title="Phantom" \
      org.opencontainers.image.description="A simulated type-1 diabetic patient for bench-testing AndroidAPS, Loop and Trio through Nightscout" \
      org.opencontainers.image.source="https://github.com/InfusionSet/Phantom" \
      org.opencontainers.image.licenses="MIT"
ENV NODE_ENV=production \
    PORT=8080 \
    DATA_DIR=/config \
    TZ=UTC
WORKDIR /app
COPY --from=deps /app/package.json ./
COPY --from=deps /app/node_modules node_modules
COPY --from=build /app/packages/model/package.json packages/model/
COPY --from=build /app/packages/model/dist packages/model/dist
COPY --from=build /app/packages/clientcontrol/package.json packages/clientcontrol/
COPY --from=build /app/packages/clientcontrol/dist packages/clientcontrol/dist
COPY --from=build /app/packages/server/package.json packages/server/
COPY --from=build /app/packages/server/dist packages/server/dist
COPY --from=build /app/packages/web/dist packages/web/dist
RUN mkdir -p /config && chown node:node /config
USER node
VOLUME /config
EXPOSE 8080
HEALTHCHECK --interval=30s --timeout=5s --start-period=10s \
  CMD wget -qO- "http://127.0.0.1:${PORT}/api/health" >/dev/null || exit 1
CMD ["node", "packages/server/dist/main.js"]
