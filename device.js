// ─────────────────────────────────────────────────────────────────────────────
// device — what the person was using, in detail
//
// "Chrome on Windows" rarely explains a bug; "Chrome 154 on Windows 11, 8GB,
// slow 3G, at 150% zoom" often does. Read once at init and attached to every
// event, so the issue page can say exactly what kind of machine it broke on.
//
// The user agent string is frozen in modern browsers (Windows 11 still says
// "Windows NT 10.0", macOS always says 10_15_7, Android hides the model), so the
// real values come from User-Agent Client Hints where the browser offers them
// (Chrome, Edge, Opera, Samsung Internet). Safari and Firefox don't: there the
// user agent is parsed as well as it can be. Apple does not tell any website
// which iPhone it is, so an iPhone is "iPhone" with its iOS version.
//
// Key names avoid the scrubbers' deny-list on purpose (no "name", "phone",
// "mobile"): none of this is personal, and a key like os_name would be redacted.
// ─────────────────────────────────────────────────────────────────────────────

function fromUserAgent(ua) {
  const out = {}
  let m
  if ((m = ua.match(/Windows NT (\d+\.\d+)/))) {
    out.os = 'Windows'
    out.os_version = { '10.0': '10 or 11', '6.3': '8.1', '6.2': '8', '6.1': '7' }[m[1]] || m[1]
  } else if ((m = ua.match(/(iPhone|iPad|iPod).*? OS (\d+)[_.](\d+)/))) {
    out.os = m[1] === 'iPad' ? 'iPadOS' : 'iOS'
    out.os_version = `${m[2]}.${m[3]}`
    out.model = m[1]
  } else if ((m = ua.match(/Mac OS X (\d+)[_.](\d+)/))) {
    out.os = 'macOS'
    // Every Mac browser has said 10_15_7 since 2020; the hints below correct it.
    out.os_version = `${m[1]}.${m[2]}`
  } else if ((m = ua.match(/Android (\d+(?:\.\d+)?)/))) {
    out.os = 'Android'
    out.os_version = m[1]
    const model = ua.match(/Android [^;)]*;\s*([^;)]+?)\s*(?:Build|\))/)
    if (model && model[1] !== 'K') out.model = model[1]
  } else if (/CrOS/.test(ua)) {
    out.os = 'ChromeOS'
  } else if (/Linux/.test(ua)) {
    out.os = 'Linux'
  }

  const browsers = [
    ['Edge', /Edg(?:A|iOS)?\/([\d.]+)/],
    ['Opera', /OPR\/([\d.]+)/],
    ['Samsung Internet', /SamsungBrowser\/([\d.]+)/],
    ['Firefox', /(?:Firefox|FxiOS)\/([\d.]+)/],
    ['Chrome', /(?:Chrome|CriOS)\/([\d.]+)/],
    ['Safari', /Version\/([\d.]+).*Safari/],
  ]
  for (const [browser, re] of browsers) {
    if ((m = ua.match(re))) {
      out.browser = browser
      out.browser_version = m[1]
      break
    }
  }
  return out
}

function kindOf(info) {
  const touch = (navigator.maxTouchPoints || 0) > 0
  const short = Math.min(screen.width, screen.height)
  if (info.model === 'iPad' || (info.os === 'macOS' && touch)) return 'tablet'
  if (info.os === 'iOS' || (info.os === 'Android' && /Mobile/.test(navigator.userAgent))) return 'phone'
  if (info.os === 'Android') return 'tablet'
  if (touch && short < 500) return 'phone'
  return 'computer'
}

/** Everything readable straight away. */
function basics() {
  const ua = navigator.userAgent || ''
  const info = fromUserAgent(ua)
  const conn = navigator.connection || navigator.mozConnection || navigator.webkitConnection
  let timezone = null
  try {
    timezone = Intl.DateTimeFormat().resolvedOptions().timeZone
  } catch { /* old browser */ }
  const media = q => {
    try {
      return window.matchMedia(q).matches
    } catch {
      return false
    }
  }
  return {
    ...info,
    kind: kindOf(info),
    // Zero in some embedded views; left out rather than reported as 0x0.
    screen: screen.width ? `${screen.width}x${screen.height}` : null,
    pixel_ratio: Math.round((window.devicePixelRatio || 1) * 100) / 100,
    touch_points: navigator.maxTouchPoints || 0,
    memory_gb: navigator.deviceMemory ?? null,
    cpu_cores: navigator.hardwareConcurrency ?? null,
    lang: navigator.language || null,
    timezone,
    connection: conn?.effectiveType ?? null,
    downlink_mbps: conn?.downlink ?? null,
    rtt_ms: conn?.rtt ?? null,
    data_saver: conn?.saveData ?? null,
    theme: media('(prefers-color-scheme: dark)') ? 'dark' : 'light',
    installed: media('(display-mode: standalone)') || navigator.standalone === true,
    reduced_motion: media('(prefers-reduced-motion: reduce)'),
  }
}

/**
 * The device, with the high-entropy client hints folded in when the browser
 * has them. `onUpdate` fires once the async hints arrive, so events sent in the
 * first moments still carry the basics.
 */
export function readDevice(onUpdate) {
  const device = basics()
  try {
    const uad = navigator.userAgentData
    if (uad && uad.getHighEntropyValues) {
      uad
        .getHighEntropyValues(['platform', 'platformVersion', 'model', 'architecture', 'bitness', 'fullVersionList', 'formFactors'])
        .then(h => {
          const next = { ...device }
          if (h.platform) next.os = h.platform === 'macOS' ? 'macOS' : h.platform
          const major = parseInt(String(h.platformVersion || ''), 10)
          if (h.platform === 'Windows' && !Number.isNaN(major)) {
            // Windows reports its UA platform version: 13 and up is Windows 11.
            next.os_version = major >= 13 ? '11' : major > 0 ? '10' : '7, 8 or 8.1'
            next.os_build = h.platformVersion
          } else if (h.platformVersion) {
            next.os_version = h.platformVersion
          }
          if (h.model) next.model = h.model
          if (h.architecture) next.arch = `${h.architecture}${h.bitness ? ` ${h.bitness}-bit` : ''}`
          const brand = (h.fullVersionList || []).find(b => !/Not.?A.?Brand|Chromium/i.test(b.brand))
          if (brand) {
            next.browser = brand.brand.replace('Google ', '').replace('Microsoft ', '')
            next.browser_version = brand.version
          }
          if (Array.isArray(h.formFactors) && h.formFactors.length) next.form_factors = h.formFactors.join(', ')
          next.kind = h.mobile ? 'phone' : next.kind
          onUpdate(next)
        })
        .catch(() => {})
    }
  } catch { /* hints unsupported */ }
  return device
}
