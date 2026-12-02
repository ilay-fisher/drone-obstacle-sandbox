-- Local development bootstrap for the per-service databases (docker-compose.yml mounts this into
-- /docker-entrypoint-initdb.d; it runs once, when the data volume is first created).
-- Each service owns one database and one role; a role can reach only its own database.
-- The passwords below are development values for the local Compose network only. Never reuse them.
-- Tables are created by each service's own migrations on start (docs/CONTRACTS.md section 5.3).

CREATE ROLE scenarios LOGIN PASSWORD 'scenarios';
CREATE ROLE telemetry LOGIN PASSWORD 'telemetry';

CREATE DATABASE scenarios OWNER scenarios;
CREATE DATABASE telemetry OWNER telemetry;

-- New databases allow CONNECT to PUBLIC by default; remove that so each role reaches only its own.
REVOKE CONNECT ON DATABASE scenarios FROM PUBLIC;
REVOKE CONNECT ON DATABASE telemetry FROM PUBLIC;
GRANT CONNECT ON DATABASE scenarios TO scenarios;
GRANT CONNECT ON DATABASE telemetry TO telemetry;
