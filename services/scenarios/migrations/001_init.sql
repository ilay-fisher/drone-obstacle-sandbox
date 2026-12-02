-- Scenarios (the scenarios service's own database). cells is the raw grid (one byte per cell,
-- row-major); BYTEA keeps it 1.33x smaller than base64 text and lets the CHECK enforce its size.
-- Run telemetry lives in the telemetry service's database and references scenarios by id only.
CREATE TABLE scenarios (
  id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name       text NOT NULL CHECK (char_length(name) BETWEEN 1 AND 80),
  width      smallint NOT NULL CHECK (width BETWEEN 8 AND 128),
  height     smallint NOT NULL CHECK (height BETWEEN 8 AND 128),
  cells      bytea NOT NULL,
  start_x    smallint NOT NULL,
  start_y    smallint NOT NULL,
  goal_x     smallint NOT NULL,
  goal_y     smallint NOT NULL,
  patrols    jsonb NOT NULL DEFAULT '[]',
  -- clock_timestamp() (not now()) so rows inserted in one transaction still order correctly.
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  CHECK (octet_length(cells) = width * height),
  CHECK (start_x < width AND start_y < height AND goal_x < width AND goal_y < height),
  CHECK (jsonb_typeof(patrols) = 'array' AND jsonb_array_length(patrols) <= 32)
);

CREATE INDEX scenarios_created_at_idx ON scenarios (created_at DESC);
