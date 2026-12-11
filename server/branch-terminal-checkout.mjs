import { serviceUsesInvoicePayment } from '../shared/service-payments.mjs';
import { createBranchTerminalConnection, terminalSellerInn } from './branch-terminal-connection.mjs';
import { createBranchTerminalPayments } from './branch-terminal-payments.mjs';
import { requestBody, sendJson } from './http.mjs';
import { RequestError, requireText, storedOrderStatus } from './orders.mjs';
import { finalReceiptItems } from './receipt-order-items.mjs';
import { orderActor } from './service-order-actions.mjs';

const settingsRoute = '/api/terminal-checkout/settings';
const orderRoute = /^\/api\/orders\/([\w-]{1,100})\/terminal-checkout$/;
const hasOnly = (input, fields) => Object.keys(input).every((key) => fields.includes(key));

function fiscalSnapshot(order, inn, amountKopecks) {
  const totalKopecks = Math.round(order.total * 100);
  if (!['ready', 'delivered'].includes(storedOrderStatus(order)) || serviceUsesInvoicePayment(order) ||
      order.paid !== 0 || order.payments?.length || order.refunds?.length || order.voidedPayments?.length ||
      order.items?.some(({ approval }) => approval === 'pending')) {
    throw new RequestError(409, 'Через терминал можно провести полный расчёт по готовому заказу без предыдущих оплат.', 'TERMINAL_UNSUPPORTED_ORDER');
  }
  if (amountKopecks !== totalKopecks) {
    throw new RequestError(409, 'Сумма заказа изменилась. Обновите заказ перед оплатой.', 'TERMINAL_AMOUNT_CHANGED');
  }
  const products = new Set(order.items.filter(({ kind, stockProductId }) =>
    ['product', 'part', 'consumable'].includes(kind) || stockProductId).map(({ id }) => id));
  const items = finalReceiptItems(order).map(({ id, name, quantity, unitPriceKopecks, amountKopecks, discountKopecks }) =>
    ({ id, name, kind: products.has(id) ? 'product' : 'service', quantity, unitPriceKopecks, amountKopecks, discountKopecks }));
  if (!items.length || items.reduce((sum, item) => sum + item.amountKopecks, 0) !== totalKopecks) {
    throw new RequestError(409, 'Проверьте позиции и скидку в заказе перед оплатой.', 'TERMINAL_RECEIPT_ITEMS_INVALID');
  }
  return { kind: 'sell', totalKopecks, seller: { inn }, items };
}

export function createBranchTerminalCheckout(db, { transact, order: getOrder, issuerInn, recordPayment, afterPayment, guardBeforeStart }) {
  const connection = createBranchTerminalConnection(db);
  const payments = createBranchTerminalPayments(db);

  function settings() {
    const { configured, connected, ready, lastSeenAt } = connection.state();
    return { configured, connected, ready, lastSeenAt, pending: payments.pending() };
  }

  function requireEnabled(scope) {
    if (!scope.requireAvailable('fiscal_receipts').enabled) {
      throw new RequestError(403, 'Для оплаты через терминал включите «Касса и чеки».', 'TERMINAL_PLUGINS_DISABLED');
    }
  }

  async function handle(request, response, pathname, auth) {
    const orderId = orderRoute.exec(pathname)?.[1];
    const isSettings = pathname === settingsRoute;
    if (!orderId && !isSettings) return false;
    if (!auth.tenant || !auth.branchPlugins || !getOrder) throw new RequestError(404, 'Раздел недоступен.');
    const { method } = request;
    if (!['GET', isSettings ? 'PATCH' : 'POST'].includes(method)) throw new RequestError(405, 'Действие недоступно.');
    const scope = auth.branchPlugins;
    const authorize = isSettings ? () => scope.authorizeConfiguration() : () => {
      const session = auth.requireServiceSession(request);
      if (auth.canViewFinancials !== true) throw new RequestError(403, 'У вашей учётной записи нет доступа к оплате.');
      return session;
    };
    authorize();
    if (method === 'GET') {
      if (isSettings) {
        requireEnabled(scope);
        sendJson(response, 200, settings());
      } else {
        getOrder(orderId);
        sendJson(response, 200, payments.list(orderId));
      }
      return true;
    }
    const input = await requestBody(request, 2048);
    const session = authorize();
    if (isSettings) {
      if (!hasOnly(input, ['action']) || !['pair', 'disconnect'].includes(input.action)) {
        throw new RequestError(400, 'Выберите действие с рабочим местом.');
      }
      const result = transact(() => {
        requireEnabled(scope);
        if (payments.pending()) throw new RequestError(409, 'Сначала завершите оплату и печать чека.', 'TERMINAL_OPERATION_PENDING');
        if (input.action === 'disconnect') {
          connection.disconnect();
          return settings();
        }
        const token = connection.pair();
        return { ...settings(), token, connectorUrl: auth.terminalDeviceUrl };
      });
      sendJson(response, 200, result);
      return true;
    }
    if (!hasOnly(input, ['requestId', 'expectedUpdatedAt', 'amountKopecks']) ||
        !Number.isSafeInteger(input.amountKopecks) || input.amountKopecks <= 0 || input.amountKopecks > 10_000_000_000) {
      throw new RequestError(400, 'Проверьте сумму оплаты.');
    }
    const requestId = requireText(input.requestId, 'номер операции', 100);
    const expectedUpdatedAt = requireText(input.expectedUpdatedAt, 'версию заказа', 100);
    const now = new Date().toISOString();
    const result = transact(() => {
      const attempt = { orderId, requestId, expectedUpdatedAt, amountKopecks: input.amountKopecks, now };
      const previous = payments.resume(orderId, requestId, expectedUpdatedAt, input.amountKopecks);
      if (previous) return { operation: previous };
      requireEnabled(scope);
      guardBeforeStart?.(orderId);
      const state = connection.state();
      if (!state.ready) throw new RequestError(409, 'Терминал и касса пока недоступны.', 'TERMINAL_NOT_READY');
      const order = getOrder(orderId);
      if (order.updatedAt !== expectedUpdatedAt) {
        throw new RequestError(409, 'Заказ изменился. Обновите его перед оплатой.', 'ORDER_VERSION_CHANGED');
      }
      const inn = issuerInn(order);
      if (!terminalSellerInn.test(inn ?? '') || inn !== state.sellerInn) {
        throw new RequestError(409, 'ИНН продавца в заказе должен совпадать с ИНН кассы.', 'TERMINAL_SELLER_MISMATCH');
      }
      const receiptSnapshot = fiscalSnapshot(order, inn, input.amountKopecks);
      return { operation: payments.start({ ...attempt, actor: orderActor(session), receiptSnapshot }) };
    });
    sendJson(response, 202, result);
    return true;
  }

  function sync(token, deviceId, input) {
    const now = new Date().toISOString();
    const result = transact(() => {
      const paired = connection.authenticate(token, deviceId, input.action === 'sync');
      if (input.action === 'sync' && hasOnly(input, ['action', 'ready', 'sellerInn'])) {
        connection.heartbeat(paired, input.ready, input.sellerInn);
        return { command: input.ready ? payments.nextCommand({ sellerInn: input.sellerInn, now }) : null };
      }
      if (input.action === 'report' && hasOnly(input, ['action', 'commandId', 'result'])) {
        return { operation: payments.report(input.commandId, input.result, { recordPayment, now }) };
      }
      throw new RequestError(400, 'Проверьте данные рабочего места.');
    });
    if (result.operation?.bankStatus === 'approved') afterPayment();
    return result;
  }

  function guard(orderId, paymentId, { preserveReceipt = false } = {}) {
    if (payments.pendingOrder(orderId)) {
      throw new RequestError(409, 'По заказу есть незавершённая оплата через терминал. Сначала проверьте её статус.', 'TERMINAL_OPERATION_PENDING');
    }
    if ((paymentId && payments.ownsPayment(orderId, paymentId)) || (preserveReceipt && payments.hasPayment(orderId))) {
      throw new RequestError(409, 'Для изменения оплаты с кассовым чеком нужен возврат или коррекция через кассу.', 'TERMINAL_PAYMENT_MANAGED');
    }
  }

  function providerState() {
    const { configured, ready } = connection.state();
    return configured ? { configured, ready } : undefined;
  }

  return { handle, sync, guard, hasPayment: payments.hasPayment, providerState };
}
