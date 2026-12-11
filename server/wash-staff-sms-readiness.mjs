import { RequestError } from './orders.mjs';
import { Sms4bError } from './sms4b-provider.mjs';

const approvedTtlMs = 60_000;
const unavailableTtlMs = 30_000;
const requiredBalanceKopecks = 7_000;
const finalCampaigns = new Set(['submitted', 'completed_with_errors', 'expired', 'cancelled']);

export function createWashStaffSms({ provider, branchIds, clock = Date.now }) {
  const allowedBranches = new Set(branchIds);
  let approved = false;
  let checkedUntil = 0;
  let pending;
  let pendingReadinessBalance;
  let sending = false;

  function enabled(branchId) {
    return provider?.configured === true && allowedBranches.has(branchId);
  }

  async function senderReady(branchId) {
    if (!enabled(branchId)) return false;
    if (clock() < checkedUntil) return approved;
    pending ??= Promise.resolve()
      .then(() => provider.checkConnection())
      .then(result => result?.registered === true, () => false)
      .then(result => {
        approved = result;
        checkedUntil = clock() + (approved ? approvedTtlMs : unavailableTtlMs);
        return approved;
      })
      .finally(() => { pending = undefined; });
    return pending;
  }

  async function requireBalance() {
    let balance;
    try { balance = await provider.getBalanceKopecks(); } catch { balance = null; }
    if (!Number.isSafeInteger(balance)) {
      throw new RequestError(503, 'Не удалось проверить баланс SMS4B. SMS не отправлено.', 'WASH_STAFF_SMS_BALANCE_UNAVAILABLE');
    }
    if (balance < requiredBalanceKopecks) {
      throw new RequestError(503, 'Недостаточно средств для отправки SMS. Пополните баланс SMS4B.', 'WASH_STAFF_SMS_BALANCE_LOW');
    }
  }

  async function ready(branchId) {
    if (!await senderReady(branchId)) return false;
    pendingReadinessBalance ??= requireBalance()
      .then(() => true, () => false)
      .finally(() => { pendingReadinessBalance = undefined; });
    return pendingReadinessBalance;
  }

  async function sendSms({ branchId, phone, text, beforeSend }) {
    if (!await senderReady(branchId)) {
      throw new RequestError(503, 'Отправка SMS для этого филиала пока недоступна.', 'WASH_STAFF_SMS_UNAVAILABLE');
    }
    if (sending) throw new RequestError(429, 'Другая SMS уже отправляется. Попробуйте чуть позже.', 'WASH_STAFF_SMS_BUSY');
    sending = true;
    try {
      await requireBalance();
      beforeSend?.();
      return await provider.sendSms({ phone, text });
    } catch (error) {
      if (error instanceof RequestError) throw error;
      if (error instanceof Sms4bError) throw new RequestError(error.status, error.message, error.code);
      throw new RequestError(502, 'SMS4B не подтвердил приём SMS. Проверьте отправку перед повтором.', 'SMS4B_SEND_UNCERTAIN');
    } finally {
      sending = false;
    }
  }

  async function deliveryStatus(branchId, campaignId) {
    if (!enabled(branchId)) return 'unavailable';
    const report = await provider.getStatus(campaignId).catch(() => null);
    if (!report || !finalCampaigns.has(report.status) || report.inProcess !== 0) return null;
    if (report.totalMessages === 1 && report.sent === 0 && report.unsent === 1) return 'undelivered';
    // The REST report can confirm that a message was not sent, but does not confirm handset delivery.
    return 'unavailable';
  }

  return { enabled, ready, sendSms, deliveryStatus };
}
