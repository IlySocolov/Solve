export function selectArticles(source, language, ids) {
  const articles = new Map(source[language].map((article) => [article.id, article]))
  return ids.map((id) => articles.get(id))
}

export function updateSections(article, updates) {
  return {
    ...article,
    sections: article.sections.map((section) => ({ ...section, ...updates[section.id] })),
  }
}

export function screenshot(name, width, height, caption, shape) {
  return { src: './media/' + name, width, height, alt: caption, caption, ...(shape && { shape }) }
}

export function employeeInstallation(workspace, language) {
  const service = workspace === 'service'
  const forService = '«Сотрудники» → «Карточки сотрудников» → «Приложение сотрудника»'
  const forWash = '«Настройки» → «Сотрудники» → «Приложение сотрудника»'
  const path = service ? forService : forWash
  const employeeAppUrl = 'https://staff.solveerp.ru/'
  const common = { id: workspace + '-install-team', group: 'detail-install', title: 'Solve Team' }
  if (language === 'ru') return {
    ...common,
    summary: 'Ссылка, QR-код и вход в приложение сотрудника.',
    sections: [
      {
        id: 'open-app', title: 'Открыть на телефоне',
        links: [{ href: employeeAppUrl, title: 'Открыть Solve Team' }],
        images: [screenshot('solve-team-qr.png', 264, 264, 'QR-код общего входа в Solve Team.')],
      },
      {
        id: 'branch-code', title: 'Где взять код филиала',
        paragraphs: [
          `Управляющий найдёт код и ссылку филиала через ${path}. В этом же окне показан QR-код для выбранного филиала.`,
          'Если вы открыли общий вход, введите «Код филиала» и нажмите «Продолжить». Ссылка и QR-код филиала сразу открывают форму входа.',
        ],
        images: [screenshot('team-login-branch-code.webp', 412, 342, 'Ввод кода филиала при общем входе.', 'phone')],
      },
      {
        id: 'employee-sign-in', title: 'Вход сотрудника',
        paragraphs: ['Введите телефон из карточки сотрудника и пароль, который выдал управляющий. Нажмите «Войти». Чтобы открыть другой филиал, выберите «Сменить филиал» на экране входа, если кнопка доступна.'],
        images: [screenshot('team-login-phone.webp', 412, 452, 'Форма входа по номеру телефона и паролю.', 'phone')],
      },
    ],
    related: [workspace + '-staff-app'],
  }
  return {
    ...common,
    summary: 'The link, QR code, and sign-in instructions for the employee app.',
    sections: [
      {
        id: 'open-app', title: 'Open on a phone',
        links: [{ href: employeeAppUrl, title: 'Open Solve Team' }],
        images: [screenshot('solve-team-qr.png', 264, 264, 'QR code for the general Solve Team sign-in page.')],
      },
      {
        id: 'branch-code', title: 'Where to find the branch code',
        paragraphs: [
          `The manager can find the branch code and link under ${path}. The same dialog shows the QR code for the selected branch.`,
          'From the general sign-in page, enter the branch code («Код филиала») and select Continue («Продолжить»). A branch-specific link or QR code opens the sign-in form directly.',
        ],
        images: [screenshot('team-login-branch-code.webp', 412, 342, 'Enter the branch code on the general sign-in page.', 'phone')],
      },
      {
        id: 'employee-sign-in', title: 'Employee sign-in',
        paragraphs: ['Enter the phone number on your employee record and the password provided by your manager. Select Sign in («Войти»). To open another branch, select Change branch («Сменить филиал») on the sign-in screen if it is available.'],
        images: [screenshot('team-login-phone.webp', 412, 452, 'Sign in using a phone number and password.', 'phone')],
      },
    ],
    related: [workspace + '-staff-app'],
  }
}

export function guideContent(workspace, localizedTopics, localArticles, sharedArticles, legacyLinks = {}) {
  const topics = {}
  const articles = {}
  for (const language of ['ru', 'en']) {
    topics[language] = localizedTopics[language].map(([id, title, summary]) => ({ id: 'detail-' + id, title, summary }))
    const entries = [...localArticles[language], ...sharedArticles(language)]
    const canonicalIds = new Map(entries.map(({ id }) => [id, id.replace(/^detailing-/, workspace + '-')]))
    for (const [source, target] of Object.entries(legacyLinks)) canonicalIds.set(source, target)
    const present = new Set(entries.map(({ id }) => canonicalIds.get(id)))
    const resolve = (ids) => ids?.map((id) => canonicalIds.get(id) ?? id).filter((id) => present.has(id))
    articles[language] = entries.map((article) => ({
      ...article,
      id: canonicalIds.get(article.id),
      related: resolve(article.related),
      chapters: resolve(article.chapters),
    }))
  }
  return { topics, articles, aliases: legacyLinks }
}
