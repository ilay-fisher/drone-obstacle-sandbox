-- Run telemetry (the telemetry service's own database).
-- scenario_id is a plain uuid with no foreign key: scenarios live in another service's database.
-- Existence is checked by calling the scenarios service when a run is recorded, and the
-- scenarios service calls POST /internal/scenario-deleted/:id to null the reference on delete.
CREATE TABLE runs (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  scenario_id     uuid NULL,
  engine_mode     text NOT NULL CHECK (engine_mode IN ('C++ Wasm', 'TS Fallback')),
  plan_mode       text NOT NULL CHECK (plan_mode IN ('astar', 'dstar')),
  status          text NOT NULL CHECK (status IN ('reached', 'blocked', 'aborted')),
  replans         integer NOT NULL CHECK (replans >= 0),
  avg_replan_ms   double precision NOT NULL CHECK (avg_replan_ms >= 0),
  max_replan_ms   double precision NOT NULL CHECK (max_replan_ms >= 0),
  nodes_expanded  integer NOT NULL CHECK (nodes_expanded >= 0),
  path_cost       double precision NOT NULL CHECK (path_cost >= -1),
  duration_ms     double precision NOT NULL CHECK (duration_ms >= 0),
  created_at      timestamptz NOT NULL DEFAULT clock_timestamp()
);

CREATE INDEX runs_scenario_created_idx ON runs (scenario_id, created_at DESC);
CREATE INDEX runs_created_idx ON runs (created_at DESC);
