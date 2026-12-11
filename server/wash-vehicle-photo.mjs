import { washVehiclePhotoMaxBase64, washVehiclePhotoMaxBytes, washVehiclePhotoMaxSide } from '../shared/wash-vehicle-photo.mjs';
import { RequestError } from './orders.mjs';

export const washVehiclePhotoOrderBodyLimit = washVehiclePhotoMaxBase64 + 256 * 1024 + 64;

const pngSignature = Buffer.from('89504e470d0a1a0a', 'hex');

function photoFormat(bytes) {
  if (bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return 'jpeg';
  if (bytes.subarray(0, pngSignature.length).equals(pngSignature)) return 'png';
  if (bytes.toString('ascii', 0, 4) === 'RIFF' && bytes.toString('ascii', 8, 12) === 'WEBP') return 'webp';
  return null;
}

function invalidPhoto() {
  return new RequestError(400, 'Не удалось прочитать фотографию автомобиля. Выберите JPEG, PNG или WebP.', 'WASH_VEHICLE_PHOTO_INVALID');
}

function largePhoto() {
  return new RequestError(413, 'Фотография автомобиля слишком большая.', 'WASH_VEHICLE_PHOTO_TOO_LARGE');
}

export async function readWashVehiclePhoto(value) {
  if (typeof value !== 'string') throw invalidPhoto();
  if (value.length > washVehiclePhotoMaxBase64 + 32) throw largePhoto();

  const prefix = /^data:image\/(jpeg|png|webp);base64,/.exec(value);
  const base64 = prefix ? value.slice(prefix[0].length) : value;
  if (base64.length > washVehiclePhotoMaxBase64) throw largePhoto();
  if (!base64 || base64.length % 4 !== 0 || !/^[A-Za-z0-9+/]+={0,2}$/.test(base64)) throw invalidPhoto();

  const bytes = Buffer.from(base64, 'base64');
  if (bytes.length > washVehiclePhotoMaxBytes) throw largePhoto();
  if (bytes.toString('base64') !== base64) throw invalidPhoto();
  const format = photoFormat(bytes);
  if (!format || (prefix && prefix[1] !== format)) throw invalidPhoto();

  const { default: sharp } = await import('sharp');
  try {
    const image = sharp(bytes, { limitInputPixels: washVehiclePhotoMaxSide ** 2, failOn: 'warning' });
    const dimensions = await image.metadata();
    if (dimensions.format !== format || (dimensions.pages ?? 1) !== 1 || !dimensions.width || !dimensions.height) {
      throw invalidPhoto();
    }
    if (Math.max(dimensions.width, dimensions.height) > washVehiclePhotoMaxSide) throw largePhoto();

    const opaque = image.autoOrient().flatten({ background: '#232221' });
    let thumb = await opaque.clone().jpeg({ quality: 76 }).toBuffer();
    if (thumb.length > washVehiclePhotoMaxBytes) {
      // Re-encoding a dense image should never make the stored thumbnail larger than the upload limit.
      thumb = await opaque.resize({
        width: Math.floor(washVehiclePhotoMaxSide * .75), height: Math.floor(washVehiclePhotoMaxSide * .75),
        fit: 'inside', withoutEnlargement: true,
      }).jpeg({ quality: 68 }).toBuffer();
    }
    if (thumb.length > washVehiclePhotoMaxBytes) throw largePhoto();
    return thumb;
  } catch (reason) {
    if (reason instanceof RequestError) throw reason;
    if (reason.message === 'Input image exceeds pixel limit') throw largePhoto();
    throw invalidPhoto();
  }
}

export function washVehiclePhotoBucket(orderId) {
  return 'wash:' + orderId;
}

export const washStaffOrderPhotoRoute = /^\/staff\/orders\/([^/]{1,300})\/vehicle-photo$/;

export function decodeWashPhotoOrderId(segment) {
  let id;
  try {
    id = decodeURIComponent(segment);
  } catch {
    throw new RequestError(404, 'Фотография не найдена.');
  }
  if (!/^[\w-]{1,100}$/.test(id)) throw new RequestError(404, 'Фотография не найдена.');
  return id;
}

