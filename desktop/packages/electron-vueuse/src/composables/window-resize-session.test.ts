import { expect, it } from 'vitest'

import { beginWindowResize } from './window-resize-session'

function mouse(type: string, x: number, buttons = 1) {
  return Object.assign(new Event(type, { cancelable: true }), { button: 0, buttons, screenX: x, screenY: 0 }) as MouseEvent
}
function fixture() {
  const doc = Object.assign(new EventTarget(), { hidden: false }) as unknown as Document
  const view = new EventTarget() as unknown as Window
  const calls: number[][] = []
  let resolve!: (value: boolean) => void
  const probe = new Promise<boolean>((done) => { resolve = done })
  const stop = beginWindowResize(mouse('mousedown', 10), () => probe, (x, y) => calls.push([x, y]), doc, view)
  return { doc, view, calls, resolve, stop }
}
const settle = async () => { await Promise.resolve(); await Promise.resolve(); await Promise.resolve(); await Promise.resolve() }
it('mouseup during the platform check prevents a later unpressed mousemove from resizing', async () => {
  const f = fixture()
  f.doc.dispatchEvent(mouse('mouseup', 10, 0))
  f.resolve(true); await settle()
  f.doc.dispatchEvent(mouse('mousemove', 200, 0))
  f.doc.dispatchEvent(mouse('mousemove', 220, 1))
  expect(f.calls).toEqual([])
})
it('resizes only while pressed and stops on lost release or blur', async () => {
  const f = fixture()
  f.resolve(true); await settle()
  f.doc.dispatchEvent(mouse('mousemove', 20))
  expect(f.calls).toEqual([[10, 0]])
  f.doc.dispatchEvent(mouse('mousemove', 30, 0))
  f.doc.dispatchEvent(mouse('mousemove', 40))
  expect(f.calls).toHaveLength(1)
  const g = fixture(); g.resolve(true); await settle()
  g.view.dispatchEvent(new Event('blur'))
  g.doc.dispatchEvent(mouse('mousemove', 100))
  expect(g.calls).toEqual([])
})
it('unsupported platforms and hidden documents stop the session', async () => {
  const f = fixture(); f.resolve(false); await settle()
  f.doc.dispatchEvent(mouse('mousemove', 20))
  expect(f.calls).toEqual([])
  const g = fixture(); g.resolve(true); await settle()
  Object.assign(g.doc, { hidden: true }); g.doc.dispatchEvent(new Event('visibilitychange'))
  g.doc.dispatchEvent(mouse('mousemove', 20))
  expect(g.calls).toEqual([])
})
