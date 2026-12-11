import { randomUUID } from 'node:crypto';
import { orderPhotoPreviewMaxBytes, orderPhotoPreviewMaxSide } from '../shared/order-photo-preview.mjs';
import { optionalText, RequestError } from './orders.mjs';

const MAX_PHOTO_BYTES = 10 * 1024 * 1024;
const MAX_BASE64_BYTES = Math.ceil(MAX_PHOTO_BYTES / 3) * 4;
const MAX_PREVIEW_BASE64 = Math.ceil(orderPhotoPreviewMaxBytes / 3) * 4;
export const ORDER_PHOTO_JSON_LIMIT = MAX_BASE64_BYTES + MAX_PREVIEW_BASE64 + 2048;

const stages = new Set(['intake', 'repair', 'delivery']);
const pngSignature = Buffer.from('89504e470d0a1a0a', 'hex');
const jpegEnd = Buffer.from('ffd9', 'hex');
const vp8KeyFrame = Buffer.from('9d012a', 'hex');

function isWebp(content) {
  return content.length >= 20 && content.toString('ascii', 0, 4) === 'RIFF' &&
    content.readUInt32LE(4) === content.length - 8 && content.toString('ascii', 8, 12) === 'WEBP' &&
    ['VP8 ', 'VP8L', 'VP8X'].includes(content.toString('ascii', 12, 16));
}

function imageMime(content) {
  if (content.length >= 5 && content[0] === 0xff && content[1] === 0xd8 && content[2] === 0xff &&
      content.indexOf(jpegEnd, 2) !== -1) return 'image/jpeg';
  if (content.length >= 33 && content.subarray(0, pngSignature.length).equals(pngSignature) &&
      content.readUInt32BE(8) === 13 && content.toString('ascii', 12, 16) === 'IHDR' &&
      content.readUInt32BE(16) > 0 && content.readUInt32BE(20) > 0) return 'image/png';
  if (isWebp(content)) return 'image/webp';
  throw new RequestError(400, 'Выберите фотографию JPEG, PNG или WebP.');
}

function photoContent(input) {
  const encoded = input.base64;
  if (typeof encoded === 'string' && encoded.length > MAX_BASE64_BYTES) throw new RequestError(413, 'Фотография больше 10 МБ.');
  if (typeof encoded !== 'string' || !encoded || encoded.length % 4 || !/^[A-Za-z0-9+/]+={0,2}$/.test(encoded)) {
    throw new RequestError(400, 'Не удалось прочитать фотографию.');
  }
  const content = Buffer.from(encoded, 'base64');
  if (content.length > MAX_PHOTO_BYTES) throw new RequestError(413, 'Фотография больше 10 МБ.');
  return content;
}

function validPreviewFrame(preview) {
  // A canvas thumbnail contains one opaque VP8 key frame, optionally with an ICC profile.
  let frame = 12;
  let canvasWidth;
  let canvasHeight;
  if (preview.toString('ascii', 12, 16) === 'VP8X') {
    const flags = preview[20];
    if (preview.readUInt32LE(16) !== 10 || (flags & ~0x20) !== 0) return false;
    canvasWidth = preview.readUIntLE(24, 3) + 1;
    canvasHeight = preview.readUIntLE(27, 3) + 1;
    frame = 30;
    if (flags & 0x20) {
      if (frame + 8 > preview.length || preview.toString('ascii', frame, frame + 4) !== 'ICCP') return false;
      const profileLength = preview.readUInt32LE(frame + 4);
      frame += 8 + profileLength + profileLength % 2;
    }
  }
  const start = frame + 8;
  if (start + 10 > preview.length || preview.toString('ascii', frame, frame + 4) !== 'VP8 ' ||
      (preview[start] & 1) || !preview.subarray(start + 3, start + 6).equals(vp8KeyFrame)) return false;
  const length = preview.readUInt32LE(frame + 4);
  if (length < 10 || start + length + length % 2 !== preview.length) return false;
  const width = preview.readUInt16LE(start + 6) & 0x3fff;
  const height = preview.readUInt16LE(start + 8) & 0x3fff;
  return width > 0 && height > 0 && Math.max(width, height) <= orderPhotoPreviewMaxSide &&
    (canvasWidth === undefined || (width === canvasWidth && height === canvasHeight));
}

function previewContent(encoded, originalSize) {
  if (typeof encoded !== 'string' || !encoded || encoded.length > MAX_PREVIEW_BASE64 ||
      encoded.length % 4 || !/^[A-Za-z0-9+/]+={0,2}$/.test(encoded)) return null;
  const preview = Buffer.from(encoded, 'base64');
  return preview.length >= 30 && preview.length < originalSize && preview.length <= orderPhotoPreviewMaxBytes &&
    isWebp(preview) && validPreviewFrame(preview) ? preview : null;
}

export function createOrderPhotos(db) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS service_order_photos (
      order_id TEXT NOT NULL,
      id TEXT NOT NULL,
      stage TEXT NOT NULL CHECK (stage IN ('intake', 'repair', 'delivery')),
      body_part_id TEXT,
      name TEXT NOT NULL,
      mime TEXT NOT NULL CHECK (mime IN ('image/jpeg', 'image/png', 'image/webp')),
      created_at TEXT NOT NULL,
      uploaded_by_id TEXT,
      uploaded_by_name TEXT,
      content BLOB NOT NULL,
      preview BLOB,
      archived_at TEXT,
      PRIMARY KEY (order_id, id)
    );
  `);
  const columns = db.prepare('PRAGMA table_info(service_order_photos)').all();
  if (!columns.some(({ name }) => name === 'uploaded_by_id')) {
    db.exec('ALTER TABLE service_order_photos ADD COLUMN uploaded_by_id TEXT');
  }
  if (!columns.some(({ name }) => name === 'uploaded_by_name')) {
    db.exec('ALTER TABLE service_order_photos ADD COLUMN uploaded_by_name TEXT');
  }
  if (!columns.some(({ name }) => name === 'preview')) {
    db.exec('ALTER TABLE service_order_photos ADD COLUMN preview BLOB');
  }
  if (!columns.some(({ name }) => name === 'archived_at')) {
    db.exec('ALTER TABLE service_order_photos ADD COLUMN archived_at TEXT');
  }
  const list = db.prepare(`
    SELECT id, stage, body_part_id AS bodyPartId, created_at AS createdAt, name, mime, length(content) AS size,
      uploaded_by_id AS uploadedById, uploaded_by_name AS uploadedByName, preview IS NOT NULL AS hasPreview
    FROM service_order_photos WHERE order_id = ? AND archived_at IS NULL ORDER BY created_at DESC, rowid DESC
  `);
  const insert = db.prepare(`
    INSERT INTO service_order_photos (order_id, id, stage, body_part_id, name, mime, created_at, uploaded_by_id, uploaded_by_name, content, preview)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `);
  const get = db.prepare('SELECT mime, content FROM service_order_photos WHERE order_id = ? AND id = ? AND archived_at IS NULL');
  const getPreview = db.prepare(`SELECT CASE WHEN preview IS NULL THEN mime ELSE 'image/webp' END AS mime,
    coalesce(preview, content) AS content FROM service_order_photos WHERE order_id = ? AND id = ? AND archived_at IS NULL`);
  const photoStage = db.prepare('SELECT stage FROM service_order_photos WHERE order_id = ? AND id = ? AND archived_at IS NULL');
  const removePhoto = db.prepare('DELETE FROM service_order_photos WHERE order_id = ? AND id = ?');
  const archivePhoto = db.prepare('UPDATE service_order_photos SET archived_at = ? WHERE order_id = ? AND id = ?');
  const move = db.prepare('UPDATE service_order_photos SET order_id = ? WHERE order_id = ?');
  const remove = db.prepare('DELETE FROM service_order_photos WHERE order_id = ?');

  return {
    list: (orderId) => list.all(orderId).map((row) => ({ ...row, hasPreview: Boolean(row.hasPreview) })),
    get(orderId, id, { preview = false } = {}) {
      const photo = (preview ? getPreview : get).get(orderId, id);
      if (!photo) throw new RequestError(404, 'Фотография не найдена.');
      return photo;
    },
    hasPhoto(orderId, id, stage) {
      const photo = photoStage.get(orderId, id);
      return Boolean(photo && (!stage || photo.stage === stage));
    },
    removeIntakePhoto(orderId, id, { archiveAt } = {}) {
      const photo = photoStage.get(orderId, id);
      if (!photo) throw new RequestError(404, 'Фотография не найдена.');
      if (photo.stage !== 'intake') throw new RequestError(409, 'В приёмке можно удалить только фотографии приёмки.');
      if (archiveAt) archivePhoto.run(archiveAt, orderId, id);
      else removePhoto.run(orderId, id);
    },
    move: (from, to) => move.run(to, from),
    remove: (orderId) => remove.run(orderId),
    add(orderId, input, now, account) {
      if (!stages.has(input.stage)) throw new RequestError(400, 'Выберите этап для фотографии.');
      const name = optionalText(input.name, 'имя фотографии', 180).normalize('NFC');
      if (!name || /[/\\:\u0000-\u001f\u007f]/.test(name)) throw new RequestError(400, 'Проверьте имя фотографии.');
      const bodyPartId = optionalText(input.bodyPartId, 'деталь кузова', 100) || null;
      const content = photoContent(input);
      const mime = imageMime(content);
      const preview = previewContent(input.previewBase64, content.length);
      const id = randomUUID();
      const uploadedById = account?.id ?? account?.login ?? null;
      const uploadedByName = account?.name ?? account?.fullName ?? null;
      insert.run(orderId, id, input.stage, bodyPartId, name, mime, now, uploadedById, uploadedByName, content, preview);
      return { id, stage: input.stage, bodyPartId, createdAt: now, name, mime, size: content.length, uploadedById, uploadedByName, hasPreview: Boolean(preview) };
    },
  };
}
