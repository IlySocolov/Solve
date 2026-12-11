import { orderPhotoPreviewMaxBytes, orderPhotoPreviewMaxSide } from '../../shared/order-photo-preview.mjs'

const intakePhotoLimit = 10 * 1024 * 1024
const intakePhotoSourceLimit = 25 * 1024 * 1024
const intakePhotoMaxSide = 2560
const intakePhotoMaxPixels = 64_000_000
const storedPhotoType = /^image\/(?:jpe?g|png|webp)$/i
const storedPhotoExtension = /\.(?:jpe?g|png|webp)$/i
const convertiblePhotoType = /^image\/(?:avif|bmp|gif|hei[cf](?:-sequence)?|tiff)$/i
const convertiblePhotoExtension = /\.(?:avif|bmp|gif|hei[cf]|tiff?)$/i

async function decodeIntakePhoto(file) {
  if (typeof createImageBitmap === 'function') {
    try { return await createImageBitmap(file) } catch { /* Let the platform image element try the same file. */ }
  }
  const url = URL.createObjectURL(file)
  try {
    const image = new Image()
    image.src = url
    await image.decode()
    return image
  } finally { URL.revokeObjectURL(url) }
}

export async function prepareIntakePhoto(file, signal) {
  signal?.throwIfAborted()
  if (!file?.size) throw new Error('Выберите непустую фотографию.')
  const stored = storedPhotoType.test(file.type) || (!file.type && storedPhotoExtension.test(file.name))
  const convertible = convertiblePhotoType.test(file.type) || convertiblePhotoExtension.test(file.name)
  if (!stored && !convertible) throw new Error('Выберите фотографию JPEG, PNG, WebP, HEIC или AVIF.')
  if (stored && file.size <= intakePhotoLimit) return file
  if (file.size > intakePhotoSourceLimit) throw new Error('Фотография больше 25 МБ. Сделайте новый снимок или выберите другое фото.')

  let source
  const canvas = document.createElement('canvas')
  try {
    source = await decodeIntakePhoto(file)
    signal?.throwIfAborted()
    const width = source.naturalWidth ?? source.width
    const height = source.naturalHeight ?? source.height
    if (!width || !height || width * height > intakePhotoMaxPixels) throw new Error('Снимок имеет слишком большое разрешение.')
    const scale = Math.min(1, intakePhotoMaxSide / Math.max(width, height))
    canvas.width = Math.max(1, Math.round(width * scale))
    canvas.height = Math.max(1, Math.round(height * scale))
    const context = canvas.getContext('2d', { alpha: false })
    if (!context) throw new Error('Не удалось подготовить фотографию.')
    context.fillStyle = '#fff'
    context.fillRect(0, 0, canvas.width, canvas.height)
    context.drawImage(source, 0, 0, canvas.width, canvas.height)
    const jpeg = await new Promise((resolve) => canvas.toBlob(resolve, 'image/jpeg', 0.88))
    signal?.throwIfAborted()
    if (!jpeg?.size || jpeg.type !== 'image/jpeg' || jpeg.size > intakePhotoLimit) throw new Error('Не удалось подготовить фотографию.')
    return new File([jpeg], (file.name.replace(/\.[^.]*$/, '') || 'фото') + '.jpg', { type: jpeg.type })
  } catch (reason) {
    signal?.throwIfAborted()
    throw new Error('Не удалось открыть фотографию. Сделайте новый снимок или выберите JPEG.', { cause: reason })
  } finally {
    source?.close?.()
    canvas.width = 0
    canvas.height = 0
  }
}

function readPhoto(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => resolve(String(reader.result).split(',', 2)[1])
    reader.onerror = () => reject(new Error('Не удалось прочитать выбранную фотографию.'))
    reader.onabort = () => reject(new DOMException('Чтение фотографии прервано.', 'AbortError'))
    reader.readAsDataURL(file)
  })
}

async function createPhotoPreview(file) {
  if (file.size < orderPhotoPreviewMaxBytes || typeof createImageBitmap !== 'function' || typeof document === 'undefined') return undefined
  let image
  try {
    image = await createImageBitmap(file)
    const scale = Math.min(1, orderPhotoPreviewMaxSide / Math.max(image.width, image.height))
    const canvas = document.createElement('canvas')
    canvas.width = Math.max(1, Math.round(image.width * scale))
    canvas.height = Math.max(1, Math.round(image.height * scale))
    const context = canvas.getContext('2d', { alpha: false })
    if (!context) return undefined
    context.fillStyle = '#fff'
    context.fillRect(0, 0, canvas.width, canvas.height)
    context.drawImage(image, 0, 0, canvas.width, canvas.height)
    const preview = await new Promise((resolve) => canvas.toBlob(resolve, 'image/webp', .78))
    if (preview?.type !== 'image/webp' || preview.size >= file.size || preview.size > orderPhotoPreviewMaxBytes) return undefined
    return preview
  } catch {
    return undefined
  } finally {
    image?.close()
  }
}

async function readPreview(file, savedPreview) {
  try {
    const preview = savedPreview ?? await createPhotoPreview(file)
    return preview ? await readPhoto(preview) : undefined
  } catch {
    return undefined
  }
}

export async function photoUploadBody({ file, preview, name, stage, bodyPartId }) {
  const [base64, previewBase64] = await Promise.all([readPhoto(file), readPreview(file, preview)])
  return { name, base64, previewBase64, stage, bodyPartId: bodyPartId || null }
}
