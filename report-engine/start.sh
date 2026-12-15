#!/bin/bash
set -euo pipefail
umask 077
cd "$(dirname "$0")"

pids=()
cleanup() {
    if (( ${#pids[@]} )); then
        kill "${pids[@]}" 2>/dev/null || true
        wait "${pids[@]}" 2>/dev/null || true
    fi
}
trap cleanup EXIT
trap 'exit 0' TERM INT

# CloudBase checks the listening port before it routes requests to the service.
nginx -p /tmp/ -c /app/nginx.conf -g 'daemon off;' &
pids+=("$!")

superset db upgrade
superset init
python - <<'PY'
from secrets import token_urlsafe
from superset.app import create_app

app = create_app()
with app.app_context():
    security = app.appbuilder.sm
    if not security.find_user(username='codex_superset'):
        security.add_user('codex_superset', 'Bookln', 'CI', 'bookln-bi@localhost.invalid',
                          security.find_role('Admin'), token_urlsafe(48))
    if not security.find_role('Yunti Local Chart Editor'):
        security.add_role('Yunti Local Chart Editor')
PY
python operations/provision.py
if [[ -f workspace-report/charts.json ]]; then
    python seed_workspace_report.py
fi
OPERATIONS_TEAM=bawan python operations/provision.py
gunicorn --bind 127.0.0.1:8896 --workers 1 --threads 4 --timeout 60 \
    'superset.app:create_app()' &
pids+=("$!")
FASTMCP_SHOW_SERVER_BANNER=false superset mcp run --host 127.0.0.1 --port 5008 &
pids+=("$!")
wait -n "${pids[@]}"
