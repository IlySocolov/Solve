import { integrationArticles } from './content-integrations.js'
import { screenshot, updateSections } from './content-guide-shared.js'

const serviceCameraView = {
  ru: {
    title: 'Камеры на странице «Главная»',
    paragraphs: [
      'В автосервисе блок «Камеры на постах» находится на странице «Главная» под сводкой смены. С подключённым потоком событий в карточке поста видны занятость, распознанный госномер и время. Из карточки можно открыть найденный заказ-наряд.',
      'Карточки показывают несовпадение госномера и сообщение «Сигнал потерян». Если плагин выключен, блок скрывается и настройки источников сохраняются.',
    ],
  },
  en: {
    title: 'Bay cameras on the dashboard',
    paragraphs: [
      'In the auto service, Bay cameras («Камеры на постах») appears below the dashboard shift summary. With an event feed connected, each bay card shows its occupancy, the recognized plate, and a timestamp. Open the linked work order from the card when one is found.',
      'The cards also show plate mismatches and Signal lost («Сигнал потерян»). The panel is hidden when the plugin is disabled and the source settings are kept.',
    ],
  },
}

const washText = {
  ru: {
    'detailing-settings-plugins': {
      access: {
        steps: [
          'Откройте «Настройки» → «Плагины» в нужном филиале автомойки. В списке шесть карточек, включая «Камеры», «Касса и чеки», «СБП», «Телефония», «Мессенджеры» и «Заявки с сайта». Нажмите карточку и проверьте состояние.',
          'Для включения и выключения обратитесь в поддержку Solve. Укажите филиал, название плагина и нужное действие. Доступ проверяется отдельно для каждого филиала.',
          'Владелец настраивает камеры, кассу, СБП и форму сайта. В карточках телефонии и мессенджеров на автомойке путь подключения отличается. Проверьте раздел настройки через поиск или уточните порядок подключения у поддержки.',
        ],
        notes: ['Телефония и заявки, когда доступны, находятся в «Маркетинге». Рабочие переписки открываются по пункту «Messenger».'],
      },
      status: {
        paragraphs: [
          '«Недоступен» означает, что у филиала нет доступа к плагину. «Выключен» означает, что модуль остановлен. «Нужна настройка» означает, что требуется подключение или проверка. «Готов» показывает рабочее состояние. При «Ошибка» откройте доступные настройки и проверьте сообщение.',
          'После выключения рабочий пункт скрывается. По сохранённым заявкам с сайта доступна кнопка «Открыть историю» при наличии прав. Для журнала звонков и чатов автомойки проверьте подключение и доступ с поддержкой.',
        ],
      },
    },
    'detailing-plugin-cameras': {
      events: {
        steps: [
          'Откройте «Привязки к постам и воротам». Выберите камеру у ворот, если она есть. Для каждого бокса укажите камеру и источник госномера, затем сохраните настройки.',
          'Откройте «Смена» и найдите «Камеры на постах». Когда поступают события, здесь видны занятость бокса, распознанный номер и время. Последние события также есть в настройках камер.',
        ],
      },
      'shift-view': {
        title: 'Карточки камер на экране «Смена»',
        paragraphs: [
          'При включённом плагине блок камер появляется под рабочими карточками смены автомойки. Нажмите номер заказа в карточке камеры, если Solve связал событие с машиной.',
          '«Сигнал потерян» и расхождение номера видны в карточке. После отключения плагина блок исчезает. Привязка камер к боксам сохраняется.',
        ],
      },
    },
    'detailing-plugin-fiscal': {
      payments: {
        steps: [
          'Откройте готовый заказ в «Смене» или «Заказах» и перейдите к оплате. Если терминал доступен, выберите «Карта» и нажмите «Оплатить». Терминальная оплата требует готового рабочего места, завершённых согласований и заказа без предыдущих платежей, возвратов или аннулирований.',
          'Попросите клиента приложить карту. Если ответ задержался, нажмите «Проверить статус». После формирования чека раскройте реквизиты или нажмите «Открыть чек» при наличии ссылки.',
          'Если терминал работает отдельно, сначала проведите оплату в банковском терминале, затем зафиксируйте подтверждённое поступление в заказе.',
        ],
        images: [],
      },
      'checkout-status': {
        paragraphs: [
          'После запуска оплаты статус появляется в открытой форме заказа. «Приложите карту к терминалу» означает, что операция ждёт клиента. «Банк подтвердил оплату» и состояние чека показываются отдельно.',
          'Выключение плагина останавливает запуск новых оплат через кассу. Рабочее место может завершить уже начатый расчёт. Сохранённые реквизиты остаются связаны с оплатой.',
        ],
      },
    },
    'detailing-plugin-sbp': {
      static: {
        steps: [
          'В «Настройки» → «Плагины» → «СБП» раскройте «Постоянный QR-код». Нажмите «Открыть способы оплаты» или перейдите в «Настройки» → «Способы оплаты».',
          'В разделе «Оплата по QR-коду» нажмите «Загрузить QR-код», выберите код торговой точки и нажмите «Сохранить способы оплаты». Проверьте код в форме оплаты заказа.',
          'В заказе выберите «СБП» и нажмите «Показать QR-код». Проверьте поступление в банке и только после этого подтвердите оплату в Solve.',
        ],
        images: [screenshot('wash-guide-plugin-sbp-static.webp', 1384, 610, 'Постоянный QR-код загружается в способах оплаты автомойки.')],
      },
      collect: {
        steps: [
          'В оплате заказа выберите «СБП». При готовом динамическом подключении появится «Создать ссылку». Проверьте сумму остатка и передайте клиенту ссылку или QR-код.',
          'Дождитесь ответа банка. Если статус не обновился, нажмите «Обновить статус». Динамическое подтверждение фиксирует оплату автоматически. Проверьте результат в заказе перед повторной попыткой.',
        ],
        images: [],
      },
    },
    'detailing-plugin-telephony': {
      connect: {
        steps: [
          'Откройте «Настройки» → «Плагины» → «Телефония». Если отображается подсказка о подключении в автосервисе и детейлинге, уточните у поддержки, как подключить провайдера для конкретного филиала автомойки.',
          'Если владельцу или управляющему доступна страница подключения через поиск приложения, выберите провайдера. Для МТС Exolve введите «API-ключ» и нажмите «Проверить и подключить». Проверьте статус «Подключено».',
        ],
      },
    },
    'detailing-marketing-calls': {
      journal: {
        steps: [
          'Откройте «Маркетинг» → «Телефония». Если это единственный подключённый пункт «Маркетинга», журнал откроется сразу.',
          'Выберите «Дата звонков» и нужный фильтр. Нажмите номер, чтобы открыть карточку вызова и посмотреть сведения о звонке и найденном клиенте.',
        ],
      },
      booking: {
        steps: [
          'В журнале звонков откройте «Выбрать время». Выберите дату и свободное окно в графике автомойки. Если для номера найдено несколько клиентов, проверьте, какой выбран.',
          'Проверьте подставленные данные, укажите автомобиль и нужный класс, если форма их запрашивает. Сохраните запись и проверьте её в графике. После записи из окна звонка вызов помечается обработанным в этом браузере.',
        ],
        images: [],
      },
      archive: {
        title: 'Что меняется при выключении телефонии',
        steps: [
          'Если телефония выключена, журнал пропадает из «Маркетинга» и новые уведомления не появляются.',
          'Проверьте карточку «Телефония» в «Настройки» → «Плагины». Если нужно вернуться к звонкам, уточните у поддержки доступ к истории и повторное включение для этого филиала.',
        ],
        images: [],
      },
    },
    'detailing-plugin-messengers': {
      max: {
        steps: [
          'Проверьте карточку «Мессенджеры» в «Настройки» → «Плагины». Если в ней показано, что подключение доступно в автосервисе и детейлинге, уточните порядок подключения для филиала автомойки в поддержке.',
          'Когда открыт экран настройки, нажмите «Добавить мессенджер», выберите MAX и «Подключить по QR-коду». Отсканируйте его с рабочего телефона и подтвердите вход. Дождитесь статуса «Подключён».',
          'Откройте «Messenger» и проверьте, что переписки рабочего профиля доступны сотрудникам филиала с нужной ролью.',
        ],
      },
    },
    'detailing-messenger-inbox': {
      'disabled-history': {
        title: 'Что видно после выключения Messenger',
        steps: [
          'После выключения плагина пункт «Messenger» исчезает из рабочего меню. Всплывающие сообщения и счётчик больше не показываются.',
          'Проверьте карточку «Мессенджеры» в «Настройки» → «Плагины». Для возврата к сохранённым чатам уточните доступ и повторное включение у поддержки.',
        ],
        images: [],
      },
    },
  },
  en: {
    'detailing-settings-plugins': {
      access: {
        steps: [
          'In the relevant wash branch, open Settings («Настройки») → Plugins («Плагины»). Select one of the six cards and check its status.',
          'Contact Solve Support to enable or disable a plugin. Specify the branch, plugin, and requested change. Access is assigned separately for each branch.',
          'The owner can configure cameras, the register, SBP, and the website form. Telephony and messaging use a different setup path in the wash workspace. Check the app search or ask Support about setup for your branch.',
        ],
        notes: ['Telephony and website leads are under Marketing («Маркетинг») when available. Open Messenger to work with customer conversations.'],
      },
      status: {
        paragraphs: [
          'Unavailable («Недоступен») means the branch has no access to the plugin. Disabled («Выключен») stops it. Setup required («Нужна настройка») means it needs connection or verification. Ready («Готов») indicates a working plugin. For Error («Ошибка»), open the available settings and read the message.',
          'Disabling a plugin hides its work area. Authorized staff can use Open history («Открыть историю») for saved website leads. Ask Support about access to saved call and chat history for a wash branch.',
        ],
      },
    },
    'detailing-plugin-cameras': {
      events: {
        steps: [
          'Open Bay and gate assignments («Привязки к постам и воротам»). Select a gate camera if there is one. Assign each bay a camera and plate source, then save.',
          'Open Shift («Смена») and find Bay cameras («Камеры на постах»). When events arrive, the cards show occupancy, the recognized plate, and a timestamp. Recent events also appear in camera settings.',
        ],
      },
      'shift-view': {
        title: 'Camera cards on the Shift screen',
        paragraphs: [
          'When the plugin is enabled, the camera panel appears below the wash shift cards. Select the order number on a camera card if Solve linked the event to a vehicle.',
          'Signal lost («Сигнал потерян») and plate mismatches appear on the card. Disabling the plugin hides the panel and keeps the bay assignments.',
        ],
      },
    },
    'detailing-plugin-fiscal': {
      payments: {
        steps: [
          'Open a ready order from Shift or Orders and go to payment. If the workstation is ready, select Card («Карта») and Pay («Оплатить»). Terminal payments require resolved approvals and an order without earlier payments, refunds, or voids.',
          'Ask the customer to tap the card. If the result is delayed, select Check status («Проверить статус»). When the receipt is ready, expand its details or select Open receipt («Открыть чек») if available.',
          'For a separate bank terminal, take the payment there first and record the confirmed amount on the order.',
        ],
        images: [],
      },
      'checkout-status': {
        paragraphs: [
          'The payment form shows the transaction status. Tap your card on the terminal («Приложите карту к терминалу») means the terminal is waiting for the customer. Bank confirmation and the receipt status are shown separately.',
          'Disabling the plugin prevents new terminal transactions. The checkout workstation can still finish an operation in progress. Saved receipt details remain linked to the payment.',
        ],
      },
    },
    'detailing-plugin-sbp': {
      static: {
        steps: [
          'Open Settings («Настройки») → Plugins («Плагины») → SBP («СБП») and expand Static QR code («Постоянный QR-код»). Select Open payment methods («Открыть способы оплаты») or open Payment methods («Способы оплаты») from Settings.',
          'In QR code payment («Оплата по QR-коду»), select Upload QR code («Загрузить QR-код»), choose the merchant code, and select Save payment methods («Сохранить способы оплаты»). Check it in the order payment form.',
          'In the order, select SBP («СБП») and Show QR code («Показать QR-код»). Verify the incoming payment in the bank before confirming it in Solve.',
        ],
        images: [screenshot('wash-guide-plugin-sbp-static.webp', 1384, 610, 'Upload the static QR code in the car wash payment settings.')],
      },
      collect: {
        steps: [
          'Select SBP («СБП») in the order’s payment form. When dynamic SBP is ready, use Create link («Создать ссылку»). Check the remaining balance and show the link or QR code to the customer.',
          'Wait for the bank response. Use Refresh status («Обновить статус») if needed. Dynamic confirmation records payment automatically. Check the result in the order before retrying.',
        ],
        images: [],
      },
    },
    'detailing-plugin-telephony': {
      connect: {
        steps: [
          'Open Settings («Настройки») → Plugins («Плагины») → Telephony («Телефония»). If the card describes setup in auto service and detailing, ask Support about connecting a provider for the wash branch.',
          'If the owner or manager can open the setup page from app search, select the provider. For MTS Exolve, enter the API key («API-ключ») and select Verify and connect («Проверить и подключить»). Check for Connected («Подключено»).',
        ],
      },
    },
    'detailing-marketing-calls': {
      journal: {
        steps: [
          'Open Marketing («Маркетинг») → Telephony («Телефония»). If Telephony is the only connected Marketing item, the log opens directly.',
          'Choose the call date («Дата звонков») and filters. Select a number to view the call and any matching customer.',
        ],
      },
      booking: {
        steps: [
          'In the call log, choose a time («Выбрать время»). Select a date and an available slot on the wash schedule. If several customers match the number, verify the selected customer.',
          'Review the prefilled details. Enter the vehicle and its class if requested, save the booking, and verify it on the schedule. Booking through the call window marks the call processed in this browser.',
        ],
        images: [],
      },
      archive: {
        title: 'What changes when telephony is disabled',
        steps: [
          'When telephony is disabled, the call log disappears from Marketing and new notifications stop.',
          'Check Settings → Plugins → Telephony («Настройки» → «Плагины» → «Телефония»). Ask Support about history access and enabling telephony again for the branch.',
        ],
        images: [],
      },
    },
    'detailing-plugin-messengers': {
      max: {
        steps: [
          'Check Settings («Настройки») → Plugins («Плагины») → Messaging («Мессенджеры»). If the card lists setup for auto service and detailing, ask Support about setup for the wash branch.',
          'When setup opens, select Add messenger («Добавить мессенджер»), choose MAX, and connect by QR code («Подключить по QR-коду»). Scan and confirm from the work phone. Wait for Connected («Подключён»).',
          'Open Messenger and confirm that the work account conversations are available to staff with the appropriate role.',
        ],
      },
    },
    'detailing-messenger-inbox': {
      'disabled-history': {
        title: 'What happens after Messenger is disabled',
        steps: [
          'After the plugin is disabled, Messenger disappears from the workspace menu. Pop-ups and the unread count stop.',
          'Check the Messaging card under Settings → Plugins («Настройки» → «Плагины»). Ask Support about access to saved chats and enabling the plugin again.',
        ],
        images: [],
      },
    },
  },
}

export function workspaceIntegrations(workspace, language) {
  return integrationArticles[language].map((original) => {
    let article = original
    if (workspace === 'wash') article = updateSections(article, washText[language][article.id] ?? {})
    if (article.id === 'detailing-plugin-cameras') {
      const shift = article.sections.find(({ id }) => id === 'shift-view')
      const events = article.sections.find(({ id }) => id === 'events')
      article = updateSections(article, {
        events: {
          steps: events.steps.map((step) => workspace === 'service' ? step.replaceAll('«Главное»', '«Главная»') : step),
        },
        'shift-view': {
          ...(workspace === 'service' && serviceCameraView[language]),
          images: shift.images.filter(({ src }) => !src.endsWith('plugin-camera-workday.webp')),
        },
      })
    }
    return article
  })
}
