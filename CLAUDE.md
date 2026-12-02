# proj1: Autonomous Drone & Obstacle-Avoidance Sandbox

Stack: C++17 engine -> Wasm (`cpp/`), React + TS + Vite web (`web/`), backend microservices
(`services/`: gateway, scenarios, telemetry, shared; Fastify + zod + Postgres 16), Docker Compose.
Contracts: `docs/CONTRACTS.md` (single source of truth). Decisions: `docs/DECISIONS.md`.
Delivery board: `docs/WORKFLOW.html`; reports: `docs/reports/`.

## Commands
- Full stack: `docker compose up -d --build --wait` (gateway on 127.0.0.1:3001, Postgres 5432; override with `API_PORT`, `DB_PORT`); smoke test: `infra/smoke.sh`
- Web: `cd web && npm install && npm run dev` (:5173, proxies `/api` to `API_TARGET`, default http://localhost:3001)
- Web tests: `cd web && npm test`
- C++ tests: `g++ -std=c++17 -O2 cpp/planner.cpp cpp/test_planner.cpp -o /tmp/test_planner && /tmp/test_planner`
- Services: `cd services && npm ci && npm run typecheck && npm test` (integration tests also need `SCENARIOS_DATABASE_URL` and `TELEMETRY_DATABASE_URL`)

## CI
GitHub Actions: ci-cpp, ci-web, ci-services (typecheck + tests with Postgres, Docker build per service, Compose smoke), deploy-pages.

## Ports for parallel agents
Each builder/verifier uses its own ports: e.g. builder A DB 55433, builder B none (fake upstreams), verifier DB 55440 + API 3140.
