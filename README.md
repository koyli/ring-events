# ring-events

A container that archives Ring camera events. It stays connected to Ring and, when a camera's push notification arrives, pulls that camera's new motion and doorbell (ding) events within seconds; every 15 minutes it also sweeps every camera in case a push went missing. It saves:

    data/<camera>/<YYYY-MM-DD>/<HHMMSS>-<kind>-<ding_id>.json   event metadata (times are UTC)
    data/<camera>/<YYYY-MM-DD>/<HHMMSS>-<kind>-<ding_id>.mp4    the clip (needs Ring Protect)

`video.status` in each JSON file is `stored`, `pending` (retried on later runs) or `unavailable`.

Built on [ring-client-api](https://github.com/dgreif/ring).

## Setup

1. Clone and say which host user should own the data:

       git clone https://github.com/koyli/ring-events && cd ring-events
       printf 'UID=%s\nGID=%s\n' "$(id -u)" "$(id -g)" > .env

   Optionally set `DATA_PATH` (where events go) and `CONFIG_PATH` (where the Ring token goes) in `.env`. Keep `CONFIG_PATH` outside `DATA_PATH` so anything that reads the archive can't see your Ring login.

2. Build and start:

       docker-compose up -d --build

3. Get a refresh token just for this container (prompts for your Ring email, password and 2FA code):

       docker-compose exec -u ring ring-events npx ring-auth-cli

4. Save the token it prints, without leaving it in shell history:

       read -rs T && printf %s "$T" > config/ring-token && chmod 600 config/ring-token; unset T

Then restart the container (`docker-compose restart`) so the listener picks it up. Ring rotates the token on each use and the container saves the new one, so don't share it with other Ring tools.

## Operating

- Logs: `docker logs -f ring-events` (also `data/fetch.log`)
- Sweep now: `docker-compose exec -u ring ring-events fetch.sh` (in listen mode this asks the running listener to sweep, so the token isn't used by two sessions at once)
- Update: `git pull && docker-compose up -d --build`

Settings (in `.env`): `MODE` (`listen`, the default, or `cron` for the old poll-only behaviour), `SWEEP_MINUTES` (full sweep interval in listen mode, default 15), `CRON_SCHEDULE` (cron mode only, default `*/5 * * * *`), `BACKFILL_DAYS` (events older than this are ignored; also how far back the first run goes, default 7), `RECHECK_HOURS` (how long to retry clips that aren't ready, default 24), `DATA_PATH` (archive folder, default `./data`), `CONFIG_PATH` (token folder, default `./config`), `EVENT_KINDS` (comma-separated Ring event kinds to keep, default `motion,ding`; others include `on_demand`, `on_demand_link`, `alarm`).
