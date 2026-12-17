// ─────────────────────────────────────────────────────────────────────────────
// nudge — staff to staff, live in every open tab
//
// The relay (tel-nudge on the collector) knows who is staff and who a nudge is for.
// This side keeps one Realtime broadcast channel per signed in person, `nudge:<id>`,
// so a nudge lands in every app and tab they have open, and reading it in one place
// clears it in all of them. No dependency: the Realtime socket is the plain Phoenix
// protocol, which is small enough to speak by hand.
//
// A tab that stays hidden for two minutes closes its socket and takes whatever it
// missed from the relay when it comes back, so a pile of idle tabs costs nothing.
// ─────────────────────────────────────────────────────────────────────────────

const IDLE_CLOSE_MS = 120_000
const HEARTBEAT_MS = 25_000

export function makeNudge(base, anonKey, getState) {
  const listeners = new Set()
  const data = { me: null, staff: [], teams: [], depts: [], unread: [] }
  let email = ''
  let ws = null
  let beat = 0
  let retry = 0
  let retryTimer = 0
  let idleTimer = 0
  let gen = 0 // bumped on identify/reset so a late answer for the previous person is ignored

  const emit = event => listeners.forEach(fn => { try { fn(event, data) } catch { /* a listener must not break delivery */ } })

  const post = (path, fields) =>
    fetch(`${base}${path}`, { method: 'POST', body: new URLSearchParams(fields) }).then(r => {
      if (!r.ok) throw new Error(`nudge ${path} failed: ${r.status}`)
      return r.json()
    })

  const load = () => {
    const mine = gen
    return fetch(`${base}/me?email=${encodeURIComponent(email)}`, { cache: 'no-store' })
      .then(r => (r.ok ? r.json() : null))
      .catch(() => null)
      .then(d => {
        if (mine !== gen || !d || !d.ok) return
        data.me = d.me
        data.staff = d.staff || []
        data.teams = d.teams || []
        data.depts = d.depts || []
        const fresh = (d.unread || []).filter(n => !data.unread.some(u => u.id === n.id))
        data.unread = d.unread || []
        emit({ type: 'state', fresh })
        if (d.me) connect()
      })
  }

  const close = () => {
    clearInterval(beat)
    clearTimeout(retryTimer)
    if (ws) { ws.onclose = null; try { ws.close() } catch { /* already closed */ } }
    ws = null
  }

  function connect() {
    if (ws || !data.me || document.hidden) return
    const mine = gen
    const url = `${new URL(base).origin.replace(/^http/, 'ws')}/realtime/v1/websocket?apikey=${encodeURIComponent(anonKey)}&vsn=1.0.0`
    let sock
    try { sock = new WebSocket(url) } catch { return }
    ws = sock
    const send = m => sock.readyState === 1 && sock.send(JSON.stringify(m))
    sock.onopen = () => {
      retry = 0
      send({ topic: `realtime:nudge:${data.me.id}`, event: 'phx_join', ref: '1', join_ref: '1',
        payload: { config: { broadcast: { self: true, ack: false }, presence: { key: '' }, private: false } } })
      let n = 1
      beat = setInterval(() => send({ topic: 'phoenix', event: 'heartbeat', payload: {}, ref: String(++n) }), HEARTBEAT_MS)
    }
    sock.onmessage = e => {
      let m
      try { m = JSON.parse(e.data) } catch { return }
      if (mine !== gen || m.event !== 'broadcast' || !m.payload) return
      const { event, payload } = m.payload
      if (event === 'nudge' && payload && !data.unread.some(u => u.id === payload.id)) {
        data.unread = [payload, ...data.unread]
        emit({ type: 'incoming', nudge: payload })
      } else if (event === 'read' && payload) {
        if (data.unread.some(u => u.id === payload.id)) {
          data.unread = data.unread.filter(u => u.id !== payload.id)
          emit({ type: 'state', fresh: [] })
        }
      }
    }
    sock.onclose = () => {
      clearInterval(beat)
      if (ws === sock) ws = null
      if (mine !== gen || document.hidden) return
      // Back off to 30s, then pick up whatever was missed once the link is back.
      retryTimer = setTimeout(() => { connect(); load() }, Math.min(30_000, 1000 * 2 ** retry++))
    }
  }

  const onVisibility = () => {
    clearTimeout(idleTimer)
    if (!email) return
    if (document.hidden) idleTimer = setTimeout(close, IDLE_CLOSE_MS)
    else if (!ws) load()
  }
  document.addEventListener('visibilitychange', onVisibility)

  return {
    data,
    subscribe(fn) { listeners.add(fn); return () => listeners.delete(fn) },
    identify(next) {
      const e = String(next || '').trim().toLowerCase()
      if (e === email) return
      this.reset()
      email = e
      if (e) load()
    },
    reset() {
      gen++
      email = ''
      close()
      data.me = null; data.staff = []; data.teams = []; data.depts = []; data.unread = []
      emit({ type: 'state', fresh: [] })
    },
    destroy() { this.reset(); document.removeEventListener('visibilitychange', onVisibility) },
    // `to` is a list of staff refs. Resolves with how many people it reached.
    send(reason, to) {
      const s = getState?.()
      return post('/knock', {
        email, reason: String(reason || '').slice(0, 300), to: to.map(ref => 's:' + ref).join(','),
        app: s?.app || '', page: location.pathname,
      }).then(d => { if (!d.ok) throw new Error(d.error || 'nudge failed'); return d.sent })
    },
    history() {
      return fetch(`${base}/history?email=${encodeURIComponent(email)}`, { cache: 'no-store' })
        .then(r => (r.ok ? r.json() : null)).catch(() => null)
        .then(d => (d && d.ok ? d : { received: [], sent: [] }))
    },
    // Clears from this person's history (and counts as read).
    clear(id) {
      data.unread = id === 'all' ? [] : data.unread.filter(u => u.id !== id)
      emit({ type: 'state', fresh: [] })
      return post('/read', id === 'all' ? { email, all: '1', clear: '1' } : { email, id, clear: '1' }).catch(() => {})
    },
    // Empties this person's Sent list only; the people it went to keep theirs.
    clearSent() { return post('/read', { email, sent: '1' }).catch(() => {}) },
    // Optimistic: it leaves the list at once; the relay tells every other tab.
    read(id) {
      data.unread = id === 'all' ? [] : data.unread.filter(u => u.id !== id)
      emit({ type: 'state', fresh: [] })
      return (id === 'all' ? post('/read', { email, all: '1' }) : post('/read', { email, id })).catch(() => {})
    },
  }
}
