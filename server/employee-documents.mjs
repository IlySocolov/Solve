import { randomUUID } from 'node:crypto';
import { RequestError } from './orders.mjs';

const MAX_FILE_BYTES = 10 * 1024 * 1024;
const MAX_JSON_BYTES = Math.ceil(MAX_FILE_BYTES / 3) * 4 + 2048;
const FILE_TYPES = {
  pdf: ['application/pdf', Buffer.from('%PDF-')],
  png: ['image/png', Buffer.from('89504e470d0a1a0a', 'hex')],
  jpg: ['image/jpeg', Buffer.from('ffd8ff', 'hex')],
  jpeg: ['image/jpeg', Buffer.from('ffd8ff', 'hex')],
  docx: ['application/vnd.openxmlformats-officedocument.wordprocessingml.document', Buffer.from('504b0304', 'hex')],
};

async function readDocument(request) {
  if (Number(request.headers['content-length']) > MAX_JSON_BYTES) {
    throw new RequestError(413, 'Файл больше 10 МБ.');
  }
  const chunks = [];
  let size = 0;
  for await (const chunk of request.iterator({ destroyOnReturn: false })) {
    size += chunk.length;
    if (size > MAX_JSON_BYTES) throw new RequestError(413, 'Файл больше 10 МБ.');
    chunks.push(chunk);
  }
  let payload;
  try {
    payload = JSON.parse(Buffer.concat(chunks).toString('utf8'));
  } catch {
    throw new RequestError(400, 'Проверьте загруженный файл.');
  }
  const name = typeof payload?.name === 'string' ? payload.name.normalize('NFC').trim() : '';
  const extension = name.split('.').at(-1)?.toLowerCase();
  const type = Object.hasOwn(FILE_TYPES, extension) ? FILE_TYPES[extension] : null;
  if (!name || name.length > 180 || /[/\\:]/.test(name) || [...name].some((letter) => letter.charCodeAt(0) < 32) || !name.includes('.') || !type) {
    throw new RequestError(400, 'Выберите документ PDF, JPEG, PNG или DOCX с корректным именем.');
  }
  const encoded = payload?.base64;
  if (typeof encoded !== 'string' || !encoded || encoded.length % 4 || !/^[A-Za-z0-9+/]+={0,2}$/.test(encoded)) {
    throw new RequestError(400, 'Проверьте загруженный файл.');
  }
  const bytes = Buffer.from(encoded, 'base64');
  if (bytes.length > MAX_FILE_BYTES) throw new RequestError(413, 'Файл больше 10 МБ.');
  const [mime, signature] = type;
  if (!bytes.subarray(0, signature.length).equals(signature)) {
    throw new RequestError(400, 'Тип файла не совпадает с его расширением.');
  }
  return { name, mime, bytes };
}

export function createEmployeeDocuments(db, hasEmployee, { enterprise = 'service' } = {}) {
  const table = enterprise === 'wash' ? 'wash_employee_documents' : 'service_employee_documents';
  db.exec(
    `CREATE TABLE IF NOT EXISTS ${table} (` +
    'employee_id TEXT NOT NULL, id TEXT NOT NULL, name TEXT NOT NULL, mime TEXT NOT NULL, ' +
    'created_at TEXT NOT NULL, content BLOB NOT NULL, PRIMARY KEY (employee_id, id))',
  );
  const list = db.prepare(
    'SELECT id, name, mime, created_at AS createdAt, length(content) AS size ' +
    `FROM ${table} WHERE employee_id = ? ORDER BY created_at DESC`,
  );
  const insert = db.prepare(
    `INSERT INTO ${table} (employee_id, id, name, mime, created_at, content) VALUES (?, ?, ?, ?, ?, ?)`,
  );
  const find = db.prepare(`SELECT name, mime, content FROM ${table} WHERE employee_id = ? AND id = ?`);
  const remove = db.prepare(`DELETE FROM ${table} WHERE employee_id = ? AND id = ?`);

  return async function employeeDocuments(request, response, pathname, { requireServiceSession, sendJson }) {
    const match = /^\/api\/employees\/([\w-]+)\/documents(?:\/([\w-]+))?$/.exec(pathname);
    if (!match) return false;
    requireServiceSession(request);
    const [, employeeId, documentId] = match;
    if (!hasEmployee(employeeId)) throw new RequestError(404, 'Сотрудник не найден.');

    if (!documentId && request.method === 'GET') {
      sendJson(response, 200, list.all(employeeId));
    } else if (!documentId && request.method === 'POST') {
      const { name, mime, bytes } = await readDocument(request);
      requireServiceSession(request);
      const id = randomUUID();
      const createdAt = new Date().toISOString();
      insert.run(employeeId, id, name, mime, createdAt, bytes);
      sendJson(response, 201, { id, name, mime, createdAt, size: bytes.length });
    } else if (documentId && request.method === 'GET') {
      const file = find.get(employeeId, documentId);
      if (!file) throw new RequestError(404, 'Документ не найден.');
      const filename = encodeURIComponent(file.name).replace(/[!'()*]/g, (c) => '%' + c.charCodeAt(0).toString(16));
      response.writeHead(200, {
        'Content-Type': file.mime,
        'Content-Length': file.content.length,
        'Content-Disposition': "attachment; filename*=UTF-8''" + filename,
        'Content-Security-Policy': 'sandbox',
        'Cache-Control': 'no-store',
        'X-Content-Type-Options': 'nosniff',
      });
      response.end(file.content);
    } else if (documentId && request.method === 'DELETE') {
      if (!remove.run(employeeId, documentId).changes) throw new RequestError(404, 'Документ не найден.');
      sendJson(response, 200, { ok: true });
    } else {
      throw new RequestError(405, 'Действие недоступно.');
    }
    return true;
  };
}
