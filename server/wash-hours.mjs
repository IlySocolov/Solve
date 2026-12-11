import { washBookingHours } from '../shared/wash-booking.mjs';
import { RequestError } from './orders.mjs';

export function createWashHours(db) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS wash_working_hours (
      singleton INTEGER PRIMARY KEY CHECK (singleton = 1),
      version INTEGER NOT NULL,
      opens_at TEXT NOT NULL,
      closes_at TEXT NOT NULL
    );
  `);
  const read = db.prepare('SELECT version, opens_at AS opensAt, closes_at AS closesAt FROM wash_working_hours WHERE singleton = 1');
  const write = db.prepare(`
    INSERT INTO wash_working_hours (singleton, version, opens_at, closes_at) VALUES (1, 1, ?, ?)
    ON CONFLICT(singleton) DO UPDATE SET version = wash_working_hours.version + 1,
      opens_at = excluded.opens_at, closes_at = excluded.closes_at
  `);
  const view = () => read.get() ?? null;

  function apply({ expectedVersion, opensAt, closesAt }) {
    if (expectedVersion !== (view()?.version ?? 0)) {
      throw new RequestError(409, 'Рабочие часы уже изменились. Обновите данные и повторите сохранение.', 'WASH_HOURS_CHANGED');
    }
    if (!washBookingHours({ opensAt, closesAt })) {
      throw new RequestError(400, 'Укажите разное время открытия и закрытия.', 'WASH_HOURS_INVALID');
    }
    write.run(opensAt, closesAt);
    return view();
  }

  return { view, apply };
}
