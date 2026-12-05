#!/bin/sh
# MODE=listen (default): one long-running process that reacts to Ring push
# notifications, with a full sweep every SWEEP_MINUTES.
# MODE=cron: the original behaviour, a sweep on CRON_SCHEDULE via crond.
set -e
user=ring
log=$DATA_DIR/fetch.log
chown "$user:$user" "$DATA_DIR"
chown "$user:$user" "$(dirname "$TOKEN_PATH")" && chmod 700 "$(dirname "$TOKEN_PATH")"
su "$user" -s /bin/sh -c "touch $log"

if [ "${MODE:-listen}" = listen ]; then
  echo "ring-events: listen mode, full sweep every ${SWEEP_MINUTES:-15} min, as $user"
  cd /app
  # Node is the main process, so if it exits Docker's restart policy starts it again.
  exec su "$user" -s /bin/sh -c "exec env PATH=$PATH DATA_DIR=$DATA_DIR TOKEN_PATH=$TOKEN_PATH LOG_FILE=$log SWEEP_MINUTES=${SWEEP_MINUTES:-15} BACKFILL_DAYS=${BACKFILL_DAYS:-7} RECHECK_HOURS=${RECHECK_HOURS:-24} EVENT_KINDS=${EVENT_KINDS:-motion,ding} node src/listen.mjs"
fi

# crond doesn't pass the container's environment to jobs, so put it on the line.
# Overwrite rather than append so a container restart doesn't duplicate the entry.
env="PATH=$PATH DATA_DIR=$DATA_DIR TOKEN_PATH=$TOKEN_PATH BACKFILL_DAYS=${BACKFILL_DAYS:-7} RECHECK_HOURS=${RECHECK_HOURS:-24} EVENT_KINDS=${EVENT_KINDS:-motion,ding}"
mkdir -p /etc/crontabs
echo "$CRON_SCHEDULE env $env /usr/local/bin/fetch.sh" > "/etc/crontabs/$user"
rm -f /etc/crontabs/root

echo "ring-events: schedule '$CRON_SCHEDULE' as $user"
crond -b -L /dev/null
exec tail -n 0 -F "$log"
