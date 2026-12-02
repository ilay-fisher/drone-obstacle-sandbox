# syntax=docker/dockerfile:1
# Build context is the services/ directory (so the shared workspace is included):
#   docker build -f services/telemetry/Dockerfile services

# Stage 1: compile shared + telemetry with all dev dependencies.
FROM node:24-alpine AS build
WORKDIR /app
COPY package.json package-lock.json tsconfig.base.json ./
COPY shared ./shared
COPY telemetry ./telemetry
RUN npm ci --workspace @drone/shared --workspace @drone/telemetry
RUN npm run build --workspace @drone/shared && npm run build --workspace @drone/telemetry

# Stage 2: production dependencies only.
FROM node:24-alpine AS deps
WORKDIR /app
COPY package.json package-lock.json ./
COPY shared/package.json ./shared/package.json
COPY telemetry/package.json ./telemetry/package.json
RUN npm ci --omit=dev --workspace @drone/shared --workspace @drone/telemetry

# Stage 3: minimal runtime, non-root. node_modules/@drone/shared is a symlink to ../../shared.
FROM node:24-alpine
ENV NODE_ENV=production
WORKDIR /app/telemetry
COPY --from=deps /app/node_modules /app/node_modules
COPY --from=build /app/shared/package.json /app/shared/package.json
COPY --from=build /app/shared/dist /app/shared/dist
COPY --from=build /app/telemetry/dist ./dist
COPY telemetry/package.json ./
COPY telemetry/migrations ./migrations
USER node
EXPOSE 4002
CMD ["node", "dist/server.js"]
