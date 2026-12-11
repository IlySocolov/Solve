import { randomUUID } from 'node:crypto';
import { RequestError, optionalText, requireText } from './orders.mjs';

const maxQrBytes = 512 * 1024;
export const washCheckoutBodyLimit = 800 * 1024;
const formats = new Map([['image/png', 'png'], ['image/jpeg', 'jpeg'], ['image/webp', 'webp']]);

export async function readWashCheckoutQr(value) {
  const mime = formats.get(value?.mime);
  const content = value?.content;
  if (!mime || typeof content !== 'string' || !content || content.length > 4 * Math.ceil(maxQrBytes / 3) ||
      content.length % 4 !== 0 || /[^A-Za-z0-9+/=]/.test(content)) {
    throw new RequestError(400, 'Выберите изображение QR-кода в PNG, JPEG или WebP до 512 КБ.');
  }
  const bytes = Buffer.from(content, 'base64');
  if (bytes.length > maxQrBytes || bytes.toString('base64') !== content) {
    throw new RequestError(400, 'Проверьте файл с QR-кодом.');
  }
  try {
    const { default: sharp } = await import('sharp');
    const image = sharp(bytes, { limitInputPixels: 4_000_000, failOn: 'warning' });
    const metadata = await image.metadata();
    if (metadata.format !== mime || (metadata.pages ?? 1) !== 1) throw new Error('Unsupported image');
    return await image.rotate().png().toBuffer();
  } catch {
    throw new RequestError(400, 'Не удалось прочитать изображение QR-кода.');
  }
}

function readDiscounts(value) {
  if (!Array.isArray(value) || value.length > 100) throw new RequestError(400, 'Можно добавить до 100 скидок.');
  const ids = new Set();
  const names = new Set();
  return value.map(entry => {
    const id = optionalText(entry?.id, 'идентификатор скидки', 100) || randomUUID();
    const name = requireText(entry?.name, 'название скидки', 80);
    const percent = entry.percent;
    const key = name.toLocaleLowerCase('ru-RU');
    if (ids.has(id) || names.has(key)) throw new RequestError(400, 'Используйте разные названия скидок.');
    if (!Number.isFinite(percent) || percent <= 0 || percent > 100 || Math.abs(percent * 100 - Math.round(percent * 100)) > 1e-8) {
      throw new RequestError(400, 'Укажите процент скидки больше 0 и не выше 100, до двух знаков после запятой.');
    }
    ids.add(id);
    names.add(key);
    return { id, name, percent };
  });
}

export function createWashCheckoutSettings(db) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS wash_checkout_settings (
      singleton INTEGER PRIMARY KEY CHECK (singleton = 1),
      version INTEGER NOT NULL,
      discounts TEXT NOT NULL,
      transfer_number TEXT NOT NULL,
      qr_image BLOB
    );
    INSERT OR IGNORE INTO wash_checkout_settings VALUES (1, 0, '[]', '', NULL);
    -- Keep the checkout row shape compatible with older server processes during a release.
    CREATE TABLE IF NOT EXISTS wash_checkout_transfer_bank (
      singleton INTEGER PRIMARY KEY CHECK (singleton = 1),
      bank_name TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS wash_checkout_payroll (
      singleton INTEGER PRIMARY KEY CHECK (singleton = 1),
      auto_payout_since TEXT
    );
  `);
  const read = db.prepare(`SELECT version, discounts, transfer_number AS transferNumber,
    COALESCE(bank_name, '') AS transferBank, qr_image IS NOT NULL AS hasQr
    FROM wash_checkout_settings
    LEFT JOIN wash_checkout_transfer_bank USING (singleton)
    WHERE wash_checkout_settings.singleton = 1`);
  const qr = db.prepare('SELECT qr_image AS bytes FROM wash_checkout_settings WHERE singleton = 1');
  const update = db.prepare(`UPDATE wash_checkout_settings SET version = version + 1, discounts = ?,
    transfer_number = ?, qr_image = CASE WHEN ? THEN ? ELSE qr_image END WHERE singleton = 1`);
  const updateBank = db.prepare(`INSERT INTO wash_checkout_transfer_bank (singleton, bank_name)
    VALUES (1, ?) ON CONFLICT(singleton) DO UPDATE SET bank_name = excluded.bank_name`);
  const payroll = db.prepare('SELECT auto_payout_since AS enabledSince FROM wash_checkout_payroll WHERE singleton = 1');
  const updatePayroll = db.prepare(`INSERT INTO wash_checkout_payroll (singleton, auto_payout_since)
    VALUES (1, ?) ON CONFLICT(singleton) DO UPDATE SET auto_payout_since = excluded.auto_payout_since`);
  const autoPayrollPayoutSince = () => payroll.get()?.enabledSince ?? null;

  function view() {
    const { version, discounts, transferNumber, transferBank, hasQr } = read.get();
    return { version, discounts: JSON.parse(discounts), washAutoPayrollPayout: Boolean(autoPayrollPayoutSince()),
      payment: { transferNumber, transferBank, hasQr: Boolean(hasQr) } };
  }

  function apply(input, image, now = new Date().toISOString()) {
    const current = view();
    if (input.expectedVersion !== current.version) {
      throw new RequestError(409, 'Настройки уже изменились. Обновите данные и повторите сохранение.', 'WASH_CHECKOUT_VERSION_CHANGED');
    }
    const changingPayment = Object.hasOwn(input, 'payment');
    if (changingPayment && (!input.payment || typeof input.payment !== 'object' || Array.isArray(input.payment))) {
      throw new RequestError(400, 'Проверьте настройки оплаты.');
    }
    const changingPayroll = Object.hasOwn(input, 'washAutoPayrollPayout');
    if (changingPayroll && typeof input.washAutoPayrollPayout !== 'boolean') {
      throw new RequestError(400, 'Проверьте настройку автоматической фиксации зарплаты.');
    }
    const discounts = Object.hasOwn(input, 'discounts') ? readDiscounts(input.discounts) : current.discounts;
    const payment = input.payment;
    const transferNumber = changingPayment && Object.hasOwn(payment, 'transferNumber')
      ? optionalText(payment.transferNumber, 'номер для перевода', 80) : current.payment.transferNumber;
    if (transferNumber && (!/^[\d+\s()-]+$/.test(transferNumber) ||
      !/^\d{10,34}$/.test(transferNumber.replace(/\D/g, '')))) {
      throw new RequestError(400, 'Укажите телефон или номер для перевода.');
    }
    if (image && payment.removeQr === true) throw new RequestError(400, 'Выберите загрузку или удаление QR-кода.');
    const transferBank = changingPayment && Object.hasOwn(payment, 'transferBank')
      ? optionalText(payment.transferBank, 'банк', 120) : undefined;
    update.run(JSON.stringify(discounts), transferNumber, image || payment?.removeQr === true ? 1 : 0, image ?? null);
    if (transferBank !== undefined) updateBank.run(transferBank);
    if (changingPayroll && input.washAutoPayrollPayout !== current.washAutoPayrollPayout) {
      updatePayroll.run(input.washAutoPayrollPayout ? now : null);
    }
    return view();
  }

  return { view, apply, autoPayrollPayoutSince, image: () => qr.get().bytes };
}

export function presentWashCheckout(settings, request) {
  const scope = /^\/api\/t\/[\w-]+\/b\/[\w-]+(?=\/)/.exec(request.url)?.[0] ?? '/api';
  return {
    ...settings,
    payment: {
      transferNumber: settings.payment.transferNumber,
      transferBank: settings.payment.transferBank,
      qrImageUrl: settings.payment.hasQr ? `${scope}/catalog/wash-checkout-qr?enterprise=wash&v=${settings.version}` : '',
    },
  };
}
