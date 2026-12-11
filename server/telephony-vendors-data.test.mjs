import assert from 'node:assert/strict';
import { createHash, createHmac } from 'node:crypto';
import test from 'node:test';
import { dataVendors } from './telephony-vendors-data.mjs';

const from = Date.parse('2026-12-03T21:00:00Z');
const to = Date.parse('2026-12-04T20:59:59Z');
const vendor = id => dataVendors.find(entry => entry.id === id);
const json = value => new Response(JSON.stringify(value), { headers: { 'Content-Type': 'application/json' } });
const audio = () => new Response(new Uint8Array([0x49, 0x44, 0x33]), { headers: { 'Content-Type': 'audio/mpeg' } });

test('UIS starts an employee-first outbound call against the selected Call API portal', async () => {
  const { start } = vendor('uis').outbound;
  let active = false;
  await start({ portal: 'comagic', accessToken: 'journal-token' }, { employeeId: '42', callApiToken: 'call-token' }, '+79000000011', {
    requestId: 'callback-1', assertActive: () => { active = true; },
    fetcher: async (target, init) => {
      assert.equal(active, true);
      assert.equal(target, 'https://callapi.comagic.ru/v4.0');
      assert.equal(init.redirect, 'error');
      assert.equal(init.method, 'POST');
      assert.deepEqual(JSON.parse(init.body), { jsonrpc: '2.0', id: 'callback-1', method: 'start.employee_call', params: {
        access_token: 'call-token', external_id: 'callback-1', first_call: 'employee', direction: 'out', switch_at_once: true,
        use_employee_line_number: true, contact: '79000000011', employee: { id: 42 },
      } });
      return json({ result: { data: { call_session_id: 321 } } });
    },
  });
  await assert.rejects(start({ portal: 'uis', accessToken: 'journal-token' }, { employeeId: '42' }, '+79000000011', {
    requestId: 'callback-2', assertActive: () => {},
    fetcher: async (target, init) => {
      assert.equal(target, 'https://callapi.uiscom.ru/v4.0');
      assert.equal(JSON.parse(init.body).params.access_token, 'journal-token');
      return json({ error: { message: 'private upstream detail' } });
    },
  }), error => error.status === 422 && !error.message.includes('private upstream detail'));
});

test('Zadarma makes a single signed callback request without reversing the call legs', async () => {
  const path = '/v1/request/callback/';
  const query = 'from=101&sip=105&to=79000000011';
  const signature = createHmac('sha1', 'secret').update(path + query + createHash('md5').update(query).digest('hex')).digest('hex');
  let active = false;
  let calls = 0;
  await vendor('zadarma').outbound.start({ key: 'key', secret: 'secret' }, { from: '101', sip: '105' }, '+79000000011', {
    assertActive: () => { active = true; },
    fetcher: async (target, init) => {
      calls++;
      assert.equal(active, true);
      assert.equal(target, `https://api.zadarma.com${path}?${query}`);
      assert.equal(init.method ?? 'GET', 'GET');
      assert.equal(init.cache, 'no-store');
      assert.equal(init.headers.Authorization, `key:${Buffer.from(signature).toString('base64')}`);
      return json({ status: 'success', from: 101, to: 79000000011, time: 1435573082 });
    },
  });
  assert.equal(calls, 1);
});

test('Телфин resolves the configured extension before originating a call', async () => {
  const { start } = vendor('telphin').outbound;
  const secret = { appId: 'app-id', appSecret: 'app-secret' };
  const line = { extensionId: '456' };
  const origin = 'https://apiproxy.telphin.ru';
  const steps = [];
  const fetcher = async (target, init) => {
    const url = new URL(target);
    assert.equal(url.origin, origin);
    steps.push(url.pathname);
    if (url.pathname === '/oauth/token') {
      assert.equal(init.method, 'POST');
      assert.equal(init.body.get('grant_type'), 'client_credentials');
      return json({ access_token: 'bearer-token' });
    }
    assert.equal(init.headers.Authorization, 'Bearer bearer-token');
    if (url.pathname === '/api/ver1.0/extension/456/extension/') return json({ id: 456, type: 'phone', status: 'active', name: '003*101' });
    assert.equal(url.pathname, '/api/ver1.0/extension/456/callback/');
    assert.equal(init.method, 'POST');
    assert.deepEqual(JSON.parse(init.body), { src_num: ['003*101'], dst_num: '79000000011' });
    return json({ call_api_id: 'control-id', call_id: 'journal-id' });
  };
  const sourceRequests = ['/oauth/token', '/api/ver1.0/extension/456/extension/'];
  await start(secret, line, '+79000000011', { fetcher, assertActive: () => { steps.push('active'); } });
  assert.deepEqual(steps, [...sourceRequests, 'active', '/api/ver1.0/extension/456/callback/']);
  steps.length = 0;
  const disabled = new Error('plugin disabled during extension lookup');
  await assert.rejects(start(secret, line, '+79000000011', { fetcher, assertActive: () => { throw disabled; } }), error => error === disabled);
  assert.deepEqual(steps, sourceRequests);
});

test('MCN uses the selected account and the employee extension, checking for HTTP acceptance', async () => {
  const { start } = vendor('mcn').outbound;
  const secret = { token: 'test-token', accountId: '12', vpbxId: '22' };
  let active = false;
  const perform = response => start(secret, { fromNumber: '101' }, '+79000000011', {
    assertActive: () => { active = true; },
    fetcher: async (target, init) => {
      assert.equal(active, true);
      assert.equal(target, 'https://vpbx.mcn.ru/api/protected/calls/vpbx/outbound');
      assert.equal(init.method, 'POST');
      assert.equal(init.headers.Authorization, 'Bearer test-token');
      assert.equal(init.headers['x-account-id'], '12');
      assert.deepEqual(JSON.parse(init.body), { timeoutFrom: 30, vpbxId: 22, fromNumber: '101', toNumber: '79000000011' });
      return response;
    },
  });
  await perform(new Response(null, { status: 201 }));
  await assert.rejects(perform(new Response('private upstream detail', { status: 404 })),
    error => error.status === 422 && !error.message.includes('private upstream detail'));
});

test('UIS / CoMagic use the corresponding portal and translate report rows', async () => {
  const { rows, more } = await vendor('uis').history({ portal: 'comagic', accessToken: 'test-token' }, {
    from, to, limit: 3, offset: 3,
    fetcher: async (url, init) => {
      assert.equal(url, 'https://dataapi.comagic.ru/v2.0');
      assert.equal(init.redirect, 'error');
      assert.equal(init.method, 'POST');
      const request = JSON.parse(init.body);
      assert.equal(request.method, 'get.calls_report');
      assert.equal(request.params.access_token, 'test-token');
      assert.equal(request.params.date_from, '2026-12-04 00:00:00');
      assert.equal(request.params.date_till, '2026-12-04 23:59:59');
      assert.equal(request.params.offset, 3);
      return json({ result: { metadata: { total_items: 10 }, data: [
        { id: 123, start_time: '2026-12-04 01:45:00', finish_time: '2026-12-04 01:45:15',
          direction: 'in', contact_phone_number: '79001234567', is_lost: true, talk_duration: 0, total_duration: 15 },
      ] } });
    },
  });
  assert.equal(more, true);
  assert.deepEqual(rows, [{ id: '123', createdAt: '2026-12-03T22:45:00.000Z', endedAt: '2026-12-03T22:45:15.000Z',
    direction: 'incoming', phone: '79001234567', status: 'missed', talkSeconds: 0, durationSeconds: 15 }]);
  await assert.rejects(vendor('uis').history({ portal: 'uis', accessToken: 'denied' }, {
    from, to, limit: 1, fetcher: async (url) => {
      assert.equal(url, 'https://dataapi.uiscom.ru/v2.0');
      return json({ error: { code: -32602, message: 'do-not-include-token' } });
    },
  }), error => error.status === 422 && !error.message.includes('do-not-include-token'));
});

test('UIS / CoMagic use the full recording or a supported leg without passing account credentials', async () => {
  const provider = vendor('uis');
  const secret = { portal: 'uis', accessToken: 'test-token' };
  const base = { start_time: '2026-12-04 01:45:00', finish_time: '2026-12-04 01:45:15', direction: 'in',
    contact_phone_number: '79001234567', talk_duration: 11 };
  const full = 'https://media.comagic.ru/321/record-1';
  const { rows } = await provider.history(secret, { from, to, limit: 3, fetcher: async (_url, init) => {
    assert.ok(['communication_id', 'call_records', 'full_record_file_link'].every(field => JSON.parse(init.body).params.fields.includes(field)));
    return json({ result: { data: [
      { ...base, id: 123, communication_id: 321, call_records: ['leg'], full_record_file_link: full },
      { ...base, id: 456, communication_id: 654, call_records: ['../other', 'leg'], full_record_file_link: 'https://example.test/654/record-2' },
      { ...base, id: 789, communication_id: '0/other', call_records: ['leg'], full_record_file_link: 'https://media.comagic.ru.example.test/1/record-3' },
    ] } });
  } });
  const leg = 'https://app.comagic.ru/system/media/talk/654/leg/';
  assert.deepEqual(rows.map(row => row.recording), [{ ref: full, available: true }, { ref: leg, available: true }, undefined]);
  const unavailable = new Response('gone', { status: 410 });
  for (const [ref, result] of [[full, audio()], [leg, unavailable]]) {
    assert.equal(await provider.recording(secret, ref, { fetcher: async (target, init) => {
      assert.equal(target, ref);
      assert.equal(init.redirect, 'error');
      assert.equal(init.headers, undefined);
      return result;
    } }), result.ok ? result : null);
  }
  assert.equal(unavailable.bodyUsed, true);
  for (const ref of ['https://media.comagic.ru@other.test/1/record', 'http://media.comagic.ru/1/record', 'https://media.comagic.ru/other-api']) {
    assert.equal(await provider.recording(secret, ref, { fetcher: () => assert.fail('invalid recording URL') }), null);
  }
});

test('Zadarma signs the exact URL query and reads each call direction with local account times', async () => {
  const urls = [];
  const fetcher = async (target, init) => {
    const url = new URL(target);
    urls.push(url);
    assert.equal(url.origin, 'https://api.zadarma.com');
    const query = url.search.slice(1);
    const digest = createHash('md5').update(query).digest('hex');
    const message = url.pathname + query + digest;
    const signatureHex = createHmac('sha1', 'test-secret').update(message).digest('hex');
    assert.equal(init.headers.Authorization, `test-key:${Buffer.from(signatureHex).toString('base64')}`);
    if (url.pathname === '/v1/info/timezone/') return json({ status: 'success', timezone: 'UTC+5:30' });
    assert.equal(url.pathname, '/v1/statistics/pbx/');
    assert.equal(url.searchParams.get('start'), '2026-12-04 02:30:00');
    assert.match(query, /start=2026-12-04\+02%3A30%3A00/);
    const callType = url.searchParams.get('call_type');
    if (!callType) return json({ status: 'success', stats: [] });
    return json({ status: 'success', stats: [{ call_id: callType === 'in' ? '1.0001' : '1.0002',
      callstart: '2026-12-04 03:00:00', clid: 79001234567, destination: 74951234567, disposition: 'no answer', seconds: 0 }] });
  };
  const provider = vendor('zadarma');
  const secret = { key: 'test-key', secret: 'test-secret' };
  assert.deepEqual(await provider.history(secret, { from, to, limit: 1, checking: true, fetcher }), { rows: [] });
  assert.equal(urls.length, 2);
  const page = await provider.history(secret, { from, to, limit: 50, fetcher });
  assert.equal(urls.length, 5);
  assert.deepEqual(page.rows, [
    { id: '1.0001', createdAt: '2026-12-03T21:30:00.000Z', direction: 'incoming', phone: '79001234567', status: 'missed', talkSeconds: 0 },
    { id: '1.0002', createdAt: '2026-12-03T21:30:00.000Z', direction: 'outgoing', phone: '74951234567', status: 'no-answer', talkSeconds: 0 },
  ]);
});

test('Zadarma preserves decimal recording IDs, signs lookup, and only downloads its audio URLs', async () => {
  const provider = vendor('zadarma');
  const secret = { key: 'test-key', secret: 'test-secret' };
  const id = '1439981389.2702774';
  const { rows } = await provider.history(secret, { from, to, limit: 20, fetcher: async target => {
    const url = new URL(target);
    if (url.pathname === '/v1/info/timezone/') return json({ status: 'success', timezone: 'UTC+3' });
    const incoming = url.searchParams.get('call_type') === 'in';
    return new Response(`{"status":"success","stats":[{"call_id":${id},"callstart":"2026-12-04 03:00:00",` +
      `"clid":79001234567,"destination":74951234567,"disposition":"answered","seconds":10,"is_recorded":${incoming}}]}`);
  } });
  assert.equal(rows[0].id, String(Number(id)));
  assert.deepEqual(rows.map(row => row.recording), [{ ref: id, available: true }, undefined]);
  const query = `call_id=${id}`;
  const path = '/v1/pbx/record/request/';
  const signature = createHmac('sha1', secret.secret).update(path + query + createHash('md5').update(query).digest('hex')).digest('hex');
  const audioUrl = 'https://api.zadarma.com/v1/pbx/record/download/NjM3M..NzM2Mg/1-1458313316.343456-100.mp3';
  const expectedAudio = audio();
  for (const [link, shouldDownload] of [[audioUrl, true], [audioUrl.replace('api.zadarma.com', 'other.test'), false],
    ['https://api.zadarma.com/v1/other/', false]]) {
    const result = await provider.recording(secret, id, { fetcher: async (target, init) => {
      assert.equal(init.redirect, 'error');
      if (target === `https://api.zadarma.com${path}?${query}`) {
        assert.equal(init.headers.Authorization, `test-key:${Buffer.from(signature).toString('base64')}`);
        return json({ status: 'success', link });
      }
      assert.equal(shouldDownload, true);
      assert.equal(target, audioUrl);
      assert.equal(init.headers, undefined);
      return expectedAudio;
    } });
    assert.equal(result, shouldDownload ? expectedAudio : null);
  }
  const notFound = new Response('not found', { status: 404 });
  assert.equal(await provider.recording(secret, id, { fetcher: async () => notFound }), null);
  assert.equal(notFound.bodyUsed, true);
});

test('Telphin obtains a trusted application token before reading UTC call history', async () => {
  let requests = 0;
  const { rows } = await vendor('telphin').history({ appId: 'ID', appSecret: 'test secret' }, {
    from, to, limit: 20, offset: 40,
    fetcher: async (target, init) => {
      const url = new URL(target);
      requests++;
      assert.equal(url.origin, 'https://apiproxy.telphin.ru');
      if (requests === 1) {
        assert.equal(url.pathname, '/oauth/token');
        assert.equal(init.method, 'POST');
        assert.equal(init.body.get('grant_type'), 'client_credentials');
        assert.equal(init.body.get('client_secret'), 'test secret');
        return json({ access_token: 'test-bearer-token' });
      }
      assert.equal(url.pathname, '/api/ver1.0/client/@me/call_history/');
      assert.equal(url.searchParams.get('start_datetime'), '2026-12-03 21:00:00');
      assert.equal(url.searchParams.get('page'), '3');
      assert.equal(init.headers.Authorization, 'Bearer test-bearer-token');
      return json({ call_history: [{ call_uuid: 'test-call', flow: 'out', init_time_gmt: '2026-12-03 22:00:00',
        hangup_time_gmt: '2026-12-03 22:00:30', from_username: '4991*222', to_username: '79001234567',
        result: 'bridged', duration: 30, bridged_duration: 20, client_owner_id: 12,
        cdr: [null, { record_uuid: '../other' }, { record_uuid: '30-7FD1F974054E11E68FD30968F8BBCB45' }] }] });
    },
  });
  assert.equal(requests, 2);
  assert.deepEqual(rows[0], { id: 'test-call', createdAt: '2026-12-03T22:00:00.000Z', endedAt: '2026-12-03T22:00:30.000Z',
    direction: 'outgoing', phone: '79001234567', status: 'answered', durationSeconds: 30, talkSeconds: 20,
    recording: { ref: { clientId: '12', recordId: '30-7FD1F974054E11E68FD30968F8BBCB45' }, available: true } });
  const expectedAudio = audio();
  assert.equal(await vendor('telphin').recording({ appId: 'ID', appSecret: 'test secret' }, rows[0].recording.ref, {
    fetcher: async (target, init) => {
      if (target === 'https://apiproxy.telphin.ru/oauth/token') return json({ access_token: 'test-bearer-token' });
      assert.equal(target, 'https://apiproxy.telphin.ru/api/ver1.0/client/12/record/30-7FD1F974054E11E68FD30968F8BBCB45');
      assert.equal(init.redirect, 'error');
      assert.equal(init.headers.Authorization, 'Bearer test-bearer-token');
      return expectedAudio;
    },
  }), expectedAudio);
  assert.equal(await vendor('telphin').recording({}, { clientId: '../other', recordId: 'record' }, {
    fetcher: () => assert.fail('invalid Telphin path'),
  }), null);
});

test('MCN reads scoped call-log pages and binds both account and PBX IDs', async () => {
  const provider = vendor('mcn');
  const secret = { token: 'test-mcn-token', accountId: '12345', vpbxId: '54321' };
  const { rows, more } = await provider.history(secret, {
    from, to, limit: 3, offset: 3,
    fetcher: async (target, init) => {
      const url = new URL(target);
      assert.equal(url.origin, 'https://integration.mcn.ru');
      assert.equal(url.pathname, '/api-proxy/protected/api/account/call_log/');
      assert.deepEqual(Object.fromEntries(url.searchParams), { account_id: '12345', vpbx_id: '54321',
        date_from: '2026-12-04', date_to: '2026-12-04', request_detailed: '0', limit: '3', offset: '3' });
      assert.equal(init.headers.Authorization, 'Bearer test-mcn-token');
      assert.equal(init.headers['x-account-id'], '12345');
      return json({ success: 1, records: [{ callid: 'test-call', type: 'inb', status: 'NOANSWER', date: '2026-12-04 10:50:00',
        end_date: '2026-12-04 10:50:10', talktime: 0, waittime: 10, src_num: '79001234567', dst_num: '101' }] });
    },
  });
  assert.equal(more, false);
  assert.deepEqual(rows[0], { id: 'test-call', createdAt: '2026-12-04T07:50:00.000Z', endedAt: '2026-12-04T07:50:10.000Z',
    direction: 'incoming', phone: '79001234567', status: 'missed', durationSeconds: 10, talkSeconds: 0 });
  await assert.rejects(provider.history({ ...secret, accountId: '12?invalid=other' }, { from, to, limit: 1,
    fetcher: () => assert.fail('invalid account should never reach the provider'),
  }), { status: 422 });
});

test('MCN recording lookup uses the call ID without promising every completed call has a recording', async () => {
  const provider = vendor('mcn');
  const secret = { token: 'test-mcn-token', accountId: '12345', vpbxId: '54321' };
  const id = '19-1782927846.12192332';
  const { rows } = await provider.history(secret, { from, to, limit: 2, fetcher: async () =>
    json({ success: 1, records: [{ callid: id, type: 'inb', status: 'ANSWER', date: '2026-12-04 10:50:00',
      end_date: '2026-12-04 10:50:10', talktime: 5, src_num: '79001234567', dst_num: '101' }] }) });
  assert.deepEqual(rows[0].recording, { ref: id, available: false });
  const expectedAudio = audio();
  assert.equal(await provider.recording(secret, rows[0].recording.ref, { fetcher: async (target, init) => {
    const url = new URL(target);
    assert.equal(url.origin + url.pathname, 'https://vpbx.mcn.ru/api/protected/files/call');
    assert.deepEqual(Object.fromEntries(url.searchParams), { callId: id, vpbxId: '54321', accountId: '12345' });
    assert.equal(init.redirect, 'error');
    assert.equal(init.headers.Authorization, 'Bearer test-mcn-token');
    assert.equal(init.headers['x-account-id'], '12345');
    return expectedAudio;
  } }), expectedAudio);
});
