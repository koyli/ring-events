// Long-running mode: stays connected to Ring and fetches a camera's new events
// within seconds of its push notification, with a slower full sweep of every
// camera as a safety net for any push that goes missing.

import { appendFileSync, existsSync, renameSync, statSync } from 'fs'
import { createRequire } from 'module'
import * as path from 'path'
import { useLogger } from 'ring-client-api/util'
import { openRing, syncCamera, log } from './fetch-events.mjs'

// ring-client-api otherwise only logs with DEBUG=ring, which hides push
// registration and connection failures.
const text = (m) => (m instanceof Error ? m.message : typeof m === 'string' ? m : JSON.stringify(m))
useLogger({
  logInfo: (...m) => log('ring:', ...m.map(text)),
  logError: (m) => log('ring error:', text(m)),
})

// Minutes between full sweeps of every camera.
const SWEEP_MINUTES = Number(process.env.SWEEP_MINUTES ?? 15)
// Seconds after a push at which that camera is synced again, so the clip is
// picked up once Ring has finished processing it.
const FOLLOW_UPS = [5, 60, 180, 600]
const LOG_FILE = process.env.LOG_FILE
const LOG_MAX_BYTES = 5_000_000

// Mirror output to the archive's log file (as cron mode did), keeping it bounded.
if (LOG_FILE) {
  for (const name of ['log', 'error']) {
    const write = console[name].bind(console)
    console[name] = (...args) => {
      write(...args)
      try {
        if (existsSync(LOG_FILE) && statSync(LOG_FILE).size > LOG_MAX_BYTES) renameSync(LOG_FILE, LOG_FILE + '.1')
        appendFileSync(LOG_FILE, args.map((a) => (a instanceof Error ? a.stack : String(a))).join(' ') + '\n')
      } catch {}
    }
  }
}

// The push library reports messages it can't decrypt (old ones queued for an
// earlier registration) on every connect; count them instead of logging each.
let undecryptable = 0
for (const name of ['warn', 'error']) {
  const write = console[name]
  console[name] = (...args) => {
    const text = String(args[0]?.code ?? args[0] ?? '')
    if (text.includes('ERR_CRYPTO') || text.includes('could not be decrypted')) {
      undecryptable++
      return
    }
    write(...args)
  }
}

// Ring's pushes now carry a two-part key header, `dh=<key>; p256ecdsa=<key>`, but
// @eneris/push-receiver 4.3 takes everything after `dh=` as the key, so it can't
// decrypt any of them. Keep only the `dh` and `salt` parts before it decrypts.
{
  const require = createRequire(import.meta.url)
  const dir = path.dirname(require.resolve('@eneris/push-receiver'))
  const decrypt = require(path.join(dir, 'utils/decrypt.js'))
  const original = decrypt.default
  const only = (value, name) =>
    value.split(/[;,]/).map((p) => p.trim()).find((p) => p.startsWith(name + '=')) ?? value
  decrypt.default = (object, keys) => {
    const appData = object.appData.map((item) =>
      item.key === 'crypto-key' ? { ...item, value: only(item.value, 'dh') }
        : item.key === 'encryption' ? { ...item, value: only(item.value, 'salt') }
        : item,
    )
    return original({ ...object, appData }, keys)
  }
}

// Syncs run one at a time; a camera already waiting in the queue isn't added twice.
let chain = Promise.resolve()
const queued = new Set()
const enqueue = (camera, reason) => {
  if (queued.has(camera.id)) return
  queued.add(camera.id)
  chain = chain.then(async () => {
    queued.delete(camera.id)
    try {
      await syncCamera(camera)
    } catch (err) {
      log(`${camera.name}: failed (${reason}): ${err?.message ?? err}`)
    }
  })
}

const ringApi = openRing()
const cameras = await ringApi.getCameras()
log(`ring-events: listening for push on ${cameras.length} cameras, full sweep every ${SWEEP_MINUTES} min`)

let pushes = 0
for (const camera of cameras) {
  camera.onNewNotification.subscribe((n) => {
    pushes++
    const ding = n.data?.event?.ding
    log(`push: ${camera.name} ${ding?.subtype ?? n.android_config?.category ?? 'notification'} ${ding?.id ?? ''}`.trim())
    for (const s of FOLLOW_UPS) setTimeout(() => enqueue(camera, 'push'), s * 1000)
  })
}

const sweep = () => cameras.forEach((camera) => enqueue(camera, 'sweep'))
sweep()
setInterval(sweep, SWEEP_MINUTES * 60e3)
// `fetch.sh` sends this instead of starting a second Ring session on the same token.
process.on('SIGUSR1', () => {
  log('sweep requested')
  sweep()
})

setInterval(() => {
  log(`push status: ${pushes} notifications, ${undecryptable} undecryptable messages in the last hour`)
  pushes = 0
  undecryptable = 0
}, 3600e3)

const stop = () => {
  ringApi.disconnect()
  process.exit(0)
}
process.on('SIGTERM', stop)
process.on('SIGINT', stop)
// Let Docker's restart policy recover from anything unexpected.
process.on('unhandledRejection', (err) => {
  log(`fatal: ${err?.message ?? err}`)
  process.exit(1)
})
