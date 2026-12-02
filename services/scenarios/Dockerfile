# syntax=docker/dockerfile:1
# Build context is the services/ directory (so the shared workspace is included):
#   docker build -f services/scenarios/Dockerfile services

# Stage 1: compile shared + scenarios with all dev dependencies.
FROM node:24-alpine AS build
WORKDIR /app
COPY package.json package-lock.json tsconfig.base.json ./
COPY shared ./shared
COPY scenarios ./scenarios
RUN npm ci --workspace @drone/shared --workspace @drone/scenarios
RUN npm run build --workspace @drone/shared && npm run build --workspace @drone/scenarios

# Stage 2: production dependencies only.
FROM node:24-alpine AS deps
WORKDIR /app
COPY package.json package-lock.json ./
COPY shared/package.json ./shared/package.json
COPY scenarios/package.json ./scenarios/package.json
RUN npm ci --omit=dev --workspace @drone/shared --workspace @drone/scenarios

# Stage 3: minimal runtime, non-root. node_modules/@drone/shared is a symlink to ../../shared.
FROM node:24-alpine
ENV NODE_ENV=production
WORKDIR /app/scenarios
COPY --from=deps /app/node_modules /app/node_modules
COPY --from=build /app/shared/package.json /app/shared/package.json
COPY --from=build /app/shared/dist /app/shared/dist
COPY --from=build /app/scenarios/dist ./dist
COPY scenarios/package.json ./
COPY scenarios/migrations ./migrations
USER node
EXPOSE 4001
CMD ["node", "dist/server.js"]
