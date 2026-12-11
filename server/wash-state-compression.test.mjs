import assert from 'node:assert/strict';
import { once } from 'node:events';
import { createServer, get } from 'node:http';
import { test } from 'node:test';
import { gunzipSync } from 'node:zlib';
import { createWorkspace } from './crm-workspace.mjs';

async function fixture(t, branchEnterprise) {
  const workspace = createWorkspace(':memory:', { branchEnterprise });
  const server = createServer((request, response) => {
    const url = new URL(request.url, 'http://127.0.0.1');
    void workspace.handle(request, response, url, {
      requireServiceSession: () => ({ account: { role: 'owner' } }),
      presentState: state => ({ ...state, marker: 'Проверка варианта JSON' }),
    });
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(async () => {
    await new Promise(resolve => server.close(resolve));
    workspace.close();
  });
  return (path, acceptEncoding) => new Promise((resolve, reject) => {
    const options = {
      hostname: '127.0.0.1', port: server.address().port, path,
      headers: acceptEncoding === undefined ? {} : { 'Accept-Encoding': acceptEncoding },
    };
    const request = get(options, async response => {
      try {
        const chunks = [];
        for await (const chunk of response) chunks.push(chunk);
        resolve({ status: response.statusCode, headers: response.headers, data: Buffer.concat(chunks) });
      } catch (reason) { reject(reason); }
    });
    request.on('error', reject);
  });
}

test('wash state negotiates gzip and returns exactly the same server-filtered JSON', async t => {
  const request = await fixture(t, 'wash');
  const path = '/api/state?enterprise=wash';
  const ordinary = await request(path);
  assert.equal(ordinary.status, 200);
  assert.equal(ordinary.headers['content-encoding'], undefined);
  assert.equal(ordinary.headers.vary, 'Accept-Encoding');
  assert.equal(ordinary.headers['cache-control'], 'no-store');
  assert.equal(ordinary.headers['x-content-type-options'], 'nosniff');
  assert.equal(JSON.parse(ordinary.data).marker, 'Проверка варианта JSON');

  for (const encoding of ['gzip', 'br, GZIP; q=0.8', 'br, *;q=0.3', 'gzip;q=1.000']) {
    const response = await request(path, encoding);
    assert.equal(response.status, 200, encoding);
    assert.equal(response.headers['content-encoding'], 'gzip', encoding);
    assert.equal(response.headers.vary, 'Accept-Encoding', encoding);
    assert.equal(response.headers['cache-control'], ordinary.headers['cache-control'], encoding);
    assert.equal(response.headers['x-content-type-options'], ordinary.headers['x-content-type-options'], encoding);
    assert.equal(response.headers['content-type'], ordinary.headers['content-type'], encoding);
    assert.deepEqual(gunzipSync(response.data), ordinary.data, encoding);
  }

  for (const encoding of ['br', 'identity', 'gzip;q=0', '*;q=1, GZIP;q=0.000', 'gzip;q=invalid', '*;q=0']) {
    const response = await request(path, encoding);
    assert.equal(response.status, 200, encoding);
    assert.equal(response.headers['content-encoding'], undefined, encoding);
    assert.equal(response.headers.vary, 'Accept-Encoding', encoding);
    assert.deepEqual(response.data, ordinary.data, encoding);
  }

  const health = await request('/api/health', 'gzip');
  assert.equal(health.status, 200);
  assert.equal(health.headers['content-encoding'], undefined);
  assert.equal(health.headers.vary, undefined);
});

test('service state retains its existing plain JSON response', async t => {
  const request = await fixture(t, 'service');
  const response = await request('/api/state?enterprise=service', 'gzip');
  assert.equal(response.status, 200);
  assert.equal(response.headers['content-encoding'], undefined);
  assert.equal(response.headers.vary, undefined);
  assert.equal(JSON.parse(response.data).enterprise, 'service');
});
