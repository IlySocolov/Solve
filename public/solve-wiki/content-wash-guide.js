export const washCoreArticles = {
  ru: [
    {
      id: 'wash-queue', group: 'detail-main', title: 'Смена, очередь и загрузка боксов',
      summary: 'Начните день с текущих заказов, проверьте свободные боксы и продолжите работу с переходящими заказами.',
      sections: [
        { id: 'shift', title: 'Прочитайте экран «Смена»', paragraphs: [
          'В блоке «Текущие заказы» видны открытые заказы, сегодняшние записи и закрытые заказы с остатком к оплате. Карточка показывает автомобиль или продажу, статус, сумму, бокс, исполнителей и время записи или создания заказа.',
          'В начале списка показываются незавершённые заказы с отметкой «С прошлой смены». Сегодняшние записи отсортированы по времени визита. Нажмите карточку, чтобы открыть заказ.',
        ], images: [{ src: './media/wash-guide-shift.webp', width: 1372, height: 452, alt: 'Смена автомойки с тремя заказами и загрузкой боксов', caption: 'По карточкам видно, где машина в очереди, в работе и к оплате.' }] },
        { id: 'bays', title: 'Проверьте боксы перед началом работ', steps: [
          'В блоке «Боксы» проверьте счётчик «Занято» и подписи «Свободен» или «Занят». Бокс занят, пока в нём есть заказ в работе. Если в боксе один заказ, нажмите на его строку, чтобы открыть заказ.',
          'Для будущих визитов проверьте раздел «Записи». Когда клиент приехал, откройте существующий заказ. Для машины без записи выберите «Новый заказ».',
        ] },
      ], related: ['wash-quick-start', 'wash-booking', 'wash-order-progress'],
    },
    {
      id: 'wash-quick-start', group: 'detail-main', title: 'Принять машину на мойку',
      summary: 'Найдите машину по госномеру, уточните класс, выберите услуги и сохраните заказ.',
      sections: [
        { id: 'vehicle', title: 'Найдите автомобиль', steps: [
          'На «Смене» или в «Заказах» нажмите «Новый заказ». Введите госномер и нажмите «Найти машину». Если доступна камера, сделайте фото с читаемым номером. Сверьте результат распознавания и нажмите «Подтвердить номер». При необходимости выберите «Изменить госномер».',
          'Проверьте «Класс автомобиля». Для знакомой машины подставляется сохранённый класс. При необходимости нажмите «Изменить подкласс». В блоке «Данные клиента и машины» можно уточнить марку, модель и имя клиента. При открытом визите доступно действие «Открыть заказ».',
        ] },
        { id: 'services', title: 'Выберите услуги, исполнителей и скидки', steps: [
          'Нажмите «К услугам». На шаге «Услуги мойки» отметьте позиции, укажите количество для повторяемых услуг и проверьте сумму и длительность. При необходимости добавьте позицию через «Товары со склада».',
          'Нажмите «К исполнителям» и назначьте мойщиков на услуги. Если смену ещё распределяют, можно выбрать «Назначить позже». Нажмите «К скидкам», проверьте скидку клиента и при необходимости выберите скидку для услуги или заказа.',
          'Нажмите «К выбору бокса». В блоке «Бокс и комментарий» выберите рабочее место или оставьте назначение на потом. Заполните «Комментарий к заказу» и нажмите «Создать заказ». Проверьте карточку на «Смене».',
        ], images: [{ src: './media/wash-guide-intake-services.webp', width: 1372, height: 543, alt: 'Выбор услуг мойки и сумма заказа в приёмке', caption: 'Сумма и время пересчитываются при выборе услуг.' }] },
        { id: 'draft', title: 'Продолжите приёмку после перерыва', paragraphs: [
          'Нажмите «Выйти из приёмки», затем «Сохранить черновик». На том же устройстве откройте «Смена» → «Продолжить приёмку». Если связь пропала, вернитесь к форме после её восстановления и завершите сохранение.',
        ] },
      ], related: ['wash-queue', 'wash-booking', 'wash-order-progress', 'wash-catalog', 'wash-clients'],
    },
    {
      id: 'wash-booking', group: 'detail-booking', title: 'Записать клиента на мойку',
      summary: 'Выберите бокс и время в календаре или найдите окно по длительности услуг.',
      sections: [
        { id: 'calendar', title: 'Создайте быструю запись', steps: [
          'Откройте «Записи». Выберите дату и режим «День» или «Неделя». В дневном календаре видна загрузка по боксам. Переключатель «Весь день» показывает время за пределами рабочих часов. Расписание использует московское время.',
          'Нажмите «Записать клиента» и выберите «Бокс» и «Время». Можно начать с ячейки календаря, тогда бокс и время уже выбраны. Введите госномер. При наличии добавьте телефон, марку и модель, класс, имя клиента и комментарий.',
          'Нажмите «Записать». Проверьте время в календаре или откройте созданную карточку кнопкой «Открыть заказ».',
        ], images: [{ src: './media/wash-guide-booking.webp', width: 1372, height: 549, alt: 'Дневное расписание автомойки по трём боксам', caption: 'В календаре видно, на какое время и бокс записан клиент.' }] },
        { id: 'find-window', title: 'Подберите окно по набору услуг', steps: [
          'Раскройте «Подобрать время по услугам». Выберите «Категория автомобиля», отметьте услуги и количество повторяемых позиций. Приложение суммирует длительность.',
          'В «Свободных окнах» задайте «Не раньше», выберите «Любой» бокс или конкретный. Нажмите подходящее окно. Сверьте дату, время и услуги перед кнопкой «Записать».',
        ] },
        { id: 'reschedule', title: 'Перенесите визит или оформите приём', steps: [
          'Откройте карточку записи, нажмите «Изменить детали» и уточните «Бокс» и «Дата и время записи». Нажмите «Сохранить детали» и проверьте новую дату в графике. Если форма предупреждает о пересечении с записью или мойкой, сначала уточните, сможет ли бокс принять машину в это время.',
          'Когда автомобиль приедет, нажмите «Принять автомобиль». Сверьте госномер, услуги и назначения в приёмке, затем завершите её кнопкой «Принять автомобиль». Заказ появится на смене с отметкой «Приехал».',
        ] },
      ], related: ['wash-quick-start', 'wash-queue', 'wash-order-journal'],
    },
    {
      id: 'wash-order-journal', group: 'detail-orders', title: 'Журнал заказов и продаж',
      summary: 'Найдите мойку по автомобилю или клиенту, продажу по товару и любой заказ по номеру.',
      sections: [
        { id: 'search-orders', title: 'Отфильтруйте журнал', steps: [
          'Откройте «Заказы». Заполните поле «Госномер, клиент, товар или № заказа». Выберите «Все статусы» или нужный статус.',
          'Листайте даты стрелками или откройте «Календарь заказов». Для диапазона выберите «Период» и нажмите «Применить». Для поиска по всему журналу выберите «Все даты» или нажмите «Сбросить фильтр дат».',
          'Строки заказов по записи фильтруются по дате записи. Для заказов без записи и розничных продаж используется дата создания. Нажмите строку, чтобы открыть карточку.',
        ] },
        { id: 'states', title: 'Различайте статусы в журнале', paragraphs: [
          '«Записан» показывает будущий визит, «Приехал» — принятую машину по записи, «В очереди» — заказ до начала работ, «В работе» — начатую мойку. После завершения появляются «К оплате» при остатке или «Готов» для заказа с нулевой суммой. После полной оплаты видна отметка «Оплачен», после выдачи — «Закрыт».',
        ] },
      ], related: ['wash-order-progress', 'wash-payments', 'wash-retail-sale'],
    },
    {
      id: 'wash-order-progress', group: 'detail-orders', title: 'Назначения, мойка и завершение заказа',
      summary: 'Проверьте услуги и исполнителей, поставьте автомобиль в бокс и отметьте завершение фактических работ.',
      sections: [
        { id: 'start-work', title: 'Передайте автомобиль в работу', steps: [
          'Откройте заказ со «Смены». Перед началом проверьте блоки «Услуги» и «Детали заказа». Нажмите «Добавить услуги», «Назначить бокс» или «Назначить исполнителей», если приложение требует заполнить эти данные.',
          'Когда машина в боксе и мастер приступил, нажмите «Подтвердить начало». В карточке заказа видны статус «В работе» и таймер. В назначениях можно указать исполнителя на весь заказ или отдельно на услугу.',
        ] },
        { id: 'edit-work', title: 'Уточните состав и завершите мойку', steps: [
          'Если меняются работы, раскройте «Изменить услуги». Сверьте класс, услуги, товары, «Исполнители» и «Скидки», затем нажмите «Сохранить изменения». Для смены бокса или комментария используйте «Изменить детали».',
          'Нажмите «Завершить мойку», затем «Подтвердить завершение». Если машину нужно снова взять в работу и кнопка доступна, нажмите «Вернуть в работу».',
          'При отмене неоплаченного визита нажмите «Отменить заказ», если действие доступно, и «Подтвердить отмену». Отменённая карточка остаётся в журнале.',
        ] },
        { id: 'corrections', title: 'Проверьте изменения после выдачи', paragraphs: [
          'Если у пользователя есть права на исправление закрытого заказа, «Изменить услуги» открывает корректировку списка услуг. После сохранения проверьте новую сумму и остаток к оплате. Значок «Изменён после выдачи» открывает историю с автором, временем и значениями «Было» и «Стало».',
        ] },
      ], related: ['wash-quick-start', 'wash-order-journal', 'wash-payments'],
    },
    {
      id: 'wash-payments', group: 'detail-orders', title: 'Принять оплату и закрыть заказ',
      summary: 'Запишите фактически полученные суммы, завершите расчёт и проверьте статус выдачи.',
      sections: [
        { id: 'accept-payment', title: 'Оплатите заказ', steps: [
          'Откройте блок «Оплата» и нажмите «Принять оплату». Сверьте «К оплате» и выберите доступный способ. Введите фактическую сумму в «Внесено, ₽» и нажмите «Подтвердить оплату».',
          'Для перевода и постоянного QR можно открыть «Показать номер» или «Показать QR-код», если реквизиты настроены. Проверьте поступление в банке перед подтверждением. При подключённом терминале нажмите «Оплатить» и дождитесь ответа. При динамическом СБП используется «Создать ссылку».',
        ], images: [{ src: './media/wash-guide-payment.webp', width: 526, height: 432, alt: 'Форма оплаты заказа автомойки на 600 рублей', caption: 'Выберите способ и запишите сумму после получения денег.' }] },
        { id: 'split-payment', title: 'Разделите оплату на две части', steps: [
          'Нажмите «Смежный платёж». Укажите способ и сумму первой части, меньшую остатка. После получения нажмите «Принять».',
          'В форме «Часть 2 из 2» проверьте полученную первую часть и остаток. Выберите способ второй части и подтвердите получение. Если прервались, откройте заказ и продолжите расчёт по тому же заказу.',
        ] },
        { id: 'handover', title: 'Закройте заказ после мойки и расчёта', paragraphs: [
          'Полная оплата завершённой мойки закрывает заказ автоматически. Если заказ остался открыт, например при нулевой сумме, нажмите «Закрыть заказ». Статус «Закрыт» виден в журнале. Заказ с долгом ищите на смене или в журнале.',
          'Для закрытого заказа при наличии прав может быть доступно «Изменить способ оплаты». Выберите подходящий платёж, измените его способ и нажмите «Сохранить». Сумма уже записанного платежа остаётся прежней.',
        ] },
      ], related: ['wash-order-progress', 'wash-retail-sale', 'wash-review', 'wash-payment-settings'],
    },
    {
      id: 'wash-stock', group: 'detail-stock', title: 'Товары, остатки и складские операции',
      summary: 'Подготовьте товары для заказа и розницы, проверьте свободный остаток и записывайте перемещения.',
      sections: [
        { id: 'balances', title: 'Заведите товар и оформите приход', steps: [
          'Откройте «Склад» → «Остатки». Выберите склад или «Все склады», найдите позицию по названию или артикулу. Сверьте общий «Остаток», количество «В резерве» и свободное «Доступно».',
          'Нажмите «Добавить товар». Заполните «Название», «Тип», «Единица измерения» и «Цена продажи», затем сохраните. Чтобы увеличить фактический запас, нажмите «Приход», выберите товар и склад, введите количество и цены за единицу, затем нажмите «Провести».',
        ], images: [{ src: './media/wash-guide-stock-balances.webp', width: 1372, height: 327, alt: 'Остатки автомойки и кнопки складских операций', caption: 'Сверьте свободный запас перед добавлением товара в заказ или продажу.' }] },
        { id: 'movements', title: 'Спишите или переместите свободный запас', steps: [
          'В «Движениях» нажмите «Списание» для расхода вне заказа или «Перемещение» для передачи между складами. Укажите товар, склад, количество и комментарий. При перемещении выберите другой «Склад назначения».',
          'Нажмите «Провести» и проверьте строку журнала. Поиском можно найти товар, поставщика или номер заказа, а фильтры сужают список по складу и операции.',
        ] },
        { id: 'stock-in-order', title: 'Добавьте товар в заказ мойки', paragraphs: [
          'На шаге «Услуги мойки» или в «Изменить услуги» откройте «Товары со склада». Выберите товар, склад и количество, нажмите «Добавить в заказ». После сохранения товар резервируется. При завершении мойки он списывается со склада. Связанные операции можно сверить в «Движениях».',
        ] },
      ], related: ['wash-retail-sale', 'wash-quick-start'],
    },
    {
      id: 'wash-retail-sale', group: 'detail-stock', title: 'Розничная продажа со склада',
      summary: 'Оформите отдельную продажу без приёмки автомобиля и запишите оплату.',
      sections: [
        { id: 'basket', title: 'Соберите продажу', steps: [
          'На «Смене» нажмите «Продажа». Откроется «Продажа со склада». Выберите склад, найдите товар и добавьте позицию в «Выбрано».',
          'Проверьте количество, цену и «Итого». Нажмите «К оплате». Откроется карточка продажи с отдельным номером.',
        ], images: [{ src: './media/wash-guide-retail.webp', width: 1440, height: 640, alt: 'Продажа со склада с товаром в блоке «Выбрано» и кнопкой «К оплате»', caption: 'Сверьте склад, количество и сумму перед переходом к оплате.' }] },
        { id: 'sell', title: 'Получите оплату и проверьте движение', steps: [
          'Нажмите «Принять оплату», выберите способ и подтвердите реальное поступление. Если карточка осталась открыта после полного расчёта, нажмите «Закрыть продажу».',
          'Проверьте продажу по номеру или названию товара в «Заказах». В «Финансах» найдите позиции в «Проданных товарах». Если неоплаченная продажа отменена, используйте «Отменить продажу», когда действие доступно, и проверьте склад.',
        ] },
      ], related: ['wash-stock', 'wash-payments', 'wash-review'],
    },
    {
      id: 'wash-review', group: 'detail-finance', title: 'Сверить финансы и выгрузить отчёт',
      summary: 'Проверьте поступления, начисления и расходы. Подготовьте отчёт по выбранному периоду.',
      sections: [
        { id: 'period', title: 'Задайте период и проверьте суммы', steps: [
          'Откройте «Финансы». Выберите «Начало периода» и «Конец периода» или нажмите «Сегодня». Сверьте «Поступления» и блок «Оплаты по способам».',
          'Сверьте «Начислено сотрудникам» с блоком «Зарплаты сотрудников» и «Операционные расходы» с записями за период. «Расходы всего» складываются из этих двух сумм. «Прибыль» равна поступлениям за вычетом этих расходов, а «Маржинальность» показывает её долю в поступлениях.',
          'Для нового расхода заполните «Назначение» и «Сумма, ₽», затем нажмите «Записать расход». Для сверки розницы проверьте «Проданные товары».',
        ] },
        { id: 'export', title: 'Скачайте отчёт для проверки', steps: [
          'Нажмите «Выгрузить отчёт» и проверьте период в заголовке «Финансовый отчёт». В таблицах показаны операции по заказам, проданные товары, начисления и расходы, если они есть за эти даты.',
          'Нажмите «Скачать PDF» для просмотра или отправки отчёта либо «Скачать Excel» для сверки в таблице.',
        ], images: [{ src: './media/wash-guide-finance-report.webp', width: 846, height: 968, alt: 'Финансовый отчёт автомойки с кнопками скачивания PDF и Excel', caption: 'В предпросмотре собраны итоги и таблицы выбранного периода.' }] },
      ], related: ['wash-payments', 'wash-retail-sale', 'wash-staff-pay'],
    },
    {
      id: 'wash-settings', group: 'detail-settings', title: 'Настройки филиала и рабочие часы',
      summary: 'Проверьте реквизиты, задайте график и откройте связанные настройки автомойки.',
      sections: [
        { id: 'overview', title: 'Найдите настройку', paragraphs: [
          'В «Настройках» собраны «Реквизиты и рабочие часы», «Классы и тарифы», «Услуги», «Боксы», «Сотрудники», «Скидки», «Способы оплаты» и доступные плагины. Видимость и изменение разделов зависят от прав.',
        ] },
        { id: 'hours', title: 'Проверьте часы открытия и закрытия', steps: [
          'Откройте «Реквизиты и рабочие часы». Сверьте сведения в блоке «Реквизиты». Для графика укажите «Открытие» и «Закрытие» в блоке «Часы работы».',
          'Используйте московское время. Если закрытие раньше открытия, смена заканчивается на следующие сутки. До настройки запись доступна круглосуточно. Нажмите «Сохранить часы работы» и проверьте окно рабочего времени в «Записях».',
        ] },
      ], related: ['wash-catalog', 'wash-bays', 'wash-booking', 'wash-payment-settings', 'wash-settings-plugins'],
    },
    {
      id: 'wash-catalog', group: 'detail-settings', title: 'Услуги, классы и тарифы',
      summary: 'Соберите услуги в папки, установите длительность и назначьте цены для классов автомобилей.',
      sections: [
        { id: 'services', title: 'Добавьте услугу в каталог', steps: [
          'Откройте «Настройки» → «Услуги». Создайте «Папка» при необходимости и добавьте услугу. Введите «Название», выберите «Папка», заполните «Длительность» и нажмите «Добавить услугу».',
          'Для работ, которые можно добавить несколько раз, включите «Повторять услугу» в строке. Через значки редактирования и копирования можно изменить название, длительность и расположение услуги или подготовить похожую.',
        ] },
        { id: 'rates', title: 'Настройте класс и прайс', steps: [
          'Откройте «Классы и тарифы». Нажмите «Добавить класс» и при необходимости «Добавить подкласс». Откройте нужный подкласс или «Тарифы класса без подкласса», если этот вариант доступен.',
          'Задайте «Тариф, ₽» напротив услуг, которые продаются для выбранной категории. Пустое поле оставляет услугу без тарифа для этой категории. Сохраните кнопкой «Сохранить тарифы» и проверьте выбор услуг в приёмке.',
        ] },
      ], related: ['wash-settings', 'wash-booking', 'wash-quick-start'],
    },
    {
      id: 'wash-bays', group: 'detail-settings', title: 'Боксы автомойки',
      summary: 'Настройте рабочие места, которые отображаются на смене и в календаре.',
      sections: [
        { id: 'configure', title: 'Добавьте или измените бокс', steps: [
          'Откройте «Настройки» → «Боксы». Нажмите «Добавить бокс» и укажите «Название». Для действующих боксов используйте разные названия.',
          'Переместите строку стрелками или нажмите «Отключить», если бокс больше не используется. Для возвращения в список доступных нажмите «Включить». Сохраните и подтвердите изменения.',
          'Проверьте активные боксы на «Смене» и в «Записях». При наличии доступа тот же список можно открыть в кабинете сотрудника.',
        ] },
      ], related: ['wash-queue', 'wash-booking', 'wash-staff-app'],
    },
    {
      id: 'wash-payment-settings', group: 'detail-settings', title: 'Способы оплаты, касса и скидки',
      summary: 'Подготовьте реквизиты расчёта и скидки, которые отображаются в заказе.',
      sections: [
        { id: 'methods', title: 'Настройте перевод и QR', steps: [
          'Откройте «Настройки» → «Способы оплаты». Для перевода заполните «Номер для перевода» и «Банк». Наличными можно рассчитаться без дополнительных реквизитов.',
          'Если доступен блок «Оплата по QR-коду», нажмите «Загрузить QR-код» и выберите банковский PNG, JPEG или WebP. Нажмите «Сохранить способы оплаты». При расчёте покажите код клиенту и сверьте поступление.',
        ] },
        { id: 'cashdesk', title: 'Проверьте терминал и кассу', paragraphs: [
          'Если подключён плагин «Касса и чеки», проверьте состояние кассового рабочего места в его настройках. В заказе при оплате картой доступность действия зависит от подключения. При внешнем терминале запишите фактическую оплату и оформите чек через кассу филиала.',
        ] },
        { id: 'discounts', title: 'Подготовьте справочник скидок', steps: [
          'В «Настройках» → «Скидки» нажмите «Добавить скидку», задайте название и процент и сохраните. На шаге «Скидки» приёмщик может выбрать её для услуги или заказа. Перед сохранением проверьте «Итого».',
        ] },
      ], related: ['wash-payments', 'wash-quick-start', 'wash-review'],
    },
    {
      id: 'wash-staff-cards', group: 'detail-staff', title: 'Карточки сотрудников автомойки',
      summary: 'Добавьте мойщика, заполните телефон и рабочие дни, подготовьте назначения в заказах.',
      sections: [
        { id: 'employee', title: 'Добавьте сотрудника', steps: [
          'Откройте «Настройки» → «Сотрудники» → «Карточки». Нажмите «Добавить сотрудника». Заполните «ФИО сотрудника», при наличии «Телефон» и «Должность».',
          'Выберите «Мотивация», задайте «Рабочие дни» и нажмите «Сохранить сотрудника». В сохранённой карточке можно открыть блок «Документы» и нажать «Прикрепить файл». Поддерживаются файлы PDF, JPEG, PNG и DOCX до 10 МБ.',
        ] },
        { id: 'change', title: 'Найдите сотрудника и обновите статус', steps: [
          'Введите ФИО или телефон в поиске, откройте карточку и сохраните изменения. Если сотрудник ушёл, выберите «Уволен», поставьте дату увольнения и сохраните. История работ и начисления остаются доступны за свои периоды.',
          'Для работы в кабинете мойщика сохраните телефон и проверьте блок «Вход в приложение». Передайте сотруднику ссылку или код именно его филиала.',
        ] },
      ], related: ['wash-staff-pay', 'wash-staff-app', 'wash-order-progress'],
    },
    {
      id: 'wash-staff-pay', group: 'detail-staff', title: 'Мотивации, заработок и история работ',
      summary: 'Настройте правила начислений мойщикам и сверяйте записи с выполненными услугами.',
      sections: [
        { id: 'rules', title: 'Настройте правила мотивации', steps: [
          'Откройте «Настройки» → «Сотрудники» → «Мотивация». Нажмите «Добавить мотивацию», заполните название и выберите «Основание». Варианты включают «Свои выполненные услуги», «Сумма заказа», «Выручка за товары», «Прибыль с товаров» и «Оклад за месяц».',
          'В «Когда начислять» выберите «Заказ готов», «Заказ полностью оплачен» или «Заказ закрыт». В «Способ начисления» выберите «Фиксированная сумма» или процент до либо после вычета скидки. Например, 10% от 900 ₽ после скидки даёт 90 ₽, а от 1 000 ₽ до скидки — 100 ₽. Для оклада используется фиксированная сумма в конце месяца.',
          'Если правил несколько, нажмите «Добавить правило». Сохраните схему и выберите её в поле «Мотивация» карточки сотрудника. При оформлении заказа назначьте ему услуги, которые он выполняет.',
        ] },
        { id: 'earnings', title: 'Сверьте начисления', steps: [
          'Откройте «Заработок» или «История работ». Выберите «Сотрудник», начало и конец периода. Сверьте сумму начислений с составом работы и статусом заказа.',
          'По номеру откройте заказ и проверьте исполнителя, услуги, скидку и нужное событие. Общие суммы за период также видны в «Финансах» в блоке «Зарплаты сотрудников».',
        ] },
      ], related: ['wash-staff-cards', 'wash-order-progress', 'wash-review'],
    },
    {
      id: 'wash-staff-app', group: 'detail-devices', title: 'Кабинет мойщика на телефоне',
      summary: 'Настройте вход по телефону и шестизначному паролю. Проверьте назначения, боксы и начисления.',
      sections: [
        { id: 'grant', title: 'Выдайте доступ к нужному филиалу', steps: [
          'В «Настройки» → «Сотрудники» откройте карточку действующего мойщика и сохраните его «Телефон». В «Вход в приложение» нажмите «Настроить пароль». Введите шесть цифр в «Новый пароль» и нажмите «Сохранить пароль». При подключённой отправке SMS доступно «Отправить пароль».',
          'Вверху страницы нажмите «Приложение сотрудника». Покажите QR-код, нажмите «Скопировать ссылку» или передайте «Код филиала» для «Общего входа». Ссылка и QR сразу открывают вход в нужный филиал.',
        ] },
        { id: 'sign-in', title: 'Войдите и проверьте назначения', steps: [
          'Войдите через ссылку или укажите код филиала. Заполните «Номер телефона» и «Пароль». В «Мои заказы» выберите «Все», «В работе» или «Завершённые». Откройте заказ, чтобы проверить автомобиль, бокс, состояние и назначенные услуги.',
          'Через меню откройте «Начисления» и выберите период. Если доступен пункт «Боксы», там показаны рабочие места филиала. Для выхода откройте «Профиль» и нажмите «Выйти».',
        ], images: [{ src: './media/wash-guide-staff-orders.webp', width: 412, height: 844, alt: 'Мобильный кабинет мойщика со списком заказов', caption: 'В «Моих заказах» мойщик видит свои назначения и таймер работы.' }] },
        { id: 'recover', title: 'Восстановите доступ', paragraphs: [
          'В карточке сотрудника проверьте актуальный телефон и отметку о пароле. При необходимости нажмите «Сбросить пароль» либо «Отключить доступ» и подтвердите действие. Если на телефоне открыт другой филиал, выберите «Сменить филиал» на экране входа.',
        ] },
      ], related: ['wash-staff-cards', 'wash-staff-pay', 'wash-bays'],
    },
  ],
  en: [
    {
      id: 'wash-queue', group: 'detail-main', title: 'The shift, queue, and bay availability',
      summary: 'Start with the current orders, check which bays are free, and pick up work carried over from the previous shift.',
      sections: [
        { id: 'shift', title: 'Read the Shift screen', paragraphs: [
          'Current orders («Текущие заказы») shows open orders, today’s bookings, and closed orders with balances. The card shows the vehicle or sale, status, amount, bay, assigned staff, and the booking or creation time.',
          'Unfinished orders marked Carried over («С прошлой смены») appear first. Today’s bookings are ordered by appointment time. Select a card to open the order.',
        ], images: [{ src: './media/wash-guide-shift.webp', width: 1372, height: 452, alt: 'Car wash shift with three orders and bay availability', caption: 'Cards show which vehicle is queued, in progress, or due for payment.' }] },
        { id: 'bays', title: 'Check the bays before starting work', steps: [
          'In Bays («Боксы»), check the occupied count («Занято») and availability labels («Свободен» or «Занят»). A bay is occupied while it has a job in progress. If a bay has one job, select its row to open the order.',
          'For upcoming visits, check Bookings («Записи»). When a booked vehicle arrives, open the existing order. For a walk-in, select New order («Новый заказ»).',
        ] },
      ], related: ['wash-quick-start', 'wash-booking', 'wash-order-progress'],
    },
    {
      id: 'wash-quick-start', group: 'detail-main', title: 'Check in a vehicle for washing',
      summary: 'Find the vehicle by its license plate, check its class, select services, and save the order.',
      sections: [
        { id: 'vehicle', title: 'Find the vehicle', steps: [
          'In Shift («Смена») or Orders («Заказы»), select New order («Новый заказ»). Enter the plate and select Find vehicle («Найти машину»). If the camera is available, take a photo with a clear view of the plate. Check the detected plate and choose Confirm plate («Подтвердить номер»). To fix it, select Edit plate («Изменить госномер»).',
          'Check Vehicle class («Класс автомобиля»). A known vehicle uses its saved class. Select Edit subclass («Изменить подкласс») if needed. Open Customer and vehicle details («Данные клиента и машины») to update the make, model, and customer name. An open visit can be resumed with Open order («Открыть заказ»).',
        ] },
        { id: 'services', title: 'Choose services, assignments, and discounts', steps: [
          'Select Continue to services («К услугам»). At Car wash services («Услуги мойки»), choose services, set quantities for repeatable services, and check the amount and duration. Add an inventory item under Stock items («Товары со склада») if needed.',
          'Select Continue to staff («К исполнителям») and assign the team to services, or choose Assign later («Назначить позже»). Select Continue to discounts («К скидкам»), check the customer discount, and choose a service or order discount as needed.',
          'Select Continue to bays («К выбору бокса»). Under Bay and comment («Бокс и комментарий»), choose a workstation or assign it later. Fill in the order comment («Комментарий к заказу») and select Create order («Создать заказ»). Check the new card on the Shift screen.',
        ], images: [{ src: './media/wash-guide-intake-services.webp', width: 1372, height: 543, alt: 'Check-in screen showing wash services and the order total', caption: 'The total and duration update as services are selected.' }] },
        { id: 'draft', title: 'Resume an interrupted check-in', paragraphs: [
          'Select Exit check-in («Выйти из приёмки»), then Save draft («Сохранить черновик»). On the same device, open Shift («Смена») and choose Resume check-in («Продолжить приёмку»). If you lost your connection, reopen the form and finish saving once you reconnect.',
        ] },
      ], related: ['wash-queue', 'wash-booking', 'wash-order-progress', 'wash-catalog', 'wash-clients'],
    },
    {
      id: 'wash-booking', group: 'detail-booking', title: 'Book a car wash',
      summary: 'Choose a bay and time in the calendar or find a slot based on the duration of the selected services.',
      sections: [
        { id: 'calendar', title: 'Make a quick booking', steps: [
          'Open Bookings («Записи»). Choose a date and Day («День») or Week («Неделя»). The day view shows each bay. All day («Весь день») shows hours outside the branch’s schedule. The calendar uses Moscow time.',
          'Choose Book customer («Записать клиента») and set Bay («Бокс») and Time («Время»). You can also start in a calendar cell to prefill the bay and time. Enter the plate. Add the phone number, make and model, class, customer name, and comment if known.',
          'Select Book («Записать»). Verify the time in the calendar or select Open order («Открыть заказ») to review the saved card.',
        ], images: [{ src: './media/wash-guide-booking.webp', width: 1372, height: 549, alt: 'Daily car wash schedule with three bays', caption: 'The calendar shows each booking’s time and bay.' }] },
        { id: 'find-window', title: 'Find a slot for selected services', steps: [
          'Expand Find a time by service («Подобрать время по услугам»). Choose the vehicle category («Категория автомобиля»), select the services, and set quantities for repeatable items. The app adds their durations together.',
          'Under Available slots («Свободные окна»), set the earliest time («Не раньше») and choose a bay or Any («Любой»). Select a suitable slot and verify the date, time, and services before selecting Book («Записать»).',
        ] },
        { id: 'reschedule', title: 'Reschedule or check the vehicle in', steps: [
          'Open the booking, select Edit details («Изменить детали»), and update Bay («Бокс») and Booking date and time («Дата и время записи»). Choose Save details («Сохранить детали») and check the new slot. If the app warns about an overlap, verify that the bay can accept the vehicle at that time.',
          'When the vehicle arrives, select Check in vehicle («Принять автомобиль»). Verify the plate, services, and assignments in the check-in screen and select «Принять автомобиль» again to finish. The order appears on the Shift screen as Arrived («Приехал»).',
        ] },
      ], related: ['wash-quick-start', 'wash-queue', 'wash-order-journal'],
    },
    {
      id: 'wash-order-journal', group: 'detail-orders', title: 'The order and sales journal',
      summary: 'Find a wash by vehicle or customer, a sale by product, or an order by number.',
      sections: [
        { id: 'search-orders', title: 'Filter the journal', steps: [
          'Open Orders («Заказы»). Use the search field «Госномер, клиент, товар или № заказа». Choose All statuses («Все статусы») or select a specific status.',
          'Use the arrows to change dates or open the order calendar («Календарь заказов»). To set a range, select Period («Период») and Apply («Применить»). To search the entire journal, choose All dates («Все даты») or clear the date filter («Сбросить фильтр дат»).',
          'The date filter uses the appointment date for booked orders and the creation date for walk-ins and retail sales. Select a row to open the card.',
        ] },
        { id: 'states', title: 'Read the order statuses', paragraphs: [
          'Booked («Записан») marks a scheduled visit, Arrived («Приехал») marks a checked-in booking, Queued («В очереди») marks an order waiting for work, and In progress («В работе») marks a wash that has started. After completion, a balance shows as Due («К оплате») and an order with a zero total shows as Ready («Готов»). A fully paid order shows Paid («Оплачен») until it is Closed («Закрыт»).',
        ] },
      ], related: ['wash-order-progress', 'wash-payments', 'wash-retail-sale'],
    },
    {
      id: 'wash-order-progress', group: 'detail-orders', title: 'Assignments, washing, and completion',
      summary: 'Check the services and assignments, move the vehicle into a bay, and mark the work complete.',
      sections: [
        { id: 'start-work', title: 'Start work on the vehicle', steps: [
          'Open an order from Shift. Check Services («Услуги») and Order details («Детали заказа»). Choose Add services («Добавить услуги»), Assign bay («Назначить бокс»), or Assign staff («Назначить исполнителей») if the app asks for more details.',
          'When the vehicle is in the bay and the wash begins, select Confirm start («Подтвердить начало»). The card shows In progress («В работе») and a timer. Assign one employee to the whole order or assign employees to individual services.',
        ] },
        { id: 'edit-work', title: 'Update the services and finish the wash', steps: [
          'If the work changes, select Edit services («Изменить услуги»). Verify the class, services, goods, assignments («Исполнители»), and discounts («Скидки»), then select Save changes («Сохранить изменения»). To change the bay or comment, use Edit details («Изменить детали»).',
          'Select Finish wash («Завершить мойку»), then Confirm completion («Подтвердить завершение»). To reopen the job, select Return to work («Вернуть в работу») if available.',
          'If an unpaid visit is cancelled, choose Cancel order («Отменить заказ») when available and confirm with «Подтвердить отмену». The cancelled card remains in the journal.',
        ] },
        { id: 'corrections', title: 'Review changes after pickup', paragraphs: [
          'With permission to correct a closed order, Edit services («Изменить услуги») opens the service list for correction. After saving, check the new total and balance. The Edited after pickup marker («Изменён после выдачи») opens the history with the author, time, and before and after values («Было» and «Стало»).',
        ] },
      ], related: ['wash-quick-start', 'wash-order-journal', 'wash-payments'],
    },
    {
      id: 'wash-payments', group: 'detail-orders', title: 'Accept payment and close the order',
      summary: 'Record money received, complete payment, and verify that the order was closed.',
      sections: [
        { id: 'accept-payment', title: 'Take payment for the order', steps: [
          'In Payment («Оплата»), select Accept payment («Принять оплату»). Review the amount due («К оплате») and choose an available method. Enter the amount received in «Внесено, ₽» and select Confirm payment («Подтвердить оплату»).',
          'For a transfer or a permanent QR code, use Show number («Показать номер») or Show QR code («Показать QR-код») if configured. Check the bank receipt before confirming. With a connected terminal, select Pay («Оплатить») and wait for confirmation. Dynamic SBP payments use Create link («Создать ссылку»).',
        ], images: [{ src: './media/wash-guide-payment.webp', width: 526, height: 432, alt: 'Car wash payment form showing an amount of 600 rubles', caption: 'Choose the method and record the amount after receiving payment.' }] },
        { id: 'split-payment', title: 'Split payment into two parts', steps: [
          'Select Split payment («Смежный платёж»). Choose the first method and enter an amount below the balance. After receiving it, select Accept («Принять»).',
          'In Part 2 of 2 («Часть 2 из 2»), review the first payment and remaining balance. Choose the second method and confirm receipt. If interrupted, reopen the same order and continue.',
        ] },
        { id: 'handover', title: 'Close the order after work and payment', paragraphs: [
          'Full payment closes a completed wash order automatically. If it stays open, for example when the total is zero, select Close order («Закрыть заказ»). Check Closed («Закрыт») in the journal. Orders with a balance are available on the Shift screen and in the journal.',
          'Users with the required permission may see Edit payment method («Изменить способ оплаты») on closed orders. Select the payment, change its method, and choose Save («Сохранить»). The recorded amount is preserved.',
        ] },
      ], related: ['wash-order-progress', 'wash-retail-sale', 'wash-review', 'wash-payment-settings'],
    },
    {
      id: 'wash-stock', group: 'detail-stock', title: 'Items, balances, and stock movements',
      summary: 'Set up items for wash orders and retail sales, check free stock, and record movements.',
      sections: [
        { id: 'balances', title: 'Add an item and receive stock', steps: [
          'Open Inventory → Stock balances («Склад» → «Остатки»). Select a warehouse or All warehouses («Все склады») and search by item name or SKU. Review Stock («Остаток»), Reserved («В резерве»), and Available («Доступно»).',
          'Select Add item («Добавить товар»). Set Name («Название»), Type («Тип»), Unit of measure («Единица измерения»), and Sale price («Цена продажи»), then save. To increase stock, select Receive («Приход»). Choose the item and warehouse, enter the quantity and unit prices, and select Post («Провести»).',
        ], images: [{ src: './media/wash-guide-stock-balances.webp', width: 1372, height: 327, alt: 'Car wash stock balances and inventory actions', caption: 'Check available stock before adding an item to an order or sale.' }] },
        { id: 'movements', title: 'Write off or transfer available stock', steps: [
          'Under Movements («Движения»), select Write-off («Списание») for stock used outside an order or Transfer («Перемещение») to move it. Set the item, warehouse, quantity, and comment. For a transfer, choose a different Destination warehouse («Склад назначения»).',
          'Select Post («Провести») and check the log entry. Search by item, supplier, or order number. Use filters to narrow the list by warehouse or operation.',
        ] },
        { id: 'stock-in-order', title: 'Add a stock item to a wash order', paragraphs: [
          'At Car wash services («Услуги мойки») or in Edit services («Изменить услуги»), open Stock items («Товары со склада»). Select an item, warehouse, and quantity, then choose Add to order («Добавить в заказ»). Saving reserves the item. Completing the wash takes it out of stock. Verify the movements under Movements («Движения»).',
        ] },
      ], related: ['wash-retail-sale', 'wash-quick-start'],
    },
    {
      id: 'wash-retail-sale', group: 'detail-stock', title: 'Sell an item from stock',
      summary: 'Create a separate retail sale and record its payment without a vehicle check-in.',
      sections: [
        { id: 'basket', title: 'Build the sale', steps: [
          'From Shift («Смена»), select Sale («Продажа»). In Stock sale («Продажа со склада»), choose the warehouse and find the item. Add it to the selection («Выбрано»).',
          'Check the quantity, price, and total («Итого»). Select Go to payment («К оплате»). The sale opens with its own number.',
        ], images: [{ src: './media/wash-guide-retail.webp', width: 1440, height: 640, alt: 'Stock sale with an item selected and a checkout button', caption: 'Check the warehouse, quantity, and total before checkout.' }] },
        { id: 'sell', title: 'Accept payment and verify the sale', steps: [
          'Select Accept payment («Принять оплату»), choose the method, and confirm the amount received. If the card stays open after full payment, select Close sale («Закрыть продажу»).',
          'Find the sale by number or product name in Orders. In Finance, find the items under Sold items («Проданные товары»). To cancel an unpaid sale, use Cancel sale («Отменить продажу») when available and check the stock balance.',
        ] },
      ], related: ['wash-stock', 'wash-payments', 'wash-review'],
    },
    {
      id: 'wash-review', group: 'detail-finance', title: 'Review finances and export a report',
      summary: 'Verify payments, staff accruals, and expenses, then prepare a report for the chosen dates.',
      sections: [
        { id: 'period', title: 'Choose a period and review the totals', steps: [
          'Open Finance («Финансы»). Set the start and end dates («Начало периода» and «Конец периода») or select Today («Сегодня»). Check Receipts («Поступления») and Payments by method («Оплаты по способам»).',
          'Check Staff accruals («Начислено сотрудникам») against Staff pay («Зарплаты сотрудников»), and Operating expenses («Операционные расходы») against entries for the period. Total expenses («Расходы всего») combines those amounts. Profit («Прибыль») is receipts minus those expenses. Margin («Маржинальность») shows that profit as a share of receipts.',
          'To log a new expense, enter Description («Назначение») and Amount («Сумма, ₽»), then select Record expense («Записать расход»). For retail sales, review Sold items («Проданные товары»).',
        ] },
        { id: 'export', title: 'Download the report', steps: [
          'Select Export report («Выгрузить отчёт») and check the period on the Financial report («Финансовый отчёт»). The tables show order transactions, sold goods, accruals, and expenses for the selected dates when available.',
          'Select Download PDF («Скачать PDF») to review or share the report, or Download Excel («Скачать Excel») to reconcile it in a spreadsheet.',
        ], images: [{ src: './media/wash-guide-finance-report.webp', width: 846, height: 968, alt: 'Car wash financial report with PDF and Excel download buttons', caption: 'The preview shows totals and tables for the selected period.' }] },
      ], related: ['wash-payments', 'wash-retail-sale', 'wash-staff-pay'],
    },
    {
      id: 'wash-settings', group: 'detail-settings', title: 'Branch settings and working hours',
      summary: 'Check branch details, set the opening hours, and find the related car wash settings.',
      sections: [
        { id: 'overview', title: 'Find the setting you need', paragraphs: [
          'Settings («Настройки») includes Company details and working hours («Реквизиты и рабочие часы»), Classes and rates («Классы и тарифы»), Services («Услуги»), Bays («Боксы»), Staff («Сотрудники»), Discounts («Скидки»), Payment methods («Способы оплаты»), and available plugins. Visibility and editing depend on your permissions.',
        ] },
        { id: 'hours', title: 'Check opening and closing times', steps: [
          'Open Company details and working hours («Реквизиты и рабочие часы»). Verify the Company details panel («Реквизиты»). Set Opening («Открытие») and Closing («Закрытие») under Working hours («Часы работы»).',
          'Use Moscow time. A closing time before the opening time ends the shift the next day. Bookings are available around the clock until hours are set. Select Save working hours («Сохранить часы работы») and verify the displayed hours in Bookings («Записи»).',
        ] },
      ], related: ['wash-catalog', 'wash-bays', 'wash-booking', 'wash-payment-settings', 'wash-settings-plugins'],
    },
    {
      id: 'wash-catalog', group: 'detail-settings', title: 'Services, vehicle classes, and rates',
      summary: 'Organize services in folders, set their duration, and set prices for each vehicle class.',
      sections: [
        { id: 'services', title: 'Create a service', steps: [
          'Open Settings → Services («Настройки» → «Услуги»). Add a folder («Папка») if needed. Enter Name («Название»), choose Folder («Папка»), set Duration («Длительность»), and select Add service («Добавить услугу»).',
          'For a service that can be added more than once, turn on Repeat service («Повторять услугу»). Use the edit and duplicate controls to update a service’s name, duration, and location, or create a similar one.',
        ] },
        { id: 'rates', title: 'Set the class and its prices', steps: [
          'Open Classes and rates («Классы и тарифы»). Select Add class («Добавить класс») and optionally Add subclass («Добавить подкласс»). Open the relevant subclass or Class rates without subclass («Тарифы класса без подкласса») if available.',
          'Set the rate («Тариф, ₽») for each service offered for this category. Leave the field blank for a service that has no rate for the category. Choose Save rates («Сохранить тарифы») and check the service selection at check-in.',
        ] },
      ], related: ['wash-settings', 'wash-booking', 'wash-quick-start'],
    },
    {
      id: 'wash-bays', group: 'detail-settings', title: 'Car wash bays',
      summary: 'Set up the workstations that appear on the Shift screen and in the calendar.',
      sections: [
        { id: 'configure', title: 'Add or update a bay', steps: [
          'Open Settings → Bays («Настройки» → «Боксы»). Select Add bay («Добавить бокс») and enter a name («Название»). Use distinct names for active bays.',
          'Move the row with the arrows or select Disable («Отключить») to take a bay out of use. To restore it, select Enable («Включить»). Save and confirm the changes.',
          'Check the active bays on the Shift screen and in Bookings. Staff with permission can also open the list from the staff app.',
        ] },
      ], related: ['wash-queue', 'wash-booking', 'wash-staff-app'],
    },
    {
      id: 'wash-payment-settings', group: 'detail-settings', title: 'Payment methods, cash register, and discounts',
      summary: 'Set up the payment details and discounts staff can use in orders.',
      sections: [
        { id: 'methods', title: 'Set up transfers and QR payments', steps: [
          'Open Settings → Payment methods («Настройки» → «Способы оплаты»). For transfers, enter the transfer number («Номер для перевода») and Bank («Банк»). Cash is available without additional details.',
          'If QR payments («Оплата по QR-коду») are available, select Upload QR code («Загрузить QR-код») and choose a PNG, JPEG, or WebP from the bank. Choose Save payment methods («Сохранить способы оплаты»). At checkout, show the code to the customer and verify receipt.',
        ] },
        { id: 'cashdesk', title: 'Check the terminal and cash register', paragraphs: [
          'If the Cash register and receipts plugin («Касса и чеки») is connected, check the workstation status in its settings. The card payment action depends on the connection. For an external terminal, record the actual receipt and issue the receipt from the branch’s cash register.',
        ] },
        { id: 'discounts', title: 'Create a discount', steps: [
          'In Settings → Discounts («Настройки» → «Скидки»), select Add discount («Добавить скидку»), set a name and percentage, and save. At check-in, staff can apply it to a service or the order in Discounts. Check the final amount («Итого») before saving.',
        ] },
      ], related: ['wash-payments', 'wash-quick-start', 'wash-review'],
    },
    {
      id: 'wash-staff-cards', group: 'detail-staff', title: 'Car wash employee records',
      summary: 'Add an employee, enter their phone number and workdays, and make them available for assignments.',
      sections: [
        { id: 'employee', title: 'Add an employee', steps: [
          'Open Settings → Staff → Records («Настройки» → «Сотрудники» → «Карточки»). Select Add employee («Добавить сотрудника»). Enter the full name («ФИО сотрудника») and add a phone number («Телефон») and job title («Должность») if known.',
          'Choose a compensation plan («Мотивация»), set workdays («Рабочие дни»), and select Save employee («Сохранить сотрудника»). In a saved record, open Documents («Документы») and select Attach file («Прикрепить файл»). PDF, JPEG, PNG, and DOCX files up to 10 MB are supported.',
        ] },
        { id: 'change', title: 'Find an employee and update their status', steps: [
          'Search by name or phone, open the record, and save the changes. When an employee leaves, select Former employee («Уволен»), set the end date, and save. Past work and accruals remain visible for their respective periods.',
          'To enable access to the staff app, save the employee’s phone number and check App sign-in («Вход в приложение»). Share the link or code for their branch.',
        ] },
      ], related: ['wash-staff-pay', 'wash-staff-app', 'wash-order-progress'],
    },
    {
      id: 'wash-staff-pay', group: 'detail-staff', title: 'Compensation, earnings, and work history',
      summary: 'Set up compensation rules and reconcile recorded earnings with work performed.',
      sections: [
        { id: 'rules', title: 'Set compensation rules', steps: [
          'Open Settings → Staff → Compensation («Настройки» → «Сотрудники» → «Мотивация»). Select Add plan («Добавить мотивацию»), enter a name, and choose the basis («Основание»). Options include own completed services («Свои выполненные услуги»), order total («Сумма заказа»), goods revenue («Выручка за товары»), profit on goods («Прибыль с товаров»), and monthly salary («Оклад за месяц»).',
          'In When to accrue («Когда начислять»), choose Order ready («Заказ готов»), Order paid in full («Заказ полностью оплачен»), or Order closed («Заказ закрыт»). In Method («Способ начисления»), choose a fixed amount («Фиксированная сумма») or a percentage before or after a discount. For example, 10% of ₽900 after discount gives ₽90, while 10% of ₽1,000 before discount gives ₽100. A fixed monthly salary accrues at month-end.',
          'For more than one rule, select Add rule («Добавить правило»). Save the plan and choose it under Compensation («Мотивация») in the employee record. Assign the services the employee will perform when preparing an order.',
        ] },
        { id: 'earnings', title: 'Verify accruals', steps: [
          'Open Earnings («Заработок») or Work history («История работ»). Choose an employee («Сотрудник») and start and end dates. Check accruals against the work and order status.',
          'Select the order number to verify the employee, services, discount, and trigger. Period totals also appear in Finance under Staff pay («Зарплаты сотрудников»).',
        ] },
      ], related: ['wash-staff-cards', 'wash-order-progress', 'wash-review'],
    },
    {
      id: 'wash-staff-app', group: 'detail-devices', title: 'The car wash staff app on a phone',
      summary: 'Set up phone sign-in with a six-digit passcode. Check assigned work, bays, and accruals.',
      sections: [
        { id: 'grant', title: 'Give access to the correct branch', steps: [
          'In Settings → Staff («Настройки» → «Сотрудники»), open the active employee’s record and save their phone number («Телефон»). Under App sign-in («Вход в приложение»), choose Set up passcode («Настроить пароль»). Enter six digits in New passcode («Новый пароль») and select Save passcode («Сохранить пароль»). If SMS delivery is enabled, you can select Send passcode («Отправить пароль»).',
          'At the top, select Staff app («Приложение сотрудника»). Show the QR code, choose Copy link («Скопировать ссылку»), or share the branch code («Код филиала») for General sign-in («Общий вход»). The link and QR code open the sign-in form for that branch.',
        ] },
        { id: 'sign-in', title: 'Sign in and check assignments', steps: [
          'Open the link or enter the branch code. Enter your phone number («Номер телефона») and passcode («Пароль»). In My orders («Мои заказы»), choose All («Все»), In progress («В работе»), or Completed («Завершённые»). Open an order to check the vehicle, bay, status, and assigned services.',
          'In the menu, open Accruals («Начисления») and select a period. If Bays («Боксы») is available, it lists the branch’s workstations. To sign out, open Profile («Профиль») and choose Sign out («Выйти»).',
        ], images: [{ src: './media/wash-guide-staff-orders.webp', width: 412, height: 844, alt: 'Mobile car wash staff app with assigned orders', caption: 'My orders shows the employee’s assignments and the work timer.' }] },
        { id: 'recover', title: 'Restore access', paragraphs: [
          'In the employee record, verify the current phone number and passcode status. If needed, use Reset passcode («Сбросить пароль») or Disable access («Отключить доступ») and confirm. If the wrong branch opens on a phone, choose Switch branch («Сменить филиал») on the sign-in screen.',
        ] },
      ], related: ['wash-staff-cards', 'wash-staff-pay', 'wash-bays'],
    },
  ],
}
