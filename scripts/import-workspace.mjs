import { existsSync, mkdirSync } from 'node:fs';
import { link, unlink } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { randomUUID } from 'node:crypto';
import { backup, DatabaseSync } from 'node:sqlite';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../', import.meta.url));
if (existsSync(join(root, '.env'))) process.loadEnvFile(join(root, '.env'));
const directory = resolve(process.env.CRM_DATA_DIR ?? join(root, 'data', 'saas'));
const [sourcePath, slug, branchId] = process.argv.slice(2);
const uuid = /^[a-f\d]{8}-[a-f\d]{4}-[a-f\d]{4}-[a-f\d]{4}-[a-f\d]{12}$/;
if (!sourcePath || !slug || !uuid.test(branchId ?? '')) {
  console.error('Использование: node scripts/import-workspace.mjs <SQLite-файл> <адрес-компании> <ID-филиала>');
  process.exit(1);
}

const platform = new DatabaseSync(process.env.CRM_PLATFORM_DB_PATH || join(directory, 'platform.sqlite'), { readOnly: true });
let branch;
try {
  branch = platform.prepare(`
    SELECT b.id, b.tenant_id AS tenantId FROM platform_branches b
    JOIN platform_organizations o ON o.id = b.tenant_id
    WHERE o.slug = ? AND o.status = 'active' AND b.id = ? AND b.status = 'active'
  `).get(slug, branchId);
} finally {
  platform.close();
}
if (!branch || !uuid.test(branch.tenantId)) throw new Error('Действующий филиал этой компании не найден.');
const destination = join(directory, 'workspaces', branch.tenantId, `${branch.id}.sqlite`);
if (existsSync(destination)) throw new Error('Филиал уже содержит базу. Для переноса создайте новый филиал.');
mkdirSync(dirname(destination), { recursive: true, mode: 0o700 });
const staging = destination + '.' + randomUUID() + '.tmp';
const source = new DatabaseSync(resolve(sourcePath), { readOnly: true });
try {
  const tables = new Set(source.prepare("SELECT name FROM sqlite_schema WHERE type = 'table'").all().map(({ name }) => name));
  if (['enterprise_settings', 'orders', 'clients', 'catalog', 'expenses'].some((name) => !tables.has(name))) {
    throw new Error('Файл не похож на базу CarWash CRM.');
  }
  await backup(source, staging);
  const snapshot = new DatabaseSync(staging, { readOnly: true });
  try {
    const check = snapshot.prepare('PRAGMA quick_check').get();
    if (Object.values(check)[0] !== 'ok') throw new Error('Проверка целостности копии не прошла.');
  } finally {
    snapshot.close();
  }
  await link(staging, destination);
  console.log('Рабочая база скопирована в выбранный филиал.');
} finally {
  source.close();
  if (existsSync(staging)) await unlink(staging);
}
