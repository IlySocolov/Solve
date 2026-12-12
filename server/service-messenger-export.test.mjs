import assert from 'node:assert/strict';
import { once } from 'node:events';
import { mkdtemp, rmdir, unlink, writeFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { test } from 'node:test';
import { createBranchCameraPlugin } from './branch-camera-plugin.mjs';
import { createBranchDashboard } from './branch-dashboard.mjs';
import { createBranchSbpCheckout } from './branch-sbp-checkout.mjs';
import { createBranchSbpSettings } from './branch-sbp-settings.mjs';
import { createBranchTerminalConnection } from './branch-terminal-connection.mjs';
import { createBranchTerminalPayments } from './branch-terminal-payments.mjs';
import { sendWorkspaceExport } from './platform-files.mjs';
import { createWashCheckoutSettings } from './wash-checkout.mjs';

function seedPaymentExport(db, enterprise) {
  const timestamp = '2026-12-11T12:15:00.000Z';
  const qr = Buffer.from('synthetic store payment QR');
  const transferNumber = '79990000001';
  const sellerInn = '771234567890';
  const terminalKey = 'FixturePrivateMerchant';
  const paymentUrl = 'https://qr.nspk.ru/FIXTUREPAYMENTLINK';
  const receipt = JSON.stringify({ printed: true, url: 'https://receipts.example/fixture' });
  const isWash = enterprise === 'wash';
  const staticSettingsTable = isWash ? 'wash_checkout_settings' : 'branch_sbp_settings';
  if (isWash) {
    createWashCheckoutSettings(db);
    db.prepare('UPDATE wash_checkout_settings SET transfer_number = ?, qr_image = ?').run(transferNumber, qr);
  } else {
    createBranchSbpSettings(db).save({ expectedVersion: 0, image: qr });
  }
  const sbp = createBranchSbpCheckout(db, { transact: (operation) => operation(), secretKey: () => Buffer.alloc(32, 5) });
  sbp.saveSettings({ terminalKey, sellerInn, password: 'synthetic-bank-password' });
  const encryptedPassword = Buffer.from(db.prepare('SELECT password FROM branch_sbp_checkout_settings').get().password);
  db.prepare(`INSERT INTO branch_sbp_checkout_operations
    (id, order_id, actor, amount_kopecks, bank_payment_id, provider_url, status, payment_id, created_at, updated_at, expires_at, next_check_at)
    VALUES ('active-sbp', 'order-17', '{}', 1000, 'bank-attempt', ?, 'pending', NULL, ?, ?, ?, 0)`).run(paymentUrl, timestamp, timestamp, timestamp);
  createBranchTerminalConnection(db).pair();
  const tokenHash = Buffer.from(db.prepare('SELECT token_hash AS tokenHash FROM branch_terminal_connection').get().tokenHash);
  createBranchTerminalPayments(db);
  db.prepare(`INSERT INTO branch_terminal_payment_operations (id, client_request_id, order_id, expected_updated_at, actor,
    amount_kopecks, receipt_snapshot, bank_status, receipt_status, bank_reference, payment_id, receipt, created_at, updated_at)
    VALUES ('paid-card', 'device-request', 'order-17', ?, '{}', 2000, '{}', 'approved', 'issued', 'bank-ref', 'payment-17', ?, ?, ?)`)
    .run(timestamp, receipt, timestamp, timestamp);
  return { qr, transferNumber, terminalKey, paymentUrl, receipt, encryptedPassword, tokenHash, staticSettingsTable, isWash };
}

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
  const dashboardMarker = 'synthetic Dashboard contact for export regression';
  const dashboard = createBranchDashboard(workspace.db);
  const annotation = dashboard.change({ source: 'messenger', itemId: 'fixture-thread', status: 'realized' },
    { provider: 'max', title: dashboardMarker }, 'editor');
  const payment = seedPaymentExport(workspace.db, enterprise);
  const camera = createBranchCameraPlugin(workspace.db);
  const cameraSource = { id: 'fixture-camera', name: 'Пост', liveUrl: 'rtsp://192.168.10.2:554/fixture-export-stream', archiveUrl: 'https://camera.example/fixture-export-archive' };
  camera.save({ sources: [cameraSource] });
  const cameraObservation = JSON.stringify({ bayId: 'fixture-bay', occupancy: 'occupied' });
  const cameraEvent = JSON.stringify({ eventId: 'fixture-event', bayId: 'fixture-bay', type: 'entry' });
  workspace.db.prepare("INSERT INTO branch_camera_observations VALUES ('fixture-bay', ?)").run(cameraObservation);
  workspace.db.prepare("INSERT INTO branch_camera_events VALUES ('fixture-event', 'fixture-bay', ?)").run(cameraEvent);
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
  for (const removed of [marker, dashboardMarker, payment.qr, payment.terminalKey, payment.paymentUrl,
    payment.encryptedPassword, payment.tokenHash, cameraSource.liveUrl, cameraSource.archiveUrl]) {
    assert.equal(bytes.includes(removed), false);
  }
  await writeFile(snapshot, bytes);
  const exported = new DatabaseSync(snapshot, { readOnly: true });
  try {
    const tables = ['sample_orders', payment.staticSettingsTable, 'branch_sbp_checkout_operations', 'branch_terminal_payment_operations',
      'branch_camera_observations', 'branch_camera_events'];
    if (payment.isWash) tables.push('wash_checkout_transfer_bank', 'wash_checkout_payroll');
    assert.deepEqual(exported.prepare("SELECT name FROM sqlite_master WHERE type = 'table' ORDER BY name").all().map(row => row.name), tables.sort());
    assert.equal(exported.prepare('SELECT number FROM sample_orders').get().number, 17);
    assert.equal(exported.prepare(`SELECT qr_image FROM ${payment.staticSettingsTable}`).get().qr_image, null);
    if (payment.isWash) assert.equal(exported.prepare('SELECT transfer_number FROM wash_checkout_settings').get().transfer_number, payment.transferNumber);
    const operation = { ...exported.prepare(`SELECT order_id, amount_kopecks, bank_payment_id, status, provider_url
      FROM branch_sbp_checkout_operations WHERE id = 'active-sbp'`).get() };
    assert.deepEqual(operation, { order_id: 'order-17', amount_kopecks: 1000, bank_payment_id: 'bank-attempt', status: 'pending', provider_url: null });
    const check = { ...exported.prepare('SELECT payment_id, bank_reference, receipt FROM branch_terminal_payment_operations').get() };
    assert.deepEqual(check, { payment_id: 'payment-17', bank_reference: 'bank-ref', receipt: payment.receipt });
    assert.equal(exported.prepare('SELECT document FROM branch_camera_observations').get().document, cameraObservation);
    assert.equal(exported.prepare('SELECT document FROM branch_camera_events').get().document, cameraEvent);
    assert.equal(workspace.db.prepare('SELECT value FROM service_max_connection').get().value, marker);
    assert.deepEqual(dashboard.get(annotation.source, annotation.itemId), annotation);
    assert.equal(workspace.db.prepare('SELECT provider_url FROM branch_sbp_checkout_operations').get().provider_url, payment.paymentUrl);
    assert.deepEqual(Buffer.from(workspace.db.prepare(`SELECT qr_image FROM ${payment.staticSettingsTable}`).get().qr_image), payment.qr);
    assert.deepEqual(Buffer.from(workspace.db.prepare('SELECT token_hash FROM branch_terminal_connection').get().token_hash), payment.tokenHash);
    assert.deepEqual(camera.state().config.sources, [cameraSource]);
  } finally {
    exported.close();
  }
}

test('branch export omits private integrations and actionable payment data while preserving ledgers and receipts', async (t) => {
  for (const enterprise of ['wash', 'service', 'detailing']) {
    await t.test(enterprise, (branchTest) => verifyExport(branchTest, enterprise));
  }
});
