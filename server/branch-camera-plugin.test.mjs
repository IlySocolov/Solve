import assert from 'node:assert/strict';
import { randomBytes, randomUUID } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import { test } from 'node:test';
import { cameraSourceProviders } from '../shared/camera-source-providers.mjs';
import { createBranchCameraPlugin } from './branch-camera-plugin.mjs';

const bays = [{ id: 'wash-1', name: 'Пост 1' }, { id: 'wash-2', name: 'Пост 2' }];
const context = { emulator: true, bays, now: '2026-12-06T08:00:00.000Z' };
const sample = { teamId: 'SOLVE-DEMO', region: 'europe', gateChannelId: 'gate-anpr', mappings: [
  { bayId: 'wash-1', channelId: 'cam-1', plateSource: 'gate-anpr' },
  { bayId: 'wash-2', channelId: 'nvr-2', plateSource: 'bay-anpr' },
] };
const namedSources = [
  { id: 'named-gate', name: 'Ворота', liveUrl: 'http://10.1.1.4/view' },
  { id: 'nvr:bay-1', name: 'Канал регистратора', liveUrl: 'rtsp://192.168.10.2:554/stream', archiveUrl: 'https://camera.example/archive' },
];
const namedMapping = { bayId: 'wash-1', channelId: namedSources[1].id, plateSource: 'gate-anpr' };

function prepare(t) {
  const db = new DatabaseSync(':memory:');
  t.after(() => db.close());
  return { db, camera: createBranchCameraPlugin(db, { secretKey: randomBytes(32) }) };
}

test('Hik-Connect settings remain scoped and expose credentials only as masks', (t) => {
  const first = prepare(t);
  const second = prepare(t);
  assert.throws(() => first.camera.check({}, context), { code: 'CAMERA_SETUP_REQUIRED' });
  const saved = first.camera.save({ ...sample, appKey: 'example-app-key', secretKey: 'example-private-key' }, context);
  assert.equal(saved.connection.status, 'needs_setup');
  assert.equal(saved.config.revision, 1);
  assert.equal(saved.config.appKeyMask, '••••••••');
  assert.equal(saved.config.secretKeyMask, '••••••••');
  assert.doesNotMatch(JSON.stringify(saved), /example-(?:app|private)-key|Encrypted/);
  const persisted = first.db.prepare('SELECT document FROM branch_camera_settings').get().document;
  assert.doesNotMatch(persisted, /example-(?:app|private)-key/);
  assert.equal(first.camera.check({}, context).connection.status, 'ready');
  assert.equal(second.camera.state(context).config.teamId, '');
  assert.deepEqual(Object.keys(first.camera.state({ ...context, includeSettings: false })).sort(), ['connection', 'emulator', 'facts']);
  assert.throws(() => first.camera.save({ revision: 0, teamId: 'Other' }, context), { code: 'CAMERA_SETTINGS_CHANGED' });
  assert.throws(() => first.camera.save({ mappings: [sample.mappings[0], { ...sample.mappings[0], bayId: 'wash-2' }] }, context), { status: 409 });
  assert.equal(first.camera.state(context).config.teamId, sample.teamId);
});

test('direction, presence and ANPR are distinct and lost video makes camera facts uncertain', (t) => {
  const { camera } = prepare(t);
  camera.save(sample, context);
  camera.check({}, context);
  const orders = [
    { id: 'order-1', number: 87, bayId: 'wash-1', status: 'in_progress', plate: 'X000XX 77' },
    { id: 'order-2', number: 88, bayId: 'wash-2', status: 'scheduled', plate: 'A101BC 77' },
  ];
  const live = { ...context, orders };
  const event = (type, extra = {}, bayId = 'wash-1') => camera.recordDemoEvent({ eventId: randomUUID(), bayId, type, ...extra }, live);

  assert.throws(() => event('entry', { direction: 'out', occupied: true }), { code: 'CAMERA_MOVEMENT_UNCONFIRMED' });
  assert.throws(() => event('entry', { direction: 'in', occupied: false }), { code: 'CAMERA_MOVEMENT_UNCONFIRMED' });
  assert.throws(() => event('plate', { plate: 'А123ВС 77' }), { code: 'CAMERA_PASSAGE_REQUIRED' });
  const eventId = randomUUID();
  const entered = event('entry', { eventId, direction: 'in', occupied: true });
  assert.deepEqual(entered.facts[0], { bayId: 'wash-1', bayName: 'Пост 1', occupancy: 'occupied', signal: 'online',
    entryAt: context.now, plateAt: null, exitAt: null, plate: null, movementAt: context.now, signalAt: null,
    comparison: 'plate_unconfirmed', orders: [{ id: 'order-1', number: 87, plate: 'X000XX 77' }] });
  assert.equal(event('entry', { eventId }).recentEvents.length, 1);
  assert.throws(() => event('exit', { eventId }), { status: 409 });

  const read = event('plate', { plate: 'А123ВС 77' });
  assert.equal(read.facts[0].plate, 'А123ВС 77');
  assert.equal(read.facts[0].plateAt, context.now);
  assert.equal(read.facts[0].comparison, 'plate_mismatch');
  assert.equal(read.recentEvents[0].channelId, 'gate-anpr');
  assert.equal(read.recentEvents[0].passageId, eventId);
  assert.equal(camera.state({ ...live, orders: [ { ...orders[0], plate: 'a123bc77' }, orders[1] ] }).facts[0].comparison, 'matched');
  assert.equal(event('entry', {}, 'wash-2').facts[1].comparison, 'vehicle_without_order');

  const offline = event('video-lost');
  assert.equal(offline.facts[0].occupancy, 'unknown');
  assert.equal(offline.facts[0].signal, 'offline');
  assert.equal(offline.facts[0].comparison, 'unknown');
  assert.equal(offline.facts[0].plate, 'А123ВС 77');
  assert.throws(() => event('exit'), { code: 'CAMERA_VIDEO_OFFLINE' });
  assert.equal(event('video-restored').facts[0].occupancy, 'unknown');
  const departed = event('exit', { direction: 'out', occupied: false });
  assert.equal(departed.facts[0].exitAt, context.now);
  assert.equal(departed.facts[0].occupancy, 'free');
  assert.equal(departed.facts[0].comparison, 'order_without_vehicle');
  assert.equal(event('entry').facts[0].plate, null);
  assert.equal(camera.check({ offline: true }, live).connection.status, 'error');
  assert.equal(camera.check({}, live).facts[0].occupancy, 'unknown');
  assert.equal(orders[0].plate, 'X000XX 77');
});

test('untested real hardware does not report a ready connection or accept emulator events', (t) => {
  const { camera } = prepare(t);
  const real = { ...context, emulator: false };
  camera.save({ ...sample, gateChannelId: 'manual-gate', mappings: [{ ...sample.mappings[0], channelId: 'manual-channel' }] }, real);
  const outcome = camera.check({}, real);
  assert.equal(outcome.connection.status, 'error');
  assert.match(outcome.connection.error, /Team OpenAPI/);
  assert.deepEqual(camera.connection({ ...real, forRegistry: true }), { status: 'needs_setup', checkedAt: null, error: '' });
  assert.deepEqual(outcome.channels, [
    { id: 'manual-gate', name: 'manual-gate', role: 'gate' }, { id: 'manual-channel', name: 'manual-channel', role: 'bay' },
  ]);
  assert.equal(outcome.facts[0].occupancy, 'unknown');
  assert.throws(() => camera.recordDemoEvent({ eventId: randomUUID(), bayId: bays[0].id, type: 'entry' }, real), { status: 404 });
});

test('named URL sources are private configuration and do not verify a real camera connection', (t) => {
  const { camera } = prepare(t);
  const real = { ...context, emulator: false };
  const request = t.mock.method(globalThis, 'fetch', () => assert.fail('Saving or checking a source must never make a network request'));
  const configured = camera.save({ sources: namedSources, gateChannelId: namedSources[0].id, mappings: [namedMapping] }, real);
  assert.deepEqual(configured.config.sources, [{ ...namedSources[0], archiveUrl: '' }, namedSources[1]]);
  assert.equal(configured.config.teamId, '');
  assert.equal(configured.config.region, '');
  assert.deepEqual(configured.channels, namedSources.map(({ id, name }) => ({ id, name })));
  const checked = camera.check({}, real);
  assert.deepEqual(checked.connection, { status: 'needs_setup', checkedAt: real.now, error: '' });
  assert.deepEqual(camera.connection({ ...real, forRegistry: true }), { status: 'ready', checkedAt: null, error: '' });
  const facts = camera.state({ ...real, includeSettings: false });
  assert.deepEqual(Object.keys(facts).sort(), ['connection', 'emulator', 'facts']);
  assert.doesNotMatch(JSON.stringify(facts), /https?:|rtsps?:|camera\.example|192\.168/);
  assert.equal(facts.facts[0].occupancy, 'unknown');
  assert.equal(facts.facts[0].signal, 'awaiting');
  assert.equal(request.mock.callCount(), 0);
});

test('a demo checks named sources and records bay and gate events without credentials', (t) => {
  const db = new DatabaseSync(':memory:');
  t.after(() => db.close());
  const camera = createBranchCameraPlugin(db);
  const sources = [namedSources[0], { ...namedSources[1], liveUrl: 'rtsps://camera.example/secure' }];
  const saved = camera.save({ sources, gateChannelId: sources[0].id, mappings: [namedMapping] }, context);
  assert.ok(saved.channels.some(({ id, role }) => id === 'cam-1' && role === 'bay'));
  assert.ok(saved.channels.some(({ id, name }) => id === sources[1].id && name === sources[1].name));
  assert.equal(camera.connection({ ...context, forRegistry: true }).status, 'needs_setup');
  assert.equal(camera.check({}, context).connection.status, 'ready');
  assert.equal(camera.connection({ bays, emulator: false }).status, 'needs_setup');
  const events = (type, extra = {}) => camera.recordDemoEvent({ eventId: randomUUID(), bayId: bays[0].id, type, ...extra }, context);
  assert.equal(events('entry').recentEvents[0].channelId, sources[1].id);
  const plate = events('plate', { plate: 'А123ВС 77' });
  assert.equal(plate.recentEvents[0].channelId, sources[0].id);
  assert.equal(plate.facts[0].plate, 'А123ВС 77');
  const updated = camera.save({ revision: plate.config.revision, sources: [
    { ...sources[0], name: 'Шлагбаум', archiveUrl: 'https://camera.example/entry-archive' },
    { ...sources[1], liveUrl: 'rtsps://camera.example/alternate' },
    { id: 'named-extra', name: 'Склад', liveUrl: 'https://camera.example/storage' },
  ] }, context);
  assert.deepEqual(updated.connection, plate.connection);
  assert.deepEqual(updated.facts, plate.facts);
  assert.equal(events('exit').facts[0].occupancy, 'free');
  const switched = camera.save({ mappings: [ { ...namedMapping, channelId: 'named-extra' } ] }, context);
  assert.equal(switched.connection.status, 'needs_setup');
  assert.equal(switched.facts[0].occupancy, 'unknown');
});

test('source validation rejects unsafe URLs and invalid references without changing saved settings', (t) => {
  const { camera } = prepare(t);
  const first = camera.save({ sources: namedSources, gateChannelId: namedSources[0].id, mappings: [namedMapping] }, context);
  const invalid = [
    'javascript:alert(1)', 'data:text/html,test', 'file:///path', 'ftp://camera.example/live', '//camera.example/live',
    'https:/camera.example/live', 'https://user:password@camera.example/live', 'https://@camera.example/live',
    'rtsp://user@camera.example/live', 'https://camera.example\\@other.example/live', 'https://camera.example/live feed',
    'https://cam\tera.example/live', `https://camera.example/${'x'.repeat(2048)}`,
  ];
  for (const liveUrl of invalid) {
    assert.throws(() => camera.save({ sources: [{ ...namedSources[0], liveUrl }, namedSources[1]] }, context), { status: 400 });
  }
  assert.throws(() => camera.save({ sources: [{ ...namedSources[0], archiveUrl: 'file:///archive' }, namedSources[1]] }, context),
    { code: 'CAMERA_SOURCE_URL_INVALID' });
  for (const sources of [null, {}, [null], [namedSources[0], namedSources[0]], [{ ...namedSources[0], id: '/invalid' }],
    Array.from({ length: 65 }, (_, index) => ({ ...namedSources[0], id: `cam-${index}` }))]) {
    assert.throws(() => camera.save({ sources }, context), { status: 400 });
  }
  assert.throws(() => camera.save({ sources: [namedSources[0]] }, context), { status: 409 });
  assert.throws(() => camera.save({ sources: [namedSources[1]] }, context), { status: 400 });
  assert.throws(() => camera.save({ sources: namedSources, mappings: [{ ...namedMapping, channelId: 'unknown' }] },
    { ...context, emulator: false }), { status: 409 });
  assert.deepEqual(camera.state(context), first);
  const removed = camera.save({ sources: [], gateChannelId: '', mappings: [] }, context);
  assert.deepEqual(removed.config.sources, []);
  assert.throws(() => camera.check({}, context), { code: 'CAMERA_SETUP_REQUIRED' });
});

test('new settings retain encrypted legacy keys and mapped channels for older clients', (t) => {
  const { camera, db } = prepare(t);
  const real = { ...context, emulator: false };
  const encrypted = () => {
    const config = JSON.parse(db.prepare('SELECT document FROM branch_camera_settings').get().document);
    return [config.appKeyEncrypted, config.secretKeyEncrypted];
  };
  const legacyMapping = { ...sample.mappings[0], channelId: 'legacy-a' };
  const old = camera.save({ ...sample, mappings: [legacyMapping], appKey: 'example-app-key', secretKey: 'example-private-key' }, real);
  assert.equal(camera.check({}, real).connection.status, 'error');
  const oldKeys = encrypted();
  const updated = camera.save({ revision: old.config.revision, sources: namedSources }, real);
  assert.deepEqual(updated.connection, { status: 'needs_setup', checkedAt: null, error: '' });
  assert.equal(updated.config.teamId, sample.teamId);
  assert.equal(updated.config.region, sample.region);
  assert.equal(updated.config.gateChannelId, sample.gateChannelId);
  assert.deepEqual(updated.config.mappings, [legacyMapping]);
  assert.equal(updated.config.appKeyMask, '••••••••');
  assert.equal(updated.config.secretKeyMask, '••••••••');
  assert.deepEqual(encrypted(), oldKeys);
  assert.ok(updated.channels.some(({ id, role }) => id === legacyMapping.channelId && role === 'bay'));
  const savedThroughOldTab = camera.save({ revision: updated.config.revision, mappings: [{ ...legacyMapping, channelId: 'legacy-b' }] }, real);
  assert.deepEqual(savedThroughOldTab.config.sources, updated.config.sources);
  assert.deepEqual(encrypted(), oldKeys);
});

test('all provider methods keep their settings and expose links derived only from the selected profile', (t) => {
  const { camera } = prepare(t);
  const real = { ...context, emulator: false };
  const request = t.mock.method(globalThis, 'fetch', () => assert.fail('Saving a provider profile must never connect to the provider'));
  assert.deepEqual(Object.keys(cameraSourceProviders).sort(), ['dahua', 'ezviz', 'hikvision', 'imou', 'ivideon', 'line', 'trassir', 'url']);
  const viewer = 'https://camera.example/viewer';
  const archive = 'https://camera.example/archive';
  for (const [provider, { methods }] of Object.entries(cameraSourceProviders)) {
    for (const [method, definition] of Object.entries(methods)) {
      const fieldNames = new Set(definition.fields.map(({ key }) => key));
      const archiveDetails = fieldNames.has('archiveUrl') ? { archiveUrl: archive } : {};
      let details;
      let expectedLive;
      if (definition.kind === 'links') {
        expectedLive = 'rtsp://camera.example/live';
        details = { liveUrl: expectedLive, ...archiveDetails };
      } else if (definition.kind === 'stream-url') {
        expectedLive = 'rtsps://camera.example/live';
        details = { liveUrl: expectedLive, ...archiveDetails };
      } else if (definition.kind === 'recorder') {
        expectedLive = provider === 'hikvision' ? 'rtsp://camera.example:554/Streaming/channels/1102'
          : 'rtsp://camera.example:554/cam/realmonitor?channel=11&subtype=1';
        details = { host: 'camera.example', port: '554', channel: '11', stream: 'sub', ...archiveDetails };
      } else {
        assert.equal(definition.kind, 'viewer');
        expectedLive = viewer;
        details = { [definition.urlField]: viewer, ...(fieldNames.has('archiveOnPage') && { archiveOnPage: true }), ...archiveDetails };
      }
      const saved = camera.save({ sources: [{ id: `${provider}-${method}`, name: 'Пост', provider, method, details,
        liveUrl: 'https://other.invalid/tampered', archiveUrl: 'https://other.invalid/tampered' }] }, real);
      const expectedArchive = fieldNames.has('archiveUrl') ? archive : fieldNames.has('archiveOnPage') ? viewer : '';
      const [source] = saved.config.sources;
      assert.deepEqual(source, { id: `${provider}-${method}`, name: 'Пост', provider, method, details,
        liveUrl: expectedLive, archiveUrl: expectedArchive });
      assert.deepEqual(saved.channels, [{ id: source.id, name: source.name }]);
    }
  }
  assert.doesNotMatch(JSON.stringify(camera.state({ ...real, includeSettings: false })), /camera\.example|other\.invalid/);
  assert.equal(request.mock.callCount(), 0);
});

test('direct RTSP and web viewer methods require their stated protocols and keep the archive at the source', (t) => {
  const { camera } = prepare(t);
  const real = { ...context, emulator: false };
  const save = (provider, method, details) => camera.save({ sources: [{ id: 'camera', name: 'Пост', provider, method, details }] }, real);
  const stream = 'rtsp://camera.example/channel';
  const web = 'https://camera.example/view';
  const recordings = 'https://camera.example/archive';
  for (const provider of ['url', 'imou', 'ezviz']) {
    assert.throws(() => save(provider, 'rtsp-url', { liveUrl: web }), { code: 'CAMERA_SOURCE_URL_INVALID' });
    assert.throws(() => save(provider, 'rtsp-url', { liveUrl: 'rtsp://user:password@camera.example/channel' }), { code: 'CAMERA_SOURCE_URL_INVALID' });
    const [source] = save(provider, 'rtsp-url', { liveUrl: stream, archiveUrl: recordings }).config.sources;
    assert.equal(source.liveUrl, stream);
    assert.equal(source.archiveUrl, recordings);
  }
  for (const provider of ['url', 'imou', 'hikvision', 'dahua', 'ezviz']) {
    assert.throws(() => save(provider, 'web', { serverUrl: stream }), { code: 'CAMERA_SOURCE_URL_INVALID' });
    const [sharedViewer] = save(provider, 'web', { serverUrl: web, archiveOnPage: true }).config.sources;
    assert.equal(sharedViewer.liveUrl, web);
    assert.equal(sharedViewer.archiveUrl, web);
    const [separateArchive] = save(provider, 'web', { serverUrl: web, archiveOnPage: true, archiveUrl: recordings }).config.sources;
    assert.equal(separateArchive.archiveUrl, recordings);
  }
});

test('recorder profiles validate hosts, ports and channels and normalize documented defaults', (t) => {
  const { camera } = prepare(t);
  const profile = { id: 'recorder', name: 'Регистратор', provider: 'hikvision', method: 'recorder' };
  const save = (details) => camera.save({ sources: [{ ...profile, details }] }, context).config.sources[0];
  for (const host of ['https://camera.example', 'camera.example:554', 'user@camera.example', 'camera.example/path',
    'camera.example\\path', 'camera..example', '2001:db8::1', '[2001:db8::1]:554', '[fe80::a%eth0]', '0x7f000001']) {
    assert.throws(() => save({ host, channel: 1 }), { code: 'CAMERA_SOURCE_HOST_INVALID' });
  }
  for (const port of [0, -1, 65536, 1.5, '1e2', '99999999']) {
    assert.throws(() => save({ host: 'camera.example', channel: 1, port }), { code: 'CAMERA_SOURCE_FIELD_INVALID' });
  }
  for (const channel of [undefined, 0, '0', 1.5, '1e2', -2, Number.MAX_SAFE_INTEGER + 1]) {
    assert.throws(() => save({ host: 'camera.example', channel }), { code: 'CAMERA_SOURCE_FIELD_INVALID' });
  }
  assert.throws(() => save({ host: 'camera.example', channel: 1, stream: 'third' }), { code: 'CAMERA_SOURCE_FIELD_INVALID' });
  assert.throws(() => save({ host: 'camera.example', channel: 1, stream: 'sub2' }), { code: 'CAMERA_SOURCE_FIELD_INVALID' });
  assert.throws(() => save({ host: 'camera.example', channel: 1, username: 'operator' }), { code: 'CAMERA_SOURCE_PROFILE_INVALID' });
  assert.equal(save({ host: 'CAMERA.example', channel: 1 }).liveUrl, 'rtsp://camera.example:554/Streaming/channels/101');
  assert.equal(save({ host: '[2001:DB8::1]', channel: '02', port: 8554, stream: 'sub' }).liveUrl,
    'rtsp://[2001:db8::1]:8554/Streaming/channels/202');
  assert.equal(save({ host: '192.168.10.11', channel: 3 }).details.port, '554');
  const { config } = camera.save({ sources: [{ ...profile, provider: 'dahua', details: { host: 'camera.example', channel: 1, stream: 'sub2' } }] }, context);
  assert.equal(config.sources[0].liveUrl, 'rtsp://camera.example:554/cam/realmonitor?channel=1&subtype=2');
});

test('viewer profiles require a web URL and prefer the explicitly declared archive over the viewer page', (t) => {
  const { camera } = prepare(t);
  const viewer = 'https://camera.example/viewer';
  const archive = 'https://camera.example/archive';
  for (const [provider, { methods }] of Object.entries(cameraSourceProviders)) {
    for (const [method, definition] of Object.entries(methods)) {
      if (definition.kind !== 'viewer') continue;
      const fieldNames = new Set(definition.fields.map(({ key }) => key));
      const profile = { id: `${provider}-${method}`, name: 'Пост', provider, method };
      const save = (details) => camera.save({ sources: [{ ...profile, details }] }, context).config.sources[0];
      assert.throws(() => save({ [definition.urlField]: 'rtsp://camera.example/live' }), { code: 'CAMERA_SOURCE_URL_INVALID' });
      assert.throws(() => save({ [definition.urlField]: 'https://user:password@camera.example/viewer' }),
        { code: 'CAMERA_SOURCE_URL_INVALID' });
      const otherField = definition.urlField === 'cameraUrl' ? 'serverUrl' : 'cameraUrl';
      assert.throws(() => save({ [definition.urlField]: viewer, [otherField]: viewer }), { code: 'CAMERA_SOURCE_PROFILE_INVALID' });
      assert.equal(save({ [definition.urlField]: viewer }).archiveUrl, '');
      if (fieldNames.has('archiveOnPage')) {
        assert.throws(() => save({ [definition.urlField]: viewer, archiveOnPage: 'true' }), { code: 'CAMERA_SOURCE_FIELD_INVALID' });
        assert.equal(save({ [definition.urlField]: viewer, archiveOnPage: true }).archiveUrl, viewer);
      }
      if (fieldNames.has('archiveUrl')) {
        const samePage = fieldNames.has('archiveOnPage') ? { archiveOnPage: true } : {};
        assert.equal(save({ [definition.urlField]: viewer, ...samePage, archiveUrl: archive }).archiveUrl, archive);
      } else {
        assert.throws(() => save({ [definition.urlField]: viewer, archiveUrl: archive }), { code: 'CAMERA_SOURCE_PROFILE_INVALID' });
      }
    }
  }
});

test('older clients keep generic sources and cannot overwrite a saved source profile with a plain URL', (t) => {
  const { camera } = prepare(t);
  const [legacy] = namedSources;
  const initial = camera.save({ sources: [legacy] }, context).config.sources[0];
  assert.deepEqual(initial, { ...legacy, archiveUrl: '' });
  const typed = { id: legacy.id, name: legacy.name, provider: 'hikvision', method: 'recorder', details: { host: 'cam.example', channel: '1' } };
  const saved = camera.save({ sources: [typed] }, context);
  assert.throws(() => camera.save({ revision: saved.config.revision, sources: [legacy] }, context), { code: 'CAMERA_SOURCE_PROFILE_CHANGED' });
  assert.deepEqual(camera.save({ revision: saved.config.revision, region: 'europe' }, context).config.sources, saved.config.sources);
  for (const profile of [{ ...typed, provider: '__proto__' }, { ...typed, method: 'cameraUrl' }, { ...typed, details: null }]) {
    assert.throws(() => camera.save({ sources: [profile] }, context), { code: 'CAMERA_SOURCE_PROFILE_INVALID' });
  }
});
