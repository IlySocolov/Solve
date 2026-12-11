import { washCoreArticles } from './content-wash-guide.js'
import { staffArticles } from './content-staff.js'
import { workspaceIntegrations } from './content-guide-integrations.js'
import { employeeInstallation, guideContent, screenshot, selectArticles } from './content-guide-shared.js'

const topics = {
  ru: [
    ['main', 'Смена', 'Очередь, приём автомобиля и работа по боксам.'],
    ['booking', 'Записи', 'Окна в графике, данные визита и приезд по записи.'],
    ['orders', 'Заказы', 'Журнал, услуги, исполнители, завершение мойки и оплата.'],
    ['clients', 'Клиенты', 'Поиск по госномеру, карточки автомобилей, визиты и скидки.'],
    ['marketing', 'Маркетинг', 'Вызовы и заявки с сайта после подключения плагинов.'],
    ['messenger', 'Messenger', 'Переписки, уведомления и история чатов.'],
    ['stock', 'Склад', 'Остатки, движения товаров и розничная продажа.'],
    ['finance', 'Финансы', 'Поступления, возвраты, сверка и выгрузка отчёта.'],
    ['staff', 'Сотрудники', 'Карточки, доступ к филиалам, мотивации и начисления.'],
    ['settings', 'Настройки', 'Рабочие часы, классы, цены, боксы, оплата и плагины.'],
    ['devices', 'Другие устройства', 'Рабочий экран на телефоне и кабинет мойщика.'],
    ['install', 'Установка приложений', 'Solve Team и код филиала для входа.'],
  ],
  en: [
    ['main', 'Shift', 'The queue, vehicle check-in, and work across bays.'],
    ['booking', 'Bookings', 'Available slots, visit details, and check-in for appointments.'],
    ['orders', 'Orders', 'The journal, services, assignments, completion, and payments.'],
    ['clients', 'Customers', 'Search by license plate, vehicle records, visits, and discounts.'],
    ['marketing', 'Marketing', 'Calls and website leads after enabling the plugins.'],
    ['messenger', 'Messenger', 'Conversations, notifications, and chat history.'],
    ['stock', 'Inventory', 'Stock balances, movements, and retail sales.'],
    ['finance', 'Finance', 'Payments, refunds, reconciliation, and report exports.'],
    ['staff', 'Staff', 'Employee records, branch access, incentive plans, and accruals.'],
    ['settings', 'Settings', 'Hours, classes, pricing, bays, payments, and plugins.'],
    ['devices', 'Other devices', 'The phone workspace and the wash employee app.'],
    ['install', 'Install apps', 'Solve Team and the branch sign-in code.'],
  ],
}

const customers = {
  ru: {
    id: 'wash-clients', group: 'detail-clients', title: 'Клиенты и автомобили',
    summary: 'Найдите машину, заведите карточку и проверьте историю или скидку на следующие визиты.',
    sections: [
      {
        id: 'search', title: 'Найти клиента и открыть визит',
        steps: [
          'Откройте «Клиенты». Введите имя, телефон или госномер в поле над таблицей. Нажмите строку с нужным автомобилем.',
          'В карточке проверьте машину, подкласс, заметку и сведения о визитах. В блоке «Визиты» нажмите строку, чтобы увидеть услуги, сумму и статус. При наличии действия перейдите в связанный заказ.',
          'Кнопка «К клиентам» возвращает к списку. В таблице видны даты визитов, их количество, общая сумма и средний чек по данным карточки.',
        ],
        images: [screenshot('wash-guide-client-directory.webp', 1376, 375, 'Поиск по автомобилям и кнопка «Добавить клиента» в демофилиале.')],
      },
      {
        id: 'edit', title: 'Добавить автомобиль или изменить данные',
        steps: [
          'Нажмите «Добавить клиента». Заполните «Госномер», затем известные имя, телефон, марку и модель, подкласс и комментарий. Сохраните карточку.',
          'Если номер уже есть в списке, откройте предложенную существующую карточку. Для нового телефона или уточнения модели выберите «Редактировать клиента». Внести заметку можно кнопкой «Добавить комментарий» или «Изменить комментарий».',
        ],
        images: [screenshot('wash-guide-client-editor.webp', 768, 528, 'Поля автомобиля, телефона, подкласса и комментария в карточке.')],
      },
      {
        id: 'discount', title: 'Назначить скидку на следующие визиты',
        steps: [
          'Создайте скидку в настройках филиала, если её ещё нет. Затем откройте карточку клиента.',
          'В блоке «Скидка клиента» измените поле «На следующие визиты» и нажмите «Сохранить скидку». При следующем заказе сверьте предложенную скидку перед сохранением.',
          'Чтобы убрать постоянную скидку с карточки, выберите «Без скидки» и сохраните. Для уже оформленного заказа проверяйте его собственные условия.',
        ],
        images: [screenshot('wash-guide-client-card.webp', 1396, 694, 'Карточка клиента с визитом и выбранной демонстрационной скидкой.')],
      },
    ],
    related: ['wash-quick-start', 'wash-booking', 'wash-order-journal', 'wash-payment-settings'],
  },
  en: {
    id: 'wash-clients', group: 'detail-clients', title: 'Customers and vehicles',
    summary: 'Find a vehicle, add a record, and check visit history or a discount for future visits.',
    sections: [
      {
        id: 'search', title: 'Find a customer and open a visit',
        steps: [
          'Open Customers («Клиенты»). Search above the table by name, phone, or license plate. Select the corresponding vehicle row.',
          'Review the vehicle, subclass, note, and visit metrics. Select a row under Visits («Визиты») to see services, the total, and status. Open the linked order if that action is available.',
          'Select Back to customers («К клиентам») to return to the table. The table shows visit dates and counts, totals, and the average check.',
        ],
        images: [screenshot('wash-guide-client-directory.webp', 1376, 375, 'Vehicle search and Add customer in the demo branch.')],
      },
      {
        id: 'edit', title: 'Add a vehicle or update a record',
        steps: [
          'Select Add customer («Добавить клиента»). Enter the plate («Госномер»), known name and phone number, make and model, subclass, and notes. Save the record.',
          'If the plate already exists, open the matching record. To update a phone number or model, select Edit customer («Редактировать клиента»). Use Add or Edit comment to update the note.',
        ],
        images: [screenshot('wash-guide-client-editor.webp', 768, 528, 'Vehicle, phone, subclass, and comment fields in the customer record.')],
      },
      {
        id: 'discount', title: 'Set a discount for future visits',
        steps: [
          'Create a discount in branch settings if needed, then open the customer record.',
          'Under Customer discount («Скидка клиента»), choose the setting for future visits («На следующие визиты») and select Save discount («Сохранить скидку»). Check the suggested discount before saving their next order.',
          'Choose No discount («Без скидки») and save to clear it. Check the terms on an existing order separately.',
        ],
        images: [screenshot('wash-guide-client-card.webp', 1396, 694, 'A customer record with a visit and a selected demo discount.')],
      },
    ],
    related: ['wash-quick-start', 'wash-booking', 'wash-order-journal', 'wash-payment-settings'],
  },
}

const navigation = {
  ru: {
    id: 'wash-workspace-navigation', group: 'detail-main', title: 'Поиск и переключение разделов',
    summary: 'Найдите заказ, клиента или настройку на компьютере и телефоне.',
    sections: [
      {
        id: 'desktop', title: 'На компьютере',
        paragraphs: ['В верхней панели находятся «Смена», «Записи», «Заказы», «Клиенты», «Склад», «Финансы» и «Настройки». «Маркетинг» и «Messenger» появляются при доступных подключениях. Нажмите лупу, чтобы найти машину по госномеру, заказ или нужную страницу.'],
      },
      {
        id: 'phone', title: 'На телефоне',
        paragraphs: ['Откройте меню рядом с логотипом, чтобы перейти из «Смены» в нужный раздел. Доступные страницы и действия зависят от роли сотрудника. Для личного списка назначений откройте Solve Team по ссылке филиала.'],
      },
    ],
    related: ['wash-queue', 'wash-order-journal', 'wash-staff-app', 'wash-settings-plugins'],
  },
  en: {
    id: 'wash-workspace-navigation', group: 'detail-main', title: 'Search and open sections',
    summary: 'Find an order, customer, or setting on a desktop or phone.',
    sections: [
      {
        id: 'desktop', title: 'On a desktop',
        paragraphs: ['The top bar offers Shift, Bookings, Orders, Customers, Inventory, Finance, and Settings. Marketing and Messenger appear with the relevant plugins. Select the magnifier to search for a plate, an order, or a page.'],
      },
      {
        id: 'phone', title: 'On a phone',
        paragraphs: ['Use the menu beside the logo to leave Shift and open another section. Available pages and actions depend on the employee’s role. For personal assignments, open Solve Team with the branch link.'],
      },
    ],
    related: ['wash-queue', 'wash-order-journal', 'wash-staff-app', 'wash-settings-plugins'],
  },
}

export const washWorkspace = guideContent('wash', topics, washCoreArticles, (language) => [
  customers[language],
  navigation[language],
  ...selectArticles(staffArticles, language, ['detailing-staff-access']),
  ...workspaceIntegrations('wash', language),
  employeeInstallation('wash', language),
], {
  'detailing-main-workday': 'wash-queue',
  'detailing-booking-create': 'wash-booking',
  'detailing-finance-payments': 'wash-payments',
  'detailing-staff-cards': 'wash-staff-cards',
  'detailing-staff-app': 'wash-staff-app',
  'detailing-settings-bays': 'wash-bays',
})
