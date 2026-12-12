import type { ResizeDirection } from '@lingbo/electron-eventa'

import { electron } from '@lingbo/electron-eventa'

import { useElectronEventaInvoke } from './use-electron-eventa-context'
import { beginWindowResize } from './window-resize-session'

export function useElectronWindowResize() {
  const isWindows = useElectronEventaInvoke(electron.app.isWindows)
  const resizeWindow = useElectronEventaInvoke(electron.window.resize)

  let stop: (() => void) | undefined
  const handleResizeStart = (e: MouseEvent, direction: ResizeDirection) => {
    stop?.()
    const stopSession = beginWindowResize(e, isWindows, (deltaX, deltaY) => {
      void resizeWindow({ deltaX, deltaY, direction }).catch(() => stopSession())
    }, document, window)
    stop = stopSession
  }

  return {
    handleResizeStart,
  }
}
