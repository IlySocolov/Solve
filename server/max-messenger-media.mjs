import { lookup } from 'node:dns/promises';
import { request } from 'node:https';
import { BlockList, isIPv4 } from 'node:net';

export const MAX_ATTACHMENT_BYTES = 8 * 1024 * 1024;
export const MAX_FILE_READY = 136;
const MAX_FILE_RESERVE = 87;
const MAX_VIDEO_GET = 83;
const MAX_VIDEO_REQUESTS = 3;
const MAX_QUEUED_VIDEOS = 32;
const MAX_UPLOAD_RESPONSE_BYTES = 1024 * 1024;
const uploadHost = 'fu.oneme.ru';
const nonPublic = new BlockList();
for (const [network, bits] of [
  ['0.0.0.0', 8], ['10.0.0.0', 8], ['100.64.0.0', 10], ['127.0.0.0', 8], ['169.254.0.0', 16],
  ['172.16.0.0', 12], ['192.0.0.0', 24], ['192.0.2.0', 24], ['192.88.99.0', 24], ['192.168.0.0', 16],
  ['198.18.0.0', 15], ['198.51.100.0', 24], ['203.0.113.0', 24], ['224.0.0.0', 4], ['240.0.0.0', 4],
]) nonPublic.addSubnet(network, bits);

function error(code, message) {
  return Object.assign(new Error(message), { code });
}

function uploadError() {
  return error('MAX_UPLOAD_FAILED', 'MAX не подтвердил загрузку файла. Сообщение не отправлено.');
}

function fileName(value, fallback = '') {
  if (typeof value !== 'string') return fallback;
  const clean = [...value.normalize('NFC')]
    .filter((character) => character.charCodeAt(0) >= 32 && character.charCodeAt(0) !== 127)
    .join('').replace(/[/\\]/g, '_').trim().slice(0, 180).toWellFormed();
  return clean && clean !== '.' && clean !== '..' ? clean : fallback;
}

function fileType(value, fallback = 'application/octet-stream') {
  if (typeof value !== 'string' || value.length > 127) return fallback;
  const type = value.trim().toLowerCase();
  return /^[a-z0-9!#$&^_.+-]+\/[a-z0-9!#$&^_.+-]+$/.test(type) ? type : fallback;
}

export function normalizeMaxFile(value) {
  const name = fileName(value?.name);
  if (!name || !Buffer.isBuffer(value?.bytes) || !value.bytes.length || value.bytes.length > MAX_ATTACHMENT_BYTES) {
    throw error('MAX_ATTACHMENT_INVALID', 'Выберите один файл размером до 8 МБ.');
  }
  return { name, type: fileType(value.type), bytes: value.bytes };
}

function messageMedia(message) {
  return Array.isArray(message?.attaches)
    ? message.attaches.find((entry) => ['FILE', 'PHOTO', 'VIDEO'].includes(entry?._type))
    : undefined;
}

function mediaUrl(value, allowsHost) {
  if (typeof value !== 'string' || value.length > 8192) return undefined;
  const url = URL.parse(value);
  if (!url || url.protocol !== 'https:' || !allowsHost(url.hostname) || url.port || url.username || url.password || url.hash) return undefined;
  const expires = url.searchParams.get('expires');
  if (expires && /^\d{10,13}$/.test(expires)) {
    const expiresAt = Number(expires) * (expires.length === 10 ? 1000 : 1);
    if (expiresAt <= Date.now()) return undefined;
  }
  return url.href;
}

export function maxMediaPreviewUrl(value, kind) {
  if (kind === 'photo') return mediaUrl(value, (host) => host === 'i.oneme.ru');
  if (kind === 'video') return mediaUrl(value, (host) => host === 'pimg.mycdn.me' || host === 'i.oneme.ru');
  return undefined;
}

export function maxMediaStreamUrl(value) {
  return mediaUrl(value, (host) => /^maxvd\d{1,5}\.okcdn\.ru$/.test(host));
}

function maxVideoStream(data) {
  for (const quality of [720, 1080, 480, 360, 240, 144]) {
    const url = maxMediaStreamUrl(data?.[`MP4_${quality}`]);
    if (url) return url;
  }
  return undefined;
}

export function maxAttachmentMetadata(message) {
  const media = messageMedia(message);
  if (!media) return undefined;
  const kind = media._type === 'PHOTO' ? 'photo' : media._type === 'VIDEO' ? 'video' : undefined;
  const previewUrl = kind === 'photo'
    ? maxMediaPreviewUrl(media.baseUrl, kind) ?? maxMediaPreviewUrl(media.url, kind)
    : maxMediaPreviewUrl(media.thumbnail, kind);
  const streamUrl = kind === 'video' ? maxVideoStream(media) : undefined;
  const size = Number(media.size || 0);
  return {
    name: fileName(media.name, kind === 'photo' ? 'Фото' : kind === 'video' ? 'Видео' : 'Файл MAX'),
    size: Number.isSafeInteger(size) && size >= 0 ? size : 0,
    type: fileType(media.mimeType ?? media.mime ?? media.contentType,
      kind === 'photo' ? 'image/jpeg' : kind === 'video' ? 'video/mp4' : 'application/octet-stream'),
    ...(kind && { kind }),
    ...(previewUrl && { previewUrl }),
    ...(streamUrl && { streamUrl }),
  };
}

function maxUploadUrl(value) {
  if (typeof value !== 'string' || value.length > 8192) throw uploadError();
  const url = new URL(value);
  if (url.protocol !== 'https:' || url.hostname !== uploadHost || url.port || url.username || url.password || url.hash) {
    throw uploadError();
  }
  return url;
}

async function publicAddress(hostname, signal) {
  signal.throwIfAborted();
  const abort = Promise.withResolvers();
  const cancel = () => abort.reject(uploadError());
  signal.addEventListener('abort', cancel, { once: true });
  try {
    const addresses = await Promise.race([lookup(hostname, { all: true, family: 4 }), abort.promise]);
    if (!addresses.length || addresses.some(({ address }) => !isIPv4(address) || nonPublic.check(address))) {
      throw uploadError();
    }
    return addresses[0].address;
  } finally {
    signal.removeEventListener('abort', cancel);
  }
}

async function uploadAtMax(url, file, signal) {
  const address = await publicAddress(url.hostname, signal);
  signal.throwIfAborted();
  await new Promise((resolve, reject) => {
    const transfer = request(url, {
      method: 'POST',
      family: 4,
      agent: false,
      signal,
      lookup(_hostname, _options, callback) { callback(null, address, 4); },
      headers: {
        Origin: 'https://web.max.ru',
        Referer: 'https://web.max.ru/',
        'Accept-Encoding': 'identity',
        'Content-Type': file.type,
        'Content-Length': file.bytes.length,
        'Content-Disposition': `attachment; filename=${encodeURIComponent(file.name)}`,
        'Content-Range': `0-${file.bytes.length - 1}/${file.bytes.length}`,
      },
    }, (response) => {
      const encoding = response.headers['content-encoding'];
      if (response.statusCode !== 200 || Number(response.headers['content-length'] || 0) > MAX_UPLOAD_RESPONSE_BYTES
        || (encoding && encoding !== 'identity')) {
        reject(uploadError());
        transfer.destroy();
        return;
      }
      let total = 0;
      response.on('data', (chunk) => {
        total += chunk.length;
        if (total > MAX_UPLOAD_RESPONSE_BYTES) {
          reject(uploadError());
          transfer.destroy();
        }
      });
      response.on('end', resolve);
      response.on('error', () => reject(uploadError()));
      response.on('aborted', () => reject(uploadError()));
    });
    transfer.on('error', () => reject(uploadError()));
    transfer.end(file.bytes);
  });
}

function fileId(value) {
  if (typeof value === 'number' && !Number.isSafeInteger(value)) return '';
  if (typeof value !== 'number' && typeof value !== 'bigint' && typeof value !== 'string') return '';
  const id = String(value);
  return /^[1-9]\d{0,18}$/.test(id) && BigInt(id) <= (1n << 63n) - 1n ? id : '';
}

export function createMaxMedia(connection, uploadFile = uploadAtMax) {
  const pending = new Map();
  const videoQueue = [];
  const videoAttempts = new Map();
  let activeVideos = 0;
  connection.signal.addEventListener('abort', () => { videoQueue.length = 0; }, { once: true });

  function resolveQueuedVideos() {
    while (activeVideos < MAX_VIDEO_REQUESTS && videoQueue.length && !connection.signal.aborted) {
      const { payload, maySync, onSource } = videoQueue.shift();
      if (!maySync()) continue;
      activeVideos += 1;
      void connection.request(MAX_VIDEO_GET, payload, { optional: true }).then((result) => {
        const source = maxVideoStream(result);
        if (source && maySync() && !connection.signal.aborted) return onSource(source);
      }).catch(() => {
        // The message and poster can still be displayed when MAX has no playable stream.
      }).finally(() => {
        activeVideos -= 1;
        resolveQueuedVideos();
      });
    }
  }

  return {
    prefetchVideo({ message, chatId, messageId, onSource, maySync, live }) {
      const attachment = messageMedia(message);
      if (attachment?._type !== 'VIDEO' || !maySync() || connection.signal.aborted) return;
      const id = fileId(attachment.videoId);
      const token = attachment.token;
      if (!id || typeof token !== 'string' || !/^[A-Za-z0-9._+/=-]{1,2048}$/.test(token)) return;
      const key = `${chatId}:${messageId}`;
      if ((videoAttempts.get(key) ?? 0) > Date.now()) return;
      if (videoQueue.length >= MAX_QUEUED_VIDEOS) {
        if (!live) return;
        videoAttempts.delete(videoQueue.pop().key);
      }
      videoAttempts.delete(key);
      if (videoAttempts.size >= 300) videoAttempts.delete(videoAttempts.keys().next().value);
      videoAttempts.set(key, Date.now() + 60_000);
      const job = { key, payload: { videoId: BigInt(id), token, chatId, messageId }, onSource, maySync };
      if (live) videoQueue.unshift(job);
      else videoQueue.push(job);
      resolveQueuedVideos();
    },
    ready(payload) {
      const upload = pending.get(fileId(payload?.fileId));
      if (!upload) return;
      if (payload.error) upload.reject(uploadError());
      else upload.resolve();
    },
    async upload(file, authorize) {
      const controller = new AbortController();
      const signal = AbortSignal.any([connection.signal, controller.signal, AbortSignal.timeout(60000)]);
      const ready = Promise.withResolvers();
      let id;
      const cancel = () => ready.reject(uploadError());
      try {
        const slot = await connection.request(MAX_FILE_RESERVE, { count: 1 });
        const info = slot.info?.[0];
        id = fileId(info?.fileId);
        if (!id || pending.has(id)) throw uploadError();
        const url = maxUploadUrl(info?.url);
        signal.throwIfAborted();
        pending.set(id, ready);
        signal.addEventListener('abort', cancel, { once: true });
        // The socket may confirm the file before the upload's HTTP response arrives.
        await Promise.all([Promise.resolve().then(async () => {
          await authorize?.();
          signal.throwIfAborted();
          await uploadFile(url, file, signal);
        }), ready.promise]);
        return { _type: 'FILE', fileId: BigInt(id) };
      } catch (reason) {
        if (['MAX_SEND_ACCESS_CHANGED', 'MAX_WORKER_UNAVAILABLE', 'MAX_CONVERSATION_UNKNOWN'].includes(reason?.code)) throw reason;
        if (typeof reason?.code === 'string' && reason.code.startsWith('BRANCH_PLUGIN_')) throw reason;
        throw uploadError();
      } finally {
        signal.removeEventListener('abort', cancel);
        if (pending.get(id) === ready) pending.delete(id);
        controller.abort();
      }
    },
  };
}
