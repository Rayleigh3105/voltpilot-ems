#!/usr/bin/env bash
# =============================================================================
# verify-migration-deploy.sh - deploy-readiness check for the v1->v2 migration
# (MIG). Asserts, WITHOUT deploying anything or touching live infra:
#   1. docker-compose.prod.yml parses (resolved config), and carries the new
#      services (flowc-serve sidecar, simulation) + the optimization service.
#   2. The migration switch VOLTPILOT_V2_PLAN_SITES is a passthrough on the
#      optimization service in BOTH composes, defaulting to empty.
#   3. Every .forgejo/workflows/*.yaml still parses (the deploy pipeline).
#      Needs PyYAML; without it the script FAILS rather than silently skipping
#      (ALLOW_MISSING_PYYAML=1 downgrades that to a WARN the summary reports).
#   4. The project Keycloak image stays in lockstep: its BAKED build options
#      match the compose runtime (a mismatch makes the cluster's
#      `start --optimized` refuse to boot), its version pin matches the compose
#      image default, and both deploy workflows build it (deploy/keycloak/).
# Uses throwaway placeholder secrets - reads no real .env, connects to nothing.
#
# Run from the repo root:  bash tools/deploy/verify-migration-deploy.sh
# =============================================================================
set -euo pipefail

cd "$(dirname "$0")/../.."
fail=0
skipped=0
note() { printf '  %s\n' "$*"; }
pass() { printf 'PASS  %s\n' "$*"; }
bad()  { printf 'FAIL  %s\n' "$*"; fail=1; }

# Placeholder env so the prod compose's ${VAR:?} required secrets resolve.
ENV_FILE="$(mktemp)"
trap 'rm -f "$ENV_FILE"' EXIT
cat > "$ENV_FILE" <<'EOF'
ADMIN_DB_PASSWORD=x
APP_DB_PASSWORD=x
DOMAIN=example.com
EMQX_DASHBOARD_PASSWORD=x
MQTT_API_PASSWORD=x
MQTT_INGEST_PASSWORD=x
MQTT_OPTIMIZER_PASSWORD=x
EMQX_RELOAD_PASSWORD=x
EMQX_NODE_COOKIE=x
KEYCLOAK_ADMIN_PASSWORD=x
KEYCLOAK_DB_PASSWORD=x
POSTGRES_PASSWORD=x
VP_API_CLIENT_SECRET=x
VP_PORTAL_ADMIN_PASSWORD=x
VOLTPILOT_OCPP_PRIVACY_PEPPER=x
VOLTPILOT_V2_PLAN_SITES=
EOF

echo "== 1. prod compose parses + carries the new services =="
if docker compose -f docker-compose.prod.yml --env-file "$ENV_FILE" config -q 2>/dev/null; then
  pass "docker-compose.prod.yml config resolves"
  services="$(docker compose -f docker-compose.prod.yml --env-file "$ENV_FILE" config --services 2>/dev/null)"
  for svc in flowc simulation optimization api; do
    if grep -qx "$svc" <<<"$services"; then pass "service present: $svc"; else bad "service missing: $svc"; fi
  done
else
  bad "docker-compose.prod.yml did not resolve"
fi

echo "== 2. VOLTPILOT_V2_PLAN_SITES passthrough (defaults empty) =="
for compose in docker-compose.yml docker-compose.prod.yml; do
  # shellcheck disable=SC2016  # intentional: grep for the literal ${...:-} string
  if grep -q 'VOLTPILOT_V2_PLAN_SITES: ${VOLTPILOT_V2_PLAN_SITES:-}' "$compose"; then
    pass "$compose: optimizer has the migration switch (default empty)"
  else
    bad "$compose: VOLTPILOT_V2_PLAN_SITES passthrough missing"
  fi
done
if grep -q 'VOLTPILOT_V2_PLAN_SITES' .env.prod.example; then
  pass ".env.prod.example documents VOLTPILOT_V2_PLAN_SITES"
else
  bad ".env.prod.example missing the VOLTPILOT_V2_PLAN_SITES delta"
fi

echo "== 2b. Portal v3 M5 go-live: flow activation resolves ON in prod =="
# The v3 release turns customer flow activation ON in production. Assert the
# resolved prod compose really carries it (a typo here would silently ship an
# api that refuses every activation with `activation_disabled`), that the
# rollback lever is documented, and that the flow-status listener is wired.
if resolved="$(docker compose -f docker-compose.prod.yml --env-file "$ENV_FILE" config 2>/dev/null)"; then
  if grep -qE 'VOLTPILOT_FLOWS_ACTIVATION_ENABLED: *"?true"?' <<<"$resolved"; then
    pass "prod compose resolves VOLTPILOT_FLOWS_ACTIVATION_ENABLED=true"
  else
    bad "prod compose does NOT resolve flow activation to true"
  fi
  if grep -qE 'VOLTPILOT_FLOWS_MQTT_LISTENER_ENABLED: *"?true"?' <<<"$resolved"; then
    pass "prod compose wires the flow-status listener"
  else
    bad "prod compose is missing VOLTPILOT_FLOWS_MQTT_LISTENER_ENABLED"
  fi
else
  bad "docker-compose.prod.yml did not resolve (flow-activation check)"
fi
if grep -q 'VOLTPILOT_FLOWS_ACTIVATION_ENABLED' .env.prod.example \
   && grep -q 'flows/{flowId}/deactivate' .env.prod.example; then
  pass ".env.prod.example documents the flag AND the per-flow stop lever"
else
  bad ".env.prod.example must document the activation flag + the deactivate lever"
fi

echo "== 3. deploy workflow YAML parses =="
PYYAML=""
for py in services/optimization/.venv/bin/python services/forecast/.venv/bin/python python3; do
  # command -v, not [ -x ]: the bare `python3` fallback is a PATH lookup, and
  # `[ -x python3 ]` only ever tested a ./python3 in the cwd - so on a machine
  # without one of the service venvs this loop could never succeed.
  if command -v "$py" >/dev/null 2>&1 && "$py" -c "import yaml" 2>/dev/null; then PYYAML="$py"; break; fi
done
if [ -z "$PYYAML" ]; then
  # A silently skipped check that still printed "ALL DEPLOY CHECKS PASSED" made
  # the gate lie on any VM without PyYAML (pre-deploy migration report). Fail
  # loud by default; ALLOW_MISSING_PYYAML=1 downgrades it to a WARN that the
  # final summary still reports - never a clean pass.
  if [ "${ALLOW_MISSING_PYYAML:-0}" = "1" ]; then
    printf 'WARN  workflow YAML parse SKIPPED (no PyYAML on this machine)\n'
    note "install it (pip install pyyaml) and re-run to actually check .forgejo/workflows/*.yaml"
    skipped=1
  else
    bad "workflow YAML parse CANNOT RUN: no PyYAML (pip install pyyaml, or re-run with ALLOW_MISSING_PYYAML=1)"
  fi
else
  if "$PYYAML" - <<'PY'
import glob, sys, yaml
bad = False
for f in sorted(glob.glob(".forgejo/workflows/*.yaml")):
    try:
        yaml.safe_load(open(f)); print(f"  ok  {f}")
    except Exception as e:
        print(f"  FAIL {f}: {e}"); bad = True
sys.exit(1 if bad else 0)
PY
  then pass "all .forgejo/workflows/*.yaml parse"; else bad "a workflow YAML did not parse"; fi
fi

echo "== 4. Keycloak image: build-option + version lockstep, and CI builds it =="
# The k8s Deployment runs `start --optimized`, which REFUSES to boot when a
# Keycloak BUILD option differs from what the image baked. Three drifts would
# each surface only at cluster boot (or worse, as two Keycloak versions against
# one database), so they are checked here instead:
#   a) every ENV in deploy/keycloak/Dockerfile's builder stage matches the
#      runtime value the compose keycloak service supplies,
#   b) ARG KEYCLOAK_VERSION == the version every compose file pins (prod, dev, demo),
#   c) both deploy workflows carry the `keycloak` build-matrix entry.
# The GitOps repo's keycloak.env is the cluster's runtime half; it lives in
# another repository and is therefore verified there, not here.
if [ -z "$PYYAML" ]; then
  note "keycloak lockstep check needs PyYAML too - covered by the section above"
else
  if "$PYYAML" - <<'PY'
import re, sys, yaml

dockerfile = open("deploy/keycloak/Dockerfile").read()
compose = yaml.safe_load(open("docker-compose.prod.yml"))["services"]["keycloak"]
ok = True

# (a) baked build options == compose runtime values
env_block = re.search(r"^ENV (.*?)(?=\n(?:[A-Z]|#|$))", dockerfile, re.S | re.M)
if not env_block:
    print("  FAIL deploy/keycloak/Dockerfile has no ENV build-option block"); sys.exit(1)
baked = dict(p.split("=", 1) for p in env_block.group(1).replace("\\\n", " ").split())
if not baked:
    print("  FAIL no build options parsed from the Dockerfile ENV"); sys.exit(1)
runtime = {str(k): str(v) for k, v in (compose.get("environment") or {}).items()}
for key, value in sorted(baked.items()):
    if key not in runtime:
        print(f"  ok   {key}={value} baked (compose leaves it to the image)")
    elif runtime[key] == value:
        print(f"  ok   {key}={value} baked == compose runtime")
    else:
        print(f"  FAIL {key}: image bakes {value!r} but compose runs {runtime[key]!r}"); ok = False

# (b) version pin lockstep
arg = re.search(r"^ARG KEYCLOAK_VERSION=(\S+)", dockerfile, re.M)
img = re.search(r"quay\.io/keycloak/keycloak:([^}\s]+)", str(compose.get("image", "")))
if not arg or not img:
    print("  FAIL could not read the Keycloak version from Dockerfile and/or compose"); ok = False
elif arg.group(1) != img.group(1):
    print(f"  FAIL version drift: Dockerfile {arg.group(1)} vs compose {img.group(1)}"); ok = False
else:
    print(f"  ok   version {arg.group(1)} pinned identically in Dockerfile and compose")
for other in ("docker-compose.yml", "infra/local/demo/docker-compose.demo.yml"):
    pins = re.findall(r"quay\.io/keycloak/keycloak:([^}\s]+)", open(other).read())
    if arg and pins and set(pins) == {arg.group(1)}:
        print(f"  ok   {other} pins {arg.group(1)}")
    else:
        print(f"  FAIL {other} pins {pins}, not the Dockerfile version"); ok = False

# (c) CI builds the image in both pipelines
for wf in (".forgejo/workflows/deploy.yaml", ".forgejo/workflows/deploy-fast.yaml"):
    entries = yaml.safe_load(open(wf))["jobs"]["build"]["strategy"]["matrix"]["include"]
    entry = next((e for e in entries if e.get("component") == "keycloak"), None)
    if entry is None:
        print(f"  FAIL {wf}: no `keycloak` build-matrix entry"); ok = False
    elif entry.get("dockerfile") != "./deploy/keycloak/Dockerfile" or entry.get("context") != ".":
        print(f"  FAIL {wf}: keycloak entry must build ./deploy/keycloak/Dockerfile from the repo root"); ok = False
    else:
        print(f"  ok   {wf}: builds keycloak from the repo-root context")
sys.exit(0 if ok else 1)
PY
  then pass "keycloak image: build options, version pin and CI matrix are in lockstep"
  else bad "keycloak image lockstep broken (see above) - fix before the k8s cutover"; fi
fi

echo "== 5. Datenebene (DATA_PLANE): aus = nichts veroeffentlicht, an = die Cluster-Ports =="
# The k8s cutover needs timescaledb/keycloak-db/emqx/redpanda reachable from the
# three k3s nodes, but a stack WITHOUT DATA_PLANE must stay byte-identical to
# the pre-feature one. Both halves are pinned here because a regression in
# either direction is invisible until it is either a broken cluster or an
# unfirewalled database on the LAN.
for f in infra/prod/dataplane/disabled.yml infra/prod/dataplane/enabled.yml; do
  if [ -f "$f" ]; then pass "overlay present: $f"; else bad "overlay MISSING: $f (include would abort every deploy)"; fi
done
# Der frueher hier gepruefte scp-Schritt ("beide Overlays muessen zur VM
# mitreisen") ist mit dem Cutover (03.08.2026) weggefallen: die Workflows
# deployen die VM nicht mehr, sie bauen Images und bumpen das gitops-Repo.
# Wer die VM von Hand faehrt, arbeitet im Checkout - der include zeigt dort
# ohnehin auf die committeten Dateien oben.

DP_OFF="$(docker compose -f docker-compose.prod.yml --env-file "$ENV_FILE" config 2>/dev/null || true)"
if [ -n "$DP_OFF" ]; then
  # OFF: exactly the two historical entry points (frontend APP_PORT, emqx 8883)
  # plus the two emqx loopback binds = 4 published ports, and no LAN bind.
  off_ports="$(grep -c 'published:' <<<"$DP_OFF" || true)"
  if [ "$off_ports" -eq 4 ]; then pass "DATA_PLANE unset: still exactly 4 published ports"
  else bad "DATA_PLANE unset: expected 4 published ports, got $off_ports (a data-plane port leaked into the default)"; fi
  if grep -q 'EXTERNAL://' <<<"$DP_OFF"; then
    bad "DATA_PLANE unset: redpanda already carries an EXTERNAL listener"
  else pass "DATA_PLANE unset: redpanda keeps only the INTERNAL listener"; fi
fi

DP_ENV="$(mktemp)"; trap 'rm -f "$ENV_FILE" "$DP_ENV"' EXIT
{ cat "$ENV_FILE"; echo "DATA_PLANE=enabled"; echo "DATA_PLANE_HOST=10.9.8.7"; } > "$DP_ENV"
if DP_ON="$(docker compose -f docker-compose.prod.yml --env-file "$DP_ENV" config 2>/dev/null)"; then
  pass "DATA_PLANE=enabled resolves"
  # The five ports the gitops ExternalName services expect (see that repo's
  # apps/voltpilot/base/external/README.md). keycloak-db is 5433 on purpose:
  # a second Postgres INSTANCE cannot share 5432 on the same host IP.
  for spec in '5432:timescaledb' '5433:keycloak-db' '1883:emqx-backbone' '18084:emqx-mgmt-https' '29092:redpanda'; do
    port="${spec%%:*}"; what="${spec##*:}"
    if grep -qE "published: \"$port\"" <<<"$DP_ON"; then pass "publishes $port ($what)"
    else bad "data plane does not publish $port ($what) - gitops ExternalName contract broken"; fi
  done
  # SECURITY: the EMQX management HTTP port (18083) must never leave the VM's
  # loopback; only its TLS twin 18084 is offered on the LAN address.
  lan18083="$(awk '/host_ip:/{h=$2} /published: "18083"/{ if (h != "127.0.0.1") print h }' <<<"$DP_ON")"
  if [ -z "$lan18083" ]; then pass "EMQX 18083 (plain HTTP) stays on 127.0.0.1 with the data plane on"
  else bad "EMQX 18083 (plain HTTP) is published on $lan18083"; fi
  # SECURITY: every data-plane port must bind the LAN address, never 0.0.0.0.
  # The one legitimate 0.0.0.0 is the pre-existing frontend APP_PORT.
  bindall="$(grep -c 'host_ip: 0.0.0.0' <<<"$DP_ON" || true)"
  if [ "$bindall" -le 1 ]; then pass "no data-plane port binds 0.0.0.0 (only the pre-existing frontend port)"
  else bad "$bindall ports bind 0.0.0.0 - a data-plane port is exposed on every interface"; fi
  if grep -q 'EXTERNAL://10.9.8.7:29092' <<<"$DP_ON"; then
    pass "redpanda advertises the external listener at the data-plane host"
  else bad "redpanda EXTERNAL listener not advertised at DATA_PLANE_HOST (cluster clients would reconnect to a wrong address)"; fi
else
  bad "DATA_PLANE=enabled did NOT resolve"
fi
# Enabling the overlay without an address must abort loudly, never bind 0.0.0.0.
{ cat "$ENV_FILE"; echo "DATA_PLANE=enabled"; } > "$DP_ENV"
if docker compose -f docker-compose.prod.yml --env-file "$DP_ENV" config -q >/dev/null 2>&1; then
  bad "DATA_PLANE=enabled without DATA_PLANE_HOST resolved - it must abort instead of binding 0.0.0.0"
else
  pass "DATA_PLANE=enabled without DATA_PLANE_HOST aborts loudly"
fi
if grep -q 'DATA_PLANE_HOST' .env.prod.example && grep -q 'DATA_PLANE=' .env.prod.example; then
  pass ".env.prod.example documents the data-plane switch"
else
  bad ".env.prod.example missing the DATA_PLANE delta"
fi

echo "== 6. DB-Backup (DB_BACKUP): aus = byte-identisch, an = WAL-Archiv + Mount =="
# Same discipline as the data plane: a stack WITHOUT DB_BACKUP must resolve
# byte-identically to the pre-feature one; WITH it the timescaledb service
# must carry archive_mode + the backup mount, and a missing DB_BACKUP_DIR must
# abort loudly. Full operator doc: docs/backup-restore.md; the restore cycle
# itself is proven by tools/backup/test-backup-restore.sh.
for f in infra/prod/backup/disabled.yml infra/prod/backup/enabled.yml infra/prod/backup/archive-wal.sh; do
  if [ -f "$f" ]; then pass "backup overlay present: $f"; else bad "backup overlay MISSING: $f (include would abort every deploy)"; fi
done
if [ -n "${DP_OFF:-}" ]; then
  ts_off="$(sed -n '/^  timescaledb:/,/^  [a-z]/p' <<<"$DP_OFF")"
  if grep -q 'archive_mode' <<<"$ts_off" || grep -q 'target: /backup' <<<"$ts_off"; then
    bad "DB_BACKUP unset: timescaledb already carries archive settings/backup mount (default not byte-identical)"
  else
    pass "DB_BACKUP unset: timescaledb has no archive settings and no /backup mount"
  fi
fi
BK_ENV="$(mktemp)"; trap 'rm -f "$ENV_FILE" "$DP_ENV" "$BK_ENV"' EXIT
{ cat "$ENV_FILE"; echo "DB_BACKUP=enabled"; echo "DB_BACKUP_DIR=/srv/backup/voltpilot-db"; } > "$BK_ENV"
if BK_ON="$(docker compose -f docker-compose.prod.yml --env-file "$BK_ENV" config 2>/dev/null)"; then
  pass "DB_BACKUP=enabled resolves"
  ts_on="$(sed -n '/^  timescaledb:/,/^  [a-z]/p' <<<"$BK_ON")"
  if grep -q 'archive_mode=on' <<<"$ts_on" && grep -q 'vp-archive-wal.sh %p %f' <<<"$ts_on"; then
    pass "timescaledb command carries archive_mode=on + archive-wal.sh"
  else
    bad "timescaledb command missing archive_mode/archive_command with DB_BACKUP=enabled"
  fi
  if grep -q 'source: /srv/backup/voltpilot-db' <<<"$ts_on" && grep -q 'target: /backup' <<<"$ts_on"; then
    pass "DB_BACKUP_DIR is mounted at /backup"
  else
    bad "backup dir mount missing with DB_BACKUP=enabled"
  fi
  if grep -q 'target: /usr/local/bin/vp-archive-wal.sh' <<<"$ts_on"; then
    pass "archive-wal.sh is mounted read-only into the container"
  else
    bad "archive-wal.sh mount missing with DB_BACKUP=enabled"
  fi
  if grep -q 'target: /var/lib/postgresql/data' <<<"$ts_on" && grep -q 'target: /docker-entrypoint-initdb.d' <<<"$ts_on"; then
    pass "existing data volume + initdb mounts survive the overlay merge"
  else
    bad "overlay merge LOST an existing timescaledb mount"
  fi
else
  bad "DB_BACKUP=enabled did NOT resolve"
fi
{ cat "$ENV_FILE"; echo "DB_BACKUP=enabled"; } > "$BK_ENV"
if docker compose -f docker-compose.prod.yml --env-file "$BK_ENV" config -q >/dev/null 2>&1; then
  bad "DB_BACKUP=enabled without DB_BACKUP_DIR resolved - it must abort instead of mounting nothing"
else
  pass "DB_BACKUP=enabled without DB_BACKUP_DIR aborts loudly"
fi
if grep -q 'DB_BACKUP=' .env.prod.example && grep -q 'DB_BACKUP_DIR=' .env.prod.example; then
  pass ".env.prod.example documents the backup switch"
else
  bad ".env.prod.example missing the DB_BACKUP delta"
fi

echo "== 7. DB-Einstellung: Werte im entrypoint, command bleibt dem Backup-Overlay =="
# Die Werte stehen im entrypoint, weil das Backup-Overlay `command` besitzt
# (docs/db-einstellungen.md). Ein `command` in der Hauptdatei wuerde die
# WAL-Archivierung still abschalten; der Overlay tuning.override.yml fuer die
# Datenmaschine muss dasselbe sagen wie der Block in der Hauptdatei.
TUNE_PY='import sys,json;d=json.load(sys.stdin)["services"]["timescaledb"];print(json.dumps({k:d.get(k) for k in ("entrypoint","shm_size","logging")},sort_keys=True))'
if TUNE_ON="$(docker compose -f docker-compose.prod.yml --env-file "$ENV_FILE" config --format json timescaledb 2>/dev/null | python3 -c "$TUNE_PY" 2>/dev/null)" && [ -n "$TUNE_ON" ]; then
  for v in shared_buffers=4GB effective_cache_size=12GB max_wal_size=2GB temp_file_limit=5GB random_page_cost=1.1 max_worker_processes=40 log_lock_waits=on log_min_duration_statement=1s log_temp_files=100MB pg_stat_statements; do
    if grep -q -- "$v" <<<"$TUNE_ON"; then pass "timescaledb entrypoint traegt $v"; else bad "timescaledb entrypoint ohne $v"; fi
  done
  if grep -q '"shm_size": *"\?[0-9]\{9,\}' <<<"$TUNE_ON"; then pass "timescaledb shm_size gesetzt"; else bad "timescaledb shm_size fehlt"; fi
else
  bad "timescaledb tuning did not resolve (docker compose config --format json)"
fi
if [ "$(docker compose -f docker-compose.prod.yml --env-file "$ENV_FILE" config --format json timescaledb 2>/dev/null | python3 -c 'import sys,json;print(json.load(sys.stdin)["services"]["timescaledb"].get("command"))' 2>/dev/null)" = "None" ]; then
  pass "docker-compose.prod.yml setzt fuer timescaledb kein command (gehoert dem Backup-Overlay)"
else
  bad "docker-compose.prod.yml setzt command fuer timescaledb: ersetzt archive_mode/archive_command des Backup-Overlays"
fi
{ cat "$ENV_FILE"; echo "DB_BACKUP=enabled"; echo "DB_BACKUP_DIR=/srv/backup/voltpilot-db"; } > "$BK_ENV"
if docker compose -f docker-compose.prod.yml --env-file "$BK_ENV" config timescaledb 2>/dev/null | grep -q 'archive_mode=on' \
   && docker compose -f docker-compose.prod.yml --env-file "$BK_ENV" config timescaledb 2>/dev/null | grep -q 'shared_buffers=4GB'; then
  pass "DB_BACKUP=enabled: archive_mode=on und die Einstellungen stehen zusammen"
else
  bad "DB_BACKUP=enabled: archive_mode oder Einstellungen fehlen"
fi
# Overlay fuer die Datenmaschine: gleicher Inhalt wie der Block der Hauptdatei.
if TUNE_OV="$(docker compose -f docker-compose.prod.yml -f infra/prod/timescale/tuning.override.yml --env-file "$ENV_FILE" config --format json timescaledb 2>/dev/null | python3 -c "$TUNE_PY" 2>/dev/null)" && [ "$TUNE_OV" = "${TUNE_ON:-x}" ]; then
  pass "tuning.override.yml ist gleich dem Block in docker-compose.prod.yml"
else
  bad "tuning.override.yml weicht vom Block in docker-compose.prod.yml ab (beide gemeinsam aendern)"
fi

echo "== 8. Broker-Anmeldung: Overlay der Datenebene = Hauptdatei =="
# Die Datenebene faehrt eine oertlich geaenderte Compose-Datei und bekommt die
# Anmeldung am Broker als Overlay (docs/broker-anmeldung.md). Der Vergleich
# nimmt der Hauptdatei alles, was das Overlay bringen muss, legt es darueber und
# verlangt wieder genau die Hauptdatei: so faellt ein anderer Wert ebenso auf
# wie eine Einstellung, die nur in der Hauptdatei dazukam.
{ cat "$ENV_FILE"; echo "DATA_PLANE=enabled"; echo "DATA_PLANE_HOST=10.9.8.7"; } > "$DP_ENV"
BROKER_OHNE="$(mktemp)"
BROKER_PY='
import json, re, sys
ohne = sys.argv[1] == "ohne"
d = json.load(sys.stdin)["services"]
s = {n: d[n] for n in ("emqx", "emqx-accounts") if n in d}
if ohne:
    del s["emqx-accounts"]
    e = s["emqx"]["environment"]
    for k in [k for k in e if re.search("AUTHENTICATION|ENABLE_AUTHN|LISTENERS__HTTPS", k)]:
        del e[k]
    s["emqx"]["ports"] = [{"target": 18083, "published": "18083", "host_ip": "10.9.8.7"}]
else:
    s["emqx"]["ports"].sort(key=lambda p: (p.get("host_ip", ""), p["target"]))
print(json.dumps({"services": s, "volumes": {"emqx-data": {}}} if ohne else s, sort_keys=True))'
broker() { docker compose --project-directory . "$@" --env-file "$DP_ENV" config --format json 2>/dev/null; }
BROKER_HAUPT="$(broker -f docker-compose.prod.yml | python3 -c "$BROKER_PY" ganz 2>/dev/null)"
broker -f docker-compose.prod.yml | python3 -c "$BROKER_PY" ohne > "$BROKER_OHNE" 2>/dev/null
BROKER_OV="$(broker -f "$BROKER_OHNE" -f infra/prod/mqtt/anmeldung.override.yml | python3 -c "$BROKER_PY" ganz 2>/dev/null)"
rm -f "$BROKER_OHNE"
if [ -n "$BROKER_HAUPT" ] && [ "$BROKER_HAUPT" = "$BROKER_OV" ]; then
  pass "anmeldung.override.yml ergibt dieselben Dienste emqx und emqx-accounts wie docker-compose.prod.yml"
else
  bad "anmeldung.override.yml weicht von docker-compose.prod.yml ab (beide gemeinsam aendern)"
  diff <(python3 -m json.tool <<<"${BROKER_HAUPT:-null}") <(python3 -m json.tool <<<"${BROKER_OV:-null}") | head -20
fi

echo
if [ "$fail" -ne 0 ]; then
  echo "DEPLOY CHECKS FAILED"
  exit 1
elif [ "$skipped" -ne 0 ]; then
  echo "DEPLOY CHECKS PASSED WITH SKIPS - the workflow YAML parse did NOT run (no PyYAML)"
else
  echo "ALL DEPLOY CHECKS PASSED"
fi
