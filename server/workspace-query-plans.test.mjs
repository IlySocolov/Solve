import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createWorkspace } from './crm-workspace.mjs';

test('CRM booking, directory and assignment reads use their indexes without an extra sort', (t) => {
  const workspace = createWorkspace(':memory:');
  t.after(() => workspace.close());

  function verify(sql, parameter, index) {
    const details = workspace.db.prepare(`EXPLAIN QUERY PLAN ${sql}`).all(...parameter).map(({ detail }) => detail).join('\n');
    assert.ok(details.includes(index), details);
    assert.doesNotMatch(details, /USE TEMP B-TREE/);
  }

  for (const enterprise of ['service', 'wash']) {
    verify(`SELECT document FROM orders WHERE enterprise = '${enterprise}'
      AND json_extract(document, '$.bayId') = ?
      AND json_extract(document, '$.status') IN ('scheduled', 'queued', 'in_progress', 'waiting')
      ORDER BY number`, ['post-id'], 'orders_active_at_bay');
  }
  verify(`SELECT document FROM orders WHERE enterprise = 'service'
    AND COALESCE(json_extract(document, '$.status'), '') NOT IN ('delivered', 'cancelled', 'closed')
    ORDER BY number DESC`, [], 'service_open_photo_orders');
  verify('SELECT id FROM clients WHERE enterprise = ? ORDER BY touched_at DESC, rowid DESC', ['service'], 'clients_by_activity');
  verify("SELECT * FROM service_organizations WHERE inn = ? AND inn <> '' ORDER BY kpp", ['1234567890'], 'service_organizations_tax_details');
  verify(`SELECT n.id, o.document FROM service_assignment_notices n
    LEFT JOIN orders o ON o.enterprise = 'service' AND o.id = n.order_id
    WHERE n.employee_id = ? ORDER BY n.rowid DESC LIMIT 60`, ['employee-id'], 'service_assignment_by_employee');
});
