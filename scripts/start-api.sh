#!/bin/sh
# Start command for the hosted API (Railway): migrate (and seed the demo orgs), then serve the API.
set -e
python scripts/migrate.py
# Client addresses come from the forwarding headers of the hosting proxy only. FORWARDED_ALLOW_IPS names the proxy
# addresses to trust (comma separated). It defaults to '*' because the platform's proxy address is not fixed, which also
# means a client can forge its address: the per-account sign-in limits do not depend on it. Set it to the proxy's
# address or range to close that.
exec uvicorn yazzy.api.main:app --host 0.0.0.0 --port "${PORT:-10000}" \
  --proxy-headers --forwarded-allow-ips="${FORWARDED_ALLOW_IPS:-*}"
