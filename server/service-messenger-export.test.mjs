import assert from 'node:assert/strict';
import { once } from 'node:events';
import { mkdtemp, rmdir, unlink, writeFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { test } from 'node:test';
import { sendWorkspaceExport } from './platform-files.mjs';

async function verifyExport(t, enterprise) {
  const workspace = { db: new DatabaseSync(':memory:') };
  const branch = { id: 'testing-branch', enterprise };
  const privateTables = [
    'service_max_connection', 'service_max_connections', 'service_max_pending_releases', 'service_messenger_max_sends',
    'service_messenger_contact_tags', 'service_messenger_tag_contacts',
    'service_messenger_recipient_notices', 'service_messenger_broadcast_notices', 'service_messenger_notification_reads',
    'service_messenger_provider_reads', 'service_messenger_messages',
    'service_messenger_conversations', 'service_messenger_connections',
  ];
  const marker = 'synthetic MAX data for export regression';
  workspace.db.exec('CREATE TABLE sample_orders (number INTEGER); INSERT INTO sample_orders VALUES (17);');
  for (const table of privateTables) {
    workspace.db.exec(`CREATE TABLE ${table} (value TEXT);`);
    workspace.db.prepare(`INSERT INTO ${table} VALUES (?)`).run(marker);
  }
  const location = await mkdtemp(join(tmpdir(), 'solve-max-export-check-'));
  const snapshot = join(location, 'checked.sqlite');
  const server = createServer((_, response) => {
    void sendWorkspaceExport(response, workspace, branch).catch(() => {
      if (response.headersSent) response.destroy();
      else response.writeHead(500).end();
    });
  });
  server.listen(0, '127.0.0.1');
  t.after(async () => {
    await new Promise((resolve) => server.close(resolve));
    workspace.db.close();
    await unlink(snapshot).catch(() => {});
    await rmdir(location);
  });
  await once(server, 'listening');
  const response = await fetch(`http://127.0.0.1:${server.address().port}`, { signal: AbortSignal.timeout(6000) });
  assert.equal(response.status, 200);
  const bytes = Buffer.from(await response.arrayBuffer());
  assert.equal(bytes.includes(marker), false);
  await writeFile(snapshot, bytes);
  const exported = new DatabaseSync(snapshot, { readOnly: true });
  try {
    assert.deepEqual(exported.prepare("SELECT name FROM sqlite_master WHERE type = 'table' ORDER BY name").all().map(row => row.name), ['sample_orders']);
    assert.equal(exported.prepare('SELECT number FROM sample_orders').get().number, 17);
    assert.equal(workspace.db.prepare('SELECT value FROM service_max_connection').get().value, marker);
  } finally {
    exported.close();
  }
}

test('branch export omits MAX credentials and chats without altering branch data', async (t) => {
  for (const enterprise of ['wash', 'service', 'detailing']) {
    await t.test(enterprise, (branchTest) => verifyExport(branchTest, enterprise));
  }
});
