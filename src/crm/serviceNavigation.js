export const MARKETING_PAGE = 'marketing'
export const MARKETING_DASHBOARD_PAGE = 'marketing-dashboard'
export const inspectionDeviceSetting = ['settings-inspection-device', 'Вспомогательный аккаунт', 'phone']

export const serviceMarketingPages = [
  [MARKETING_DASHBOARD_PAGE, 'Дашборд', 'dashboard'],
  ['marketing-telephony', 'Телефония', 'phone'],
  ['marketing-requests', 'Заявки с сайта', 'file'],
]

export const serviceIntegrationSettings = [
  ['settings-telephony', 'Телефония', 'phone'],
  ['settings-website-leads', 'Заявки с сайта', 'globe'],
  ['settings-messengers', 'Мессенджеры', 'mail'],
]

export const serviceSections = [
  { id: 'shift', label: 'Главная', icon: 'dashboard' },
  { id: 'booking', label: 'Записи', icon: 'calendar' },
  { id: 'orders', label: 'Заказы', icon: 'briefcase' },
  { id: 'inventory', label: 'Склад', icon: 'layers', children: [
    ['inventory', 'Остатки', 'layers'],
    ['inventory-movements', 'Движения', 'arrowRight'],
    ['inventory-procurements', 'Закупки', 'file'],
  ] },
  { id: 'clients', label: 'Клиенты', icon: 'users', children: [
    ['clients', 'Клиенты и автомобили', 'users'],
    ['organizations', 'Организации', 'building'],
  ] },
  { id: MARKETING_PAGE, label: 'Маркетинг', icon: 'megaphone', children: serviceMarketingPages },
  { id: 'messenger', label: 'Messenger', icon: 'mail' },
  { id: 'employees', label: 'Сотрудники', icon: 'users', children: [
    ['settings-employees', 'Карточки сотрудников', 'users'],
    inspectionDeviceSetting,
    ['employee-shifts', 'Смены', 'calendar'],
    ['settings-employee-motivations', 'Мотивации', 'chart'],
    ['settings-employee-brigades', 'Бригады', 'users'],
    ['settings-employee-departments', 'Подразделения', 'building'],
    ['employee-work-history', 'История работ', 'clock'],
    ['settings-employee-payouts', 'Начисления и выплаты', 'chart'],
  ] },
  { id: 'finance', label: 'Финансы', icon: 'chart' },
  { id: 'settings', label: 'Настройки', icon: 'filter', children: [
    ['settings', 'Все настройки', 'filter'],
    ['settings-organization', 'Реквизиты и рабочие часы', 'building'],
    ['catalog', 'Каталог', 'folder'],
    ['settings-bays', 'Посты', 'serviceBay'],
    ['settings-warehouses', 'Склады', 'warehouse'],
    ...serviceIntegrationSettings,
    ['settings-billing', 'Оплата сервиса', 'chart'],
    ['billing-admin', 'Управление оплатой сервиса', 'lock'],
    ['settings-plugins', 'Плагины', 'plug'],
  ] },
]

export function visibleCrmSections(sections, canDisplay, pluginSettings = []) {
  const pluginPages = new Set(pluginSettings.map(({ page }) => page))
  return sections.flatMap((section) => {
    if (!section.children) return canDisplay(section.id) ? [section] : []
    const items = section.id === 'settings' ? section.children.flatMap((item) => {
      const [target] = item
      if (target === 'settings-plugins') return [...pluginSettings.map(({ page, title, icon }) => [page, title, icon]), item]
      return pluginPages.has(target) ? [] : [item]
    }) : section.children
    const children = items.filter(([target]) => canDisplay(target))
    if (section.id === MARKETING_PAGE && children.length === 1) return [{ ...section, target: children[0][0], children: undefined }]
    return children.length ? [{ ...section, children }] : []
  })
}

export function marketingSectionUnread({ id, target, children }, unread) {
  if (id !== MARKETING_PAGE || !unread) return 0
  if (!children) return unread[target] ?? 0
  return children.reduce((total, [child]) => total + (unread[child] ?? 0), 0)
}

export function navigationUnreadLabel(label, unread, noun = 'уведомлений') {
  return unread > 0 ? `${label}, непрочитанных ${noun} ${unread}` : undefined
}

const searchKeywords = {
  shift: 'Смена рабочий стол',
  booking: 'Запись расписание календарь график приём визит',
  orders: 'Заказ-наряды заказ наряд документы фото история оплаты',
  finance: 'Отчёт прибыль маржа платежи расходы',
  [MARKETING_DASHBOARD_PAGE]: 'Дашборд обращения в работе статусы источники',
  'marketing-telephony': 'Звонки журнал пропущенные вызовы',
  'marketing-requests': 'Обращения входящие заявки форма',
  organizations: 'Контрагенты поставщики компании ИНН',
  'settings-organization': 'Предприятие организация время работы часы работы',
  'settings-inspection-device': 'Телефон сотрудника выездной осмотр автомобиля передача на устройство',
  catalog: 'Прайс услуги работы материалы запчасти',
  'settings-bays': 'Подъёмники боксы рабочие места',
  'settings-telephony': 'Подключение телефонии МТС Exolve API ключ',
  'settings-website-leads': 'Подключение сайта формы заявки',
  'settings-messengers': 'Подключение мессенджеров чатов MAX',
  messenger: 'Чаты переписка сообщения MAX',
  'settings-employee-motivations': 'Оклад зарплата процент оплата мастера',
  'settings-employee-brigades': 'Команды мастеров',
  'settings-employee-departments': 'Отделы группы персонала',
  'settings-employee-payouts': 'Выплата зарплата аванс сдельная начисление',
  body: '3D модель машины кузов детали',
}

export function serviceSearchPages(canOpenPage) {
  return [
    ...serviceSections.flatMap(({ id, label, icon, children }) => children
      ? children.map(([page, title, glyph]) => ({ id: page, label: title, icon: glyph, category: label }))
      : [{ id, label, icon }]),
    { id: 'body', label: 'Кузовные работы', icon: 'layers' },
  ].filter(({ id }) => canOpenPage(id)).map(({ id, category, ...page }) => ({
    ...page, id, description: category, keywords: [category, searchKeywords[id]].filter(Boolean).join(' '),
  }))
}
