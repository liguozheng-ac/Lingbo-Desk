import { EventEmitter } from 'node:events'

import { afterEach, describe, expect, it, vi } from 'vitest'

import { recoverWindowBounds, restoreWindowPosition, restoreWindowSize, watchWindowPosition } from './window-position'

const primary = { x: 0, y: 0, width: 1920, height: 1040 }
const secondary = { x: -1280, y: 0, width: 1280, height: 984 }
const normal = { x: 100, y: 100, width: 296, height: 320 }
afterEach(() => vi.useRealTimers())

describe('window position recovery in logical coordinates', () => {
  it('preserves valid positions, including negative monitor coordinates', () => {
    expect(recoverWindowBounds(normal, [primary, secondary])).toEqual(normal)
    const left = { ...normal, x: -1200 }
    expect(recoverWindowBounds(left, [primary, secondary])).toEqual(left)
  })
  it('preserves a window spanning adjacent monitors without double counting overlaps', () => {
    const spanning = { ...normal, x: -100 }
    expect(recoverWindowBounds(spanning, [primary, secondary])).toEqual(spanning)
    expect(recoverWindowBounds({ ...normal, x: 1800 }, [primary, primary]).x).toBe(1623)
  })
  it('recovers a removed monitor and excludes taskbars and gaps', () => {
    expect(recoverWindowBounds({ ...normal, x: 2163, y: 621 }, [primary])).toEqual({ ...normal, x: 1623, y: 621 })
    expect(recoverWindowBounds({ ...normal, y: 1000 }, [primary]).y).toBe(719)
    expect(recoverWindowBounds({ ...normal, x: 1900 }, [primary, { ...primary, x: 2200 }]).x).toBe(1623)
  })
  it('shrinks oversize windows and sanitizes corrupt saved bounds', () => {
    expect(recoverWindowBounds({ x: 9000, y: -9999, width: 3000, height: 2000 }, [primary])).toEqual(primary)
    expect(recoverWindowBounds({ x: Number.NaN, width: -1, height: Infinity }, [primary])).toEqual({ x: 735, y: 220, width: 450, height: 600 })
    expect(() => recoverWindowBounds(normal, [])).toThrow()
  })
  it('uses DIP without multiplying coordinates for a high-DPI display', () => {
    const logical = { x: 1920, y: 0, width: 1280, height: 680 }
    expect(recoverWindowBounds({ ...normal, x: 2900, y: 600 }, [primary, logical])).toEqual({ ...normal, x: 2900, y: 359 })
  })
  it('chooses a nearby remaining monitor rather than always moving to primary', () => {
    expect(recoverWindowBounds({ ...normal, x: -2000 }, [primary, secondary]).x).toBe(-1280)
  })
})

describe('display event lifecycle', () => {
  it('corrects constructor enlargement without accumulating it over restarts', () => {
    let saved = { ...normal }
    for (let i = 0; i < 5; i++) {
      let actual = { ...saved, width: saved.width + 5 }
      const window = { isDestroyed: () => false, getBounds: () => actual, setBounds: (request: typeof normal) => { actual = { ...request, width: request.width + 1 } } }
      expect(restoreWindowSize(window, saved)).toBe(true)
      expect(actual).toEqual(saved)
      saved = actual
    }
  })
  it('stops correcting at native minimum sizes and rejects invalid sizes', () => {
    let actual = { ...normal, width: 300 }
    const window = { isDestroyed: () => false, getBounds: () => actual, setBounds: vi.fn((request: typeof normal) => { actual = { ...request, width: Math.max(300, request.width) } }) }
    expect(restoreWindowSize(window, { width: 100, height: normal.height })).toBe(false)
    expect(window.setBounds.mock.calls.length).toBeLessThanOrEqual(5)
    expect(() => restoreWindowSize(window, { width: -1, height: normal.height })).toThrow()
  })
  it('reads back native size adjustments with bounded corrections', () => {
    let bounds = { ...normal, x: 9999 }
    let calls = 0
    const window = { isDestroyed: () => false, getBounds: () => bounds, setBounds: (next: typeof bounds) => { calls++; bounds = { ...next, width: 301 } } }
    expect(restoreWindowPosition(window, [primary])).toBe(true)
    expect(calls).toBe(2)
    expect(bounds.x + bounds.width).toBeLessThanOrEqual(primary.width)
  })
  function fixture() {
    vi.useFakeTimers()
    const displays = Object.assign(new EventEmitter(), { getPrimaryDisplay: () => ({ id: 1 }), getAllDisplays: () => [{ id: 1, workArea: primary }] })
    let bounds = { ...normal, x: 9999 }
    const window = Object.assign(new EventEmitter(), { isDestroyed: () => false, getBounds: () => bounds, setBounds: vi.fn((next) => { bounds = next }) })
    const before = vi.fn()
    const stop = watchWindowPosition(window as never, displays as never, before)
    return { window, displays, before, stop }
  }
  it('debounces metric and removal events, does not show/focus the window, and detaches on close', () => {
    const f = fixture()
    f.displays.emit('display-removed')
    f.displays.emit('display-metrics-changed')
    vi.advanceTimersByTime(200)
    expect(f.window.setBounds).toHaveBeenCalledTimes(1)
    expect(f.before).toHaveBeenCalledTimes(1)
    f.displays.emit('display-added')
    f.window.emit('closed')
    vi.advanceTimersByTime(200)
    expect(f.window.setBounds).toHaveBeenCalledTimes(1)
    expect(f.displays.listenerCount('display-added')).toBe(0)
  })
  it('waits through an empty display enumeration and ignores destroyed windows', () => {
    const f = fixture()
    f.displays.getAllDisplays = () => []
    f.displays.emit('display-removed')
    vi.advanceTimersByTime(200)
    expect(f.window.setBounds).not.toHaveBeenCalled()
    f.window.isDestroyed = () => true
    f.displays.emit('display-added')
    vi.advanceTimersByTime(200)
    expect(f.window.setBounds).not.toHaveBeenCalled()
    f.stop()
  })
})
