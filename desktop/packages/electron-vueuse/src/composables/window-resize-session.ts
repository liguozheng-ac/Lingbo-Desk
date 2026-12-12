export function beginWindowResize(event: MouseEvent, supported: () => Promise<boolean>, resize: (deltaX: number, deltaY: number) => void, doc: Document, view: Window) {
  if (event.button !== 0 || !(event.buttons & 1))
    return () => {}
  event.preventDefault()
  event.stopPropagation()
  let active = true
  let ready = false
  let lastX = event.screenX
  let lastY = event.screenY
  const stop = () => {
    active = false
    doc.removeEventListener('mousemove', move)
    doc.removeEventListener('mouseup', stop)
    doc.removeEventListener('visibilitychange', visibility)
    view.removeEventListener('blur', stop)
  }
  const visibility = () => { if (doc.hidden) stop() }
  const move = (e: MouseEvent) => {
    if (!(e.buttons & 1)) { stop(); return }
    if (!ready)
      return
    const dx = e.screenX - lastX
    const dy = e.screenY - lastY
    lastX = e.screenX
    lastY = e.screenY
    if (dx || dy)
      resize(dx, dy)
  }
  // Install cancellation before the asynchronous platform check can lose mouseup.
  doc.addEventListener('mousemove', move)
  doc.addEventListener('mouseup', stop)
  doc.addEventListener('visibilitychange', visibility)
  view.addEventListener('blur', stop)
  void Promise.resolve().then(supported).then(ok => { if (!ok) stop(); else if (active) ready = true }, stop)
  return stop
}
