#!/bin/sh
# Checks the bots' screen route in the Caddyfile (/computer/*) against stand-ins for the app and the
# browser service, on a throwaway Docker network:
#   ops/deploy/computer-route-smoke.sh
# The stand-in browser serves a folder shaped like noVNC's, with a directory listing; the stand-in
# app allows or refuses the viewer, the answer the real one gives the owner or anyone else.
set -eu
here=$(cd "$(dirname "$0")" && pwd)
caddyfile=${CADDYFILE:-$here/Caddyfile}
run=lgcr$$
failed=0
web=$(mktemp -d)
mkdir -p "$web/core"
echo viewer > "$web/vnc.html"
echo module > "$web/core/rfb.js"

cleanup() {
  docker rm -f "$run-caddy" "$run-app" "$run-browser" >/dev/null 2>&1 || true
  docker network rm "$run" >/dev/null 2>&1 || true
  rm -rf "$web"
}
trap cleanup EXIT

# The stand-in app answers the viewer check with the status in $1.
start_app() {
  docker rm -f "$run-app" >/dev/null 2>&1 || true
  docker run -d --name "$run-app" --network "$run" --network-alias app python:3-alpine \
    python -c "
import http.server
class H(http.server.BaseHTTPRequestHandler):
    def do_GET(self):
        self.send_response($1); self.end_headers()
http.server.HTTPServer(('', 3000), H).serve_forever()" >/dev/null
}

check() {
  name=$1
  expected=$2
  actual=$3
  if [ "$actual" = "$expected" ]; then
    echo "ok   $name"
  else
    echo "FAIL $name: expected $expected, got $actual"
    failed=1
  fi
}

status() {
  docker exec "$run-caddy" curl -s -o /dev/null -w '%{http_code}' "http://localhost:8080$1"
}

location() {
  docker exec "$run-caddy" curl -s -o /dev/null -w '%{redirect_url}' "http://localhost:8080$1" |
    sed 's|^http://localhost:8080||'
}

docker network create "$run" >/dev/null
docker run -d --name "$run-browser" --network "$run" --network-alias browser \
  -v "$web:/web:ro" python:3-alpine python -m http.server 6080 --directory /web >/dev/null
start_app 200
docker run -d --name "$run-caddy" --network "$run" -e LOOPGTM_DOMAIN=:8080 \
  -v "$caddyfile:/etc/caddy/Caddyfile:ro" caddy:2.10-alpine >/dev/null
sleep 3

echo "-- the owner, allowed"
check "the root goes to the viewer page" 302 "$(status /computer/)"
case "$(location /computer/)" in
  /computer/vnc.html\?*path=computer%2Fwebsockify*) echo "ok   the redirect names the screen's socket" ;;
  *) echo "FAIL the redirect went to $(location /computer/)"; failed=1 ;;
esac
check "a folder of noVNC is not listed" 404 "$(status /computer/core/)"
check "the viewer page is served" 200 "$(status /computer/vnc.html)"
check "a file of noVNC is served" 200 "$(status /computer/core/rfb.js)"

echo "-- anyone else, refused"
start_app 403
sleep 2
check "the root is refused before any redirect" 403 "$(status /computer/)"
check "a folder is refused" 403 "$(status /computer/core/)"
check "the viewer page is refused" 403 "$(status /computer/vnc.html)"

exit $failed
