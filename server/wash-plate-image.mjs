import { washPlateMaxJpegBytes, washPlateMaxSide } from '../shared/wash-plate-limits.mjs';
import { RequestError } from './orders.mjs';

const maxEncodedBytes = Math.ceil(washPlateMaxJpegBytes / 3) * 4;
export const washPlateRequestLimit = maxEncodedBytes + 1024;
const allowedFrames = new Set([0xc0, 0xc1, 0xc2]);

function jpegDimensions(image) {
  const end = image.length - 2;
  if (end < 4 || image.readUInt16BE(0) !== 0xffd8 || image.readUInt16BE(end) !== 0xffd9) return null;

  let dimensions = null;
  let offset = 2;
  while (offset + 4 <= end) {
    if (image[offset] !== 0xff) return null;
    while (offset < end && image[offset] === 0xff) offset++;
    const marker = image[offset++];
    if (!marker || marker === 0xd8 || marker === 0xd9 || offset + 2 > end) return null;
    const length = image.readUInt16BE(offset);
    if (length < 2 || offset + length > end) return null;
    if (marker === 0xda) return offset + length < end ? dimensions : null;
    if (marker >= 0xc0 && marker <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(marker)) {
      if (dimensions || !allowedFrames.has(marker) || length < 11 || image[offset + 2] !== 8) return null;
      const height = image.readUInt16BE(offset + 3);
      const width = image.readUInt16BE(offset + 5);
      const components = image[offset + 7];
      if (!height || !width || ![1, 3].includes(components) || length !== 8 + 3 * components) return null;
      dimensions = { width, height };
    }
    offset += length;
  }
  return null;
}

export function readWashPlateJpeg(data) {
  if (typeof data === 'string' && data.length > maxEncodedBytes) {
    throw new RequestError(413, 'Фотография больше 1 МБ. Снимите номер ещё раз.', 'WASH_PLATE_IMAGE_TOO_LARGE');
  }
  const invalid = () => new RequestError(400, 'Не удалось прочитать фотографию JPEG. Снимите номер ещё раз.', 'WASH_PLATE_IMAGE_INVALID');
  if (typeof data !== 'string' || !data.length || data.length % 4 || !/^[A-Za-z0-9+/]+={0,2}$/.test(data)) throw invalid();
  const image = Buffer.from(data, 'base64');
  if (image.length > washPlateMaxJpegBytes) {
    throw new RequestError(413, 'Фотография больше 1 МБ. Снимите номер ещё раз.', 'WASH_PLATE_IMAGE_TOO_LARGE');
  }
  if (image.toString('base64') !== data) throw invalid();
  const dimensions = jpegDimensions(image);
  if (!dimensions) throw invalid();
  if (Math.max(dimensions.width, dimensions.height) > washPlateMaxSide) {
    throw new RequestError(413, 'Слишком большое разрешение фотографии. Снимите номер ещё раз.', 'WASH_PLATE_IMAGE_TOO_LARGE');
  }
  return image;
}
