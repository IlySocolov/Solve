import { createHash, randomBytes } from 'node:crypto';
import { requestBody, sendJson } from './http.mjs';
import { RequestError } from './orders.mjs';
import { AVITO_CALLBACK_URL, createAvitoProvider } from './avito-provider.mjs';
import { createAvitoStore } from './avito-store.mjs';
import { createAvitoMessenger } from './avito-messenger.mjs';

const callbackPath = new URL(AVITO_CALLBACK_URL).pathname;
const browserPath = '/api/integrations/avito/oauth/browser';
const webhookPrefix = '/api/integrations/avito/messenger/webhook/';
const proofTtlSeconds = 600;
const statePattern = /^[a-f\d]{64}$/;
const noncePattern = /^[A-Za-z0-9_-]{43}$/;
const webhookPattern = /^([a-f\d-]{36})\/([a-f\d]{64})$/;
const connectionIdPattern = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/;
const slugPattern = /^[a-z\d-]{1,80}$/;
const roleCanConnect = (role) => role === 'owner' || role === 'manager';
const hash = (value) => createHash('sha256').update(value).digest('hex');
const nonce = () => randomBytes(32).toString('base64url');

function safeResponse(response) {
  response.setHeader('Cache-Control', 'no-store');
  response.setHeader('Referrer-Policy', 'no-referrer');
}

function requireMethod(request, response, method) {
  if (request.method === method) return;
  response.setHeader('Allow', method);
  throw new RequestError(405, 'Действие недоступно.');
}

function missing() {
  throw new RequestError(404, 'Запрос не найден.');
}

function invalidFlow() {
  throw new RequestError(400, 'Ссылка Avito недействительна или устарела. Начните подключение заново в CRM.');
}

function unavailable() {
  throw new RequestError(503, 'Интеграция Avito ещё не настроена.');
}

function proofCookieName(state) {
  return `__Host-solve-avito-${state.slice(0, 16)}`;
}

function proofCookie(request, state) {
  const name = proofCookieName(state) + '=';
  const matches = (request.headers.cookie ?? '').split(';').map((part) => part.trim()).filter((part) => part.startsWith(name));
  return matches.length === 1 ? matches[0].slice(name.length) : '';
}

function setProofCookie(response, state, value, maxAge) {
  response.setHeader('Set-Cookie', `${proofCookieName(state)}=${value}; Path=/; Max-Age=${maxAge}; HttpOnly; Secure; SameSite=Lax`);
}

function messageId(value) {
  const id = Number.isSafeInteger(value) && value > 0 ? String(value) : value;
  return typeof id === 'string' && /^[A-Za-z0-9_:@.~-]{1,160}$/.test(id) ? id : null;
}

function parseMessage(event, profileId) {
  const value = event?.payload?.value;
  const id = messageId(value?.id);
  const chatId = messageId(value?.chat_id);
  if (!id || !chatId || event?.payload?.type !== 'message') {
    throw new RequestError(400, 'Событие Messenger Avito имеет неверный формат.');
  }
  if (messageId(value.user_id) !== profileId) missing();
  return {
    eventId: hash(`${chatId}\n${id}`),
    payload: {
      id, chatId, authorId: messageId(value.author_id), itemId: messageId(value.item_id),
      created: Number.isSafeInteger(value.created) ? value.created : null,
      type: typeof value.type === 'string' ? value.type.slice(0, 80) : null,
      content: value.content && typeof value.content === 'object' && !Array.isArray(value.content) ? value.content : {},
    },
  };
}

export function createAvitoIntegration({
  db, identity, workspaces, billing, crmOrigin, publicOrigin, rateLimit = () => {},
  clientId, clientSecret, encryptionKey, provider = createAvitoProvider({ clientId, clientSecret }), store, clock = Date.now,
  hasPluginGrant = () => true,
}) {
  const registeredOrigin = new URL(AVITO_CALLBACK_URL).origin;
  const enabled = Boolean(provider.configured && (encryptionKey || store) && publicOrigin === registeredOrigin && crmOrigin);
  const records = enabled ? store ?? createAvitoStore(db, { encryptionKey, clock, stateTtlMs: proofTtlSeconds * 1000 }) : null;
  const messenger = records ? createAvitoMessenger({ provider, records, clock }) : null;
  const liveSession = enabled && db.prepare(`SELECT 1 FROM platform_sessions
    WHERE token_hash = ? AND user_id = ? AND realm = 'tenant' AND expires_at > ?`);

  function companyBranch({ tenantId, branchId }) {
    const company = identity.organizationById(tenantId);
    const branch = company?.status === 'active' && workspaces.branches(tenantId)
      .find((item) => item.id === branchId && item.status === 'active');
    return branch && slugPattern.test(company.slug) ? { company, branch } : null;
  }

  function authorizedBranch(binding) {
    const target = companyBranch(binding);
    if (!target || !billing.access(binding.tenantId).canRead ||
        !/^[a-f\d]{64}$/.test(binding.sessionHash) || !liveSession.get(binding.sessionHash, binding.userId, clock())) return null;
    const member = identity.members(binding.tenantId).find(({ id, status }) => id === binding.userId && status === 'active');
    return member && roleCanConnect(member.role) && (member.role === 'owner' || member.branchIds.includes(binding.branchId)) ? target : null;
  }

  function mayConnect(binding) {
    return authorizedBranch(binding) && billing.access(binding.tenantId).canWrite && hasPluginGrant(binding);
  }

  function branchReturn(response, binding, outcome) {
    const target = authorizedBranch(binding);
    const location = new URL(target ? `/t/${target.company.slug}/b/${encodeURIComponent(target.branch.id)}` : '/login', crmOrigin);
    location.searchParams.set('avito', outcome);
    if (target) location.hash = `/${target.branch.enterprise === 'wash' ? 'wash' : 'service'}/settings-messengers`;
    response.writeHead(303, { Location: location.href });
    return response.end();
  }

  async function bindBrowser(request, response) {
    const origin = request.headers.origin;
    if (request.headers.host?.toLowerCase() !== new URL(registeredOrigin).host || ![crmOrigin, registeredOrigin].includes(origin) ||
        ![undefined, 'same-site', 'same-origin'].includes(request.headers['sec-fetch-site'])) missing();
    response.setHeader('Vary', 'Origin');
    response.setHeader('Access-Control-Allow-Origin', origin);
    response.setHeader('Access-Control-Allow-Credentials', 'true');
    if (request.method === 'OPTIONS') {
      if (request.headers['access-control-request-method'] !== 'POST') missing();
      response.writeHead(204, { 'Access-Control-Allow-Methods': 'POST', 'Access-Control-Allow-Headers': 'Content-Type' });
      return response.end();
    }
    requireMethod(request, response, 'POST');
    rateLimit('avito_oauth_return', request);
    const { state, proof } = await requestBody(request, 1024) ?? {};
    if (typeof state !== 'string' || typeof proof !== 'string' || !statePattern.test(state) || !noncePattern.test(proof) ||
        !records.hasState(state, hash(proof))) invalidFlow();
    setProofCookie(response, state, proof, proofTtlSeconds);
    response.writeHead(204);
    return response.end();
  }

  async function callback(request, response, url) {
    requireMethod(request, response, 'GET');
    rateLimit('avito_oauth_return', request);
    const states = url.searchParams.getAll('state');
    const state = states[0];
    if (states.length !== 1 || !statePattern.test(state)) invalidFlow();
    if (!enabled) unavailable();
    const proof = proofCookie(request, state);
    const binding = noncePattern.test(proof) && records.consumeState(state, hash(proof));
    if (!binding) invalidFlow();
    setProofCookie(response, state, '', 0);
    if (!mayConnect(binding)) return branchReturn(response, binding, 'failed');
    const errors = url.searchParams.getAll('error');
    const codes = url.searchParams.getAll('code');
    if (errors.length === 1 && errors[0] === 'access_denied' && !codes.length) {
      return branchReturn(response, binding, 'denied');
    }
    if (errors.length || codes.length !== 1 || !/^[\x21-\x7e]{1,2048}$/.test(codes[0])) {
      return branchReturn(response, binding, 'failed');
    }

    let pending;
    let tokens;
    let webhookUrl;
    let registrationAttempted = false;
    let active = false;
    try {
      tokens = await provider.exchangeCode(codes[0]);
      const { accountId, displayName } = await provider.getProfile(tokens.accessToken);
      if (!mayConnect(binding)) return branchReturn(response, binding, 'failed');
      pending = records.beginConnection({ ...binding, profileId: accountId, displayName, tokens });
      if (!pending) return branchReturn(response, binding, 'conflict');
      webhookUrl = new URL(webhookPrefix + pending.id + '/' + pending.webhookSecret, publicOrigin).href;
      registrationAttempted = true;
      await provider.registerWebhook(tokens.accessToken, webhookUrl);
      if (!mayConnect(binding)) return branchReturn(response, binding, 'failed');
      active = Boolean(records.activateConnection(pending.attemptId));
      return branchReturn(response, binding, active ? 'connected' : 'failed');
    } catch (error) {
      if (error?.code === 'AVITO_RECONNECT_PROFILE_MISMATCH') return branchReturn(response, binding, 'different-account');
      return branchReturn(response, binding, error instanceof RequestError && error.status === 409 ? 'conflict' : 'failed');
    } finally {
      if (pending && !active) {
        try {
          records.cancelConnection(pending.attemptId);
          if (registrationAttempted && !records.webhookConnection(pending.id, pending.webhookSecret)) {
            await provider.unsubscribeWebhook(tokens.accessToken, webhookUrl);
          }
        } catch {
          // A webhook without an active local connection cannot write to the inbox.
        }
      }
    }
  }

  async function webhook(request, response, pathname) {
    requireMethod(request, response, 'POST');
    const match = webhookPattern.exec(pathname.slice(webhookPrefix.length));
    if (!match) missing();
    const [, id, secret] = match;
    const pendingOrActive = records.webhookConnection(id, secret, { includePending: true });
    if (!pendingOrActive || !companyBranch(pendingOrActive)) missing();
    rateLimit('avito_webhook', request, { connection: id });
    const event = await requestBody(request, 64 * 1024);
    if (!event || Array.isArray(event) || typeof event !== 'object') throw new RequestError(400, 'Проверьте событие Avito.');
    if (!Object.keys(event).length) return sendJson(response, 200, { ok: true });
    const connection = records.webhookConnection(id, secret);
    if (!connection) throw new RequestError(503, 'Подключение Avito ещё активируется.');
    if (!companyBranch(connection)) missing();
    if (records.recordEvent(connection, parseMessage(event, connection.profileId))) messenger.invalidate(connection);
    return sendJson(response, 200, { ok: true });
  }

  function status(binding) {
    const connections = records?.connections(binding).map(({ id, profileId, connectedAt, displayName }) => ({
      id, profileId, connectedAt, ...(displayName && { displayName }),
    })) ?? [];
    return { enabled, connection: connections.length ? { profileId: connections[0].profileId } : null, connections };
  }

  return {
    messenger,
    handlesBrowserPath: (pathname) => pathname === browserPath,
    handlesPublicPath: (pathname) => pathname === callbackPath || pathname.startsWith(webhookPrefix),
    async publicRequest(request, response, url, requestOrigin) {
      safeResponse(response);
      if (url.pathname !== browserPath && requestOrigin !== registeredOrigin) missing();
      if (url.pathname === callbackPath) return callback(request, response, url);
      if (!enabled) unavailable();
      if (url.pathname === browserPath) return bindBrowser(request, response);
      return webhook(request, response, url.pathname);
    },
    status,
    events(binding) {
      return { events: records?.listEvents(binding, 50) ?? [] };
    },
    start(binding, request, connectionId) {
      if (!enabled) unavailable();
      if (!mayConnect(binding)) throw new RequestError(403, 'Подключение Avito недоступно для этого филиала.');
      rateLimit('avito_oauth_start', request, { user: binding.userId, company: binding.tenantId });
      if (connectionId !== undefined && (typeof connectionId !== 'string' || !connectionIdPattern.test(connectionId) ||
          !records.connection(binding, connectionId))) missing();
      const proof = nonce();
      const state = records.issueState({ ...binding, browserHash: hash(proof), connectionId });
      return {
        authorizationUrl: provider.authorizationUrl(state),
        browserBinding: { url: new URL(browserPath, publicOrigin).href, state, proof },
      };
    },
    async disconnect(binding, connectionId) {
      if (!enabled) unavailable();
      if (!mayConnect(binding)) throw new RequestError(403, 'Отключение Avito недоступно для этого филиала.');
      const disconnected = records.disconnect(binding, connectionId);
      if (!disconnected) missing();
      messenger.invalidate(binding);
      const { tokens, webhookSecret } = disconnected;
      if (webhookSecret && tokens?.accessToken) {
        const url = new URL(webhookPrefix + connectionId + '/' + webhookSecret, publicOrigin).href;
        try { await provider.unsubscribeWebhook(tokens.accessToken, url); } catch { /* Local access is revoked. */ }
      }
      return status(binding);
    },
  };
}
