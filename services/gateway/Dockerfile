# syntax=docker/dockerfile:1
# Build context is the services/ directory (one workspace lockfile for every service):
#   docker build -f services/gateway/Dockerfile services

# Stage 1: compile the gateway with all dev dependencies.
FROM node:24-alpine AS build
WORKDIR /app
COPY package.json package-lock.json ./
COPY gateway ./gateway
RUN npm ci --workspace drone-sandbox-gateway
RUN npm run build --workspace drone-sandbox-gateway

# Stage 2: production dependencies only.
FROM node:24-alpine AS deps
WORKDIR /app
COPY package.json package-lock.json ./
COPY gateway/package.json ./gateway/package.json
RUN npm ci --omit=dev --workspace drone-sandbox-gateway

# Stage 3: minimal runtime, non-root.
FROM node:24-alpine
ENV NODE_ENV=production
WORKDIR /app/gateway
COPY --from=deps /app/node_modules /app/node_modules
COPY --from=build /app/gateway/dist ./dist
COPY gateway/package.json ./
USER node
EXPOSE 3001
CMD ["node", "dist/server.js"]
