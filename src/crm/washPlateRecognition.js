import { washPlateMaxJpegBytes, washPlateMaxSide } from '../../shared/wash-plate-limits.mjs'
import { washVehiclePhotoMaxBytes, washVehiclePhotoMaxSide } from '../../shared/wash-vehicle-photo.mjs'
import { crmApiPath, requestCrm } from './data.js'

const maxSourceBytes = 20 * 1024 * 1024
const maxSourcePixels = 64_000_000
const plateRecognitionPath = '/plate-recognition?enterprise=wash'

function checkCancelled(signal) {
  if (signal?.aborted) throw new DOMException('Распознавание прервано.', 'AbortError')
}

function recognitionEndpoint(apiBase) {
  if (!apiBase) return crmApiPath(plateRecognitionPath)
  const url = new URL(apiBase.replace(/\/$/, '') + plateRecognitionPath, window.location.origin)
  if (url.origin !== window.location.origin || !/^\/api(?:\/t\/[a-z\d-]+\/b\/[a-f\d-]+)?\/plate-recognition$/.test(url.pathname)) {
    throw new Error('Распознавание доступно только внутри CRM.')
  }
  return url.pathname + url.search
}

async function decodePhoto(file, signal) {
  if (typeof createImageBitmap === 'function') {
    try {
      const bitmap = await createImageBitmap(file)
      if (signal?.aborted) {
        bitmap.close()
        checkCancelled(signal)
      }
      return { image: bitmap, width: bitmap.width, height: bitmap.height, close: () => bitmap.close() }
    } catch {
      checkCancelled(signal)
    }
  }

  const url = URL.createObjectURL(file)
  const image = new Image()
  try {
    await new Promise((resolve, reject) => {
      image.onload = resolve
      image.onerror = reject
      image.src = url
    })
    checkCancelled(signal)
    return { image, width: image.naturalWidth, height: image.naturalHeight, close: () => URL.revokeObjectURL(url) }
  } catch {
    URL.revokeObjectURL(url)
    checkCancelled(signal)
    throw new Error('Не удалось открыть фотографию. Снимите номер камерой или выберите фото JPEG.')
  }
}

function paintPhoto(canvas, decoded, maxSide) {
  const { image, width, height } = decoded
  const scale = Math.min(1, maxSide / Math.max(width, height))
  canvas.width = Math.max(1, Math.round(width * scale))
  canvas.height = Math.max(1, Math.round(height * scale))
  const context = canvas.getContext('2d', { alpha: false })
  if (!context) throw new Error('Не удалось обработать фотографию. Снимите номер ещё раз.')
  context.fillStyle = '#fff'
  context.fillRect(0, 0, canvas.width, canvas.height)
  context.drawImage(image, 0, 0, canvas.width, canvas.height)
}

const encodeJpeg = (canvas, quality) => new Promise((resolve) => canvas.toBlob(resolve, 'image/jpeg', quality))

async function prepareJpeg(file, signal, { side = washPlateMaxSide, limit = washPlateMaxJpegBytes, fallbackSide = 1440 } = {}) {
  if (!(file instanceof Blob) || !file.size) throw new Error('Выберите фотографию с госномером.')
  if (file.size > maxSourceBytes) throw new Error('Фотография слишком большая. Снимите номер ещё раз.')

  const decoded = await decodePhoto(file, signal)
  const canvas = document.createElement('canvas')
  try {
    if (!decoded.width || !decoded.height || decoded.width * decoded.height > maxSourcePixels) {
      throw new Error('Слишком большое разрешение фотографии. Снимите номер ещё раз.')
    }
    paintPhoto(canvas, decoded, side)
    for (const quality of [0.86, 0.72, 0.57]) {
      checkCancelled(signal)
      const jpeg = await encodeJpeg(canvas, quality)
      if (jpeg?.type === 'image/jpeg' && jpeg.size <= limit) return jpeg
    }
    checkCancelled(signal)
    paintPhoto(canvas, decoded, fallbackSide)
    const jpeg = await encodeJpeg(canvas, 0.62)
    if (jpeg?.type === 'image/jpeg' && jpeg.size <= limit) return jpeg
    throw new Error('Не удалось подготовить фотографию. Сделайте новый снимок.')
  } finally {
    decoded.close()
    canvas.width = 0
    canvas.height = 0
  }
}

function readBase64(photo) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => resolve(String(reader.result).split(',', 2)[1])
    reader.onerror = () => reject(new Error('Не удалось прочитать фотографию. Снимите номер ещё раз.'))
    reader.onabort = () => reject(new DOMException('Чтение прервано.', 'AbortError'))
    reader.readAsDataURL(photo)
  })
}

export async function prepareWashVehiclePhoto(file) {
  const jpeg = await prepareJpeg(file, undefined, { side: washVehiclePhotoMaxSide, limit: washVehiclePhotoMaxBytes, fallbackSide: 640 })
  return readBase64(jpeg)
}

export async function recognizeWashPlate(file, { signal, apiBase } = {}) {
  checkCancelled(signal)
  const endpoint = recognitionEndpoint(apiBase)
  const jpeg = await prepareJpeg(file, signal)
  const data = await readBase64(jpeg)
  checkCancelled(signal)
  let result
  try {
    result = await requestCrm(endpoint, { method: 'POST', body: { data }, signal, cache: 'no-store', redirect: 'error' })
  } catch (error) {
    if (signal?.aborted || error.name === 'AbortError' || error.code || error.status) throw error
    throw new Error('Не удалось связаться с сервером распознавания. Повторите попытку или введите номер вручную.', { cause: error })
  }
  const plate = typeof result.plate === 'string' ? result.plate.trim().toUpperCase() : ''
  return { plate, ...(Number.isFinite(result.confidence) && { confidence: result.confidence }) }
}
