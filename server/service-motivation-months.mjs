const moscowDay = new Intl.DateTimeFormat('sv-SE', { dateStyle: 'short', timeZone: 'Europe/Moscow' });

function moveMonth(month, offset) {
  const date = new Date(`${month}-01T00:00:00Z`);
  date.setUTCMonth(date.getUTCMonth() + offset);
  return date.toISOString().slice(0, 7);
}

export function lastClosedMotivationMonth(now) {
  return moveMonth(moscowDay.format(new Date(now)).slice(0, 7), -1);
}

export function scheduledMotivationMonthsDue(db, enterprise, through) {
  const scope = enterprise === 'wash' ? 'wash' : 'service';
  const cursorTable = `${scope}_motivation_month_cursor`;
  const rulesTable = `${scope}_staff_motivation_rules`;
  const { count } = db.prepare(`SELECT COUNT(*) AS count FROM sqlite_schema
    WHERE type = 'table' AND name IN ('catalog', ?, ?)`).get(cursorTable, rulesTable);
  if (count !== 3) return false;
  const cursor = db.prepare(`SELECT settled_through AS month FROM ${cursorTable} WHERE id = 1`).get();
  if (!cursor || cursor.month >= through) return false;
  return Boolean(db.prepare(`
    SELECT 1 FROM catalog
    JOIN ${rulesTable} AS motivation ON motivation.group_id = json_extract(catalog.document, '$.motivationId')
    JOIN json_each(motivation.rules) AS rule ON json_extract(rule.value, '$.basis') = 'month'
    WHERE catalog.enterprise = ? AND catalog.type = 'employees'
    LIMIT 1
  `).get(scope));
}

export function createMotivationMonths(db, { enterprise = 'service' } = {}) {
  const scope = enterprise === 'wash' ? 'wash' : 'service';
  const cursorTable = scope + '_motivation_month_cursor';
  const accrualTable = scope + '_motivation_month_accruals';
  db.exec(`
    CREATE TABLE IF NOT EXISTS ${cursorTable} (
      id INTEGER PRIMARY KEY CHECK (id = 1), settled_through TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS ${accrualTable} (
      id TEXT PRIMARY KEY, employee_id TEXT NOT NULL, rule_id TEXT NOT NULL, scheme_id TEXT NOT NULL,
      name TEXT NOT NULL, month TEXT NOT NULL, stamp TEXT NOT NULL, amount_cents INTEGER NOT NULL CHECK (amount_cents > 0)
    );
  `);
  const cursor = db.prepare(`SELECT settled_through AS month FROM ${cursorTable} WHERE id = 1`);
  const advance = db.prepare(`
    INSERT INTO ${cursorTable} (id, settled_through) VALUES (1, ?)
    ON CONFLICT(id) DO UPDATE SET settled_through = excluded.settled_through
  `);
  const insert = db.prepare(`
    INSERT OR IGNORE INTO ${accrualTable}
      (id, employee_id, rule_id, scheme_id, name, month, stamp, amount_cents)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?)
  `);
  const journal = db.prepare(`
    SELECT id, employee_id AS employeeId, rule_id AS ruleId, scheme_id AS schemeId, name, month, stamp,
      amount_cents / 100.0 AS amount, 'month' AS basis, 'month_end' AS trigger
    FROM ${accrualTable} ORDER BY month DESC, id
  `);

  return {
    needsClose: (now) => (cursor.get()?.month ?? '') < lastClosedMotivationMonth(now),
    entries: () => journal.all(),
    close(now, employees, groups) {
      const through = lastClosedMotivationMonth(now);
      const previous = cursor.get()?.month;
      if (previous && previous >= through) return;
      if (previous) {
        const schemes = new Map(groups.map((group) => [group.id, group]));
        for (let month = moveMonth(previous, 1); month <= through; month = moveMonth(month, 1)) {
          const next = moveMonth(month, 1);
          const stamp = new Date(Date.parse(`${next}-01T00:00:00+03:00`) - 1).toISOString();
          const lastDay = moscowDay.format(new Date(stamp));
          for (const employee of employees) {
            if (employee.dismissedAt && employee.dismissedAt <= lastDay) continue;
            const scheme = schemes.get(employee.motivationId);
            for (const rule of scheme?.rules ?? []) {
              if (rule.basis !== 'month') continue;
              insert.run(`month:${month}:${employee.id}:${rule.id}`, employee.id, rule.id, scheme.id,
                `Оклад · ${scheme.name}`, month, stamp, Math.round(rule.amount * 100));
            }
          }
        }
      }
      advance.run(through);
    },
  };
}
