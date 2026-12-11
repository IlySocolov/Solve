import { RequestError } from './orders.mjs';
import { readWashCheckoutQr } from './wash-checkout.mjs';

export async function readBranchSbpChange(config) {
  const keys = config && typeof config === 'object' && !Array.isArray(config) ? Object.keys(config) : [];
  if (keys.length !== 2 || !Number.isSafeInteger(config.expectedVersion) || config.expectedVersion < 0 ||
      (!Object.hasOwn(config, 'qrImage') && config.removeQr !== true)) {
    throw new RequestError(400, 'Выберите загрузку или удаление QR-кода.', 'SBP_QR_INVALID_SETTINGS');
  }
  const image = Object.hasOwn(config, 'qrImage') ? await readWashCheckoutQr(config.qrImage) : null;
  return { expectedVersion: config.expectedVersion, image };
}

export function createBranchSbpSettings(db) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS branch_sbp_settings (
      singleton INTEGER PRIMARY KEY CHECK (singleton = 1),
      version INTEGER NOT NULL,
      qr_image BLOB
    );
    INSERT OR IGNORE INTO branch_sbp_settings (singleton, version, qr_image) VALUES (1, 0, NULL);
  `);
  const state = db.prepare('SELECT version, qr_image IS NOT NULL AS hasQr FROM branch_sbp_settings WHERE singleton = 1');
  const image = db.prepare('SELECT qr_image AS bytes FROM branch_sbp_settings WHERE singleton = 1 AND version = ?');
  const update = db.prepare('UPDATE branch_sbp_settings SET version = version + 1, qr_image = ? WHERE singleton = 1 AND version = ?');

  function view() {
    const { version, hasQr } = state.get();
    return { version, hasQr: Boolean(hasQr) };
  }

  function save({ expectedVersion, image }) {
    if (!update.run(image, expectedVersion).changes) {
      throw new RequestError(409, 'Настройки СБП уже изменились. Обновите их и повторите сохранение.', 'SBP_QR_VERSION_CHANGED');
    }
    return view();
  }

  return { view, save, image: (version) => image.get(version)?.bytes };
}
