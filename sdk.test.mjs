// node sdk.test.mjs   Starts the SDK in a made up browser and checks what it sends.
import assert from 'node:assert/strict'

const listeners = {}
const on = (type, fn) => (listeners[type] ||= []).push(fn)
const sent = []
const beacons = []
let answer = { ok: true, collect: true, reports: true }
let clock = Date.now()
Date.now = () => clock
const timers = []

// Any element: every property and call answers with itself, so the report button can draw.
const el = new Proxy(function () {}, {
  get: (_, key) => (key === Symbol.toPrimitive ? () => '' : key === Symbol.iterator ? [][Symbol.iterator].bind([]) : el),
  apply: () => el,
  set: () => true,
})

const store = { getItem: () => null, setItem() {}, removeItem() {} }
Object.assign(globalThis, {
  window: globalThis,
  addEventListener: on,
  removeEventListener() {},
  location: { hostname: 'localhost', pathname: '/x', href: 'https://localhost/x', origin: 'https://localhost' },
  history: { pushState() {}, replaceState() {} },
  localStorage: store,
  sessionStorage: store,
  innerWidth: 1,
  innerHeight: 1,
  Capacitor: { isNativePlatform: () => true },
  document: { visibilityState: 'visible', addEventListener: on, removeEventListener() {}, body: el, head: el, documentElement: el, querySelector: () => null, createElement: () => el, createElementNS: () => el },
  MutationObserver: class { observe() {} disconnect() {} },
  matchMedia: () => ({ matches: false, addEventListener() {} }),
  setInterval: fn => timers.push(fn),
  clearInterval() {},
  fetch: async (url, init = {}) => {
    if (init.body) sent.push({ ...JSON.parse(init.body), keepalive: init.keepalive, size: init.body.length })
    return { ok: true, status: 200, json: async () => answer }
  },
})
Object.defineProperty(globalThis, 'navigator', { configurable: true, value: { userAgent: 'test', onLine: true, sendBeacon: (_url, blob) => (beacons.push(blob.size), true) } })

const sdk = await import('./index.js')
const wait = () => new Promise(done => setTimeout(done, 0))
const events = () => sent.flatMap(b => b.events || [])
const reject = reason => listeners.unhandledrejection.forEach(fn => fn({ reason }))
const send = async () => { sdk.flushTelemetry(); await wait() }

assert(sdk.initTelemetry({ app: 'a', ingestUrl: 'https://t.example/tel-ingest', anonKey: 'k', nudgeUrl: '', reportButton: false, performance: false }), 'the phone app counts as live')
await wait()

reject({ message: 'permission denied', code: '42501' })
listeners.error.forEach(fn => fn({ message: 'ResizeObserver loop completed with undelivered notifications.' }))
reject({ message: "Lock broken by another request with the 'steal' option." })
reject(new TypeError(''))
await send()
assert.deepEqual(events().map(e => e.message), ['permission denied', 'TypeError'])

// An error firing every 6 seconds is sent again once ten seconds have passed since the one sent.
sent.length = 0
for (let i = 0; i < 5; i++) { sdk.captureError('again and again'); clock += 6000 }
await send()
assert.equal(events().length, 3)

// A large batch goes as an ordinary request, and on the way out it is trimmed to fit a beacon.
sent.length = 0
for (let i = 0; i < 12; i++) sdk.captureError(Object.assign(new Error('big ' + i), { stack: `at file${i}.js\n` + 'x '.repeat(6000) }))
await send()
assert(sent.some(b => b.size > 60_000 && b.keepalive === false))
assert(sent.every(b => b.keepalive === b.size <= 60_000))

// Switched off in the dashboard, then on again, without a reload.
answer = { ok: true, collect: false, reports: true }
timers.forEach(fn => fn()); await wait(); await wait(); sent.length = 0
sdk.captureError('while off'); await send()
assert.equal(events().length, 0)
answer = { ok: true, collect: true, reports: true }
timers.forEach(fn => fn()); await wait(); await wait(); sent.length = 0
sdk.captureError('back on'); await send()
assert.deepEqual(events().map(e => e.message), ['back on'])

sdk.trail?.('x')
globalThis.history.pushState(null, '', '/patients?q=Jane%20Doe')
assert(!JSON.stringify(sdk.snapshotCrumbs()).includes('Jane'))
console.log('ok')
process.exit(0)
