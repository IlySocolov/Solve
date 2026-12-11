import { createCipheriv, createDecipheriv, createHash, randomBytes, randomUUID, X509Certificate } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { createSecureContext } from 'node:tls';
import { RequestError } from './orders.mjs';
import { createSberApi } from './sber-api.mjs';

export const sberCallbackPath = '/api/platform/sber/oauth/callback';
const dateFormat = new Intl.DateTimeFormat('sv-SE', { dateStyle: 'short', timeZone: 'Europe/Moscow' });
const advanceDay = (date, days) => new Date(Date.parse(date + 'T00:00:00Z') + days * 86_400_000).toISOString().slice(0, 10);
const digest = (value) => createHash('sha256').update(value).digest('hex');
const oauthState = /^[a-f0-9]{64}$/;
const alphanumeric = /^[A-Za-z0-9]+$/;
const secretLimit = 72 * 1024;
const pollInterval = 5 * 60_000;

export function loadSberKey(filename) {
  const key = Buffer.from(readFileSync(filename, 'utf8').trim(), 'base64');
  if (key.length !== 32) throw new Error('CRM_SBER_KEY_FILE must contain a 32-byte key encoded as Base64');
  return key;
}

function certificateAuthorities(pem) {
  const certificate = /-----BEGIN CERTIFICATE-----\r?\n[A-Za-z0-9+/=\r\n]+-----END CERTIFICATE-----/g;
  const entries = pem.match(certificate);
  if (!entries || pem.replace(certificate, '').trim()) throw new Error('Invalid certificate chain');
  return entries.map((entry) => {
    const parsed = new X509Certificate(entry);
    if (!parsed.ca) throw new Error('Expected a CA certificate');
    return parsed.toString();
  });
}

function readConfig(body) {
  const { clientId, clientSecret, pfxBase64, passphrase, caPem = '' } = body;
  if (typeof clientId !== 'string' || !/^\d{1,40}$/.test(clientId.trim()) ||
      typeof clientSecret !== 'string' || !clientSecret.trim() || clientSecret.length > 1024 ||
      typeof passphrase !== 'string' || !passphrase || passphrase.length > 512 ||
      typeof caPem !== 'string' || caPem.length > secretLimit ||
      typeof pfxBase64 !== 'string' || pfxBase64.length > secretLimit * 2 ||
      !/^[A-Za-z0-9+/]+={0,2}$/.test(pfxBase64) || pfxBase64.length % 4 !== 0) {
    throw new RequestError(400, 'Проверьте Client ID, Client Secret, сертификат и пароль.');
  }
  const pfx = Buffer.from(pfxBase64, 'base64');
  if (pfx.length > secretLimit) throw new RequestError(400, 'Файл сертификата слишком большой.');
  if (caPem) {
    try { certificateAuthorities(caPem); } catch {
      throw new RequestError(400, 'Проверьте цепочку доверенных TLS-сертификатов в формате PEM.');
    }
  }
  try {
    const context = createSecureContext({ pfx, passphrase });
    if (!context.context.getCertificate()) throw new Error('Missing client certificate');
  } catch {
    throw new RequestError(400, 'Сертификат не открылся. Проверьте файл .p12 и его пароль.');
  }
  return { clientId: clientId.trim(), clientSecret: clientSecret.trim(), pfxBase64, passphrase, caPem };
}

function emptyResult() {
  return { imported: 0, matched: 0, unmatched: 0, duplicates: 0, ignored: 0, conflicts: 0 };
}

export function createSberConnection(db, { key, caFile, adminOrigin, billing, identity, createApi = createSberApi, clock = Date.now }) {
  if (!Buffer.isBuffer(key) || key.length !== 32) throw new Error('A 32-byte Sber storage key is required');
  const serverCa = caFile ? certificateAuthorities(readFileSync(caFile, 'utf8')) : null;
  const redirectUri = new URL(sberCallbackPath, adminOrigin).href;
  const adminPage = new URL('/admin#system', adminOrigin).href;
  db.exec(`
    CREATE TABLE IF NOT EXISTS platform_sber_connection (
      singleton INTEGER PRIMARY KEY CHECK (singleton = 1),
      generation TEXT NOT NULL, account TEXT NOT NULL, config TEXT NOT NULL, tokens TEXT,
      started_on TEXT, next_day TEXT, last_sync_at TEXT, last_result TEXT, last_error TEXT
    );
    CREATE TABLE IF NOT EXISTS platform_sber_authorization (
      state_hash TEXT PRIMARY KEY, generation TEXT NOT NULL, owner_id TEXT NOT NULL,
      session_hash TEXT NOT NULL, verifier TEXT NOT NULL, expires_at INTEGER NOT NULL
    );
  `);
  const get = db.prepare('SELECT * FROM platform_sber_connection WHERE singleton = 1');
  const sellerSettings = db.prepare("SELECT body FROM billing_settings WHERE key = 'seller'");
  const sellerAccount = () => {
    const account = JSON.parse(sellerSettings.get()?.body ?? '{}').account;
    return typeof account === 'string' && /^\d{20}$/.test(account) && !/^0+$/.test(account) ? account : null;
  };
  const getBound = (generation) => {
    const row = get.get();
    return row?.generation === generation && row.account === sellerAccount() ? row : null;
  };
  const requireConfig = () => {
    const row = get.get();
    if (!row) throw new RequestError(409, 'Сначала сохраните параметры СберБизнеса.');
    if (row.account !== sellerAccount()) throw new RequestError(409, 'Счёт поставщика изменился. Настройте подключение заново.');
    return row;
  };
  const seal = (value, purpose) => {
    const iv = randomBytes(12);
    const cipher = createCipheriv('aes-256-gcm', key, iv);
    cipher.setAAD(Buffer.from(purpose));
    const content = Buffer.concat([cipher.update(JSON.stringify(value)), cipher.final()]);
    return Buffer.concat([iv, cipher.getAuthTag(), content]).toString('base64');
  };
  const open = (value, purpose) => {
    const bytes = Buffer.from(value, 'base64');
    const decipher = createDecipheriv('aes-256-gcm', key, bytes.subarray(0, 12));
    decipher.setAAD(Buffer.from(purpose));
    decipher.setAuthTag(bytes.subarray(12, 28));
    return JSON.parse(Buffer.concat([decipher.update(bytes.subarray(28)), decipher.final()]).toString('utf8'));
  };
  const apiFor = (row) => {
    const { pfxBase64, caPem, ...config } = open(row.config, 'config:' + row.generation);
    const ca = caPem ? [...(serverCa ?? []), ...certificateAuthorities(caPem)] : serverCa ?? undefined;
    return createApi({ ...config, pfx: Buffer.from(pfxBase64, 'base64'), ca, redirectUri });
  };
  const showError = db.prepare('UPDATE platform_sber_connection SET last_error = ? WHERE generation = ?');
  const saveTokens = db.prepare('UPDATE platform_sber_connection SET tokens = ? WHERE generation = ?');
  const resetTokens = db.prepare('UPDATE platform_sber_connection SET tokens = NULL, last_error = ? WHERE generation = ?');
  const startSync = db.prepare(`
    UPDATE platform_sber_connection SET tokens = ?, started_on = COALESCE(started_on, ?),
      next_day = COALESCE(next_day, ?), last_error = NULL WHERE generation = ?
  `);
  const saveSync = db.prepare(`
    UPDATE platform_sber_connection SET next_day = ?, last_sync_at = ?, last_result = ?, last_error = NULL WHERE generation = ?
  `);
  const activeAuthorization = 'WHERE state_hash = ? AND owner_id = ? AND session_hash = ? AND expires_at > ?';
  const readAuthorization = db.prepare(`SELECT generation FROM platform_sber_authorization ${activeAuthorization}`);
  const transition = db.prepare(`
    DELETE FROM platform_sber_authorization ${activeAuthorization}
    RETURNING generation, verifier
  `);
  let running = false;
  let nextPoll = 0;

  function status() {
    const row = get.get();
    const account = sellerAccount();
    return {
      available: true, configured: Boolean(row), connected: Boolean(row?.tokens && row.account === account),
      redirectUri, accountEnding: account?.slice(-4) ?? null,
      lastSyncAt: row?.last_sync_at ?? null, lastSyncResult: row?.last_result ? JSON.parse(row.last_result) : null,
      lastError: row && row.account !== account ? 'Счёт поставщика изменился. Настройте подключение заново.' : row?.last_error ?? null,
    };
  }

  function configure(body, actor) {
    const account = sellerAccount();
    if (!account) throw new RequestError(409, 'Укажите расчётный счёт в реквизитах поставщика.');
    const config = readConfig(body);
    const generation = randomUUID();
    db.prepare(`
      INSERT INTO platform_sber_connection (singleton, generation, account, config) VALUES (1, ?, ?, ?)
      ON CONFLICT(singleton) DO UPDATE SET generation = excluded.generation, account = excluded.account, config = excluded.config,
        tokens = NULL, started_on = NULL, next_day = NULL, last_sync_at = NULL, last_result = NULL, last_error = NULL
    `).run(generation, account, seal(config, 'config:' + generation));
    db.exec('DELETE FROM platform_sber_authorization');
    identity.audit(actor.id, null, 'billing.sber_configured', { accountEnding: account.slice(-4) });
    return status();
  }

  function authorize(actor, sessionHash) {
    const row = requireConfig();
    const state = randomBytes(32).toString('hex');
    let verifier, challenge;
    do {
      verifier = randomBytes(32).toString('hex');
      challenge = createHash('sha256').update(verifier).digest('base64url');
    } while (!alphanumeric.test(challenge));
    const url = apiFor(row).authorizeUrl({ state, challenge });
    db.prepare('DELETE FROM platform_sber_authorization WHERE expires_at <= ? OR owner_id = ?').run(clock(), actor.id);
    db.prepare('INSERT INTO platform_sber_authorization VALUES (?, ?, ?, ?, ?, ?)').run(
      digest(state), row.generation, actor.id, sessionHash, verifier, clock() + 10 * 60_000,
    );
    return { url: String(url) };
  }

  async function complete(params, actor, sessionHash, authorizeAgain, beforeExchange) {
    const states = params.getAll('state');
    if (states.length !== 1 || !oauthState.test(states[0])) throw new RequestError(400, 'Ссылка авторизации устарела. Начните подключение заново.');
    const authorization = [digest(states[0]), actor.id, sessionHash, clock()];
    const codes = params.getAll('code');
    const hasCode = !params.has('error') && codes.length === 1 && codes[0] && codes[0].length <= 4096;
    const candidate = hasCode && beforeExchange && readAuthorization.get(...authorization);
    if (candidate && getBound(candidate.generation)) beforeExchange();
    const pending = transition.get(...authorization);
    const row = pending && getBound(pending.generation);
    if (!row) throw new RequestError(400, 'Ссылка авторизации устарела. Начните подключение заново.');
    let encoded;
    try {
      if (!hasCode) throw new Error();
      const tokens = await apiFor(row).exchangeCode({ code: codes[0], verifier: pending.verifier });
      encoded = encodeTokens(row, tokens);
    } catch {
      showError.run('СберБизнес не подтвердил подключение. Проверьте настройки и повторите авторизацию.', row.generation);
      return adminPage;
    }
    authorizeAgain();
    if (getBound(row.generation)) {
      const today = dateFormat.format(clock());
      startSync.run(encoded, today, today, row.generation);
      identity.audit(actor.id, null, 'billing.sber_connected', { accountEnding: row.account.slice(-4) });
      nextPoll = 0;
    }
    return adminPage;
  }

  function encodeTokens(row, tokens) {
    if (!tokens?.accessToken || !tokens.refreshToken || !Number.isFinite(tokens.expiresIn) || tokens.expiresIn <= 0) {
      throw new Error('Sber API returned unusable tokens');
    }
    return seal({ accessToken: tokens.accessToken, refreshToken: tokens.refreshToken, expiry: clock() + tokens.expiresIn * 1000 },
      'tokens:' + row.generation);
  }

  function disconnect(actor) {
    const row = get.get();
    if (row) {
      const generation = randomUUID();
      const config = open(row.config, 'config:' + row.generation);
      db.prepare(`
        UPDATE platform_sber_connection SET generation = ?, config = ?, tokens = NULL, started_on = NULL, next_day = NULL,
          last_sync_at = NULL, last_result = NULL, last_error = NULL WHERE generation = ?
      `).run(generation, seal(config, 'config:' + generation), row.generation);
      db.exec('DELETE FROM platform_sber_authorization');
      identity.audit(actor.id, null, 'billing.sber_disconnected');
    }
    return status();
  }

  async function tick() {
    if (running || clock() < nextPoll) return;
    const row = get.get();
    if (!row?.tokens || row.account !== sellerAccount()) return;
    running = true;
    nextPoll = clock() + pollInterval;
    try {
      const api = apiFor(row);
      let tokens = open(row.tokens, 'tokens:' + row.generation);
      if (tokens.expiry <= clock() + 120_000) {
        const refreshed = await api.refresh(tokens.refreshToken);
        if (!getBound(row.generation)) return;
        const encoded = encodeTokens(row, refreshed);
        saveTokens.run(encoded, row.generation);
        tokens = open(encoded, 'tokens:' + row.generation);
      }
      const today = dateFormat.format(clock());
      const revisit = [row.started_on, advanceDay(today, -1)].sort().at(-1);
      let date = row.next_day;
      const result = emptyResult();
      for (let days = 0; date <= today && days < 4; days++, date = advanceDay(date, 1)) {
        const payments = [];
        for (let page = 1; ; page++) {
          if (page > 100) throw new Error('Statement has too many pages');
          const batch = await api.statementPage({ accessToken: tokens.accessToken, accountNumber: row.account, date, page });
          if (!getBound(row.generation)) return;
          if (batch.pending) {
            if (Number.isFinite(batch.retryAfterMs)) {
              nextPoll = clock() + Math.min(15 * 60_000, Math.max(20_000, batch.retryAfterMs));
            }
            return;
          }
          payments.push(...batch.items);
          if (batch.nextPage == null) break;
          if (batch.nextPage !== page + 1) throw new Error('Statement pagination did not advance');
        }
        const applied = billing.importSberPayments(payments);
        for (const key of Object.keys(result)) result[key] += applied[key];
        const next = advanceDay(date, 1);
        saveSync.run(next > today ? revisit : next, new Date(clock()).toISOString(), JSON.stringify(result), row.generation);
      }
    } catch (error) {
      if (error.code === 'SBER_INVALID_GRANT') {
        resetTokens.run('Банк завершил доступ к выписке. Подключитесь в СберБизнесе повторно.', row.generation);
      } else {
        const message = error.status === 403
          ? 'Банк отклонил запрос выписки. Проверьте доступ к расчётному счёту и право на выписку.'
          : 'Выписка СберБизнеса временно недоступна. Сверка повторится автоматически.';
        showError.run(message, row.generation);
      }
    } finally {
      running = false;
    }
  }

  return { status, configure, authorize, complete, disconnect, tick };
}
