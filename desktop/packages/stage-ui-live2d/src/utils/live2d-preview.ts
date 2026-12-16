import cropImg from '@lemonneko/crop-empty-pixels'

import { Application } from '@pixi/app'
import { extensions } from '@pixi/extensions'
import { Ticker, TickerPlugin } from '@pixi/ticker'
import { Live2DFactory, Live2DModel } from 'pixi-live2d-display/cubism4'

/**
 * Render a Live2D zip/file to an offscreen canvas and return a padded preview data URL.
 */
export async function loadLive2DModelPreview(file: File, poses?: Record<string, string>) {
  Live2DModel.registerTicker(Ticker)
  extensions.add(TickerPlugin)

  const previewWidth = poses ? 480 : 1440
  const previewHeight = poses ? 600 : 2560
  const previewResolution = poses ? 1 : 2

  const offscreenCanvas = document.createElement('canvas')
  offscreenCanvas.width = previewWidth * previewResolution
  offscreenCanvas.height = previewHeight * previewResolution
  offscreenCanvas.style.position = 'absolute'
  offscreenCanvas.style.top = '0'
  offscreenCanvas.style.left = '0'
  offscreenCanvas.style.objectFit = 'cover'
  offscreenCanvas.style.display = 'block'
  offscreenCanvas.style.zIndex = '10000000000'
  offscreenCanvas.style.opacity = '0'
  document.body.appendChild(offscreenCanvas)

  const app = new Application({
    view: offscreenCanvas,
    width: offscreenCanvas.width,
    height: offscreenCanvas.height,
    // Ensure the drawing buffer persists so toDataURL() can read pixels
    preserveDrawingBuffer: true,
    backgroundAlpha: 0,
    autoDensity: false,
    resolution: 1,
    autoStart: false,
  })
  app.stage.scale.set(previewResolution)
  app.ticker.stop()

  const modelInstance = new Live2DModel()
  const objUrl = URL.createObjectURL(file)
  const res = await fetch(objUrl)
  const blob = await res.blob()

  const cleanup = () => {
    // A loaded model is on the global `Ticker.shared`, and its textures stay in
    // the global texture cache, where they keep this app's WebGL context alive.
    // The model has no internal model when the load failed before it registered.
    if (modelInstance.internalModel)
      modelInstance.destroy({ texture: true, baseTexture: true })
    app.destroy()
    if (offscreenCanvas.isConnected)
      document.body.removeChild(offscreenCanvas)
    URL.revokeObjectURL(objUrl)
  }

  try {
    await Live2DFactory.setupLive2DModel(modelInstance, [new File([blob], file.name)], { autoInteract: false })
    app.stage.addChild(modelInstance)

    if (poses) {
      modelInstance.autoUpdate = false
      modelInstance.anchor.set(0.5, 0.5)
      modelInstance.position.set(previewWidth / 2, previewHeight / 2)
      const scale = Math.min(previewWidth / modelInstance.width, previewHeight / modelInstance.height)
      modelInstance.scale.set(scale)
      const core = modelInstance.internalModel.coreModel
      const count = core.getParameterCount()
      const set = (id: string, value: number) => {
        const index = core.getParameterIndex(id)
        if (index < 0 || index >= count) return false
        core.setParameterValueById(id, value)
        return true
      }
      const capture = () => {
        core.update()
        app.renderer.render(app.stage)
        return offscreenCanvas.toDataURL('image/webp', 0.92)
      }
      const left = set('ParamEyeLOpen', 1)
      const right = set('ParamEyeROpen', 1)
      const mouth = set('ParamMouthOpenY', 0)
      poses.idle = capture()
      if (mouth) {
        set('ParamMouthOpenY', 1)
        poses.mouth = capture()
        set('ParamMouthOpenY', 0)
      }
      if (left && right) {
        set('ParamEyeLOpen', 0)
        set('ParamEyeROpen', 0)
        poses.blink = capture()
      }
      cleanup()
      return poses.idle
    }

    modelInstance.x = 275
    modelInstance.y = 450
    modelInstance.width = previewWidth
    modelInstance.height = previewHeight
    modelInstance.scale.set(0.1, 0.1)
    modelInstance.anchor.set(0.5, 0.5)

    await new Promise(resolve => setTimeout(resolve, 500))
    app.renderer.render(app.stage)

    const croppedCanvas = cropImg(offscreenCanvas)

    // padding to 12:16
    const paddingCanvas = document.createElement('canvas')
    paddingCanvas.width = croppedCanvas.width > croppedCanvas.height / 16 * 12 ? croppedCanvas.width : croppedCanvas.height / 16 * 12
    paddingCanvas.height = paddingCanvas.width / 12 * 16
    const paddingCanvasCtx = paddingCanvas.getContext('2d')!

    paddingCanvasCtx.drawImage(croppedCanvas, (paddingCanvas.width - croppedCanvas.width) / 2, (paddingCanvas.height - croppedCanvas.height) / 2, croppedCanvas.width, croppedCanvas.height)
    const paddingDataUrl = paddingCanvas.toDataURL()

    cleanup()

    return paddingDataUrl
  }
  catch (error) {
    console.error(error)
    cleanup()
  }
}
