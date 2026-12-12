import { randomUUID } from 'node:crypto';
import { parseCalendarTime } from '../shared/calendar-time.mjs';
import { minuteMs, serviceBookingHours } from '../shared/service-booking.mjs';
import { normalizedPlate, optionalText, plateKey, productionYearField, RequestError, requireText, vinKey } from './orders.mjs';

const dayMs = 24 * 60 * minuteMs;
const maximumShiftDays = 366;

function exactPhone(value) {
  const phone = value?.normalize('NFKC').trim() ?? '';
  if (!/^\+?[\d\s().-]+$/.test(phone)) return '';
  const digits = phone.replace(/\D/g, '');
  if (!phone.startsWith('+') && /^[78]\d{10}$/.test(digits)) return '7' + digits.slice(1);
  if (!phone.startsWith('+') && /^\d{10}$/.test(digits)) return '7' + digits;
  return /^[1-9]\d{6,14}$/.test(digits) ? digits : '';
}

function contactPhone(value) {
  const phone = requireText(value, 'телефон', 48);
  if (!exactPhone(phone)) throw new RequestError(400, 'Укажите номер телефона полностью.', 'SERVICE_CONTACT_INVALID_PHONE');
  return phone;
}

function emptyProfile() {
  return {
    name: '', phone: '', plate: '', vehicle: '', productionYear: null, note: '', vin: '',
    previousPlates: [], orderIds: [],
  };
}

function distinctPlates(plate, history) {
  const seen = new Set([plateKey(plate)]);
  return history.filter((entry) => {
    const key = plateKey(entry);
    if (!key || seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

function shiftDate(value, label) {
  const time = parseCalendarTime(value, { requireTime: true });
  if (!Number.isFinite(time)) {
    throw new RequestError(400, `Укажите корректное время в поле «${label}».`);
  }
  return new Date(time).toISOString();
}

function shiftDay(value, label) {
  const day = typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value) ? parseCalendarTime(value) : NaN;
  if (!Number.isFinite(day)) throw new RequestError(400, `Укажите корректную дату в поле «${label}».`);
  return day;
}

function teamShiftDate(value, label) {
  const local = typeof value === 'string' && !/(?:Z|[+-]\d{2}:?\d{2})$/i.test(value) ? `${value}+03:00` : value;
  return shiftDate(local, label);
}

function shiftClock(value, label) {
  if (typeof value !== 'string' || !/^(?:[01]\d|2[0-3]):[0-5]\d$/.test(value)) {
    throw new RequestError(400, `Укажите корректное время в поле «${label}».`);
  }
  const [hours, minutes] = value.split(':').map(Number);
  return hours * 60 + minutes;
}

export function createServiceRecords(db, employeeExists, employeeActive = employeeExists) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS service_client_profiles (
      id TEXT PRIMARY KEY,
      document TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS service_client_owners (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      phone TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS service_employee_shifts (
      id TEXT PRIMARY KEY,
      employee_id TEXT NOT NULL,
      starts_at TEXT NOT NULL,
      ends_at TEXT NOT NULL,
      note TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS service_employee_shifts_employee_time ON service_employee_shifts (employee_id, starts_at);
    CREATE TABLE IF NOT EXISTS service_team_shift_records (
      shift_id TEXT PRIMARY KEY, employee_id TEXT NOT NULL, starts_at TEXT NOT NULL, ends_at TEXT NOT NULL,
      status TEXT NOT NULL CHECK (status IN ('worked', 'cancelled')), accrual_id TEXT,
      recorded_at TEXT NOT NULL, actor_id TEXT, actor_name TEXT NOT NULL
    );
  `);
  const profiles = db.prepare('SELECT document FROM service_client_profiles ORDER BY rowid DESC');
  const profileById = db.prepare('SELECT document FROM service_client_profiles WHERE id = ?');
  const removeProfile = db.prepare('DELETE FROM service_client_profiles WHERE id = ?');
  const storeProfile = db.prepare(`
    INSERT INTO service_client_profiles (id, document) VALUES (?, ?)
    ON CONFLICT(id) DO UPDATE SET document = excluded.document
  `);
  const ownerById = db.prepare('SELECT id, name, phone FROM service_client_owners WHERE id = ?');
  const removeUnusedOwner = db.prepare(`
    DELETE FROM service_client_owners WHERE id = :id
      AND NOT EXISTS (SELECT 1 FROM service_client_profiles WHERE json_extract(document, '$.ownerId') = :id)
      AND NOT EXISTS (SELECT 1 FROM clients WHERE enterprise = 'service' AND owner_id = :id)
  `);
  const ownersByIds = db.prepare(`SELECT o.id, o.name, o.phone
    FROM json_each(?) wanted JOIN service_client_owners o ON o.id = wanted.value`);
  const saveOwner = db.prepare(`
    INSERT INTO service_client_owners (id, name, phone) VALUES (?, ?, ?)
    ON CONFLICT(id) DO UPDATE SET name = excluded.name, phone = excluded.phone
  `);
  const fillOwnerPhone = db.prepare("UPDATE service_client_owners SET phone = ? WHERE id = ? AND trim(phone) = ''");
  const shiftFields = 'id, employee_id AS employeeId, starts_at AS startsAt, ends_at AS endsAt, note';
  const shifts = db.prepare(`SELECT ${shiftFields} FROM service_employee_shifts ORDER BY starts_at, rowid`);
  const shiftById = db.prepare(`SELECT ${shiftFields} FROM service_employee_shifts WHERE id = ?`);
  const shiftsInRange = db.prepare(`SELECT ${shiftFields} FROM service_employee_shifts
    WHERE employee_id = ? AND starts_at < ? AND ends_at > ? ORDER BY starts_at, rowid`);
  const storeShift = db.prepare(`
    INSERT INTO service_employee_shifts (id, employee_id, starts_at, ends_at, note) VALUES (?, ?, ?, ?, ?)
    ON CONFLICT(id) DO UPDATE SET
      employee_id = excluded.employee_id, starts_at = excluded.starts_at, ends_at = excluded.ends_at, note = excluded.note
  `);
  const removeShift = db.prepare('DELETE FROM service_employee_shifts WHERE id = ?');
  const shiftRecord = db.prepare(`SELECT employee_id AS employeeId, starts_at AS startsAt, ends_at AS endsAt,
    status, accrual_id AS accrualId FROM service_team_shift_records WHERE shift_id = ?`);
  const writeShiftRecord = db.prepare(`INSERT INTO service_team_shift_records
    (shift_id, employee_id, starts_at, ends_at, status, accrual_id, recorded_at, actor_id, actor_name)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`);
  const teamShiftRows = `SELECT s.id, s.starts_at AS startsAt, s.ends_at AS endsAt, s.note,
    COALESCE(r.status, 'scheduled') AS status, r.accrual_id AS accrualId
    FROM service_employee_shifts s LEFT JOIN service_team_shift_records r ON r.shift_id = s.id`;
  const teamShifts = db.prepare(`${teamShiftRows}
    WHERE s.employee_id = ? AND s.starts_at >= ? AND s.starts_at < ? ORDER BY s.starts_at, s.id`);
  const overlappingTeamShifts = db.prepare(`${teamShiftRows}
    WHERE s.employee_id = ? AND s.ends_at > ? AND s.starts_at < ? ORDER BY s.starts_at, s.id`);

  function requireMutableShift(id) {
    if (shiftRecord.get(id)?.status === 'worked') {
      throw new RequestError(409, 'Отработанная смена уже подтверждена.', 'STAFF_SHIFT_ALREADY_WORKED');
    }
  }

  function shiftEmployee(value, existing) {
    const employeeId = requireText(value ?? existing?.employeeId, 'сотрудника', 100);
    if (!employeeExists(employeeId)) throw new RequestError(404, 'Сотрудник не найден в автосервисе.');
    if (employeeId !== existing?.employeeId && !employeeActive(employeeId)) {
      throw new RequestError(400, 'Выберите действующего сотрудника для смены.');
    }
    return employeeId;
  }

  function findOwner(clients, id) {
    if (!id) return null;
    const stored = ownerById.get(id);
    if (stored?.phone) return stored;
    const client = clients.find(({ ownerId }) => ownerId === id);
    if (!stored && !client) return null;
    return { id, name: stored?.name ?? client.name, phone: stored?.phone || client?.phone || '' };
  }

  function mergeClients(clients, orders) {
    const orderIdsByVin = new Map();
    const orderIdsByPlate = new Map();
    const orderPhonesByOwner = new Map();
    for (const order of orders) {
      if (order.ownerId && !orderPhonesByOwner.has(order.ownerId) && exactPhone(order.phone)) {
        orderPhonesByOwner.set(order.ownerId, order.phone);
      }
      const group = order.vin ? orderIdsByVin : orderIdsByPlate;
      const key = order.vin || plateKey(order.plate ?? '');
      if (!key) continue;
      if (!group.has(key)) group.set(key, []);
      group.get(key).push(order.id);
    }

    const fromOrders = clients.map((client) => ({
      ...client,
      orderIds: [
        ...(client.orderIds ?? []),
        ...(orderIdsByVin.get(client.vin) ?? []),
        ...[client.plate, ...client.previousPlates].flatMap((plate) => orderIdsByPlate.get(plateKey(plate)) ?? []),
      ],
    }));
    const clientsByVin = new Map();
    const clientsByPlate = new Map();
    const noVinByPlate = new Map();
    for (const client of fromOrders) {
      const key = plateKey(client.plate);
      if (key && !clientsByPlate.has(key)) clientsByPlate.set(key, client);
      if (client.vin) {
        if (!clientsByVin.has(client.vin)) clientsByVin.set(client.vin, client);
      } else if (key && !noVinByPlate.has(key)) {
        noVinByPlate.set(key, client);
      }
    }
    const associated = new Set();
    const corrected = new Set();
    const claimedOrders = new Set();
    const ownersWithClearedPhone = new Set();
    const edited = profiles.all().map(({ document }) => {
      const { sourceId, phoneCleared, ...profile } = JSON.parse(document);
      if (sourceId) corrected.add(sourceId);
      if (phoneCleared && profile.ownerId) ownersWithClearedPhone.add(profile.ownerId);
      const byVin = profile.vin && clientsByVin.get(profile.vin);
      const byPlate = (profile.vin ? noVinByPlate : clientsByPlate).get(plateKey(profile.plate));
      const matches = [byVin, byPlate].filter(Boolean);
      for (const client of matches) associated.add(client.id);
      const orderIds = [...new Set([...profile.orderIds, ...matches.flatMap((client) => client.orderIds)])];
      for (const id of orderIds) claimedOrders.add(id);
      const previousPlates = distinctPlates(profile.plate, [
        ...profile.previousPlates,
        ...matches.flatMap((client) => [client.plate, ...client.previousPlates]),
      ]);
      return { ...profile, orderIds, previousPlates };
    });

    const unchanged = fromOrders.flatMap((client) => {
      if (associated.has(client.id)) return [];
      const orderIds = client.orderIds.filter((id) => !claimedOrders.has(id));
      if (!orderIds.length && (corrected.has(client.id) || client.orderIds.length)) return [];
      return [{ ...client, orderIds }];
    });
    const records = [...edited, ...unchanged].map((client) => ({
      ...client, ownerId: client.organizationId ? null : client.ownerId ?? `owner-${client.id}`,
    }));
    const ownersWithCars = new Set(records.filter((client) => client.ownerId && (client.plate || client.vin)).map((client) => client.ownerId));
    const ownerIds = [...new Set(records.map(({ ownerId }) => ownerId).filter((id) => id !== null))];
    const owners = new Map((ownerIds.length ? ownersByIds.all(JSON.stringify(ownerIds)) : []).map((owner) => [owner.id, owner]));
    return records.filter((client) => !client.contactOnly || !ownersWithCars.has(client.ownerId)).map((client) => {
      const owner = owners.get(client.ownerId);
      const phone = (owner?.phone ?? client.phone) || (!ownersWithClearedPhone.has(client.ownerId) && orderPhonesByOwner.get(client.ownerId)) || '';
      return owner ? { ...client, name: owner.name, phone } : { ...client, phone };
    });
  }

  return {
    mergeClients,

    fillOrderOwnerPhone(order, previous) {
      // Status-only changes to older orders must not restore a phone deliberately cleared in the directory.
      if (order.ownerId && exactPhone(order.phone) && (order.phone !== previous?.phone || order.ownerId !== previous?.ownerId)) {
        fillOwnerPhone.run(order.phone, order.ownerId);
      }
    },

    resolveOrderOwner(order, ownerId, loadClients, fallbackOwnerId) {
      const requested = optionalText(ownerId, 'владелец автомобиля', 100);
      if (requested && ownerById.get(requested)) return requested;

      const clients = loadClients();
      const byVin = order.vin && clients.find(({ vin }) => vin === order.vin);
      const plate = plateKey(order.plate ?? '');
      const client = byVin || (plate && clients.find((entry) => (!order.vin || !entry.vin) && plateKey(entry.plate) === plate));
      if (!requested) {
        const phone = !client && exactPhone(order.phone);
        if (phone) {
          const matches = clients.filter((entry) => exactPhone(entry.phone) === phone);
          const contact = matches.find((entry) => entry.contactOnly && entry.ownerId);
          if (contact && matches.every((entry) => entry.ownerId === contact.ownerId)) return contact.ownerId;
        }
        return client?.ownerId || fallbackOwnerId || randomUUID();
      }

      const selected = clients.find(({ ownerId }) => ownerId === requested);
      if (!selected) throw new RequestError(404, 'Владелец автомобиля не найден.');
      if (requested !== client?.ownerId) {
        saveOwner.run(requested, selected.name || order.clientName, selected.phone || order.phone);
      }
      return requested;
    },

    savePhoneContact(clients, input) {
      const name = optionalText(input.name, 'имя клиента', 160);
      const phone = contactPhone(input.phone);
      const phoneKey = exactPhone(phone);
      const existing = clients.find((client) => exactPhone(client.phone) === phoneKey);
      if (existing) return { ...existing, matchedExisting: true };
      const profile = { ...emptyProfile(), id: randomUUID(), ownerId: randomUUID(), contactOnly: true, name, phone };
      saveOwner.run(profile.ownerId, name, phone);
      storeProfile.run(profile.id, JSON.stringify(profile));
      return profile;
    },

    saveClient(clients, id, input) {
      const saved = id && profileById.get(id);
      const stored = saved ? JSON.parse(saved.document) : null;
      const current = id && (clients.find((client) => client.id === id) ??
        (stored?.contactOnly && { ...stored, ...findOwner(clients, stored.ownerId), id }));
      if (id && !current) throw new RequestError(404, 'Карточка клиента не найдена.');

      const profile = current ? { ...current } : emptyProfile();
      const textFields = {
        name: ['имя клиента', 160],
        phone: ['телефон', 48],
        vehicle: ['марка и модель', 120],
        note: ['заметка о машине', 2000],
      };
      for (const [field, [label, length]] of Object.entries(textFields)) {
        if (Object.hasOwn(input, field)) profile[field] = optionalText(input[field], label, length);
      }
      if (!current || Object.hasOwn(input, 'plate')) {
        const plate = optionalText(input.plate, 'госномер', 32);
        profile.plate = profile.contactOnly && !plate ? '' : normalizedPlate(plate);
      }
      if (Object.hasOwn(input, 'vin')) profile.vin = vinKey(input.vin);
      if (Object.hasOwn(input, 'productionYear')) profile.productionYear = productionYearField(input.productionYear);
      if (Object.hasOwn(input, 'organizationId')) {
        profile.organizationId = optionalText(input.organizationId, 'организация клиента', 100) || null;
      }
      if (profile.contactOnly) {
        profile.phone = contactPhone(profile.phone);
        const newPhone = exactPhone(profile.phone);
        if (newPhone !== exactPhone(current.phone) &&
          clients.some((entry) => entry.ownerId !== profile.ownerId && exactPhone(entry.phone) === newPhone)) {
          throw new RequestError(409, 'Этот телефон уже указан у другого клиента.', 'SERVICE_CONTACT_PHONE_EXISTS');
        }
        if (profile.plate) delete profile.contactOnly;
        else if (profile.vin || profile.organizationId) {
          throw new RequestError(400, 'Укажите госномер автомобиля для привязки.');
        }
      }

      if (profile.vin && profile.vin !== current?.vin && clients.some((entry) => entry.id !== id && entry.vin === profile.vin)) {
        throw new RequestError(409, 'Этот VIN уже указан в другой карточке автомобиля.');
      }
      if (plateKey(profile.plate) !== plateKey(current?.plate ?? '')
        && clients.some((entry) => entry.id !== id && plateKey(entry.plate) === plateKey(profile.plate))) {
        throw new RequestError(409, 'Этот госномер уже указан в другой карточке автомобиля.');
      }
      if (current) profile.previousPlates = distinctPlates(profile.plate, [current.plate, ...current.previousPlates]);
      // A profile's id stays stable when an operator corrects its VIN or plate.
      profile.id = saved ? id : randomUUID();
      if (profile.organizationId) {
        profile.ownerId = null;
      } else {
        const requested = optionalText(input.ownerId, 'владелец автомобиля', 100);
        const selected = findOwner(clients, requested);
        if (requested && !selected) throw new RequestError(404, 'Владелец автомобиля не найден.');
        profile.ownerId = selected?.id ?? profile.ownerId ?? randomUUID();
        if (selected && selected.id !== current?.ownerId) {
          profile.name = selected.name;
          profile.phone = selected.phone;
        }
        saveOwner.run(profile.ownerId, profile.name, profile.phone);
      }
      const sourceId = saved ? stored.sourceId : id;
      const phoneCleared = profile.ownerId && !profile.phone &&
        ((Object.hasOwn(input, 'phone') && Boolean(current?.phone)) || (stored?.phoneCleared && stored.ownerId === profile.ownerId));
      storeProfile.run(profile.id, JSON.stringify({ ...profile, sourceId, ...(phoneCleared && { phoneCleared: true }) }));
      return profile;
    },

    deleteClient(id, current, orders, drafts) {
      const saved = profileById.get(id);
      if (!saved && !current) throw new RequestError(404, 'Карточка клиента не найдена.');
      const stored = saved && JSON.parse(saved.document);
      if (!stored || stored.sourceId || stored.orderIds?.length || current?.orderIds?.length) {
        throw new RequestError(409, 'Карточка клиента связана с заказом.', 'CLIENT_IN_USE');
      }

      const profile = current ?? stored;
      const ownerId = profile.ownerId;
      const ownerPhone = ownerId && ownerById.get(ownerId)?.phone;
      const phone = exactPhone(ownerPhone ?? profile.phone);
      const plates = new Set([profile.plate, ...profile.previousPlates].filter(Boolean).map(plateKey));
      const matchesVehicle = ({ plate, vin }) => profile.vin && vin
        ? profile.vin.toUpperCase() === vin.trim().toUpperCase()
        : Boolean(plate && plates.has(plateKey(plate)));
      const matchesPhone = (record) => phone && !record.ownerId && exactPhone(record.phone) === phone;
      let ownerInUse = false;
      for (const order of orders) {
        const sameOwner = Boolean(ownerId && order.ownerId === ownerId);
        if (order.clientId === id || matchesVehicle(order) || (profile.contactOnly && (sameOwner || matchesPhone(order)))) {
          throw new RequestError(409, 'Карточка клиента связана с заказом.', 'CLIENT_IN_USE');
        }
        ownerInUse ||= sameOwner;
      }
      for (const draft of drafts) {
        const sameOwner = Boolean(ownerId && draft.ownerId === ownerId);
        if (matchesVehicle(draft) || (!draft.plate && !draft.vin && (sameOwner || matchesPhone(draft))) ||
            (profile.contactOnly && (sameOwner || matchesPhone(draft)))) {
          throw new RequestError(409, 'Карточка клиента используется в черновике наряда.', 'CLIENT_IN_USE');
        }
        ownerInUse ||= sameOwner;
      }
      removeProfile.run(id);
      if (ownerId && !ownerInUse) removeUnusedOwner.run({ id: ownerId });
    },

    listShifts() {
      return shifts.all();
    },

    findShift: (id) => shiftById.get(id),

    teamShifts: (employeeId, from, to, { includeOverlapping = false } = {}) =>
      (includeOverlapping ? overlappingTeamShifts : teamShifts).all(employeeId, from, to),

    verifyTeamShift(id, employeeId, expectedStartsAt, expectedEndsAt) {
      const current = shiftById.get(id);
      const record = shiftRecord.get(id);
      const data = current ?? record;
      if (!data || data.employeeId !== employeeId) throw new RequestError(404, 'Смена сотрудника в филиале не найдена.');
      if (data.startsAt !== teamShiftDate(expectedStartsAt, 'Начало смены') || data.endsAt !== teamShiftDate(expectedEndsAt, 'Конец смены')) {
        throw new RequestError(409, 'Смена изменилась. Обновите график.', 'STAFF_SHIFT_CHANGED');
      }
      return { shift: current, record };
    },

    markTeamShift(shift, status, accrualId, now, actor) {
      writeShiftRecord.run(shift.id, shift.employeeId, shift.startsAt, shift.endsAt, status, accrualId, now, actor.id, actor.name);
      if (status === 'cancelled') removeShift.run(shift.id);
    },

    saveShift(id, input, { team = false } = {}) {
      const existing = id && shiftById.get(id);
      if (id && !existing) throw new RequestError(404, 'Смена не найдена.');
      if (id) requireMutableShift(id);
      const employeeId = shiftEmployee(input.employeeId, existing);
      const readTime = team ? teamShiftDate : shiftDate;
      const startsAt = readTime(input.startsAt ?? existing?.startsAt, 'Начало смены');
      const endsAt = readTime(input.endsAt ?? existing?.endsAt, 'Конец смены');
      if (Date.parse(endsAt) <= Date.parse(startsAt)) {
        throw new RequestError(400, 'Окончание смены должно быть позже начала.');
      }
      const note = optionalText(Object.hasOwn(input, 'note') ? input.note : existing?.note, 'заметка', 2000);
      if (team) {
        const overlaps = shiftsInRange.all(employeeId, endsAt, startsAt).filter((other) => other.id !== id);
        if (!id && overlaps.length === 1 && overlaps[0].startsAt === startsAt && overlaps[0].endsAt === endsAt && overlaps[0].note === note) {
          return { ...overlaps[0], changed: false };
        }
        if (overlaps.length) throw new RequestError(409, 'У сотрудника уже есть пересекающаяся смена.', 'SHIFT_CONFLICT');
        if (existing?.startsAt === startsAt && existing?.endsAt === endsAt && existing?.note === note) {
          return { ...existing, changed: false };
        }
      }
      const shift = { id: id ?? randomUUID(), employeeId, startsAt, endsAt, note };
      storeShift.run(shift.id, employeeId, startsAt, endsAt, note);
      return team ? { ...shift, changed: true } : shift;
    },

    saveShiftRange(input, profile, { team = false } = {}) {
      const firstDay = shiftDay(input.startDate, 'Начало периода');
      const lastDay = shiftDay(input.endDate, 'Конец периода');
      if (lastDay < firstDay) throw new RequestError(400, 'Дата окончания должна совпадать с датой начала или быть позже.');
      if (lastDay - firstDay >= maximumShiftDays * dayMs) {
        throw new RequestError(400, `Период создания смен не может превышать ${maximumShiftDays} дней.`);
      }
      const { weekdays } = input;
      if (!Array.isArray(weekdays) || !weekdays.length || weekdays.length > 7 ||
          weekdays.some(day => !Number.isInteger(day) || day < 1 || day > 7)) {
        throw new RequestError(400, 'Выберите дни недели для смен.');
      }
      const workingDays = new Set(weekdays);
      const employeeId = shiftEmployee(input.employeeId);
      const note = optionalText(input.note, 'заметка', 2000);
      let { opens, closes } = serviceBookingHours(profile);
      if (team) {
        opens = shiftClock(input.startTime, 'Начало смены');
        closes = shiftClock(input.endTime, 'Конец смены');
        if (opens === closes) throw new RequestError(400, 'Начало и окончание смены должны отличаться.');
        if (closes < opens) closes += 24 * 60;
      }
      const intervals = [];
      for (let timestamp = firstDay; timestamp <= lastDay; timestamp += dayMs) {
        const day = new Date(timestamp);
        if (!workingDays.has(day.getUTCDay() || 7)) continue;
        const date = day.toISOString().slice(0, 10);
        const midnight = Date.parse(`${date}T00:00:00+03:00`);
        intervals.push({
          date, startsAt: new Date(midnight + opens * minuteMs).toISOString(),
          endsAt: new Date(midnight + closes * minuteMs).toISOString(),
        });
      }
      if (!intervals.length) throw new RequestError(400, 'В выбранном периоде нет отмеченных дней недели.');

      const existing = shiftsInRange.all(employeeId, intervals.at(-1).endsAt, intervals[0].startsAt);
      return intervals.map(({ date, startsAt, endsAt }) => {
        const overlaps = existing.filter(shift => shift.startsAt < endsAt && shift.endsAt > startsAt);
        if (overlaps.some(shift => shift.startsAt !== startsAt || shift.endsAt !== endsAt || shift.note !== note)) {
          throw new RequestError(409, `На ${date.split('-').reverse().join('.')} у сотрудника уже есть пересекающаяся смена.`, 'SHIFT_CONFLICT');
        }
        if (overlaps.length) return team ? { ...overlaps[0], changed: false } : overlaps[0];
        const shift = { id: randomUUID(), employeeId, startsAt, endsAt, note };
        storeShift.run(shift.id, employeeId, startsAt, endsAt, note);
        return team ? { ...shift, changed: true } : shift;
      });
    },

    deleteShift(id) {
      requireMutableShift(id);
      if (!removeShift.run(id).changes) throw new RequestError(404, 'Смена не найдена.');
      return { ok: true };
    },
  };
}
