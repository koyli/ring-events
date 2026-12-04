#!/bin/sh
# One sweep. In listen mode, asks the running listener to sweep rather than
# starting a second Ring session, which would fight it over the rotating token.
if pid=$(pgrep -f 'node src/listen.mjs'); then
  kill -USR1 $pid && echo "asked the listener (pid $pid) to sweep; see docker logs"
  exit 0
fi

# Cron mode: flock stops overlapping runs when big clips take longer than the interval.
log=${DATA_DIR:-/data}/fetch.log

# Keep the log from growing forever.
[ -f "$log" ] && [ "$(stat -c %s "$log")" -gt 5000000 ] && mv "$log" "$log.1"

cd /app && exec flock -n /tmp/ring-events.lock node src/fetch-events.mjs >> "$log" 2>&1
