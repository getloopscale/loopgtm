#!/bin/sh
# Checks a running browser service from outside: the acceptance checks of the bots' browser.
#   ops/browser/smoke.sh <container> <supervisor url> <cdp url>
# Example, with the service started by hand on local ports:
#   ops/browser/smoke.sh lgb-test http://127.0.0.1:18091 http://127.0.0.1:19223
# It turns Chrome on and off for two made up bot ids; their profiles are left in the volume.
set -eu
container=$1
api=$2
cdp=$3
bot_a=00000000-0000-4000-8000-0000000000aa
bot_b=00000000-0000-4000-8000-0000000000bb
failed=0

check() {
  if [ "$2" = "$3" ]; then echo "ok   $1"; else echo "FAIL $1: expected $3, got $2"; failed=1; fi
}

post() { curl -s -o /dev/null -w '%{http_code}' -X POST "$api/sessions" -d "{\"botId\":\"$1\",\"mode\":\"$2\"}"; }
chrome_with_cdp() {
  docker exec "$container" sh -c 'for p in $(pgrep -f user-data-dir=); do tr "\0" " " < /proc/$p/cmdline; echo; done' |
    grep -c -- '--remote-debugging-port' || true
}
vnc_view_only() { docker exec "$container" sh -c 'pgrep -af x11vnc' | grep -c -- '-viewonly' || true; }

curl -s -X DELETE "$api/sessions/current" >/dev/null

check "agent mode starts" "$(post $bot_a agent)" 200
check "agent mode answers DevTools" "$(curl -s -o /dev/null -w '%{http_code}' "$cdp/json/version")" 200
check "agent mode screen is view only" "$(vnc_view_only)" 1
check "a second bot waits its turn" "$(post $bot_b agent)" 409

check "login mode starts" "$(post $bot_a login)" 200
check "login mode has no debugging port" "$(chrome_with_cdp)" 0
check "login mode screen takes input" "$(vnc_view_only)" 0
check "login mode refuses DevTools" "$(curl -s -o /dev/null -w '%{http_code}' --max-time 3 "$cdp/json/version" || true)" 000

docker restart "$container" >/dev/null
until curl -sf "$api/health" >/dev/null; do sleep 0.3; done
check "after a restart Chrome starts again" "$(post $bot_a agent)" 200

check "turning off" "$(curl -s -o /dev/null -w '%{http_code}' -X DELETE "$api/sessions/current")" 200
check "off after turning off" "$(curl -s "$api/sessions/current")" '{"state":"off"}'
check "the container has no added capability" "$(docker inspect "$container" --format '{{len .HostConfig.CapAdd}}')" 0

exit $failed
