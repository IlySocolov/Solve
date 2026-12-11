import assert from 'node:assert/strict';
import { createHash, createHmac } from 'node:crypto';
import test from 'node:test';
import { pbxVendors } from './telephony-vendors-pbx.mjs';

const history = Object.fromEntries(pbxVendors.map(vendor => [vendor.id, vendor.history]));
const recording = Object.fromEntries(pbxVendors.map(vendor => [vendor.id, vendor.recording]));
const outbound = Object.fromEntries(pbxVendors.map(vendor => [vendor.id, vendor.outbound.start]));
const from = Date.parse('2026-12-03T21:00:00Z');
const to = Date.parse('2026-12-04T21:00:00Z');
const page = { from, to, limit: 1, offset: 0 };

test('MANGO OFFICE enqueues one signed callback from the configured extension', async () => {
  const secret = { code: 'fixture-code', signingKey: 'fixture-signing-key' };
  const requestId = 'solve-unique-callback';
  const actions = [];
  await outbound.mango(secret, { extension: '0012' }, '+79000000011', { requestId,
    assertActive() { actions.push('authorize'); },
    fetcher: async (target, options) => {
      actions.push('send');
      assert.equal(target, 'https://app.mango-office.ru/vpbx/commands/callback');
      assert.equal(options.method, 'POST');
      assert.equal(options.redirect, 'error');
      const { json, sign, vpbx_api_key: code } = Object.fromEntries(options.body);
      assert.equal(code, secret.code);
      assert.deepEqual(JSON.parse(json), { command_id: requestId, from: { extension: '0012' }, to_number: '79000000011' });
      assert.equal(sign, createHash('sha256').update(secret.code + json + secret.signingKey).digest('hex'));
      return new Response(null, { status: 200 });
    },
  });
  assert.deepEqual(actions, ['authorize', 'send']);
  await assert.rejects(outbound.mango(secret, { extension: '12' }, '+79000000011', { requestId, assertActive() {},
    fetcher: async () => Response.json({ details: secret.signingKey }, { status: 403 }),
  }), (error) => error.status === 422 && !error.message.includes(secret.signingKey));
});

test('Новофон starts a non-predictive callback with the configured SIP identity and signed GET', async () => {
  const secret = { key: 'fixture-key', secret: 'fixture-secret' };
  const path = '/v1/request/callback/';
  const query = 'from=012&sip=012&to=79000000011';
  const order = [];
  await outbound.novofon(secret, { subscriber: '012' }, '+79000000011', {
    assertActive() { order.push('authorize'); },
    fetcher: async (target, request) => {
      order.push('send');
      assert.equal(target, 'https://api.novofon.com' + path + '?' + query);
      assert.equal(request.method ?? 'GET', 'GET');
      assert.equal(request.redirect, 'error');
      const md5 = createHash('md5').update(query).digest('hex');
      const hex = createHmac('sha1', secret.secret).update(path + query + md5).digest('hex');
      assert.equal(request.headers.Authorization, secret.key + ':' + Buffer.from(hex).toString('base64'));
      return Response.json({ status: 'success', time: 1435573082 });
    },
  });
  assert.deepEqual(order, ['authorize', 'send']);
});

test('Новофон 2.0 starts an employee call with the configured DID and handles JSON-RPC rejection', async () => {
  const secret = { accessToken: 'fixture-data-token' };
  const line = { employeeId: '12', callerId: '+74950000011', callToken: 'fixture-call-token' };
  const requestId = 'solve-unique-callback';
  const attempt = (response, settings = line) => {
    let active = false;
    return outbound['novofon-data'](secret, settings, '+79000000011', {
      requestId, assertActive() { active = true; },
      fetcher: async (url, request) => {
        assert.ok(active);
        assert.equal(url, 'https://callapi-jsonrpc.novofon.ru/v4.0');
        assert.equal(request.method, 'POST');
        assert.equal(request.redirect, 'error');
        assert.deepEqual(JSON.parse(request.body), {
          jsonrpc: '2.0', id: requestId, method: 'start.employee_call', params: {
            access_token: settings.callToken || secret.accessToken, first_call: 'employee', switch_at_once: true,
            virtual_phone_number: '74950000011', contact: '79000000011', direction: 'out',
            employee: { id: 12 }, external_id: requestId,
          },
        });
        return Response.json({ jsonrpc: '2.0', id: requestId, ...response });
      },
    });
  };
  await attempt({ result: { data: { call_session_id: 123 } } });
  await attempt({ result: { data: { call_session_id: 123 } } }, { ...line, callToken: undefined });
  await assert.rejects(attempt({ error: { code: -32003, message: secret.accessToken } }),
    (error) => error.status === 422 && !error.message.includes(secret.accessToken));
  await assert.rejects(attempt({ error: { code: -32029 } }), { status: 429 });
});

test('MANGO OFFICE verifies signed access with a report key and normalizes extended history', async () => {
  const requests = [];
  const fetcher = async (target, options) => {
    const url = new URL(target);
    requests.push(url.pathname);
    assert.equal(url.origin, 'https://app.mango-office.ru');
    assert.equal(options.redirect, 'error');
    assert.equal(options.method, 'POST');
    assert.equal(options.body.get('vpbx_api_key'), 'fixture-code');
    const json = options.body.get('json');
    assert.equal(options.body.get('sign'), createHash('sha256').update(`fixture-code${json}fixture-signing-key`).digest('hex'));
    const query = JSON.parse(json);
    if (url.pathname === '/vpbx/stats/calls/request/') {
      assert.deepEqual(query, { start_date: '2026-12-04T00:00:00+03:00', end_date: '2026-12-04T23:59:59+03:00', limit: 1, offset: 0, context_type: [1, 2] });
      return Response.json({ key: 'fixture-report' });
    }
    assert.equal(url.pathname, '/vpbx/stats/calls/result/');
    assert.deepEqual(query, { key: 'fixture-report' });
    return Response.json({ result: 1000, status: 'complete', data: [{ list: [{
      entry_id: 'history-id', context_type: 1, context_status: 1, caller_number: '79000000000',
      context_start_time: (from + 5_000) / 1_000, duration: 10, talk_duration: 6,
      context_calls: [{ recording_id: [], members: [{ recording_id: ['private-record'] }] }],
    }] }] });
  };
  const secret = { code: 'fixture-code', signingKey: 'fixture-signing-key' };
  assert.deepEqual(await history.mango(secret, { ...page, fetcher, checking: true }), { rows: [] });
  assert.equal(requests.length, 1);
  const result = await history.mango(secret, { ...page, fetcher });
  assert.deepEqual(result, { more: true, rows: [{ id: 'history-id', createdAt: '2026-12-03T21:00:05.000Z',
    endedAt: '2026-12-03T21:00:15.000Z', direction: 'incoming', status: 'answered', phone: '79000000000',
    durationSeconds: 10, talkSeconds: 6, recording: { ref: { id: 'private-record' }, available: true },
  }] });
  assert.equal(requests.length, 3);
});

test('Новофон signs the exact PHP-compatible encoded query and reads separate incoming and outgoing calls', async () => {
  const directions = [];
  const fetcher = async (target, options) => {
    const url = new URL(target);
    assert.equal(url.origin, 'https://api.novofon.com');
    if (url.pathname === '/v1/info/timezone/') {
      assert.equal(options.headers.Authorization, 'fixture-key:OGMxYTFlZDFjNGY5Yjg0YTdiZWZhM2EwZmFjZDhhODU5MTJiZTg1Ng==');
      return Response.json({ status: 'success', timezone: 'UTC+5:30' });
    }
    assert.equal(url.pathname, '/v1/statistics/pbx/');
    const type = url.searchParams.get('call_type');
    directions.push(type);
    assert.equal(url.search, `?call_type=${type}&end=2026-12-05+02%3A29%3A59&limit=1&skip=0&start=2026-12-04+02%3A30%3A00&version=2`);
    return Response.json({ status: 'success', stats: [{
      call_id: type, callstart: '2026-12-04 11:00:05', clid: '79111111111', destination: '79222222222',
      disposition: type === 'in' ? 'no answer' : 'answered', seconds: 15, is_recorded: type === 'out',
    }] });
  };
  const { rows, more } = await history.novofon({ key: 'fixture-key', secret: 'fixture-secret' }, { ...page, fetcher });
  assert.deepEqual(directions, ['in', 'out']);
  assert.equal(more, true);
  assert.deepEqual(rows.map(({ direction, phone, status, createdAt, talkSeconds }) => [direction, phone, status, createdAt, talkSeconds]), [
    ['incoming', '79111111111', 'missed', '2026-12-04T05:30:05.000Z', 0],
    ['outgoing', '79222222222', 'answered', '2026-12-04T05:30:05.000Z', 15],
  ]);
  assert.equal(rows[0].recording, undefined);
  assert.deepEqual(rows[1].recording, { ref: { id: 'out' }, available: true });
});

test('Новофон 2.0 reads account time zone and checks permission to read the call report', async () => {
  const secret = { accessToken: 'fixture-token' };
  const fetcher = async (target, options) => {
    assert.equal(target, 'https://dataapi-jsonrpc.novofon.ru/v2.0');
    assert.equal(options.method, 'POST');
    const { jsonrpc, id, method, params } = JSON.parse(options.body);
    assert.equal(params.access_token, secret.accessToken);
    if (method === 'get.account') return Response.json({ jsonrpc, id, result: { data: [{ timezone: 'Europe/Moscow' }] } });
    assert.equal(method, 'get.calls_report');
    assert.equal(params.date_from, '2026-12-04 00:00:00');
    assert.equal(params.date_till, '2026-12-04 23:59:59');
    assert.equal(params.limit, 1);
    assert.equal(params.offset, 0);
    for (const field of ['full_record_file_link', 'communication_id', 'call_records']) assert.ok(params.fields.includes(field));
    return Response.json({ jsonrpc, id, result: { metadata: { total_items: 1 }, data: [{
      id: 1, direction: 'out', is_lost: false, start_time: '2026-12-04 12:00:00',
      finish_time: '2026-12-04 12:00:30', clean_talk_duration: 20, total_duration: 30,
      contact_phone_number: '79000000000', full_record_file_link: 'https://media.novofon.ru/private',
    }] } });
  };
  const result = await history['novofon-data'](secret, { ...page, fetcher, checking: true });
  assert.deepEqual(result, { more: false, rows: [{ id: '1', createdAt: '2026-12-04T09:00:00.000Z',
    endedAt: '2026-12-04T09:00:30.000Z', direction: 'outgoing', status: 'answered', phone: '79000000000',
    durationSeconds: 30, talkSeconds: 20, recording: { ref: { url: 'https://media.novofon.ru/private' }, available: true },
  }] });
  const reject = async () => Response.json({ error: { code: -32003, message: secret.accessToken } });
  await assert.rejects(history['novofon-data'](secret, { ...page, fetcher: reject, checking: true }), error => {
    assert.equal(error.status, 422);
    assert.doesNotMatch(error.message, /fixture-token/u);
    return true;
  });
});

const testAudio = () => new Response(new Uint8Array([0x49, 0x44, 0x33]), { headers: { 'Content-Type': 'audio/mpeg' } });

test('MANGO OFFICE resolves one-time media using signed POST, then a token-free GET on its documented host', async () => {
  const secret = { code: 'fixture-code', signingKey: 'fixture-signing-key' };
  const urls = [];
  const fetcher = async (target, options) => {
    urls.push(target);
    if (urls.length === 1) {
      const { method, redirect, body } = options;
      assert.equal(method, 'POST');
      assert.equal(redirect, 'manual');
      assert.equal(body.get('vpbx_api_key'), secret.code);
      const json = body.get('json');
      assert.deepEqual(JSON.parse(json), { recording_id: 'private-record', action: 'play' });
      assert.equal(body.get('sign'), createHash('sha256').update(secret.code + json + secret.signingKey).digest('hex'));
      return new Response(null, { status: 302, headers: { location: 'https://files.mango-office.ru/one-time-link' } });
    }
    assert.equal(options.method, undefined);
    assert.equal(options.redirect, 'error');
    assert.equal(options.headers.Authorization, undefined);
    assert.equal(options.body, undefined);
    return testAudio();
  };
  const response = await recording.mango(secret, { id: 'private-record' }, { fetcher });
  assert.equal(response.headers.get('content-type'), 'audio/mpeg');
  assert.deepEqual(urls, ['https://app.mango-office.ru/vpbx/queries/recording/post/', 'https://files.mango-office.ru/one-time-link']);
});

test('MANGO OFFICE does not fetch recording redirects to a different host, port or protocol', async () => {
  const secret = { code: 'fixture-code', signingKey: 'fixture-signing-key' };
  for (const location of ['https://files.mango-office.ru.example/record', 'https://files.mango-office.ru:444/record',
    'http://files.mango-office.ru/record', 'https://key@files.mango-office.ru/record']) {
    let requests = 0;
    const fetcher = async () => {
      assert.equal(++requests, 1);
      return new Response(null, { status: 302, headers: { location } });
    };
    await assert.rejects(recording.mango(secret, { id: 'private-record' }, { fetcher }), /неподдерживаемый адрес/u);
    assert.equal(requests, 1);
  }
});

test('Новофон asks for a short-lived URL and fetches media only from a listed host without credentials', async () => {
  const secret = { key: 'fixture-key', secret: 'fixture-secret' };
  let requests = 0;
  const fetcher = async (target, options) => {
    if (++requests === 1) {
      assert.equal(target, 'https://api.novofon.com/v1/pbx/record/request/?call_id=private-record&lifetime=180');
      assert.match(options.headers.Authorization, /^fixture-key:/u);
      assert.equal(options.redirect, 'error');
      return Response.json({ status: 'success', link: 'https://api.novofon.com/v1/pbx/record/download/signed/record.mp3' });
    }
    assert.equal(target, 'https://api.novofon.com/v1/pbx/record/download/signed/record.mp3');
    assert.equal(options.headers.Authorization, undefined);
    assert.equal(options.redirect, 'error');
    return testAudio();
  };
  assert.equal((await recording.novofon(secret, { id: 'private-record' }, { fetcher })).status, 200);
  assert.equal(requests, 2);
  const badLink = () => Response.json({ status: 'success', link: 'https://api.novofon.com/v1/info/balance/' });
  await assert.rejects(recording.novofon(secret, { id: 'private-record' }, { fetcher: badLink }), /неподдерживаемый адрес/u);
});

test('Новофон 2.0 fetches validated storage URLs without the Data API token and handles expired files', async () => {
  const secret = { accessToken: 'fixture-token' };
  const ref = { url: 'https://app.novofon.ru/system/media/talk/18/fixture/' };
  const fetcher = async (target, options) => {
    assert.equal(target, ref.url);
    assert.equal(options.headers.Authorization, undefined);
    assert.equal(options.redirect, 'error');
    return new Response(null, { status: 404 });
  };
  assert.equal(await recording['novofon-data'](secret, ref, { fetcher }), null);
  const shouldNotFetch = () => assert.fail('invalid storage reference was fetched');
  assert.equal(await recording['novofon-data'](secret, { url: 'https://app.novofon.ru/unrelated' }, { fetcher: shouldNotFetch }), null);
  assert.equal(await recording['novofon-data'](secret, { url: 'https://media.novofon.ru:444/private' }, { fetcher: shouldNotFetch }), null);
});
