import { serviceCoreArticles } from './content-service-guide.js'
import { operationArticles } from './content-operations.js'
import { recordArticles } from './content-records.js'
import { staffArticles } from './content-staff.js'
import { settingsArticles } from './content-settings.js'
import { workspaceIntegrations } from './content-guide-integrations.js'
import { employeeInstallation, guideContent, screenshot, selectArticles, updateSections } from './content-guide-shared.js'

const topics = {
  ru: [
    ['main', 'Главная', 'Смена, автомобили в работе, черновики, поиск и поддержка.'],
    ['booking', 'Записи', 'График по постам, запись клиента, перенос визита и готовность.'],
    ['orders', 'Заказы', 'Заказ-наряд, осмотр, диагностика, смета, согласование, документы и выдача.'],
    ['stock', 'Склад', 'Остатки, движения, резерв, выдача и закупка запчастей у поставщика.'],
    ['clients', 'Клиенты', 'Клиенты, автомобили, организации и счета.'],
    ['marketing', 'Маркетинг', 'Вызовы и заявки с сайта после подключения плагинов.'],
    ['messenger', 'Messenger', 'Переписки, уведомления и история чатов.'],
    ['staff', 'Сотрудники', 'Доступы, смены, исполнители, подразделения, мотивации и выплаты.'],
    ['finance', 'Финансы', 'Платежи, возвраты, расходы, маржа и выгрузка отчёта.'],
    ['settings', 'Настройки', 'Реквизиты, каталог, посты, склады, шаблоны и плагины.'],
    ['devices', 'Другие устройства', 'Наряды, фото и осмотр на телефоне и планшете.'],
    ['install', 'Установка приложений', 'Solve Team и код филиала для входа.'],
  ],
  en: [
    ['main', 'Dashboard', 'Shift, work in progress, drafts, search, and support.'],
    ['booking', 'Bookings', 'The bay schedule, appointments, rescheduling, and readiness times.'],
    ['orders', 'Work orders', 'Work orders, check-in, diagnosis, estimates, approvals, documents, and pickup.'],
    ['stock', 'Inventory', 'Stock balances, movements, reservations, issue, and purchasing.'],
    ['clients', 'Customers', 'Customers, vehicles, organizations, and invoices.'],
    ['marketing', 'Marketing', 'Calls and website leads after enabling the plugins.'],
    ['messenger', 'Messenger', 'Conversations, notifications, and chat history.'],
    ['staff', 'Staff', 'Access, shifts, assignments, departments, incentives, and payouts.'],
    ['finance', 'Finance', 'Payments, refunds, expenses, margins, and reports.'],
    ['settings', 'Settings', 'Company details, catalog, bays, warehouses, templates, and plugins.'],
    ['devices', 'Other devices', 'Work orders, photos, and inspections on phones and tablets.'],
    ['install', 'Install apps', 'Solve Team and the branch sign-in code.'],
  ],
}

const records = [
  'detailing-stock-balances', 'detailing-stock-movements',
  'detailing-clients-cars', 'detailing-clients-edit-cars', 'detailing-clients-organizations', 'detailing-clients-company-invoice',
]
const staff = [
  'detailing-staff-cards', 'detailing-staff-access', 'detailing-staff-inspection-account', 'detailing-staff-shifts',
  'detailing-staff-motivations', 'detailing-staff-brigades', 'detailing-staff-departments', 'detailing-staff-work-history',
  'detailing-staff-payouts',
]
const operations = [
  'detailing-main-navigation', 'detailing-finance-period', 'detailing-finance-payments', 'detailing-finance-expense',
]

const serviceText = {
  ru: {
    'detailing-stock-movements': {
      sections: {
        'write-off': { notes: ['Для материала конкретного наряда нажмите «Выдать в работу» в строке зарезервированной позиции. Так движение будет связано с заказом.'] },
      },
    },
    'detailing-staff-cards': {
      summary: 'Создайте карточку для назначений, укажите регулярные рабочие дни и прикрепите документы.',
      sections: {
        create: { notes: ['«Роль сотрудника» описывает должность в автосервисе. Права на вход в филиал по приглашению настраивает владелец в «Доступах команды».'] },
      },
    },
    'detailing-staff-departments': {
      summary: 'Разделите сотрудников по направлениям автосервиса и используйте подразделения для поиска карточек.',
      sections: {
        'create-department': {
          steps: ['Откройте «Сотрудники» → «Подразделения» и нажмите «Добавить». Укажите «Название», например «Приёмка» или «Диагностика», и сохраните.'],
        },
      },
    },
    'detailing-finance-expense': { title: 'Записать расход автосервиса' },
    'detailing-finance-payments': {
      sections: {
        void: {
          paragraphs: ['В «Оплаты» откройте «Действия с оплатой» → «Отменить платёж». Выберите запись, проверьте сумму в окне подтверждения и нажмите «Отменить платёж». Если деньги возвращают клиенту, оформите возврат соответствующим действием.'],
        },
      },
    },
    'detailing-staff-motivations': {
      summary: 'Настройте оклад и правила по работам, запчастям или всему наряду. Назначьте схему сотруднику и проверьте начисление.',
      sections: {
        'choose-basis': {
          paragraphs: [
            '«Оклад за месяц» формирует фиксированное начисление за закрытый месяц. Введите сумму в «Оклад, ₽».',
            '«Свои выполненные работы» берёт согласованные работы, назначенные сотруднику в строке. Если у работы нет отдельного исполнителя, действует мастер наряда. Уже рассчитанная сдельная работа повторно в эту базу не входит.',
            '«Выручка за запчасти и материалы» учитывает продажу, а «Прибыль с запчастей и материалов» вычитает их себестоимость. «Сумма заказ-наряда» берёт согласованные позиции. Эти три основания относятся к назначенному мастеру наряда.',
          ],
        },
        'choose-trigger-and-method': {
          paragraphs: [
            'Для оклада действует начисление «По окончании месяца». Для остальных правил выберите «Готов к выдаче», «Выдан / закрыт» или «Полностью оплачен». Последнее условие учитывает ранее проведённые возвраты.',
            'Выберите «Фиксированная сумма», «Процент до вычета скидки» или «Процент после вычета скидки». Сумма без скидки берётся из согласованных позиций. При расчёте после скидки сумма распределяется по согласованным строкам наряда.',
            'Например, при согласованной работе на 6 000 ₽ и скидке 600 ₽ правило 10% после скидки даёт 540 ₽, если вся скидка относится к этой работе. Сверьте результат в «Журнале начислений».',
          ],
        },
      },
    },
    'detailing-staff-work-history': {
      sections: {
        'reconcile-history': {
          title: 'Сверить исполнителя и начисление',
          paragraphs: [
            'В строке работ виден назначенный исполнитель. Когда у позиции исполнитель не задан, используйте ответственного в наряде. Чтобы сверить оплату труда, сопоставьте работы и «Журнал начислений» после наступления условия схемы.',
          ],
        },
      },
    },
    'detailing-staff-inspection-account': {
      sections: {
        configure: {
          notes: ['В автосервисе для сохранённого вспомогательного аккаунта может быть доступна кнопка «Показать пароль». Используйте её только для настройки рабочего устройства.'],
        },
        'receive-inspection': {
          steps: [
            'В наряде откройте «Осмотр» и нажмите «Передать на устройство». Вспомогательный аккаунт увидит переданный автомобиль и схему.',
            'Заполните осмотр и выберите «Передать осмотр». Проверьте полученные отметки и фото в том же заказ-наряде.',
          ],
          images: [screenshot('staff-auxiliary-waiting.webp', 412, 854, 'Рабочее устройство ждёт переданный осмотр.', 'phone')],
        },
      },
    },
    'detailing-settings-organization': {
      sections: {
        issuers: {
          steps: [
            'Если филиал оформляет документы от нескольких компаний, нажмите «Добавить компанию» и заполните реквизиты. Основная компания выбирается в качестве исполнителя для новых нарядов по умолчанию.',
            'В наряде выберите поле «Компания-исполнитель». После сохранения откройте «Документы», проверьте реквизиты в предпросмотре и сохраните нужную версию.',
          ],
        },
      },
    },
    'detailing-settings-catalog-entries': {
      sections: {
        'work-item': {
          steps: ['Выберите папку, нажмите «Позиция», заполните название и выберите вид «Работа».', 'Укажите цену, длительность и затраты за единицу, если они известны. Сохраните позицию.', 'В заказ-наряде откройте «Работы и материалы» и выберите сохранённую позицию из каталога работ.'],
        },
        'catalog-versus-stock': {
          paragraphs: ['В каталоге виды «Запчасть» и «Расходник» хранят название, цену продажи и закупку за единицу. Для фактического количества создайте складскую позицию и внесите приход. В автосервисе складские позиции открываются в наряде через «Со склада». Для отдельной закупки используйте «Под заказ».'],
        },
      },
    },
  },
  en: {
    'detailing-stock-movements': {
      sections: {
        'write-off': { notes: ['To issue material against a work order, select Issue to work («Выдать в работу») on the reserved line. The movement is then linked to the order.'] },
      },
    },
    'detailing-staff-cards': {
      summary: 'Create a record for assignments, set regular workdays, and attach documents.',
      sections: {
        create: { notes: ['The job role describes the employee’s work in the auto service. The owner manages branch invitations through Team access («Доступы команды»).'] },
      },
    },
    'detailing-staff-departments': {
      summary: 'Group employees by auto service function and filter records by department.',
      sections: {
        'create-department': {
          steps: ['Open Staff → Departments («Сотрудники» → «Подразделения») and select Add («Добавить»). Enter a name such as Reception or Diagnostics, then save.'],
        },
      },
    },
    'detailing-finance-expense': { title: 'Record an auto service expense' },
    'detailing-finance-payments': {
      sections: {
        void: {
          paragraphs: ['Under Payments, open Payment actions («Действия с оплатой») → Void payment («Отменить платёж»). Select the entry, review the amount in the confirmation window, and select Void payment. If you are returning money to the customer, record a refund using the corresponding action.'],
        },
      },
    },
    'detailing-staff-motivations': {
      summary: 'Set a salary and rules for labor, parts, or the whole work order. Assign the plan and verify the accrual.',
      sections: {
        'choose-basis': {
          paragraphs: [
            'Monthly salary («Оклад за месяц») accrues a fixed amount for a closed month. Enter it under Salary, RUB («Оклад, ₽»).',
            'Own completed work («Свои выполненные работы») uses approved labor lines assigned to the employee. A line without an assignee uses the lead technician. Labor with an existing piecework accrual is excluded from this basis.',
            'Parts and materials revenue uses the sales amount, and parts and materials profit subtracts cost. Work order total («Сумма заказ-наряда») uses approved items. All three are assigned to the lead technician.',
          ],
        },
        'choose-trigger-and-method': {
          paragraphs: [
            'Salary accrues at month-end. For other rules choose Ready for pickup («Готов к выдаче»), Handed over / closed («Выдан / закрыт»), or Fully paid («Полностью оплачен»). Fully paid accounts for returns.',
            'Choose Fixed amount («Фиксированная сумма»), Percentage before discount («Процент до вычета скидки»), or Percentage after discount («Процент после вычета скидки»). Discounts are allocated across approved lines.',
            'For example, if approved labor costs ₽6,000 and all of a ₽600 discount applies to that labor, 10% after discount accrues ₽540. Check the Accrual log («Журнал начислений»).',
          ],
        },
      },
    },
    'detailing-staff-work-history': {
      sections: {
        'reconcile-history': {
          title: 'Check the technician and accrual',
          paragraphs: [
            'The work line shows the assigned technician. An unassigned line falls back to the work order lead. To check compensation, compare the work history with the accrual log after the plan’s trigger occurs.',
          ],
        },
      },
    },
    'detailing-staff-inspection-account': {
      sections: {
        configure: {
          notes: ['The saved auxiliary account may offer Show password («Показать пароль») in the auto service. Use it when setting up the work device.'],
        },
        'receive-inspection': {
          steps: [
            'Open Inspection («Осмотр») in the work order and select Send to device («Передать на устройство»). The auxiliary account displays the vehicle and its diagram.',
            'Complete the inspection and select Send inspection («Передать осмотр»). Check the returned marks and photos in the same work order.',
          ],
          images: [screenshot('staff-auxiliary-waiting.webp', 412, 854, 'The work device is waiting for an inspection.', 'phone')],
        },
      },
    },
    'detailing-settings-organization': {
      sections: {
        issuers: {
          steps: [
            'If the branch issues documents from multiple companies, select Add company («Добавить компанию») and save its details. New work orders use the primary company by default.',
            'Select the issuer in the work order’s Company performing the work field («Компания-исполнитель»). Save, open Documents, verify the preview, and save the required version.',
          ],
        },
      },
    },
    'detailing-settings-catalog-entries': {
      sections: {
        'work-item': {
          steps: ['Choose a folder, select Add item («Позиция»), enter the name, and choose Labor («Работа»).', 'Enter the price, duration, and unit costs if available. Save the item.', 'In a work order, open Work and materials («Работы и материалы») and choose the saved labor item from the catalog.'],
        },
        'catalog-versus-stock': {
          paragraphs: ['Parts and consumables in the catalog store a name, selling price, and purchase cost. Create a stock item and a receipt to track physical quantities. In an auto service work order, choose From stock («Со склада») for stocked parts or Special order («Под заказ») for a supplier order.'],
        },
      },
    },
  },
}

const deviceArticles = {
  ru: {
    id: 'service-devices-phone-tablet', group: 'detail-devices', title: 'Автосервис на телефоне и планшете',
    summary: 'Откройте компактный наряд, осмотр или кабинет сотрудника на нужном устройстве.',
    sections: [
      {
        id: 'work-order', title: 'Рабочий наряд на небольшом экране',
        paragraphs: [
          'Откройте существующий визит в «Записях» или наряд из «Заказов». В верхней части формы доступны «Наряд», «Осмотр», «Фото», «Документы», «История» и «Оплаты» в зависимости от статуса наряда и прав.',
          'Для работы с фото откройте «Фото», выберите этап и снимите или загрузите фото. На планшете можно использовать ту же форму с клавиатурой и камерой.',
        ],
        images: [screenshot('service-guide-mobile-order.webp', 412, 900, 'Компактный заказ-наряд автосервиса на телефоне.', 'phone')],
      },
      {
        id: 'inspection', title: 'Вспомогательное устройство',
        paragraphs: ['Войдите на телефоне со вспомогательным аккаунтом. Когда приёмщик нажмёт «Передать на устройство» на вкладке «Осмотр», откроется схема выбранного автомобиля. Проверьте наряд, отметьте дефекты и выберите «Передать осмотр».'],
        images: [screenshot('service-guide-mobile-inspection.webp', 412, 900, 'Вкладка «Осмотр» и передача на вспомогательное устройство.', 'phone')],
      },
      {
        id: 'employee', title: 'Личный вход мастера',
        paragraphs: ['Откройте Solve Team по ссылке филиала. Введите свой номер телефона и пароль, откройте «Мои наряды» и выберите назначенную машину, чтобы посмотреть работы и фото.'],
        images: [screenshot('team-login-phone.webp', 412, 452, 'Форма входа мастера по телефону.', 'phone')],
      },
    ],
    related: ['service-staff-app', 'service-staff-login', 'service-staff-inspection-account', 'service-order-photos', 'service-install-team'],
  },
  en: {
    id: 'service-devices-phone-tablet', group: 'detail-devices', title: 'Auto service on a phone or tablet',
    summary: 'Use the work order, inspection, or staff workspace on the appropriate device.',
    sections: [
      {
        id: 'work-order', title: 'Work orders on a smaller screen',
        paragraphs: [
          'Open an appointment in Bookings or a work order in Orders. Depending on status and access, the form includes Work order, Inspection, Photos, Documents, History, and Payments.',
          'Under Photos («Фото»), choose the stage and take or upload a picture. On a tablet, the same form works with its camera and keyboard.',
        ],
        images: [screenshot('service-guide-mobile-order.webp', 412, 900, 'The compact auto service work order on a phone.', 'phone')],
      },
      {
        id: 'inspection', title: 'Auxiliary inspection device',
        paragraphs: ['Sign in on a phone with the auxiliary account. When the advisor selects Send to device («Передать на устройство») under Inspection, the vehicle diagram opens. Verify the work order, mark defects, and select Send inspection («Передать осмотр»).'],
        images: [screenshot('service-guide-mobile-inspection.webp', 412, 900, 'The Inspection tab and the command to send it to the auxiliary device.', 'phone')],
      },
      {
        id: 'employee', title: 'Personal technician sign-in',
        paragraphs: ['Open Solve Team from the branch link. Use your own phone number and password. Under My work orders («Мои наряды»), select an assigned vehicle to view work and photos.'],
        images: [screenshot('team-login-phone.webp', 412, 452, 'The technician sign-in form.', 'phone')],
      },
    ],
    related: ['service-staff-app', 'service-staff-login', 'service-staff-inspection-account', 'service-order-photos', 'service-install-team'],
  },
}

const serviceImages = {
  'detailing-stock-balances': ['find-stock', 'stock-balances.webp', 1384, 392, 'Таблица остатков автосервиса с доступным количеством и резервом.', 'The auto service balances table with availability and reservations.'],
  'detailing-clients-cars': ['find-client', 'clients.webp', 1384, 697, 'Поиск по справочнику клиентов автосервиса.', 'Search the auto service customer directory.'],
  'detailing-clients-organizations': ['organization-directory', 'organizations.webp', 1384, 609, 'Справочник организаций, поиск и роли поставщиков и клиентов.', 'The organizations directory, search, and customer and supplier roles.'],
  'detailing-settings-overview': ['settings-map', 'settings.webp', 1384, 509, 'Основные настройки автосервиса.', 'Main auto service settings.'],
  'detailing-settings-organization': ['company', 'company.webp', 1356, 701, 'Реквизиты компаний и рабочие часы в «Предприятии».', 'Company details and business hours in Business settings.'],
  'detailing-settings-catalog': ['catalog-tree', 'catalog.webp', 1384, 402, 'Папки и позиции каталога автосервиса.', 'Folders and items in the auto service catalog.'],
}

const bodyWork = {
  ru: {
    id: 'service-body-work', group: 'detail-orders', title: 'Кузовные работы на 3D-модели',
    summary: 'Выберите детали, подберите работы из каталога и перенесите их в новый наряд.',
    sections: [
      {
        id: 'estimate', title: 'Подобрать работы по детали',
        steps: [
          'Нажмите лупу в верхней панели и найдите «Кузовные работы». Нажмите деталь на 3D-модели или выберите её кнопкой под изображением. Модель можно повернуть стрелками.',
          'В списке детали отметьте нужные работы. Если список пуст, нажмите «Открыть каталог» и проверьте, есть ли работы в папке этой детали.',
          'Проверьте «Выбранные работы» и сумму «Ориентир». Нажмите «Создать наряд». Добавьте клиента и автомобиль, сверьте перенесённые позиции и сохраните заказ-наряд.',
        ],
        images: [screenshot('service-guide-body-workbench.webp', 1440, 1100, 'Капот, работа из демонстрационного каталога и кнопка «Создать наряд».')],
      },
    ],
    related: ['service-order-estimate', 'service-order-intake', 'service-settings-catalog'],
  },
  en: {
    id: 'service-body-work', group: 'detail-orders', title: 'Bodywork on the 3D model',
    summary: 'Choose panels, select catalog jobs, and carry them into a new work order.',
    sections: [
      {
        id: 'estimate', title: 'Select jobs for a body panel',
        steps: [
          'Use the search icon in the top bar and open Bodywork («Кузовные работы»). Select a panel on the 3D model or use a button below it. Use the arrow controls to turn the model.',
          'Check the jobs you need in the panel list. If the list is empty, choose Open catalog («Открыть каталог») and check for entries in the panel’s folder.',
          'Review Selected work («Выбранные работы») and the estimate («Ориентир»). Select Create work order («Создать наряд»), add the customer and vehicle, check the imported items, and save.',
        ],
        images: [screenshot('service-guide-body-workbench.webp', 1440, 1100, 'The hood, a demo catalog job, and Create work order.')],
      },
    ],
    related: ['service-order-estimate', 'service-order-intake', 'service-settings-catalog'],
  },
}

function serviceVariant(article, language) {
  const { sections, ...edits } = serviceText[language][article.id] ?? {}
  const localized = { ...updateSections(article, sections ?? {}), ...edits }
  const image = serviceImages[article.id]
  if (!image) return localized
  const [section, file, width, height, ru, en] = image
  return updateSections(localized, {
    [section]: { images: [screenshot('service-guide-' + file, width, height, language === 'ru' ? ru : en)] },
  })
}

function branchSignIn(language) {
  const base = selectArticles(staffArticles, language, ['detailing-staff-app'])[0]
  const ru = language === 'ru'
  return {
    ...updateSections(base, {
      'share-branch': {
        steps: ru ? [
          'Откройте «Сотрудники» → «Карточки сотрудников» и нажмите «Приложение сотрудника». Окно показывает QR-код и «Ссылку на вход в филиал».',
          'Выберите «Скопировать ссылку» или покажите QR-код. Для общего входа передайте «Код филиала для ручного входа». На телефоне нажмите «Вход по коду».',
        ] : [
          'Open Staff → Employee records («Сотрудники» → «Карточки сотрудников») and select Employee app («Приложение сотрудника»). The dialog shows the QR code and branch sign-in link.',
          'Select Copy link («Скопировать ссылку») or show the QR code. For general sign-in, share the manual branch code («Код филиала для ручного входа») and use Sign in with a code («Вход по коду»).',
        ],
        images: [screenshot('team-login-branch-code.webp', 412, 342, ru ? 'Поле кода филиала при общем входе.' : 'The branch code field on the general sign-in page.', 'phone')],
      },
      'set-pin': {
        steps: ru ? [
          'В карточке работающего сотрудника сохраните «Телефон». В «Вход в приложение» нажмите «Установить пароль», введите шесть цифр и выберите «Сохранить пароль».',
          'Если у филиала доступна отправка SMS, нажмите «Отправить пароль». При замене используйте «Сбросить пароль» либо «Отправить новый пароль».',
          'Чтобы отозвать вход, нажмите «Отключить доступ» и подтвердите действие. Открытые сеансы сотрудника завершатся.',
        ] : [
          'Save the phone number on an active employee’s record. Under App sign-in («Вход в приложение»), choose Set password («Установить пароль»), enter six digits, and select Save password («Сохранить пароль»).',
          'If the branch supports SMS, select Send password («Отправить пароль»). To replace it, use Reset password («Сбросить пароль») or Send new password («Отправить новый пароль»).',
          'To revoke sign-in, choose Disable access («Отключить доступ») and confirm. Existing sessions end.',
        ],
      },
      'employee-view': {
        paragraphs: ru ? [
          'В «Мои наряды» сотрудник открывает назначенный наряд и просматривает работы, фото и срок готовности. В «Профиль» виден текущий сотрудник и филиал.',
          'При наличии пункта «Посты» откройте список рабочих мест. Чтобы переключить филиал, выберите «Сменить филиал» на экране входа или откройте другую ссылку.',
        ] : [
          'In My work orders («Мои наряды»), the employee opens an assigned order to see work, photos, and readiness time. Profile («Профиль») shows the employee and branch.',
          'If Bays («Посты») is available, open it to view workplaces. To switch branches, select Change branch («Сменить филиал») on the sign-in screen or open another branch link.',
        ],
        images: [screenshot('team-login-phone.webp', 412, 452, ru ? 'Вход сотрудника после выбора филиала.' : 'Employee sign-in after choosing a branch.', 'phone')],
      },
    }),
    id: 'service-staff-login',
    related: ['service-staff-app', 'service-staff-access', 'service-install-team'],
  }
}

const core = Object.fromEntries(Object.entries(serviceCoreArticles).map(([language, entries]) => [language,
  entries.map((article) => article.id === 'service-settings-work-order'
    ? { ...article, group: 'detail-settings' }
    : article.id === 'service-staff-app' ? { ...article, group: 'detail-staff' } : article),
]))

export const serviceWorkspace = guideContent('service', topics, core, (language) => [
  ...selectArticles(operationArticles, language, operations).map((article) => serviceVariant(article, language)),
  ...selectArticles(recordArticles, language, records).map((article) => serviceVariant(article, language)),
  ...selectArticles(staffArticles, language, staff).map((article) => serviceVariant(article, language)),
  branchSignIn(language),
  bodyWork[language],
  ...settingsArticles[language].map((article) => serviceVariant(article, language)),
  ...workspaceIntegrations('service', language),
  deviceArticles[language],
  employeeInstallation('service', language),
], {
  'service-quick-start': 'service-workday',
  'service-finance-and-team': 'service-finance-period',
  'detailing-main-workday': 'service-workday',
  'detailing-main-intake': 'service-order-intake',
  'detailing-booking-create': 'service-bookings',
  'detailing-orders-journal': 'service-work-orders',
  'detailing-orders-intake': 'service-order-delivery',
  'detailing-orders-documents': 'service-order-documents',
  'detailing-intake-documents-payment': 'service-order-delivery',
  'detailing-intake-items': 'service-order-estimate',
  'detailing-stock-procurements': 'service-stock-procurement',
  'detailing-stock-order-reserves': 'service-stock-and-parts',
  'detailing-staff-app': 'service-staff-login',
})
