export const demoProviderLabels = {
  kkt: 'Онлайн-касса',
  sbp: 'СБП',
  card: 'Терминал',
}

export const demoPaymentLabels = {
  cash: 'Наличные',
  sbp: 'СБП',
  card: 'Карта через терминал',
}

export const demoCalculationLabels = {
  payment: 'Оплата',
  refund: 'Возврат',
  prepayment: 'Предоплата',
  settlement: 'Итоговый чек',
}

export const demoConnectionLabels = {
  disabled: 'Отключено',
  unchecked: 'Требуется проверка',
  ready: 'Связь проверена',
  error: 'Ошибка связи',
}

export const demoOperationLabels = {
  pending: 'Ожидает подтверждения',
  confirmed: 'Зафиксировано',
  failed: 'Отклонено',
}

export const demoBankLabels = {
  not_applicable: 'Наличные',
  waiting: 'Ожидает подтверждения',
  unknown: 'Исход уточняется',
  confirmed: 'Подтверждено',
  declined: 'Отклонено',
}

export const demoReceiptLabels = {
  pending: 'Ожидает выпуска',
  issued: 'Чек сформирован',
}

export function checkoutMethodEnabled(method, demoPayment, sbpEnabled = true, cardEnabled = false) {
  if (method === 'card') return cardEnabled
  if (method === 'sbp' && !sbpEnabled) return false
  return !demoPayment || (method !== 'transfer' && (demoPayment.capabilities?.methods?.[method] ?? true))
}
