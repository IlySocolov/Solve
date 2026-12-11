import { createCipheriv, randomBytes } from 'node:crypto';
import { isIP } from 'node:net';
import { domainToASCII } from 'node:url';
import { cameraSourceProviders } from '../shared/camera-source-providers.mjs';
import { normalizedPlate, optionalText, plateKey, RequestError, requireText, storedOrderStatus } from './orders.mjs';

const sourceModes = ['none', 'bay-anpr', 'gate-anpr'];
const regions = ['europe', 'asia', 'north-america', 'other'];
const eventTypes = ['entry', 'plate', 'exit', 'video-lost', 'video-restored'];
const demoChannels = [
  ...Array.from({ length: 8 }, (_, index) => ({ id: `cam-${index + 1}`, name: `Камера ${index + 1}`, role: 'bay' })),
  ...Array.from({ length: 8 }, (_, index) => ({ id: `nvr-${index + 1}`, name: `Регистратор · канал ${index + 1}`, role: 'bay' })),
  { id: 'gate-anpr', name: 'ANPR-камера на въезде', role: 'gate' },
];
const byDemoChannel = new Map(demoChannels.map((channel) => [channel.id, channel]));
const recordId = /^[a-f\d]{8}-[a-f\d]{4}-[a-f\d]{4}-[a-f\d]{4}-[a-f\d]{12}$/i;
const sourceId = /^[a-z\d][a-z\d._:-]{0,119}$/i;
const externalUrl = /^(?:https?|rtsps?):\/\/([^/?#]+)/i;
const externalSchemes = ['http:', 'https:', 'rtsp:', 'rtsps:'];
const domainLabel = /^[a-z\d](?:[a-z\d-]{0,61}[a-z\d])?$/i;
const plainObject = (value) => value && typeof value === 'object' && !Array.isArray(value);
const parse = (row) => row ? JSON.parse(row.document) : null;

function initialSettings() {
  return { revision: 0, generation: 0, teamId: '', region: '', sources: [], gateChannelId: '', mappings: [],
    appKeyEncrypted: null, secretKeyEncrypted: null, status: 'needs_setup', checkedAt: null, error: '' };
}

function pictureState(bayId, channelId, generation) {
  return { bayId, channelId, generation, online: null, occupancy: 'unknown', passageId: null,
    entryAt: null, plateAt: null, exitAt: null, plate: null, movementAt: null, signalAt: null };
}

function vehicleOrders(orders = []) {
  const active = new Map();
  for (const order of orders) {
    if (!order.bayId || storedOrderStatus(order) !== 'in_progress' || order.completedAt) continue;
    const bayOrders = active.get(order.bayId) ?? [];
    bayOrders.push({ id: order.id, number: order.number, plate: order.plate || null });
    active.set(order.bayId, bayOrders);
  }
  return active;
}

function comparison(occupancy, plate, orders) {
  if (occupancy === 'unknown') return 'unknown';
  if (occupancy === 'free') return orders.length ? 'order_without_vehicle' : 'matched';
  if (!orders.length) return 'vehicle_without_order';
  if (!plate || !orders.some((order) => order.plate)) return 'plate_unconfirmed';
  return orders.some((order) => order.plate && plateKey(order.plate) === plateKey(plate)) ? 'matched' : 'plate_mismatch';
}

function validatedUrl(value, label, { optional = false, schemes = externalSchemes, maxLength = 2048 } = {}) {
  const address = optional ? optionalText(value, label, maxLength) : requireText(value, label, maxLength);
  if (!address) return '';
  const match = externalUrl.exec(address);
  const url = match && URL.parse(address);
  if (!url?.hostname || /[\s\p{Cc}\p{Cf}\\]/u.test(address) || match[1].includes('@') || url.username || url.password ||
    !schemes.includes(url.protocol)) {
    const protocols = schemes.map((scheme) => scheme.slice(0, -1).toUpperCase()).join(' / ');
    throw new RequestError(400, `Укажите ${label} с протоколом ${protocols} без логина и пароля.`, 'CAMERA_SOURCE_URL_INVALID');
  }
  return address;
}

function recorderHost(value, maxLength) {
  const address = requireText(value, 'адрес регистратора', maxLength ?? 254);
  if (isIP(address) === 4) return address;
  if (address.startsWith('[') && address.endsWith(']') && !address.includes('%') && isIP(address.slice(1, -1)) === 6) {
    return address.toLowerCase();
  }
  const hostname = /[\s\p{Cc}\p{Cf}:/@?#%\\[\]]/u.test(address) ? '' : domainToASCII(address);
  const name = hostname.replace(/\.$/, '');
  if (name.length <= 253 && !isIP(name) && name.split('.').every((label) => domainLabel.test(label))) return hostname.toLowerCase();
  throw new RequestError(400, 'Укажите IP-адрес или имя регистратора без протокола, порта, пути и учётных данных.', 'CAMERA_SOURCE_HOST_INVALID');
}

function recorderNumber(value, label, maximum, maxLength = 16) {
  const text = typeof value === 'string' ? value.trim() : Number.isSafeInteger(value) ? String(value) : '';
  const number = Number(text);
  if (text.length > maxLength || !/^\d+$/.test(text) || !Number.isSafeInteger(number) || number < 1 || number > maximum) {
    throw new RequestError(400, `Проверьте поле «${label}».`, 'CAMERA_SOURCE_FIELD_INVALID');
  }
  return String(number);
}

function profiledSource(source) {
  const { provider, method, details: input } = source;
  const methods = typeof provider === 'string' && Object.hasOwn(cameraSourceProviders, provider) && cameraSourceProviders[provider].methods;
  const selected = methods && typeof method === 'string' && Object.hasOwn(methods, method) && methods[method];
  if (!selected || !plainObject(input)) {
    throw new RequestError(400, 'Выберите способ подключения камеры и заполните его настройки.', 'CAMERA_SOURCE_PROFILE_INVALID');
  }
  const fields = new Map(selected.fields.map((field) => [field.key, field]));
  if (Object.keys(input).some((key) => !fields.has(key))) {
    throw new RequestError(400, 'Проверьте поля выбранного способа подключения камеры.', 'CAMERA_SOURCE_PROFILE_INVALID');
  }
  const archive = fields.get('archiveUrl');
  const archiveUrl = archive ? validatedUrl(input.archiveUrl, 'ссылку на архив', { optional: true, maxLength: archive.maxLength }) : '';
  const archiveDetails = archive ? { archiveUrl } : {};
  if (selected.kind === 'links' || selected.kind === 'stream-url') {
    const { maxLength, schemes } = fields.get('liveUrl');
    const liveUrl = validatedUrl(input.liveUrl, 'ссылку на прямой эфир', { maxLength, schemes });
    return { provider, method, details: { liveUrl, ...archiveDetails }, liveUrl, archiveUrl };
  }
  if (selected.kind === 'recorder') {
    const host = recorderHost(input.host, fields.get('host').maxLength);
    const port = recorderNumber(input.port == null || input.port === '' ? 554 : input.port, 'Порт', 65535, fields.get('port').maxLength);
    const channel = recorderNumber(input.channel, 'Канал', Number.MAX_SAFE_INTEGER, fields.get('channel').maxLength);
    const stream = input.stream == null || input.stream === '' ? 'main' : input.stream;
    if (!fields.get('stream').options?.some(({ value }) => value === stream)) {
      throw new RequestError(400, 'Выберите доступный поток регистратора.', 'CAMERA_SOURCE_FIELD_INVALID');
    }
    const path = provider === 'hikvision' ? `/Streaming/channels/${channel}${stream === 'main' ? '01' : '02'}`
      : `/cam/realmonitor?channel=${channel}&subtype=${{ main: '0', sub: '1', sub2: '2' }[stream]}`;
    const liveUrl = `rtsp://${host}:${port}${path}`;
    return { provider, method, details: { host, port, channel, stream, ...archiveDetails }, liveUrl, archiveUrl };
  }
  const { urlField } = selected;
  const { maxLength, schemes } = fields.get(urlField);
  const liveUrl = validatedUrl(input[urlField], 'ссылку на веб-просмотр', { maxLength, schemes });
  const includesArchive = fields.has('archiveOnPage');
  if (includesArchive && Object.hasOwn(input, 'archiveOnPage') && typeof input.archiveOnPage !== 'boolean') {
    throw new RequestError(400, 'Проверьте отметку об архиве на странице.', 'CAMERA_SOURCE_FIELD_INVALID');
  }
  const archiveOnPage = includesArchive && input.archiveOnPage === true;
  return { provider, method, details: { [urlField]: liveUrl, ...(includesArchive && { archiveOnPage }), ...archiveDetails },
    liveUrl, archiveUrl: archiveUrl || (archiveOnPage ? liveUrl : '') };
}

function validatedSources(value, saved = []) {
  if (!Array.isArray(value) || value.length > 64) throw new RequestError(400, 'Добавьте не более 64 источников камер.');
  const ids = new Set();
  const savedById = new Map(saved.map((source) => [source.id, source]));
  return value.map((source) => {
    if (!plainObject(source)) throw new RequestError(400, 'Проверьте источник камеры.');
    const id = requireText(source.id, 'идентификатор источника', 120);
    if (!sourceId.test(id) || ids.has(id)) throw new RequestError(400, 'У каждого источника камеры должен быть свой идентификатор.');
    ids.add(id);
    const name = requireText(source.name, 'название источника', 120);
    if (['provider', 'method', 'details'].some((key) => Object.hasOwn(source, key))) {
      return { id, name, ...profiledSource(source) };
    }
    if (savedById.get(id)?.provider) {
      throw new RequestError(409, 'Способ подключения камеры изменился. Обновите страницу и повторите сохранение.', 'CAMERA_SOURCE_PROFILE_CHANGED');
    }
    return { id, name,
      liveUrl: validatedUrl(source.liveUrl, 'ссылку на прямой эфир'),
      archiveUrl: validatedUrl(source.archiveUrl, 'ссылку на архив', { optional: true }) };
  });
}

function legacyChannels({ sources = [], gateChannelId, mappings }) {
  const sourceIds = new Set(sources.map(({ id }) => id));
  const channels = new Map();
  if (gateChannelId && !sourceIds.has(gateChannelId)) channels.set(gateChannelId, { id: gateChannelId, name: gateChannelId, role: 'gate' });
  for (const { channelId } of mappings) {
    if (!sourceIds.has(channelId)) channels.set(channelId, { id: channelId, name: channelId, role: 'bay' });
  }
  return channels;
}

function selectorChannels(config, emulator) {
  const channels = new Map((emulator ? demoChannels : []).map((channel) => [channel.id, channel]));
  for (const [id, channel] of legacyChannels(config)) {
    if (!channels.has(id)) channels.set(id, channel);
  }
  for (const { id, name } of config.sources ?? []) channels.set(id, { id, name });
  return [...channels.values()];
}

function validatedMappings(value, bays, gateChannelId, allowedChannel) {
  if (!Array.isArray(value) || value.length > Math.min(256, bays.length)) {
    throw new RequestError(400, 'Проверьте список привязок камер к постам.');
  }
  const bayIds = new Set(bays.map(({ id }) => id));
  const usedBays = new Set();
  const usedChannels = new Set();
  return value.map((mapping) => {
    if (!plainObject(mapping)) throw new RequestError(400, 'Проверьте привязку камеры.');
    const bayId = requireText(mapping.bayId, 'пост', 100);
    const channelId = requireText(mapping.channelId, 'канал камеры или регистратора', 120);
    const plateSource = mapping.plateSource ?? 'none';
    if (!bayIds.has(bayId) || usedBays.has(bayId)) throw new RequestError(409, 'Выберите действующий пост без повторов.');
    if (channelId === gateChannelId || !allowedChannel(channelId, 'bay') || usedChannels.has(channelId)) {
      throw new RequestError(409, 'Выберите отдельный канал камеры для каждого поста.');
    }
    if (!sourceModes.includes(plateSource) || (plateSource === 'gate-anpr' && !gateChannelId)) {
      throw new RequestError(400, 'Выберите доступный источник госномера для поста.');
    }
    usedChannels.add(channelId);
    usedBays.add(bayId);
    return { bayId, channelId, plateSource };
  });
}

function sameMappings(previous, next) {
  if (previous.length !== next.length) return false;
  const byBay = new Map(previous.map((mapping) => [mapping.bayId, mapping]));
  return next.every(({ bayId, channelId, plateSource }) => {
    const saved = byBay.get(bayId);
    return saved?.channelId === channelId && saved.plateSource === plateSource;
  });
}

function encrypt(value, key, field) {
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', key, iv).setAAD(Buffer.from(`solve-camera:${field}`));
  const data = Buffer.concat([cipher.update(value, 'utf8'), cipher.final()]);
  return Buffer.concat([iv, cipher.getAuthTag(), data]).toString('base64');
}

export function createBranchCameraPlugin(db, { secretKey } = {}) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS branch_camera_settings (
      singleton INTEGER PRIMARY KEY CHECK (singleton = 1),
      document TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS branch_camera_observations (
      bay_id TEXT PRIMARY KEY,
      document TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS branch_camera_events (
      event_id TEXT PRIMARY KEY,
      bay_id TEXT NOT NULL,
      document TEXT NOT NULL
    );
  `);
  const settingsRow = db.prepare('SELECT document FROM branch_camera_settings WHERE singleton = 1');
  const saveSettings = db.prepare(`INSERT INTO branch_camera_settings VALUES (1, ?)
    ON CONFLICT(singleton) DO UPDATE SET document = excluded.document`);
  const readBay = db.prepare('SELECT document FROM branch_camera_observations WHERE bay_id = ?');
  const saveBay = db.prepare(`INSERT INTO branch_camera_observations VALUES (?, ?)
    ON CONFLICT(bay_id) DO UPDATE SET document = excluded.document`);
  const existingEvent = db.prepare('SELECT document FROM branch_camera_events WHERE event_id = ?');
  const insertEvent = db.prepare('INSERT INTO branch_camera_events VALUES (?, ?, ?)');
  const latestEvents = db.prepare('SELECT document FROM branch_camera_events ORDER BY rowid DESC LIMIT 30');
  const settings = () => parse(settingsRow.get()) ?? initialSettings();

  function encryptionKey() {
    const key = typeof secretKey === 'function' ? secretKey() : secretKey;
    if (!(key instanceof Uint8Array) || key.byteLength !== 32) {
      throw new RequestError(503, 'Хранилище ключей подключения камер недоступно.');
    }
    return key;
  }

  function connectionsFor(config, bays) {
    if (!bays) return config.mappings;
    const ids = new Set(bays.map(({ id }) => id));
    return config.mappings.filter(({ bayId }) => ids.has(bayId));
  }

  function connection({ bays, emulator, forRegistry = false } = {}) {
    const config = settings();
    if (forRegistry && emulator === false) {
      return { status: config.sources?.length ? 'ready' : 'needs_setup', checkedAt: null, error: '' };
    }
    const hasConfiguration = connectionsFor(config, bays).length > 0 && !(emulator === false && config.status === 'ready');
    return { status: hasConfiguration ? config.status : 'needs_setup', checkedAt: config.checkedAt, error: config.error };
  }

  function state({ bays = [], orders = [], emulator = false, includeSettings = true } = {}) {
    const config = settings();
    const liveSettings = connection({ bays, emulator });
    const active = vehicleOrders(orders);
    const bayInfo = new Map(bays.map((bay) => [bay.id, bay.name]));
    const facts = connectionsFor(config, bays).map(({ bayId, channelId }) => {
      const last = parse(readBay.get(bayId));
      const sameChannel = last?.channelId === channelId;
      const observation = sameChannel ? last : pictureState(bayId, channelId, config.generation);
      const live = liveSettings.status === 'ready' && observation.generation === config.generation;
      const occupancy = live && observation.online ? observation.occupancy : 'unknown';
      const matchingOrders = active.get(bayId) ?? [];
      return { bayId, bayName: bayInfo.get(bayId), occupancy,
        signal: live ? observation.online === true ? 'online' : observation.online === false ? 'offline' : 'awaiting' : 'awaiting',
        entryAt: observation.entryAt, plateAt: observation.plateAt, exitAt: observation.exitAt,
        plate: observation.plate, movementAt: observation.movementAt, signalAt: observation.signalAt,
        comparison: comparison(occupancy, observation.plate, matchingOrders), orders: matchingOrders };
    });
    const result = { emulator, connection: liveSettings, facts };
    if (!includeSettings) return result;
    const { revision, teamId, region, sources = [], gateChannelId, mappings, appKeyEncrypted, secretKeyEncrypted } = config;
    return { ...result, config: { revision, teamId, region, sources, gateChannelId, mappings,
      appKeyMask: appKeyEncrypted ? '••••••••' : '', secretKeyMask: secretKeyEncrypted ? '••••••••' : '' },
    channels: selectorChannels(config, emulator), recentEvents: latestEvents.all().map(parse) };
  }

  function save(draft, context = {}) {
    const { bays = [], emulator = false } = context;
    if (!plainObject(draft)) throw new RequestError(400, 'Проверьте настройки камер.');
    const previous = settings();
    if (draft.revision !== undefined && draft.revision !== previous.revision) {
      throw new RequestError(409, 'Настройки камер изменились. Обновите страницу и повторите сохранение.', 'CAMERA_SETTINGS_CHANGED');
    }
    const teamId = optionalText(draft.teamId ?? previous.teamId, 'идентификатор команды Hik-Connect', 120);
    const region = optionalText(draft.region ?? previous.region, 'регион команды', 40);
    if (region && !regions.includes(region)) throw new RequestError(400, 'Выберите регион команды Hik-Connect.');
    const updatesSources = Object.hasOwn(draft, 'sources');
    const sources = updatesSources ? validatedSources(draft.sources, previous.sources) : previous.sources ?? [];
    const sourceIds = new Set(sources.map(({ id }) => id));
    const legacy = legacyChannels(previous);
    const allowedChannel = (id, role) => sourceIds.has(id) || (emulator && byDemoChannel.get(id)?.role === role) ||
      legacy.get(id)?.role === role || (!updatesSources && !emulator);
    const gateChannelId = optionalText(draft.gateChannelId ?? previous.gateChannelId, 'канал у ворот', 120);
    if (gateChannelId && !allowedChannel(gateChannelId, 'gate')) {
      throw new RequestError(400, 'Выберите источник ANPR у ворот.');
    }
    const mappings = validatedMappings(draft.mappings ?? previous.mappings, bays, gateChannelId, allowedChannel);
    const next = { ...previous, teamId, region, ...(updatesSources && { sources }), gateChannelId, mappings };
    for (const [field, stored] of [['appKey', 'appKeyEncrypted'], ['secretKey', 'secretKeyEncrypted']]) {
      if (!Object.hasOwn(draft, field)) continue;
      const value = optionalText(draft[field], field, 240);
      next[stored] = value ? encrypt(value, encryptionKey(), field) : null;
    }
    if (JSON.stringify(next) === JSON.stringify(previous)) return state(context);
    const connectionChanged = gateChannelId !== previous.gateChannelId || !sameMappings(previous.mappings, mappings) ||
      teamId !== previous.teamId || region !== previous.region || next.appKeyEncrypted !== previous.appKeyEncrypted ||
      next.secretKeyEncrypted !== previous.secretKeyEncrypted;
    if (connectionChanged || (!emulator && sources.length && !previous.sources?.length)) {
      Object.assign(next, { status: 'needs_setup', checkedAt: null, error: '' });
    }
    saveSettings.run(JSON.stringify({ ...next, revision: previous.revision + 1,
      generation: previous.generation + Number(connectionChanged) }));
    return state(context);
  }

  function check(input, context = {}) {
    const { bays = [], emulator = false, now = new Date().toISOString() } = context;
    if (!plainObject(input) || (input.offline !== undefined && typeof input.offline !== 'boolean')) {
      throw new RequestError(400, 'Проверьте параметры проверки камер.');
    }
    const config = settings();
    if (!connectionsFor(config, bays).length) {
      throw new RequestError(409, 'Привяжите источник камеры хотя бы к одному посту.', 'CAMERA_SETUP_REQUIRED');
    }
    if (!emulator && input.offline) throw new RequestError(400, 'Имитация обрыва связи доступна в демофилиале.');
    const error = emulator && input.offline ? 'Эмулятор камер не ответил. Повторите проверку связи.'
      : !emulator && !config.sources?.length ? 'Проверка Team OpenAPI ожидает подтверждения модели камеры, регистратора и региона.' : '';
    const status = error ? 'error' : emulator ? 'ready' : 'needs_setup';
    saveSettings.run(JSON.stringify({ ...config, checkedAt: now, status, error,
      generation: error ? config.generation + 1 : config.generation }));
    return state(context);
  }

  function recordDemoEvent(input, context = {}) {
    const { bays = [], emulator = false, now = new Date().toISOString() } = context;
    if (!emulator) throw new RequestError(404, 'Эмулятор камер доступен в демонстрационных филиалах.');
    if (!plainObject(input) || !eventTypes.includes(input.type) || typeof input.eventId !== 'string' || !recordId.test(input.eventId)) {
      throw new RequestError(400, 'Выберите тестовое событие камеры.');
    }
    const bayId = requireText(input.bayId, 'пост', 100);
    const { type } = input;
    const eventId = input.eventId.toLowerCase();
    const plate = type === 'plate' ? normalizedPlate(input.plate) : null;
    const expectedDirection = type === 'entry' ? 'in' : type === 'exit' ? 'out' : null;
    const expectedOccupied = type === 'entry' ? true : type === 'exit' ? false : null;
    const direction = input.direction ?? expectedDirection;
    const occupied = input.occupied ?? expectedOccupied;
    if (direction !== expectedDirection || occupied !== expectedOccupied) {
      throw new RequestError(409, 'Направление движения и занятость поста не подтверждают проезд.', 'CAMERA_MOVEMENT_UNCONFIRMED');
    }
    const priorEvent = parse(existingEvent.get(eventId));
    if (priorEvent) {
      if (priorEvent.bayId !== bayId || priorEvent.type !== type || priorEvent.plate !== plate) {
        throw new RequestError(409, 'Идентификатор уже используется для другого события камеры.');
      }
      return state(context);
    }
    const config = settings();
    if (config.status !== 'ready') throw new RequestError(409, 'Сначала проверьте связь с эмулятором камер.', 'CAMERA_CHECK_REQUIRED');
    const mapping = connectionsFor(config, bays).find((item) => item.bayId === bayId);
    if (!mapping) throw new RequestError(409, 'Привяжите канал камеры к выбранному посту.');
    const { channelId, plateSource } = mapping;
    const last = parse(readBay.get(bayId));
    const current = last?.channelId === channelId && last.generation === config.generation
      ? last : pictureState(bayId, channelId, config.generation);
    const next = { ...current };
    let sourceChannelId = channelId;
    if (type === 'video-lost' || type === 'video-restored') {
      next.online = type === 'video-restored';
      next.occupancy = 'unknown';
      next.signalAt = now;
    } else if (current.online === false) {
      throw new RequestError(409, 'Видео недоступно. Восстановите сигнал перед тестовым проездом.', 'CAMERA_VIDEO_OFFLINE');
    } else if (type === 'entry') {
      if (current.occupancy === 'occupied') throw new RequestError(409, 'На посту уже зафиксирован автомобиль. Подтвердите его выезд.');
      Object.assign(next, { occupancy: 'occupied', online: true, passageId: eventId,
        entryAt: now, plateAt: null, exitAt: null, plate: null, movementAt: now });
    } else if (type === 'plate') {
      if (plateSource === 'none') throw new RequestError(409, 'Выберите ANPR-источник госномера для поста.');
      if (current.occupancy !== 'occupied' || !current.passageId) {
        throw new RequestError(409, 'Сначала подтвердите въезд, чтобы привязать номер к этому проезду.', 'CAMERA_PASSAGE_REQUIRED');
      }
      sourceChannelId = plateSource === 'gate-anpr' ? config.gateChannelId : channelId;
      Object.assign(next, { plate, plateAt: now });
    } else {
      if (current.occupancy === 'free') throw new RequestError(409, 'Пост уже отмечен свободным по камере.');
      Object.assign(next, { occupancy: 'free', online: true, exitAt: now, movementAt: now });
    }
    saveBay.run(bayId, JSON.stringify(next));
    insertEvent.run(eventId, bayId, JSON.stringify({ eventId, bayId, type, at: now, plate,
      direction, occupied, passageId: next.passageId, channelId: sourceChannelId, emulator: true }));
    return state(context);
  }

  return { state, save, check, recordDemoEvent, connection };
}
