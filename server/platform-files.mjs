import { createReadStream, existsSync } from 'node:fs';
import { mkdtemp, rm, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pipeline } from 'node:stream/promises';
import { backup, DatabaseSync } from 'node:sqlite';
import { fileURLToPath } from 'node:url';
import nodemailer from 'nodemailer';
import PDFDocument from 'pdfkit';
import { RequestError } from './orders.mjs';

const fallbackFont = fileURLToPath(new URL('../public/fonts/jura-variable.ttf', import.meta.url));
const money = new Intl.NumberFormat('ru-RU', { style: 'currency', currency: 'RUB' });
const russianDate = new Intl.DateTimeFormat('ru-RU', { timeZone: 'Europe/Moscow', dateStyle: 'short' });
const formattedAmount = (value) => value == null ? '—' : money.format(value / 100);

export function configureMail(env, prefix = 'CRM_SMTP_') {
  const host = env[prefix + 'HOST'];
  const from = env[prefix + 'FROM'];
  const user = env[prefix + 'USER'];
  const pass = env[prefix + 'PASSWORD'];
  if (!host || !from) return null;
  const port = Number(env[prefix + 'PORT'] ?? 587);
  if (user && !pass) throw new Error(`${prefix}PASSWORD is required`);
  const transporter = nodemailer.createTransport({
    host,
    port,
    secure: port === 465,
    requireTLS: port !== 465,
    connectionTimeout: 12_000,
    greetingTimeout: 12_000,
    socketTimeout: 20_000,
    ...(user ? { auth: { user, pass } } : {}),
  });
  return async ({ recipient, to, subject, text, html, attachments, messageId }) => {
    const result = await transporter.sendMail({ to: recipient ?? to, from, subject, text, html, attachments, messageId });
    if (!result.accepted?.length) throw new Error('Почтовый сервер отклонил отправление.');
    return result.messageId;
  };
}

export function sendInvoice(response, invoice, seller, company) {
  const number = invoice.reference ?? invoice.number ?? invoice.id;
  const document = new PDFDocument({ size: 'A4', margin: 50, info: { Title: `Счёт ${number}` } });
  const font = [process.env.CRM_PDF_FONT_PATH, fallbackFont].find((path) => path && existsSync(path));
  document.font(font);
  const issuedAt = invoice.issuedAt ?? invoice.createdAt;
  const created = issuedAt && new Date(issuedAt);
  const date = created && Number.isFinite(created.getTime()) ? russianDate.format(created) : '—';
  const vendor = invoice.seller ?? invoice.sellerSnapshot ?? seller ?? {};
  const payer = invoice.payer ?? invoice.customer ?? invoice.buyer ?? invoice.buyerSnapshot ?? company ?? {};
  const filename = encodeURIComponent(`Счёт-${number}.pdf`).replace(/[!'()*]/g, (letter) => `%${letter.charCodeAt(0).toString(16)}`);
  response.writeHead(200, {
    'Content-Type': 'application/pdf',
    'Content-Disposition': `attachment; filename*=UTF-8''${filename}`,
    'Cache-Control': 'no-store',
  });
  document.once('error', () => response.destroy());
  document.pipe(response);
  document.fillColor('#263750').fontSize(11).text('Сервис SOLVE');
  document.moveDown(1.3).fontSize(25).text(`Счёт на оплату № ${number}`);
  document.moveDown(0.35).fontSize(12).text(`Дата выставления · ${date}`);
  document.moveDown();
  for (const [label, value] of [
    ['Поставщик', vendor.legalName ?? vendor.name],
    ['ИНН / КПП поставщика', [vendor.inn, vendor.kpp].filter(Boolean).join(' / ')],
    ['Адрес поставщика', vendor.address],
    ['Получатель', vendor.legalName ?? vendor.name],
    ['Банк', vendor.bankName ?? vendor.bank],
    ['БИК', vendor.bik ?? vendor.bankBic],
    ['Расчётный счёт', vendor.account ?? vendor.bankAccount],
    ['Корреспондентский счёт', vendor.correspondentAccount ?? vendor.corrAccount],
    ['Плательщик', payer.legalName ?? payer.name],
    ['ИНН / КПП плательщика', [payer.inn, payer.kpp].filter(Boolean).join(' / ')],
    ['Адрес плательщика', payer.legalAddress ?? payer.address],
    ['Услуга', invoice.title ?? invoice.description ?? invoice.planName ?? 'Доступ к сервису SOLVE'],
    ['Период', [invoice.periodStart, invoice.periodEnd].filter(Boolean).join(' — ')],
    ['Срок оплаты', invoice.dueOn ?? invoice.dueDate],
    ['НДС', invoice.vatLabel ?? invoice.taxLabel ?? vendor.vatLabel],
    ['Назначение платежа', invoice.paymentPurpose ?? invoice.purpose ?? `Оплата по счёту № ${number}`],
  ]) {
    if (value) document.fontSize(11).fillColor('#223246').text(`${label}  ·  ${value}`).moveDown(0.25);
  }
  document.moveDown(0.9).fontSize(18).text(`К оплате  ${formattedAmount(invoice.amountKopecks ?? invoice.totalKopecks)}`);
  document.end();
}

export async function sendWorkspaceExport(response, workspace, branch) {
  const temporary = await mkdtemp(join(tmpdir(), 'carwash-export-'));
  try {
    const snapshot = join(temporary, 'export.sqlite');
    await backup(workspace.db, snapshot);
    if (['wash', 'service', 'detailing'].includes(branch.enterprise)) {
      const copy = new DatabaseSync(snapshot);
      try {
        copy.exec(`
          PRAGMA journal_mode = DELETE;
          DROP TABLE IF EXISTS wash_staff_pin_access;
          DROP TABLE IF EXISTS wash_staff_sessions;
          DROP TABLE IF EXISTS wash_staff_guesses;
          DROP TABLE IF EXISTS wash_staff_pin_sms;
          DROP TABLE IF EXISTS detailing_inspection_account;
          DROP TABLE IF EXISTS detailing_inspection_password_copy;
          DROP TABLE IF EXISTS detailing_inspection_sessions;
          DROP TABLE IF EXISTS detailing_inspection_assignment;
          DROP TABLE IF EXISTS detailing_inspection_completion;
          DROP TABLE IF EXISTS service_messenger_max_sends;
          DROP TABLE IF EXISTS service_max_connection;
          DROP TABLE IF EXISTS service_max_connections;
          DROP TABLE IF EXISTS service_max_pending_releases;
          DROP TABLE IF EXISTS service_messenger_contact_tags;
          DROP TABLE IF EXISTS service_messenger_tag_contacts;
          DROP TABLE IF EXISTS service_messenger_recipient_notices;
          DROP TABLE IF EXISTS service_messenger_broadcast_notices;
          DROP TABLE IF EXISTS service_messenger_notification_reads;
          DROP TABLE IF EXISTS service_messenger_provider_reads;
          DROP TABLE IF EXISTS service_messenger_messages;
          DROP TABLE IF EXISTS service_messenger_conversations;
          DROP TABLE IF EXISTS service_messenger_connections;
          DROP TABLE IF EXISTS service_exolve_connection;
          DROP TABLE IF EXISTS service_telephony_providers;
          DROP TABLE IF EXISTS branch_dashboard_statuses;
          DROP TABLE IF EXISTS branch_camera_settings;
          DROP TABLE IF EXISTS branch_terminal_connection;
          DROP TABLE IF EXISTS branch_sbp_checkout_settings;
        `);
        const hasColumn = copy.prepare('SELECT 1 FROM pragma_table_info(?) WHERE name = ?');
        if (hasColumn.get('wash_checkout_settings', 'qr_image')) {
          copy.exec('UPDATE wash_checkout_settings SET qr_image = NULL WHERE qr_image IS NOT NULL');
        }
        if (hasColumn.get('branch_sbp_settings', 'qr_image')) {
          copy.exec('UPDATE branch_sbp_settings SET qr_image = NULL WHERE qr_image IS NOT NULL');
        }
        if (hasColumn.get('branch_sbp_checkout_operations', 'provider_url')) {
          copy.exec('UPDATE branch_sbp_checkout_operations SET provider_url = NULL WHERE provider_url IS NOT NULL');
        }
        copy.exec('VACUUM');
      } finally {
        copy.close();
      }
    }
    const { size } = await stat(snapshot);
    response.writeHead(200, {
      'Content-Type': 'application/vnd.sqlite3',
      'Content-Disposition': `attachment; filename="carwash-${branch.id}.sqlite"`,
      'Content-Length': size,
      'Cache-Control': 'no-store',
    });
    await pipeline(createReadStream(snapshot), response);
  } finally {
    await rm(temporary, { recursive: true });
  }
}

export function findInvoice(billing, organization, invoiceId) {
  const customer = billing.customer(organization.id);
  const invoice = customer.invoices.find(({ id }) => id === invoiceId);
  if (!invoice) throw new RequestError(404, 'Счёт не найден.');
  return { invoice, seller: customer.seller };
}
