#!/usr/bin/env bash
# End-to-end smoke test of the running Compose stack, through the gateway only.
# Usage: infra/smoke.sh            (gateway on 127.0.0.1:3001)
#        API_PORT=3150 infra/smoke.sh
# Exits non-zero on the first failed check. Contracts: docs/CONTRACTS.md sections 4 and 5.
set -euo pipefail

BASE="http://127.0.0.1:${API_PORT:-3001}"
fail() { echo "FAIL: $*" >&2; exit 1; }

# status <expected> <label> <curl args...>: runs curl, prints "ok", leaves the body in $BODY.
BODY=""
status() {
  local want="$1" label="$2"; shift 2
  local out code
  out=$(curl -sS -w '\n%{http_code}' "$@") || fail "$label: curl error"
  code="${out##*$'\n'}"; BODY="${out%$'\n'*}"
  [ "$code" = "$want" ] || fail "$label: expected $want, got $code ($BODY)"
  echo "ok   $label ($code)"
}

# Reads a dotted field from $BODY (JSON) via node; prints null/undefined literally.
field() {
  node -e 'let x=JSON.parse(process.argv[1]);for(const k of process.argv[2].split("."))x=x?.[k];console.log(x===null?"null":x===undefined?"undefined":x)' "$BODY" "$1"
}

status 200 "GET /health" "$BASE/health"
for p in status db services.scenarios services.telemetry; do
  [ "$(field "$p")" = ok ] || fail "/health $p is not ok: $BODY"
done

CELLS=$(node -e 'process.stdout.write(Buffer.alloc(8*8).toString("base64"))')
SCENARIO=$(printf '{"name":"smoke","width":8,"height":8,"cells":"%s","start":{"x":0,"y":0},"goal":{"x":7,"y":7},"patrols":[]}' "$CELLS")
status 201 "POST /api/scenarios" -X POST -H 'content-type: application/json' -d "$SCENARIO" "$BASE/api/scenarios"
ID=$(field id)
[ -n "$ID" ] && [ "$ID" != undefined ] || fail "no scenario id in $BODY"

RUN='{"scenarioId":"%s","engineMode":"TS Fallback","planMode":"astar","status":"reached","replans":1,"avgReplanMs":0.5,"maxReplanMs":1,"nodesExpanded":10,"pathCost":9.5,"durationMs":1000}'
status 201 "POST /api/runs (existing scenario)" -X POST -H 'content-type: application/json' -d "$(printf "$RUN" "$ID")" "$BASE/api/runs"
RUN_ID=$(field id)

MISSING=$(node -e 'console.log(crypto.randomUUID())')
status 404 "POST /api/runs (unknown scenario)" -X POST -H 'content-type: application/json' -d "$(printf "$RUN" "$MISSING")" "$BASE/api/runs"

status 200 "GET /api/runs" "$BASE/api/runs?scenarioId=$ID"
[ "$(node -e 'console.log(JSON.parse(process.argv[1]).length)' "$BODY")" = 1 ] || fail "expected 1 run for the scenario: $BODY"
status 200 "GET /api/stats" "$BASE/api/stats"
[ "$(field totalRuns)" -ge 1 ] || fail "totalRuns < 1: $BODY"

status 404 "GET /internal/scenarios/<id> is not exposed" "$BASE/internal/scenarios/$ID"

status 204 "DELETE /api/scenarios/<id>" -X DELETE "$BASE/api/scenarios/$ID"

# The runs reference is cleared asynchronously (scenarios -> telemetry), so poll for a few seconds.
got=missing
for _ in $(seq 1 15); do
  BODY=$(curl -sS "$BASE/api/runs?limit=100")
  got=$(node -e 'const r=JSON.parse(process.argv[1]).find(x=>x.id===process.argv[2]);console.log(r?String(r.scenarioId):"missing")' "$BODY" "$RUN_ID")
  [ "$got" = null ] && break
  sleep 1
done
[ "$got" = null ] || fail "run $RUN_ID still has scenarioId=$got after the scenario was deleted"
echo "ok   run scenarioId is null after delete"

echo "SMOKE PASSED"
