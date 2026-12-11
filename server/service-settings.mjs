import { randomUUID } from 'node:crypto';
import { optionalText, positiveAmount, RequestError, requireText } from './orders.mjs';
import { defaultServiceHours } from '../shared/service-booking.mjs';
import { defaultServiceProfileName } from '../shared/service-document-profile.mjs';
import { normalizeServiceDocumentFooterText, serviceDocumentFooterLabels, serviceDocumentFooterLimit } from '../shared/service-document-footers.mjs';
import { defaultServiceInspectionChecklistItems, readServiceInspectionChecklistItems } from '../shared/service-inspection-checklist.mjs';
import { isDefaultWorkService } from '../shared/service-default-works.mjs';
import { employeePositions } from '../shared/employee-positions.mjs';

const defaultProfile = {
  name: defaultServiceProfileName,
  legalForm: '',
  inn: '',
  kpp: '',
  ogrn: '',
  phone: '',
  address: '',
  bankName: '',
  bankBik: '',
  settlementAccount: '',
  correspondentAccount: '',
  ...defaultServiceHours,
};
const companyProfileFields = ['name', 'inn', 'kpp', 'ogrn', 'phone', 'address'];
const identityFields = ['inn', 'ogrn'];
const requisitesFields = {
  legalForm: ['организационно-правовая форма', 80],
  inn: ['ИНН', 12],
  kpp: ['КПП', 9],
  ogrn: ['ОГРН или ОГРНИП', 15],
  phone: ['телефон организации', 50],
  address: ['адрес', 350],
  bankName: ['банк', 160],
  bankBik: ['БИК', 9],
  settlementAccount: ['расчётный счёт', 20],
  correspondentAccount: ['корреспондентский счёт', 20],
};

function updateDocumentFooterTexts(saved, input) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) {
    throw new RequestError(400, 'Проверьте тексты документов.');
  }
  const texts = { ...saved };
  for (const [type, value] of Object.entries(input)) {
    if (!Object.hasOwn(serviceDocumentFooterLabels, type) || typeof value !== 'string' || value.includes('\0')) {
      throw new RequestError(400, 'Проверьте тексты документов.');
    }
    const text = normalizeServiceDocumentFooterText(value);
    if (text.length > serviceDocumentFooterLimit) {
      throw new RequestError(400, `Максимальная длина текста для документа «${serviceDocumentFooterLabels[type]}» — ${serviceDocumentFooterLimit} символов.`);
    }
    if (text) texts[type] = text;
    else delete texts[type];
  }
  return texts;
}

function readRequisites(input) {
  const changes = {};
  for (const [field, [label, length]] of Object.entries(requisitesFields)) {
    if (Object.hasOwn(input, field)) changes[field] = optionalText(input[field], label, length);
  }
  if (Object.hasOwn(input, 'name')) changes.name = requireText(input.name, 'название организации', 250);
  return changes;
}

function validateRequisites(profile) {
  if (profile.inn && !/^(?:\d{10}|\d{12})$/.test(profile.inn)) {
    throw new RequestError(400, 'ИНН должен содержать 10 или 12 цифр.');
  }
  if (profile.ogrn && !/^(?:\d{13}|\d{15})$/.test(profile.ogrn)) {
    throw new RequestError(400, 'ОГРН должен содержать 13 цифр, ОГРНИП — 15.');
  }
  for (const [field, length] of [['kpp', 9], ['bankBik', 9], ['settlementAccount', 20], ['correspondentAccount', 20]]) {
    if (profile[field] && (!/^\d+$/.test(profile[field]) || profile[field].length !== length)) {
      throw new RequestError(400, `Проверьте поле «${requisitesFields[field][0]}». Требуется цифр: ${length}.`);
    }
  }
}

const moscowDate = new Intl.DateTimeFormat('sv-SE', {
  timeZone: 'Europe/Moscow',
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
});

function workTime(value, label) {
  if (typeof value !== 'string' || !/^(?:[01]\d|2[0-3]):[0-5]\d$/.test(value)) {
    throw new RequestError(400, `Укажите время в поле «${label}».`);
  }
  return value;
}

function paymentMonth(value) {
  if (!/^[1-9]\d{3}-(?:0[1-9]|1[0-2])$/.test(value)) {
    throw new RequestError(400, 'Укажите месяц оплаты в формате ГГГГ-ММ.');
  }
  return value;
}

function validDate(value) {
  if (typeof value === 'string' && /^\d{4}-\d\d-\d\d$/.test(value)) {
    const date = new Date(`${value}T00:00:00Z`);
    if (Number.isFinite(date.valueOf()) && date.toISOString().slice(0, 10) === value) return value;
  }
  return null;
}

function readDate(value, label) {
  const date = validDate(value);
  if (!date) throw new RequestError(400, `Укажите корректную дату в поле «${label}».`);
  return date;
}

function optionalAmount(value, label) {
  return value === null ? null : positiveAmount(value, label, { allowZero: true });
}

export function compensationField(value) {
  if (value === null) return null;
  if (!['fixed', 'salary', 'percent'].includes(value?.type)) {
    throw new RequestError(400, 'Выберите процент, оклад или полную зарплату.');
  }
  const amount = positiveAmount(value.amount, 'Размер оплаты', { allowZero: true });
  if (value.type === 'percent' && value.amount > 100) {
    throw new RequestError(400, 'Процент от заказа должен быть от 0 до 100.');
  }
  return { type: value.type, amount };
}

export function employeeWorkdays(value) {
  if (!Array.isArray(value) || value.length > 7 || value.some((day) => !Number.isInteger(day) || day < 1 || day > 7)) {
    throw new RequestError(400, 'Укажите дни недели для графика сотрудника.');
  }
  return [...new Set(value)].sort((first, second) => first - second);
}

function defaultWorkServiceIds(value, findService) {
  if (!findService) throw new RequestError(404, 'Настройка работ по умолчанию недоступна в этом филиале.');
  if (!Array.isArray(value)) throw new RequestError(400, 'Выберите работы из каталога.');
  const ids = [...new Set(value.map((item) => requireText(item, 'работу из каталога', 120)))];
  if (ids.some((id) => !isDefaultWorkService(findService(id)))) {
    throw new RequestError(400, 'Одна из выбранных работ больше недоступна в каталоге филиала.');
  }
  return ids;
}

export function createServiceSettings(db, companyProfile, { inspectionChecklist = false, findDefaultWorkService, documentFooters = false } = {}) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS service_business_settings (
      type TEXT PRIMARY KEY CHECK (type IN ('profile', 'subscription')),
      document TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS service_issuer_companies (
      id TEXT PRIMARY KEY,
      document TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS service_subscription_payments (
      month TEXT PRIMARY KEY,
      paid_on TEXT NOT NULL,
      amount_cents INTEGER,
      note TEXT NOT NULL
    );
  `);
  const getSettings = db.prepare('SELECT document FROM service_business_settings WHERE type = ?');
  const setSettings = db.prepare(`
    INSERT INTO service_business_settings (type, document) VALUES (?, ?)
    ON CONFLICT(type) DO UPDATE SET document = excluded.document
  `);
  const listCompanies = db.prepare('SELECT id, document FROM service_issuer_companies ORDER BY rowid');
  const getCompany = db.prepare('SELECT id, document FROM service_issuer_companies WHERE id = ?');
  const removeCompany = db.prepare('DELETE FROM service_issuer_companies WHERE id = ?');
  const putCompany = db.prepare(`
    INSERT INTO service_issuer_companies (id, document) VALUES (?, ?)
    ON CONFLICT(id) DO UPDATE SET document = excluded.document
  `);
  const paymentFields = 'month, paid_on AS paidOn, amount_cents / 100.0 AS amount, note';
  const payments = db.prepare(`SELECT ${paymentFields} FROM service_subscription_payments ORDER BY month DESC`);
  const getPayment = db.prepare(`SELECT ${paymentFields} FROM service_subscription_payments WHERE month = ?`);
  const setPayment = db.prepare(`
    INSERT INTO service_subscription_payments (month, paid_on, amount_cents, note) VALUES (?, ?, ?, ?)
    ON CONFLICT(month) DO UPDATE SET
      paid_on = excluded.paid_on, amount_cents = excluded.amount_cents, note = excluded.note
  `);
  const deletePayment = db.prepare('DELETE FROM service_subscription_payments WHERE month = ?');

  function readSettings(type) {
    const row = getSettings.get(type);
    return row ? JSON.parse(row.document) : {};
  }

  function companyFromRow(row) {
    return row && { ...JSON.parse(row.document), id: row.id };
  }

  function enterpriseProfile(saved = readSettings('profile'), company = companyProfile?.()) {
    const { documentFooterTexts, ...savedProfile } = saved;
    const profile = {
      ...defaultProfile,
      ...(findDefaultWorkService && { defaultWorkServiceIds: [] }),
      ...(inspectionChecklist && { inspectionChecklistItems: defaultServiceInspectionChecklistItems }),
      ...savedProfile,
      employeeRoles: employeePositions,
      ...(documentFooters && documentFooterTexts && { documentFooterTexts }),
    };
    const differentEntity = company && identityFields.some((key) => saved[key] && company[key] && saved[key] !== company[key]);
    if (!company || differentEntity) return profile;
    for (const key of companyProfileFields) {
      const legacyDefaultName = key === 'name' && saved.name === defaultServiceProfileName && !saved.legalForm;
      if (company[key] && (!saved[key] || legacyDefaultName)) profile[key] = company[key];
    }
    return profile;
  }

  function subscription(now, includeNotes = false) {
    const settings = readSettings('subscription');
    const monthlyPrice = settings.monthlyPrice ?? null;
    const currentMonth = moscowDate.format(now).slice(0, 7);
    const recorded = payments.all();
    const savedCreation = settings.accountCreatedOn ?? validDate(process.env.CRM_SERVICE_ACCOUNT_CREATED_ON);
    const earliestPayment = recorded.reduce((earliest, { paidOn }) => !earliest || paidOn < earliest ? paidOn : earliest, null);
    return {
      monthlyPrice,
      currentMonth,
      accountCreatedOn: savedCreation ?? earliestPayment,
      accountCreatedOnEstimated: !savedCreation && Boolean(earliestPayment),
      payments: includeNotes ? recorded : recorded.map(({ month, paidOn, amount }) => ({ month, paidOn, amount })),
    };
  }

  return {
    enterpriseProfile,
    enterpriseCompanies: () => listCompanies.all().map(companyFromRow),
    company: (id) => companyFromRow(getCompany.get(id)),
    removeCompany: (id) => removeCompany.run(id),
    subscription,

    saveCompany(id, input) {
      const current = id && companyFromRow(getCompany.get(id));
      if (id && !current) throw new RequestError(404, 'Компания-исполнитель не найдена.');
      const changes = readRequisites(input);
      const profile = { ...current, ...changes };
      requireText(profile.name, 'название организации', 250);
      validateRequisites(profile);
      const { id: companyId = randomUUID(), ...document } = profile;
      putCompany.run(companyId, JSON.stringify(document));
      return { ...document, id: companyId };
    },

    saveEnterpriseProfile(input) {
      const company = companyProfile?.();
      const saved = readSettings('profile');
      const previous = enterpriseProfile(saved, company);
      const changes = readRequisites(input);
      if (Object.hasOwn(input, 'documentFooterTexts')) {
        if (!documentFooters) throw new RequestError(404, 'Тексты документов доступны только в автосервисе.');
        changes.documentFooterTexts = updateDocumentFooterTexts(saved.documentFooterTexts, input.documentFooterTexts);
      }
      if (Object.hasOwn(input, 'employeeRoles') &&
          (!Array.isArray(input.employeeRoles) || input.employeeRoles.length !== employeePositions.length ||
           !employeePositions.every((position) => input.employeeRoles.includes(position)))) {
        throw new RequestError(400, 'Для карточек сотрудников доступны должности «Мастер-приёмщик» и «Мастер».');
      }
      if (Object.hasOwn(input, 'defaultWorkServiceIds')) {
        changes.defaultWorkServiceIds = defaultWorkServiceIds(input.defaultWorkServiceIds, findDefaultWorkService);
      }
      if (Object.hasOwn(input, 'opensAt')) changes.opensAt = workTime(input.opensAt, 'Открытие');
      if (Object.hasOwn(input, 'closesAt')) changes.closesAt = workTime(input.closesAt, 'Закрытие');
      if (inspectionChecklist && Object.hasOwn(input, 'inspectionChecklistItems')) {
        const items = readServiceInspectionChecklistItems(input.inspectionChecklistItems);
        if (!items) throw new RequestError(400, 'Проверьте названия пунктов осмотра. Названия должны быть уникальными.');
        changes.inspectionChecklistItems = items;
      }
      for (const [key, value] of Object.entries(changes)) {
        // A full-form save should not turn values inherited from the company into branch overrides.
        if (!company || !companyProfileFields.includes(key) || value !== previous[key]) saved[key] = value;
      }
      const profile = enterpriseProfile(saved, company);
      validateRequisites(profile);
      if (profile.opensAt === profile.closesAt) {
        throw new RequestError(400, 'Укажите разное время открытия и закрытия.');
      }
      setSettings.run('profile', JSON.stringify(saved));
      return profile;
    },

    saveSubscription(input, now) {
      const settings = readSettings('subscription');
      if (Object.hasOwn(input, 'monthlyPrice')) {
        settings.monthlyPrice = optionalAmount(input.monthlyPrice, 'Ежемесячная стоимость');
      }
      if (Object.hasOwn(input, 'accountCreatedOn')) {
        const date = readDate(input.accountCreatedOn, 'Дата создания кабинета');
        if (date > moscowDate.format(now)) throw new RequestError(400, 'Дата создания кабинета не может быть в будущем.');
        settings.accountCreatedOn = date;
      }
      setSettings.run('subscription', JSON.stringify(settings));
      return subscription(now, true);
    },

    savePayment(monthValue, input, now) {
      const month = paymentMonth(monthValue);
      const previous = getPayment.get(month);
      const paidOn = Object.hasOwn(input, 'paidOn') ? readDate(input.paidOn, 'Дата платежа') : previous?.paidOn ?? moscowDate.format(now);
      const amount = Object.hasOwn(input, 'amount') ? optionalAmount(input.amount, 'Сумма оплаты') : previous?.amount ?? null;
      const note = Object.hasOwn(input, 'note') ? optionalText(input.note, 'примечание', 2000) : previous?.note ?? '';
      setPayment.run(month, paidOn, amount === null ? null : Math.round(amount * 100), note);
      return { month, paidOn, amount, note };
    },

    removePayment(month) {
      deletePayment.run(paymentMonth(month));
      return { ok: true };
    },
  };
}
