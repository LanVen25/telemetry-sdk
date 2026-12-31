// node site.test.mjs   A public website: only our own errors go out, and nothing a visitor typed does.
import assert from 'node:assert/strict'

const listeners = {}
const on = (type, fn) => (listeners[type] ||= []).push(fn)
const sent = []
Object.assign(globalThis, {
  window: globalThis,
  addEventListener: on,
  removeEventListener() {},
  location: { hostname: 'oneclick.venneir.com', host: 'oneclick.venneir.com', pathname: '/r/SECRETCODE', href: 'https://oneclick.venneir.com/r/SECRETCODE?q=Jane', origin: 'https://oneclick.venneir.com' },
  history: { pushState() {}, replaceState() {} },
  innerWidth: 1,
  innerHeight: 1,
  MutationObserver: class { observe() {} disconnect() {} },
  getComputedStyle: () => ({ cursor: 'pointer' }),
  document: { visibilityState: 'visible', addEventListener: on, removeEventListener() {} },
  setInterval() {},
  fetch: async (url, init = {}) => {
    if (String(url).includes('tel-ingest')) {
      if (init.body) sent.push(JSON.parse(init.body))
      return { ok: true, status: 200, json: async () => ({ ok: true, collect: true, capture_bodies: true, reports: false }) }
    }
    return new Response(JSON.stringify({ error: 'no slot for Jane Doe' }), { status: 500 })
  },
})
Object.defineProperty(globalThis, 'navigator', { configurable: true, value: { userAgent: 'test', onLine: true } })

const { initTelemetry, flushTelemetry } = await import('./index.js')
const wait = () => new Promise(done => setTimeout(done, 5))
const ours = 'at pay (https://oneclick.venneir.com/js/main-AAAA.js:1:2)'
const error = (message, stack) => ({ type: 'error', message, filename: '', error: Object.assign(new Error(message), { stack }) })

initTelemetry({
  app: 'one-click-app', ingestUrl: 'https://t.supabase.co/functions/v1/tel-ingest', anonKey: 'k', publicSite: true, reportButton: false, nudgeUrl: '', performance: false,
  resolveRoute: p => p.replace(/^\/r\/.+/, '/r/:code'),
  early: [error('before the script arrived', ours)],
})
await wait()

const throws = e => listeners.error.forEach(fn => fn(e))
throws(error('ours', ours))
throws(error('an extension', 'at x (chrome-extension://abc/y.js:1:1)'))
throws({ type: 'error', message: 'Script error.', filename: '' })
listeners.unhandledrejection.forEach(fn => fn({ reason: 'Object Not Found Matching Id:1' }))

const button = { nodeType: 1, tagName: 'BUTTON', id: '', className: 'row', textContent: 'Jane Doe, 12 High Street', getAttribute: () => null, closest: s => (s.startsWith('button') ? button : null), querySelector: () => null }
listeners.click.forEach(fn => fn({ target: button }))
await fetch('/api/checkout?name=Jane', { method: 'POST', body: JSON.stringify({ name: 'Jane Doe', phone: '07700900123' }) })
await wait()
flushTelemetry()
await wait()

const events = sent.flatMap(b => b.events || [])
assert.deepEqual(events.map(e => e.message), ['before the script arrived', 'ours', 'POST checkout returned 500'])
assert(!/Jane|High Street|07700|SECRETCODE/.test(JSON.stringify(sent)), 'a visitor detail was sent')
assert.equal(events[1].url, 'https://oneclick.venneir.com/r/:code')
console.log('ok')
process.exit(0)
