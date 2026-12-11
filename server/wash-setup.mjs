import { randomUUID } from 'node:crypto';
import { selectableWashCategories, VEHICLE_TYPES, washClassCategoryId } from '../shared/wash-catalog.mjs';
import { durationMinutes, optionalText, positiveAmount, RequestError, requireText } from './orders.mjs';

const legacyFolderId = 'wash-legacy-services';
const nameKey = (name) => name.trim().replace(/\s+/gu, ' ').toLocaleLowerCase('ru').replace(/ё/gu, 'е');
const catalogName = (value, label, max) => requireText(value, label, max).replace(/\s+/gu, ' ');

function requireRecord(records, id, label) {
  const record = records.find((entry) => entry.id === id);
  if (!record) throw new RequestError(400, label);
  return record;
}

function checkName(records, name, message) {
  if (records.some((record) => nameKey(record.name) === nameKey(name))) throw new RequestError(409, message);
}

function pricingSubclass(setup, id) {
  const subclass = setup.subclasses.find((entry) => entry.id === id);
  if (subclass) return subclass;
  const group = setup.classes.find((entry) => washClassCategoryId(entry.id) === id);
  if (!group) {
    throw new RequestError(400, 'Выберите класс или подкласс автомобиля.');
  }
  if (setup.subclasses.some(({ classId }) => classId === group.id)) {
    throw new RequestError(400, 'Укажите тариф для подкласса автомобиля.');
  }
  return null;
}

function initialSetup(categories, legacyServices) {
  const legacyTypes = new Set(categories.map(({ type }) => type));
  const classes = Object.entries(VEHICLE_TYPES).filter(([id]) => legacyTypes.has(id)).map(([id, name]) => ({ id, name }));
  const subclasses = categories.map(({ id, type, name }) => ({ id, classId: type, name }));
  const folders = legacyServices.length ? [{ id: legacyFolderId, name: 'Услуги мойки', parentId: null }] : [];
  const byLegacyId = new Map(legacyServices.map((service) => [service.id, service]));
  const definitions = new Map();
  const rates = [];
  for (const service of legacyServices) {
    const { id, name, duration = 0, repeatable = false, price, vehicleCategoryId } = service;
    const suffix = '-' + vehicleCategoryId;
    const baseId = id.endsWith(suffix) ? id.slice(0, -suffix.length) : id;
    const base = byLegacyId.get(baseId);
    // Merge known legacy fan-out rows only while their shared fields still agree.
    const lineage = base?.vehicleCategoryId === 'wash-sedan-economy' ? baseId : id;
    const identity = JSON.stringify([lineage, name, duration, repeatable]);
    if (!definitions.has(identity)) definitions.set(identity, { id, name, duration, repeatable, folderId: legacyFolderId });
    rates.push({ subclassId: vehicleCategoryId, serviceId: definitions.get(identity).id, aliasId: id, amount: price });
  }
  return { version: 0, classes, subclasses, folders, services: [...definitions.values()], rates };
}

function getProjection(setup) {
  const { classes, subclasses, services, rates } = setup;
  const names = new Map(classes.map(({ id, name }) => [id, name]));
  const parents = new Set(subclasses.map(({ classId }) => classId));
  const vehicleCategories = [
    ...subclasses.map(({ id, classId, name }) => ({ id, type: classId, typeName: names.get(classId), name })),
    ...classes.map(({ id, name }) => ({
      id: washClassCategoryId(id), type: id, typeName: name, name, classOnly: true,
      ...(parents.has(id) && { selectable: false }),
    })),
  ];
  const activeIds = new Set(selectableWashCategories(vehicleCategories).map(({ id }) => id));
  const priced = rates.filter(({ subclassId, amount }) => activeIds.has(subclassId) && Number.isFinite(amount));
  const byService = Map.groupBy(priced, ({ serviceId }) => serviceId);
  return {
    washSetup: { ...setup, rates: priced.map(({ subclassId, serviceId, amount }) => ({ subclassId, serviceId, amount })) },
    vehicleCategories,
    services: services.flatMap(({ id: serviceId, name, duration, repeatable, folderId }) =>
      (byService.get(serviceId) ?? []).map(({ subclassId, aliasId, amount }) =>
        ({ id: aliasId, vehicleCategoryId: subclassId, definitionId: serviceId, folderId, name, duration, repeatable, price: amount }))),
  };
}

function addClass(setup, input) {
  const name = catalogName(input.name, 'название класса', 50);
  checkName(setup.classes, name, 'Этот класс уже существует.');
  setup.classes.push({ id: randomUUID(), name });
}

function editClass(setup, input) {
  const id = requireText(input.id, 'класс автомобиля', 100);
  const current = requireRecord(setup.classes, id, 'Класс автомобиля не найден.');
  const name = catalogName(input.name, 'название класса', 50);
  checkName(setup.classes.filter((entry) => entry.id !== id), name, 'Этот класс уже существует.');
  current.name = name;
}

function saveSubclass(setup, input, id = null, maxLength = 60) {
  const current = id && requireRecord(setup.subclasses, id, 'Подкласс автомобиля не найден.');
  const classId = input.classId ?? current?.classId;
  requireRecord(setup.classes, classId, 'Выберите класс автомобиля.');
  const name = catalogName(input.name ?? current?.name, 'название подкласса', maxLength);
  checkName(setup.subclasses.filter((entry) => entry.id !== id && entry.classId === classId), name, 'В этом классе уже есть такой подкласс.');
  const subclass = { id: id ?? randomUUID(), classId, name };
  if (current) Object.assign(current, subclass);
  else setup.subclasses.push(subclass);
  return subclass;
}

function deleteVehicleCategory(setup, input, assertUnused) {
  const id = requireText(input.id, 'класс или подкласс автомобиля', 100);
  const isClass = input.action === 'class-delete';
  const records = isClass ? setup.classes : setup.subclasses;
  const description = isClass ? 'Класс автомобиля' : 'Подкласс автомобиля';
  if (!records.some((entry) => entry.id === id)) throw new RequestError(404, description + ' не найден.');

  const children = isClass ? setup.subclasses.filter(({ classId }) => classId === id).map((entry) => entry.id) : [];
  const categories = new Set(isClass ? [washClassCategoryId(id), ...children] : [id]);
  const removedRates = setup.rates.filter(({ subclassId }) => categories.has(subclassId));
  assertUnused([...categories], removedRates.map(({ aliasId }) => aliasId), description);
  if (isClass) setup.classes = setup.classes.filter((entry) => entry.id !== id);
  setup.subclasses = setup.subclasses.filter((entry) => !categories.has(entry.id));
  setup.rates = setup.rates.filter(({ subclassId }) => !categories.has(subclassId));
}

function addFolder(setup, input) {
  const name = catalogName(input.name, 'название папки', 50);
  const parentId = optionalText(input.parentId, 'родительская папка', 100) || null;
  if (parentId) {
    const parent = requireRecord(setup.folders, parentId, 'Выберите родительскую папку.');
    if (parent.parentId) throw new RequestError(400, 'Подпапку можно добавить только в папку первого уровня.');
  }
  checkName(setup.folders.filter((folder) => folder.parentId === parentId), name, 'Папка с таким названием уже существует.');
  setup.folders.push({ id: randomUUID(), parentId, name });
}

function washServiceDuration(value, previous) {
  const duration = durationMinutes(value);
  if (duration !== previous && duration > 1440) {
    throw new RequestError(400, 'Укажите длительность от 0 минут до 24 часов.');
  }
  return duration;
}

function saveService(setup, input) {
  const current = input.id && requireRecord(setup.services, input.id, 'Услуга не найдена.');
  const source = input.sourceId && requireRecord(setup.services, input.sourceId, 'Исходная услуга не найдена.');
  const folderId = Object.hasOwn(input, 'folderId') ? optionalText(input.folderId, 'папка услуги', 100) || null
    : current?.folderId ?? source?.folderId ?? null;
  if (folderId || (!current && !source)) requireRecord(setup.folders, folderId, 'Выберите папку услуги.');
  const name = catalogName(input.name ?? current?.name, 'название услуги', 80);
  const duration = washServiceDuration(input.duration ?? current?.duration, current?.duration);
  checkName(setup.services.filter((entry) => entry !== current && entry.folderId === folderId), name, 'В этой папке уже есть такая услуга.');
  const definition = { id: current?.id ?? randomUUID(), folderId, name, duration, repeatable: current?.repeatable ?? source?.repeatable ?? false };
  if (current) Object.assign(current, definition);
  else setup.services.push(definition);
}

function repeatService(setup, input) {
  const service = requireRecord(setup.services, input.id, 'Услуга не найдена.');
  if (typeof input.repeatable !== 'boolean') throw new RequestError(400, 'Проверьте разрешение повторов услуги.');
  service.repeatable = input.repeatable;
}

function moveRecord(records, record, field, target, beforeId) {
  const remaining = records.filter((entry) => entry !== record);
  const before = beforeId ? requireRecord(remaining, beforeId, 'Позиция для перемещения не найдена.') : null;
  if (before && before[field] !== target) throw new RequestError(400, 'Позиция находится в другой папке.');
  const index = before ? remaining.indexOf(before) : remaining.findLastIndex((entry) => entry[field] === target) + 1;
  record[field] = target;
  remaining.splice(!before && index === 0 ? remaining.length : index, 0, record);
  return remaining;
}

function moveFolder(setup, input) {
  const folder = requireRecord(setup.folders, input.id, 'Папка не найдена.');
  const parentId = optionalText(input.parentId, 'родительская папка', 100) || null;
  const beforeId = optionalText(input.beforeId, 'позиция папки', 100) || null;
  if (parentId) {
    const parent = requireRecord(setup.folders, parentId, 'Выберите родительскую папку.');
    if (parent === folder || parent.parentId || setup.folders.some((entry) => entry.parentId === folder.id)) {
      throw new RequestError(400, 'В каталоге доступно два уровня папок. Папку с подпапками можно перемещать в корне.');
    }
  }
  checkName(setup.folders.filter((entry) => entry !== folder && entry.parentId === parentId), folder.name, 'В выбранном разделе уже есть такая папка.');
  setup.folders = moveRecord(setup.folders, folder, 'parentId', parentId, beforeId);
}

function moveService(setup, input) {
  const service = requireRecord(setup.services, input.id, 'Услуга не найдена.');
  const folderId = optionalText(input.folderId, 'папка услуги', 100) || null;
  const beforeId = optionalText(input.beforeId, 'позиция услуги', 100) || null;
  if (folderId) requireRecord(setup.folders, folderId, 'Выберите папку услуги.');
  checkName(setup.services.filter((entry) => entry !== service && entry.folderId === folderId), service.name, 'В выбранной папке уже есть такая услуга.');
  setup.services = moveRecord(setup.services, service, 'folderId', folderId, beforeId);
}

function deleteFolder(setup, input) {
  const folder = requireRecord(setup.folders, input.id, 'Папка не найдена.');
  const children = setup.folders.filter((entry) => entry.parentId === folder.id);
  const destinationFolders = setup.folders.filter((entry) => entry !== folder && entry.parentId === folder.parentId);
  const destinationServices = setup.services.filter((entry) => entry.folderId === folder.parentId);
  const services = setup.services.filter((entry) => entry.folderId === folder.id);
  for (const child of children) checkName(destinationFolders, child.name, 'Наверху уже есть папка с таким названием. Переместите подпапку и повторите удаление.');
  for (const service of services) checkName(destinationServices, service.name, 'Наверху уже есть услуга с таким названием. Переместите услугу и повторите удаление.');
  for (const child of children) child.parentId = folder.parentId;
  for (const service of services) service.folderId = folder.parentId;
  setup.folders = setup.folders.filter((entry) => entry !== folder);
}

function deleteService(setup, input) {
  const service = requireRecord(setup.services, input.id, 'Услуга не найдена.');
  setup.services = setup.services.filter((entry) => entry !== service);
  setup.rates = setup.rates.filter(({ serviceId }) => serviceId !== service.id);
}

function saveRates(setup, input) {
  const { subclassId, rates } = input;
  const subclass = pricingSubclass(setup, subclassId);
  if (!Array.isArray(rates) || rates.length > setup.services.length) throw new RequestError(400, 'Проверьте тарифы категории.');
  if (subclass && Object.hasOwn(input, 'name') && input.name !== subclass.name) saveSubclass(setup, { name: input.name }, subclassId);
  const requested = new Set();
  for (const rate of rates) {
    const serviceId = rate?.serviceId;
    if (requested.has(serviceId)) throw new RequestError(400, 'Тариф услуги указан несколько раз.');
    requireRecord(setup.services, serviceId, 'Услуга не найдена.');
    requested.add(serviceId);
    const amount = rate.amount === null ? null : positiveAmount(rate.amount, 'Тариф', { allowZero: true });
    const current = setup.rates.find((entry) => entry.subclassId === subclassId && entry.serviceId === serviceId);
    if (current) current.amount = amount;
    else if (amount !== null) setup.rates.push({ subclassId, serviceId, amount, aliasId: randomUUID() });
  }
}

const changes = {
  'class-add': addClass,
  'class-edit': editClass,
  'class-delete': deleteVehicleCategory,
  'subclass-add': (setup, input) => saveSubclass(setup, input),
  'subclass-edit': (setup, input) => saveSubclass(setup, input, requireText(input.id, 'подкласс', 100)),
  'subclass-delete': deleteVehicleCategory,
  'folder-add': addFolder,
  'folder-move': moveFolder,
  'folder-delete': deleteFolder,
  'service-save': saveService,
  'service-repeat': repeatService,
  'service-move': moveService,
  'service-delete': deleteService,
  'rates-save': saveRates,
};

function legacyService(setup, id, input) {
  if (optionalText(input.bodyPartId, 'папка каталога', 100)) throw new RequestError(400, 'Папку следует выбрать из каталога автосервиса.');
  const rate = id && setup.rates.find((entry) => entry.aliasId === id && Number.isFinite(entry.amount));
  if (id && !rate) throw new RequestError(404, 'Запись справочника не найдена в этом предприятии.');
  const definition = rate && requireRecord(setup.services, rate.serviceId, 'Услуга не найдена.');
  const subclassId = requireText(input.vehicleCategoryId ?? rate?.subclassId, 'категорию машины', 100);
  if (rate && rate.subclassId !== subclassId) pricingSubclass(setup, rate.subclassId);
  pricingSubclass(setup, subclassId);
  const name = requireText(input.name ?? definition?.name, 'название');
  const duration = washServiceDuration(input.duration ?? definition?.duration ?? 0, definition?.duration);
  const repeatable = Object.hasOwn(input, 'repeatable') ? input.repeatable : definition?.repeatable ?? false;
  if (typeof repeatable !== 'boolean') throw new RequestError(400, 'Проверьте разрешение повторов услуги.');
  if (getProjection(setup).services.some((entry) => entry.id !== id && entry.vehicleCategoryId === subclassId && nameKey(entry.name) === nameKey(name))) {
    throw new RequestError(409, 'Запись с таким названием уже существует.');
  }
  const amount = positiveAmount(input.price ?? rate?.amount, 'Цена', { allowZero: true });
  const shared = definition && setup.rates.some((entry) => entry !== rate && entry.serviceId === definition.id);
  const changesDefinition = definition && (name !== definition.name || duration !== definition.duration || repeatable !== definition.repeatable);
  let serviceId = definition?.id;
  if (!definition || (shared && (changesDefinition || subclassId !== rate.subclassId))) {
    const folderName = 'Услуги мойки';
    let folderId = definition ? definition.folderId : setup.folders.find((entry) => !entry.parentId && nameKey(entry.name) === nameKey(folderName))?.id;
    if (!definition && !folderId) {
      folderId = legacyFolderId;
      setup.folders.push({ id: folderId, name: folderName, parentId: null });
    }
    serviceId = randomUUID();
    setup.services.push({ id: serviceId, name, duration, repeatable, folderId });
  } else if (changesDefinition) Object.assign(definition, { name, duration, repeatable });
  const saved = { subclassId, serviceId, amount, aliasId: id ?? randomUUID() };
  if (rate) Object.assign(rate, saved);
  else setup.rates.push(saved);
  return getProjection(setup).services.find((entry) => entry.id === saved.aliasId);
}

export function createWashSetup(db) {
  db.exec(`CREATE TABLE IF NOT EXISTS wash_setup (
    singleton INTEGER PRIMARY KEY CHECK (singleton = 1),
    document TEXT NOT NULL
  )`);
  const select = db.prepare('SELECT document FROM wash_setup WHERE singleton = 1');
  const insert = db.prepare('INSERT OR IGNORE INTO wash_setup (singleton, document) VALUES (1, ?)');
  const update = db.prepare('UPDATE wash_setup SET document = ? WHERE singleton = 1');
  const usedByOrder = db.prepare(`
    SELECT 1 FROM orders WHERE enterprise = 'wash' AND (
      json_extract(document, '$.vehicleCategoryId') IN (SELECT value FROM json_each(?))
      OR EXISTS (
        SELECT 1 FROM json_each(orders.document, '$.items') AS item
        WHERE json_extract(item.value, '$.serviceId') IN (SELECT value FROM json_each(?))
      )
    ) LIMIT 1
  `);
  const usedByClient = db.prepare(`
    SELECT 1 FROM clients WHERE enterprise = 'wash'
      AND wash_vehicle_category_id IN (SELECT value FROM json_each(?)) LIMIT 1
  `);
  function assertUnused(ids, aliases, description) {
    const categories = JSON.stringify(ids);
    if (usedByOrder.get(categories, JSON.stringify(aliases))) {
      throw new RequestError(409, description + ' используется в заказах. Удаление недоступно.', 'WASH_CATEGORY_IN_USE');
    }
    if (usedByClient.get(categories)) {
      throw new RequestError(409, description + ' указан у клиента. Сначала измените класс в карточке клиента.', 'WASH_CATEGORY_IN_USE');
    }
  }
  function read() {
    const row = select.get();
    return row && JSON.parse(row.document);
  }
  function save(setup) {
    setup.version++;
    update.run(JSON.stringify(setup));
  }
  return {
    initialize(categories, services) {
      if (!select.get()) insert.run(JSON.stringify(initialSetup(categories, services)));
    },
    view() {
      const setup = read();
      return setup && getProjection(setup);
    },
    apply(input) {
      const setup = read();
      if (!Number.isSafeInteger(input.version)) throw new RequestError(400, 'Обновите настройки автомойки.');
      if (setup.version !== input.version) throw new RequestError(409, 'Настройки изменились. Обновите страницу и повторите действие.', 'WASH_SETUP_CHANGED');
      if (typeof input.action !== 'string' || !Object.hasOwn(changes, input.action)) {
        throw new RequestError(400, 'Неизвестное изменение каталога автомойки.');
      }
      changes[input.action](setup, input, assertUnused);
      save(setup);
      return getProjection(setup);
    },
    saveLegacyCategory(id, input) {
      const setup = read();
      if (id && !setup.subclasses.some((entry) => entry.id === id)) throw new RequestError(404, 'Категория машины не найдена.');
      const { id: categoryId, name, classId } = saveSubclass(setup, { classId: input.type, name: input.name }, id, 160);
      save(setup);
      return { id: categoryId, type: classId, name };
    },
    saveLegacyService(id, input) {
      const setup = read();
      const result = legacyService(setup, id, input);
      save(setup);
      return result;
    },
  };
}
