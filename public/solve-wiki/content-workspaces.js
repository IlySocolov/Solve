export const workspaces = {
  detailing: {
    name: { ru: 'Детейлинг', en: 'Detailing' },
    intro: {
      ru: 'Как записывать клиентов, вести заказы и управлять детейлинг-студией в Solve.',
      en: 'How to use Solve to book visits, track work orders, and run a detailing studio.',
    },
    description: { ru: 'Руководство Solve для детейлинг-студий.', en: 'The Solve guide for detailing studios.' },
    quickLinks: ['detailing-main-intake', 'detailing-booking-create', 'detailing-orders-intake', 'detailing-stock-balances'],
    load: async () => {
      const { detailingArticles, detailingTopics } = await import('./content-detailing.js')
      return { articles: detailingArticles, topics: detailingTopics }
    },
  },
  service: {
    name: { ru: 'Автосервис', en: 'Auto service' },
    intro: {
      ru: 'Как вести автосервис в Solve от записи и диагностики до согласования работ, подбора запчастей и выдачи автомобиля.',
      en: 'How to run an auto service in Solve, from booking and diagnosis to approval, parts, and pickup.',
    },
    description: { ru: 'Руководство Solve для автосервисов.', en: 'The Solve guide for auto service shops.' },
    quickLinks: ['service-workday', 'service-bookings', 'service-work-orders', 'service-stock-and-parts'],
    load: async () => {
      const { serviceWorkspace } = await import('./content-guide-service.js')
      return serviceWorkspace
    },
  },
  wash: {
    name: { ru: 'Автомойка', en: 'Car wash' },
    intro: {
      ru: 'Как вести смену автомойки в Solve, записывать клиентов, распределять машины по боксам и принимать оплату.',
      en: 'How to run a car wash shift in Solve, book customers, assign vehicles to bays, and take payments.',
    },
    description: { ru: 'Руководство Solve для автомоек.', en: 'The Solve guide for car washes.' },
    quickLinks: ['wash-quick-start', 'wash-booking', 'wash-queue', 'wash-payments'],
    load: async () => {
      const { washWorkspace } = await import('./content-guide-wash.js')
      return washWorkspace
    },
  },
}

export function guideAddress(workspace, language, hash = '') {
  const query = new URLSearchParams()
  if (workspace !== 'detailing') query.set('guide', workspace)
  if (language === 'en') query.set('lang', language)
  return `./detailing.html${query.size ? '?' + query.toString() : ''}${hash}`
}
