#!/usr/bin/env bash
set -euo pipefail
log="$(mktemp)"
trap 'rm -f "$log"' EXIT
for attempt in 1 2 3; do
  if gradle -p native-v3 "$@" --no-daemon --stacktrace 2>&1 | tee "$log"; then
    exit 0
  fi
  if [[ "$attempt" == 3 ]] || ! grep -Eiq 'status code 429|HTTP[^[:cntrl:]]*429|429 Too Many Requests' "$log"; then
    exit 1
  fi
  echo "Dependency server rate limited the build; retrying attempt $((attempt+1))/3."
  sleep "$((attempt*30))"
done
exit 1
