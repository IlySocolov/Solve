import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { runInNewContext } from 'node:vm';
import { sendFrontend } from './http.mjs';

const origin = 'https://crm.example.test';
const branch = '/t/demo/b/fe614be0-99f5-4bcf-84b6-dbe43a50ae17/';
const staffBranch = 'fe614be0-99f5-4bcf-84b6-dbe43a50ae17';
const staffPage = '/wash-staff/' + staffBranch;
const photoChunk = '/assets/OrderPhotos-test123.js';
const version = 'fixture1234';
const shell = `/assets/solve-shell-${version}.html`;
const urls = [shell, photoChunk, '/brand/solve-logo.svg', '/solve-workspace.webmanifest'];
const publicWorker = readFileSync(new URL('../public/kuzovtech-sw.js', import.meta.url), 'utf8');

test('admin and wash staff pages offer their own home-screen apps in the initial HTML', () => {
  function page(path) {
    let html;
    const response = {
      writeHead(status) { assert.equal(status, 200); },
      end(body) { html = body; },
    };
    const frontend = resolve(fileURLToPath(new URL('..', import.meta.url)));
    sendFrontend({ method: 'GET' }, response, new URL(path, origin), frontend, true, new URL(origin));
    return html;
  }

  for (const path of ['/admin', '/admin/companies']) {
    const html = page(path);
    assert.match(html, /rel="manifest" href="\/solve-admin\.webmanifest"/);
    assert.match(html, /name="apple-mobile-web-app-capable" content="yes"/);
    assert.match(html, /name="apple-mobile-web-app-title" content="SOLVE Админ"/);
  }
  assert.doesNotMatch(page('/login'), /solve-admin\.webmanifest/);
  const staff = page(staffPage);
  assert.ok(staff.includes('href="/api/wash-staff/' + staffBranch + '/manifest.webmanifest"'));
  assert.match(staff, /name="apple-mobile-web-app-capable" content="yes"/);
  assert.match(staff, /name="apple-mobile-web-app-title" content="SOLVE Сотрудник"/);
  const admin = JSON.parse(readFileSync(new URL('../public/solve-admin.webmanifest', import.meta.url), 'utf8'));
  assert.equal(admin.id, '/admin');
  assert.equal(admin.start_url, '/admin');
  assert.equal(admin.scope, '/admin');
  assert.equal(admin.display, 'standalone');
});

function worker({ rejectInstall = false } = {}) {
  const listeners = new Map();
  const entries = new Map([['solve-crm-shell-obsolete', new Map()],
    ['solve-crm-shell-previous', new Map([['/assets/old-lazy-test123.js', new Response('previous')]])]]);
  const deleted = [];
  let forcedActivation = false;
  let claimedClients = false;
  let online = true;
  const self = {
    location: { origin },
    addEventListener: (type, handler) => listeners.set(type, handler),
    skipWaiting: async () => { forcedActivation = true; },
    clients: { claim: async () => { claimedClients = true; } },
  };
  const caches = {
    keys: async () => [...entries.keys()],
    match: async (path, { cacheName }) => entries.get(cacheName)?.get(path)?.clone(),
    delete: async (name) => { deleted.push(name); return entries.delete(name); },
    open: async (name) => {
      const cache = new Map();
      entries.set(name, cache);
      return { async addAll(requests) {
        if (rejectInstall) throw new Error('Missing release asset');
        const paths = Array.from(requests, (request) => {
          assert.equal(request.credentials, 'omit');
          assert.equal(request.redirect, 'error');
          assert.equal(request.cache, new URL(request.url).pathname.startsWith('/assets/') ? 'default' : 'reload');
          assert.equal(new URL(request.url).origin, origin);
          return new URL(request.url).pathname;
        });
        assert.deepEqual(paths, urls);
        for (const path of paths) cache.set(path, new Response(path));
      } };
    },
  };
  runInNewContext(publicWorker.replace('/* build:precache */ null', JSON.stringify({ version, shell, urls })), {
    self, caches, URL, Request, Response,
    fetch: async () => {
      if (!online) throw new TypeError('Offline');
      return new Response('online');
    },
  });
  function run(type, details = {}) {
    let response;
    listeners.get(type)({ ...details, waitUntil: (value) => { response = value; }, respondWith: (value) => { response = value; } });
    return response;
  }
  return {
    entries, deleted, run,
    offline: () => { online = false; },
    fetch: (path, mode = 'cors', method = 'GET') => run('fetch', { request: { url: new URL(path, origin).href, mode, method } }),
    forcedActivation: () => forcedActivation,
    claimedClients: () => claimedClients,
  };
}

test('offline shell serves built assets and branch navigation without capturing account or photo requests', async () => {
  const instance = worker();
  await instance.run('install');
  assert.equal(instance.forcedActivation(), false);
  await instance.run('activate');
  assert.ok(instance.claimedClients());
  assert.deepEqual(instance.deleted, ['solve-crm-shell-obsolete']);
  let status;
  await instance.run('message', { data: { type: 'SOLVE_SHELL_STATUS' }, ports: [{ postMessage: (data) => { status = data; } }] });
  assert.equal(status.ready, true);
  assert.equal(status.version, version);
  assert.equal(await (await instance.fetch(branch, 'navigate')).text(), 'online');
  instance.offline();
  for (const path of ['/', branch, staffPage, '/t/demo', '/login?workspace=resume']) {
    assert.equal(await (await instance.fetch(path, 'navigate')).text(), shell);
  }
  assert.equal(await (await instance.fetch(photoChunk)).text(), photoChunk);
  assert.equal(await (await instance.fetch('/assets/old-lazy-test123.js')).text(), 'previous');
  instance.entries.set('solve-crm-shell-newer', new Map([['/assets/new-lazy-test123.js', new Response('newer')]]));
  assert.equal(await (await instance.fetch('/assets/new-lazy-test123.js')).text(), 'newer');
  assert.equal(await (await instance.fetch('/assets/old-lazy-test123.js')).text(), 'previous');
  assert.equal(instance.fetch('/api/tenant/session'), undefined);
  assert.equal(instance.fetch('/api' + staffPage + '/session'), undefined);
  assert.equal(instance.fetch('/api' + staffPage + '/stream'), undefined);
  assert.equal(instance.fetch(`/api${branch}orders/test/photos/photo`), undefined);
  assert.equal(instance.fetch(`/api${branch}orders`, 'cors', 'POST'), undefined);
  assert.equal(instance.fetch('/admin', 'navigate'), undefined);
  assert.equal(instance.fetch('https://other.example.test/assets/OrderPhotos-test123.js'), undefined);
});

test('failed shell installation discards the incomplete build without replacing the previous build', async () => {
  const instance = worker({ rejectInstall: true });
  await assert.rejects(instance.run('install'), /Missing release asset/);
  assert.equal(instance.forcedActivation(), false);
  assert.equal(instance.claimedClients(), false);
  assert.ok(instance.entries.has('solve-crm-shell-previous'));
  assert.ok(!instance.entries.has(`solve-crm-shell-${version}`));
});
