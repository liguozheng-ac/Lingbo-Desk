import type { BrowserWindow, Rectangle, Screen } from 'electron'

const validRect = (r: Rectangle) => [r.x, r.y, r.width, r.height].every(Number.isFinite) && r.width > 0 && r.height > 0
const area = (a: Rectangle, b: Rectangle) => Math.max(0, Math.min(a.x + a.width, b.x + b.width) - Math.max(a.x, b.x)) * Math.max(0, Math.min(a.y + a.height, b.y + b.height) - Math.max(a.y, b.y))

// Union coverage preserves valid windows spanning adjacent displays, while gaps
// between monitors and taskbars do not count as visible space. All values are DIP.
function covered(bounds: Rectangle, areas: readonly Rectangle[]) {
  const xs = [...new Set([bounds.x, bounds.x + bounds.width, ...areas.flatMap(r => [Math.max(bounds.x, Math.min(bounds.x + bounds.width, r.x)), Math.max(bounds.x, Math.min(bounds.x + bounds.width, r.x + r.width))])])].sort((a, b) => a - b)
  let total = 0
  for (let i = 1; i < xs.length; i++) {
    const x = (xs[i - 1] + xs[i]) / 2
    const intervals = areas.filter(r => x >= r.x && x < r.x + r.width).map(r => [Math.max(bounds.y, r.y), Math.min(bounds.y + bounds.height, r.y + r.height)]).filter(([a, b]) => b > a).sort((a, b) => a[0] - b[0])
    let end = bounds.y
    let height = 0
    for (const [a, b] of intervals) {
      height += Math.max(0, b - Math.max(end, a))
      end = Math.max(end, b)
    }
    total += (xs[i] - xs[i - 1]) * height
  }
  return total >= bounds.width * bounds.height
}

export function recoverWindowBounds(saved: Partial<Rectangle>, workAreas: readonly Rectangle[]): Rectangle {
  const areas = workAreas.filter(validRect)
  if (!areas.length)
    throw new Error('No valid display work area')
  const width = Math.round(Number.isFinite(saved.width) && saved.width! > 0 ? saved.width! : 450)
  const height = Math.round(Number.isFinite(saved.height) && saved.height! > 0 ? saved.height! : 600)
  const bounds = { x: saved.x ?? Number.NaN, y: saved.y ?? Number.NaN, width: Math.max(1, width), height: Math.max(1, height) }
  if (validRect(bounds) && covered(bounds, areas))
    return bounds
  const distance = (r: Rectangle) => Math.max(r.x - bounds.x, 0, bounds.x - r.x - r.width) ** 2 + Math.max(r.y - bounds.y, 0, bounds.y - r.y - r.height) ** 2
  const target = validRect(bounds) ? [...areas].sort((a, b) => area(bounds, b) - area(bounds, a) || distance(a) - distance(b))[0] : areas[0]
  const w = Math.min(bounds.width, target.width)
  const h = Math.min(bounds.height, target.height)
  // Windows can round a requested DIP edge outward when changing monitor DPI.
  // A one-DIP inset on recovered edges avoids landing one pixel off-screen.
  const maxX = target.x + target.width - w - Number(w < target.width)
  const maxY = target.y + target.height - h - Number(h < target.height)
  return {
    x: Number.isFinite(bounds.x) ? Math.min(Math.max(Math.round(bounds.x), target.x), maxX) : target.x + Math.floor((target.width - w) / 2),
    y: Number.isFinite(bounds.y) ? Math.min(Math.max(Math.round(bounds.y), target.y), maxY) : target.y + Math.floor((target.height - h) / 2),
    width: w,
    height: h,
  }
}

export function displayWorkAreas(displays: Pick<Screen, 'getAllDisplays' | 'getPrimaryDisplay'>) {
  const primary = displays.getPrimaryDisplay().id
  return [...displays.getAllDisplays()].sort((a, b) => Number(b.id === primary) - Number(a.id === primary)).map(d => d.workArea).filter(validRect)
}

// Windows can enlarge transparent windows in the constructor at fractional DPI.
// Correct the native request, rather than persisting that enlargement each launch.
export function restoreWindowSize(window: Pick<BrowserWindow, 'isDestroyed' | 'getBounds' | 'setBounds'>, desired: Pick<Rectangle, 'width' | 'height'>) {
  if (![desired.width, desired.height].every(n => Number.isFinite(n) && n > 0))
    throw new Error('Invalid desired window size')
  let request = { ...window.getBounds(), ...desired }
  let best: { request: Rectangle, error: number } | undefined
  const seen = new Set<string>()
  for (let attempt = 0; attempt < 4 && !window.isDestroyed(); attempt++) {
    const current = window.getBounds()
    if (current.width === desired.width && current.height === desired.height)
      return true
    const key = `${request.width}:${request.height}`
    if (seen.has(key))
      break
    seen.add(key)
    window.setBounds(request)
    const actual = window.getBounds()
    const error = Math.abs(actual.width - desired.width) + Math.abs(actual.height - desired.height)
    if (!best || error < best.error)
      best = { request: { ...request }, error }
    if (!error)
      return true
    request = { ...actual, width: Math.max(1, request.width + desired.width - actual.width), height: Math.max(1, request.height + desired.height - actual.height) }
  }
  if (window.isDestroyed())
    return false
  if (best)
    window.setBounds(best.request)
  return window.getBounds().width === desired.width && window.getBounds().height === desired.height
}

export function restoreWindowPosition(window: Pick<BrowserWindow, 'isDestroyed' | 'getBounds' | 'setBounds'>, areas: readonly Rectangle[], beforeRecovery = () => {}) {
  let prepared = false
  // Read back native minimum-size / DPI adjustments, without an unbounded loop.
  for (let attempt = 0; attempt < 3 && !window.isDestroyed(); attempt++) {
    const bounds = window.getBounds()
    const next = recoverWindowBounds(bounds, areas)
    if (!Object.keys(next).some(k => next[k as keyof Rectangle] !== bounds[k as keyof Rectangle]))
      return true
    if (!prepared) {
      beforeRecovery()
      prepared = true
      if (window.isDestroyed())
        return false
    }
    window.setBounds(recoverWindowBounds(window.getBounds(), areas))
  }
  if (window.isDestroyed())
    return false
  const actual = window.getBounds()
  return covered(actual, areas)
}

export function watchWindowPosition(window: Pick<BrowserWindow, 'isDestroyed' | 'getBounds' | 'setBounds' | 'once'>, displays: Pick<Screen, 'on' | 'removeListener' | 'getAllDisplays' | 'getPrimaryDisplay'>, beforeRecovery = () => {}) {
  let timer: ReturnType<typeof setTimeout> | undefined
  const changed = () => {
    clearTimeout(timer)
    timer = setTimeout(() => {
      if (window.isDestroyed())
        return
      const areas = displayWorkAreas(displays)
      // Display enumeration may be empty briefly while docking; wait for the next event.
      if (!areas.length)
        return
      restoreWindowPosition(window, areas, beforeRecovery)
    }, 200)
  }
  displays.on('display-added', changed)
  displays.on('display-removed', changed)
  displays.on('display-metrics-changed', changed)
  const stop = () => {
    clearTimeout(timer)
    displays.removeListener('display-added', changed)
    displays.removeListener('display-removed', changed)
    displays.removeListener('display-metrics-changed', changed)
  }
  window.once('closed', stop)
  return stop
}
