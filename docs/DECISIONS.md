# Decisions

## ADR-001: Split the backend into microservices by domain (2026-12-02)

**Status:** accepted

**Context.** The backend was one Fastify API (`server/`, about 760 lines) on one PostgreSQL
database, serving two domains: scenarios (CRUD) and run telemetry (runs and stats). The owner
asked to apply a microservices architecture, split by domain, run with Docker Compose only.

**Decision.**
- Three services in an npm workspace under `services/`: `gateway`, `scenarios`, `telemetry`,
  plus `services/shared` for errors, the error handler, the base app builder and config parsing.
- Database per service: one Postgres container, a separate database and role per service. The
  `runs.scenario_id` foreign key is dropped; integrity is kept by service calls (CONTRACTS.md 5.3).
- The gateway is the only published API port and owns edge concerns (helmet, CORS, rate limit,
  request ids, aggregated `/health` and `/docs`). The public API in CONTRACTS.md section 4 does
  not change, so the web app is untouched.
- Synchronous HTTP between services, no message broker: two domains do not justify one yet.

**Consequences.**
- Plus: each domain deploys, scales and migrates on its own; failures are isolated (the
  scenarios service can be down while run history still loads).
- Minus: one extra network hop per request; recording a run that names a scenario depends on
  the scenarios service being up (503 otherwise).
- Minus: deleting a scenario nulls its runs' `scenarioId` eventually, not atomically; a failed
  notification is logged and leaves a dangling id until the delete is retried.
- Local data in the old single-database `pgdata` volume is not migrated. Run
  `docker compose down -v` once after upgrading (development data only).
- The GitHub Pages demo is browser-only and unaffected.
