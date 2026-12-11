import { plateKey, RequestError } from './orders.mjs';

const minimumLength = new Map([['vin', 2], ['plate', 2], ['phone', 3]]);
const limit = 8;

function phoneKey(value) {
  const digits = value.replace(/\D/g, '');
  return /^[78]\d{10}$/.test(digits) || /^\+\s*7|^[78][\s(.-]/.test(value) ? digits.slice(1) : digits;
}

function vinKey(value) {
  return value.toUpperCase().replace(/[\s-]/g, '');
}

export function clientLookupQuery(kind, value) {
  if (!minimumLength.has(kind)) throw new RequestError(400, 'Укажите поиск по VIN, госномеру или телефону.');
  if (!value || value.length > 96) return '';
  const input = value.normalize('NFKC').trim();
  const query = kind === 'vin' ? vinKey(input) : kind === 'plate' ? plateKey(input) : phoneKey(input);
  if (query.length < minimumLength.get(kind) || query.length > 32) return '';
  if (kind === 'vin' && !/^[A-HJ-NPR-Z0-9]{2,17}$/.test(query)) return '';
  if (kind === 'phone' && !/^[+\d\s().-]+$/.test(input)) return '';
  return query;
}

const normalizedPlate = (value) => plateKey((value ?? '').normalize('NFKC'));

function clientKeys(client, kind) {
  if (kind === 'vin') return [vinKey(client.vin ?? '')];
  if (kind === 'phone') return [phoneKey(client.phone?.trim() ?? '')];
  return [client.plate, ...client.previousPlates].map(normalizedPlate);
}

function suggestion(client, kind, query) {
  const { id, ownerId, organizationId, name, phone, plate, vin, vehicle, productionYear, note, previousPlates } = client;
  const matchingPlate = kind === 'plate' && (previousPlates.find((entry) => normalizedPlate(entry) === query)
    ?? previousPlates.find((entry) => normalizedPlate(entry).includes(query)));
  const recentPlates = previousPlates.slice(0, 8);
  return {
    id, ownerId, organizationId, name, phone, plate, vin, vehicle, productionYear, note,
    previousPlates: matchingPlate && !recentPlates.includes(matchingPlate) ? [matchingPlate, ...recentPlates] : recentPlates,
  };
}

export function createClientLookup(clients) {
  const indexes = new Map();
  return (kind, query) => {
    if (!indexes.has(kind)) {
      indexes.set(kind, clients.map((client) => ({ client, keys: clientKeys(client, kind) })));
    }
    const exact = [], partial = [];
    for (const { client, keys } of indexes.get(kind)) {
      if (keys.includes(query)) {
        exact.push(client);
        if (exact.length === limit) break;
      } else if (partial.length < limit && keys.some((key) => key.includes(query))) {
        partial.push(client);
      }
    }
    return exact.concat(partial).slice(0, limit).map((client) => suggestion(client, kind, query));
  };
}
