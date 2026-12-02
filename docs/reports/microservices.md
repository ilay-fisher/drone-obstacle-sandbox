# Report: backend microservices split (2026-12-02)

Spec: `docs/CONTRACTS.md` section 5, ADR-001 in `docs/DECISIONS.md`.

## What changed
- `server/` (one Fastify API, one database) is replaced by an npm workspace in `services/`:
  `gateway` (port 3001, the only published API port), `scenarios` (4001), `telemetry` (4002), `shared`.
- Database per service: one Postgres container, databases `scenarios` and `telemetry`, each with
  its own role that cannot connect to the other database. The `runs.scenario_id` foreign key is gone.
- Cross-service rules over HTTP: a run naming a scenario is checked with the scenarios service
  (404 unknown, 503 when it is down, nothing stored); deleting a scenario notifies telemetry, which
  sets `scenarioId` to null on its runs (retried, logged on failure, delete still 204).
- The public API in section 4 is unchanged; the web app needed no code change.
- CI: `ci-services` runs every workspace's tests against Postgres (fails on skipped integration
  tests), builds the three images, and runs `infra/smoke.sh` against the Compose stack.

## PRs
| PR | Scope | Verification |
|---|---|---|
| #18, #20 | Contracts and ADR | docs |
| #19 | Gateway | fresh verifier, 9/9 criteria PASS at e48ad1b; 102 tests |
| #21 | shared, scenarios, telemetry, ci-services | fresh verifier, 8/8 PASS at 071be24; tests 21 + 55 + 58 + 102 with 0 skipped; CI green at e98c172 |
| #22 | Compose, roles, smoke test, README | fresh verifier, 7/7 PASS at 435b576; all 5 CI checks green |

## Manager end-to-end check (main at 8f8ec11)
- `API_PORT=3101 DB_PORT=55432 docker compose -p e2e up -d --build --wait`: db, scenarios, telemetry,
  gateway healthy; only 127.0.0.1:3101 and 127.0.0.1:55432 published. `infra/smoke.sh`: SMOKE PASSED.
- Web app (`npm run dev`, proxy to 3101) in the browser pane: HUD shows "API online"; saved a
  scenario, loaded it, flew it (C++ Wasm, Reached), the run was stored with its `scenarioId`;
  deleted the scenario in the UI and its runs then showed `scenarioId: null`. `/health` reported
  both services ok. No console errors.
- Screenshot: `docs/reports/microservices/e2e-web-through-gateway.jpg`.

## Known limits
- Deleting a scenario while telemetry is down leaves its runs pointing at the deleted id (logged);
  the delete can take about 2.5 s in that case.
- `infra/smoke.sh` does not exercise the outage path (503 and health "down"); verifiers checked it by hand.
- Existing local data in the old single-database volume is not migrated: run `docker compose down -v` once.
