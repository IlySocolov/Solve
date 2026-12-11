export const operationArticles = {
  ru: [
    {
      id: 'detailing-main-workday', group: 'detail-main', title: 'Рабочий день студии',
      summary: 'Начните смену с записей, проверьте автомобили на постах и подготовьте выдачу.',
      sections: [
        {
          id: 'dashboard', title: 'Экран «Главное»',
          paragraphs: [
            'В «Записях на сегодня» откройте визит клиента по номеру или автомобилю. В блоке «Записи» видны ближайшие визиты на другие даты.',
            'В «Автомобили в студии» собраны машины, которые ждут начала работ, уже в работе или на паузе. Сводка «В работе в студии» помогает заметить ожидание и просрочки.',
            'В блоке «Готовы к выдаче» откройте наряд и проверьте, уведомлён ли клиент и осталась ли сумма к оплате.',
          ],
          images: [{ src: './media/detailing-dashboard.webp', width: 1680, height: 1100, alt: 'Главный экран Solve с визитами и автомобилями в студии', caption: 'Рабочий экран демонстрационной студии.' }],
        },
        {
          id: 'start-visit', title: 'Как начать визит',
          steps: [
            'Для будущего визита нажмите «Создать запись» и подберите время в календаре.',
            'Для машины без записи нажмите «Принять машину». Когда клиент записан, откройте его визит и оформите приёмку в том же наряде.',
            'Если приёмку уже начали, проверьте «Черновики» и «Автомобили в студии». Сохранённый наряд будет отмечен как «Приёмка не завершена».',
          ],
        },
        {
          id: 'bay-cameras', title: 'Камеры на главном экране',
          paragraphs: [
            'Когда включён плагин «Камеры», под «Автомобили в студии», «Готовы к выдаче» и списками записей появляется блок «Камеры на постах». На карточках видны занятость, последний проезд и считанный госномер при наличии событий с камер.',
            'Если Solve нашёл связанный наряд, его можно открыть с карточки поста. Сообщения о расхождении госномера и потере сигнала видны в этом же блоке.',
          ],
          images: [{ src: './media/plugin-camera-workday.webp', width: 1680, height: 1149, alt: 'Главный экран студии с записями, нарядами и выделенным блоком «Камеры на постах».', caption: 'Блок камер под записями и нарядами на главном экране демонстрационной студии.' }],
        },
      ],
      related: ['detailing-main-intake', 'detailing-main-drafts', 'detailing-booking-create', 'detailing-orders-intake', 'detailing-plugin-cameras'],
    },
    {
      id: 'detailing-main-drafts', group: 'detail-main', title: 'Сохранить и продолжить приёмку',
      summary: 'Вернитесь к незавершённой форме с экрана «Главное» и завершите сохранение после восстановления связи.',
      sections: [
        {
          id: 'save-draft', title: 'Сохранить незаполненную форму',
          steps: [
            'Если надо прерваться, нажмите «Главное» в верхней части формы. Если есть изменения, появится «Выйти из приёмки?».',
            'Нажмите «Сохранить и выйти». Если данных достаточно для создания наряда и фото загрузились, новый визит появится в «Автомобили в студии» со статусом «В очереди» и пометкой «Приёмка не завершена». Изменения существующего наряда сохраняются в нём.',
            'Если форма сохранилась как черновик, откройте её в «Черновиках» на экране «Главное» и продолжите. Для уже записанной машины откройте существующий визит.',
          ],
        },
        {
          id: 'offline-draft', title: 'Продолжить после потери связи',
          paragraphs: ['Если Solve сообщает «Черновик сохранён на устройстве», продолжите на том же компьютере или телефоне. Когда связь восстановится, дождитесь синхронизации черновика и фото, откройте форму и завершите сохранение.'],
          notes: ['Если наряд обновился на другом устройстве, приложение может сохранить правки прежней версии отдельно. Перед сохранением сравните их с актуальным нарядом.'],
        },
      ],
      related: ['detailing-main-intake', 'detailing-devices-phone-tablet', 'detailing-orders-journal'],
    },
    {
      id: 'detailing-main-navigation', group: 'detail-main', title: 'Поиск, уведомления и поддержка',
      summary: 'Найдите запись в приложении, откройте событие и передайте обращение поддержке Solve.',
      sections: [
        {
          id: 'app-search', title: 'Поиск внутри приложения',
          steps: [
            'Нажмите лупу вверху рабочего окна или используйте Ctrl+K. Можно искать страницу, наряд или данные клиента в пределах вашего доступа.',
            'Откройте подходящий результат. Для поиска только в журнале нарядов пользуйтесь лупой внутри «Заказов» и фильтрами журнала.',
          ],
        },
        {
          id: 'notifications', title: 'Уведомления',
          paragraphs: ['Колокольчик открывает историю уведомлений. Состав событий зависит от вашей роли и подключённых функций. Нажмите уведомление, если из него можно перейти в наряд, заявку или нужный раздел.'],
        },
        {
          id: 'support', title: 'Обращение в поддержку',
          steps: [
            'Откройте «Чат с поддержкой» значком гарнитуры, если он доступен вашей роли.',
            'Укажите филиал, раздел, действие и результат. Если вопрос о наряде, добавьте его номер. Снимок экрана можно приложить через кнопку «Прикрепить файл или скриншот».',
            'Чтобы подключить плагин, укажите, в каком филиале и для какой задачи он нужен. После подтверждения поддержки вернитесь к настройкам плагина.',
          ],
        },
      ],
      related: ['detailing-orders-journal', 'detailing-settings-plugins'],
    },
    {
      id: 'detailing-orders-journal', group: 'detail-orders', title: 'Найти наряд в журнале',
      summary: 'Отфильтруйте заказ-наряды по дате открытия и статусу или найдите нужный по номеру, клиенту и машине.',
      sections: [
        {
          id: 'search', title: 'Поиск по номеру или клиенту',
          steps: [
            'Откройте «Заказы». В «Заказах-нарядах» нажмите лупу «Поиск по заказам». Введите госномер, VIN, имя клиента или номер наряда.',
            'Проверьте выбранную дату и статус, если строка не найдена. Нажмите номер или строку нужного наряда, чтобы открыть его.',
          ],
          images: [{ src: './media/manual-order-journal.webp', width: 1334, height: 199, alt: 'В журнале выделены дата, статус и поиск по нарядам.', caption: 'В журнале выделены дата, статус и поиск по нарядам.' }],
        },
        {
          id: 'filters', title: 'День, период и статус',
          steps: [
            'Стрелки рядом с датой меняют день. Нажмите значок календаря, чтобы выбрать конкретное число. Подпись текущей даты возвращает к сегодняшним заказам.',
            'Чтобы проверить несколько дней, откройте календарь, выберите «Период», задайте начало и конец и нажмите «Применить». Журнал фильтрует по дате открытия наряда.',
            'Выберите нужное состояние в списке «Все статусы». Например, «Готов» оставит наряды с завершёнными работами, которые ещё можно выдать.',
          ],
        },
        {
          id: 'columns', title: 'Как читать строки журнала',
          paragraphs: ['В строке видны номер, статус, клиент и телефон при наличии, даты открытия и закрытия, машина, стоимость и мастер. Итог по должнику имеет отметку «Остаток». При финансовом доступе видны «Прибыль» и отметка о возврате.'],
          notes: ['Для новой машины без записи используйте «Принять машину» в разделе «Главное». Для будущего визита начните с графика «Записи».'],
        },
      ],
      related: ['detailing-orders-intake', 'detailing-orders-documents', 'detailing-booking-calendar'],
    },
    {
      id: 'detailing-orders-intake', group: 'detail-orders', title: 'Провести заказ от приёмки до выдачи',
      summary: 'Меняйте статус по фактическому ходу работ и фиксируйте передачу машины клиенту.',
      sections: [
        {
          id: 'accept', title: 'Перевести запись в очередь',
          steps: [
            'Откройте имеющийся визит или начните приёмку с «Главное». Заполните данные клиента и автомобиля, схему осмотра, общие фото и согласованные услуги.',
            'Нажмите «Принять автомобиль» или «Сохранить приёмку» в уже открытом наряде. Машина появится в очереди до начала работ. Если рядом стоит «Приёмка не завершена», откройте наряд и завершите приёмку.',
          ],
        },
        {
          id: 'work', title: 'В работе, ожидание и готовность',
          steps: [
            'Когда мастер приступил, нажмите «Начать работу» и подтвердите переход. Сверьте исполнителей, пост, плановую готовность и согласованные позиции.',
            'Если работы приостановились, нажмите «Поставить в ожидание», заполните «Причина ожидания» и сохраните. Когда мастер продолжит, нажмите «Продолжить работу».',
            'Выдайте зарезервированные материалы и обработайте позиции, ожидающие согласования. Нажмите «Завершить работу», чтобы перевести наряд в «Готов». Если нужны дополнительные работы, используйте «Вернуть в работу» и согласуйте новые позиции.',
          ],
        },
        {
          id: 'delivery', title: 'Уведомление клиента и выдача',
          steps: [
            'Сообщите клиенту о готовности и отметьте «Клиент уведомлён». В наряде сохранится отметка со временем.',
            'При передаче машины нажмите «Выдать автомобиль». Сверьте остаток. Если принимаете оплату, выберите сумму и способ, дождитесь подтверждения подключённого платежа и завершите выдачу.',
            'Подтвердите «Отметить выдачу» или «Выдать с долгом», если приложение показывает этот вариант и остаток действительно сохраняется. Проверьте статус «Выдан» и при необходимости распечатайте акт.',
          ],
        },
        {
          id: 'cancellation', title: 'Отмена заказа',
          paragraphs: ['Если заказ отменён и доступна кнопка «Отменить заказ», нажмите её и подтвердите. Для заказа с принятой оплатой сначала проверьте расчёты и доступные действия во вкладке «Оплаты». Отменённый наряд остаётся в журнале со своим статусом.'],
        },
      ],
      related: ['detailing-main-intake', 'detailing-orders-works', 'detailing-orders-documents', 'detailing-finance-payments'],
    },
    {
      id: 'detailing-orders-works', group: 'detail-orders', title: 'Работы, материалы и согласование',
      summary: 'Уточните состав заказа, согласуйте дополнительные работы и отметьте выдачу материалов.',
      sections: [
        {
          id: 'edit-items', title: 'Изменить состав работ',
          steps: [
            'В открытом наряде на вкладке «Наряд» найдите «Услуги и материалы». Можно добавить «Услуги» из каталога, выбрать «Материалы» со склада или оформить разовую работу через «+».',
            'Уточните «Кол-во» и при наличии прав цену. Проверьте длительность и новый итог, затем сохраните изменения приёмки.',
          ],
          notes: ['Изменение длительности и количества согласованных услуг влияет на расчёт готовности. Проверьте обещанное клиенту время.'],
        },
        {
          id: 'approval', title: 'Согласовать дополнительные работы',
          steps: [
            'У новой услуги в наряде «В работе» появится «Ждёт согласования». Раскройте строку согласования, заполните «Причина допработ» и, при наличии, прикрепите «Фото дефекта» из наряда.',
            'Сохраните изменения. Если нужно отправить смету, нажмите «Создать ссылку для клиента», затем «Скопировать ссылку». Передайте её клиенту и сверяйте срок действия, показанный рядом со ссылкой.',
            'После решения клиента проверьте «Согласование позиции». При ручной отметке выберите «Подтверждено», «Отклонено» или «Отложено до следующего визита». Для ручного подтверждения заполните «Кто подтвердил», если это поле открыто.',
          ],
          notes: ['Ожидающие согласования, отклонённые и отложенные позиции не входят в оплачиваемый состав. Перед завершением проверьте решения по оставшимся работам.'],
        },
        {
          id: 'issue-stock', title: 'Взять зарезервированный материал',
          paragraphs: ['Сохранённые позиции со склада могут показывать «В резерве» и «Выдано». Когда берёте материал для работы, откройте строку, нажмите «Выдать со склада» при наличии этой кнопки и подтвердите. Склад отразит выдачу в журнале движений.'],
        },
      ],
      related: ['detailing-intake-items', 'detailing-stock-order-reserves', 'detailing-stock-movements', 'detailing-orders-intake'],
    },
    {
      id: 'detailing-orders-documents', group: 'detail-orders', title: 'Вкладки наряда, документы и история',
      summary: 'Переключайтесь между рабочей формой, документами, событиями и оплатами сохранённого наряда.',
      sections: [
        {
          id: 'documents', title: 'Где что находится',
          paragraphs: [
            '«Наряд» содержит приёмку, схему кузова, фото, услуги и материалы, исполнителей и сроки. «Документы» открывает печатные формы по сохранённому заказу.',
            '«История» показывает события, а «Оплаты» — поступления, возвраты и задолженность. Вкладка оплат зависит от прав. Чтобы подготовить документ из новых данных, сначала сохраните изменения.',
          ],
        },
        {
          id: 'history', title: 'Читать историю наряда',
          steps: [
            'Откройте «История» и найдите событие по времени и типу. Здесь видны создание, изменение сроков и статуса, фотографии, складские операции и расчёты, которые были записаны по этому наряду.',
            'Сверьте автора и сведения события, если они указаны. Для копии документа откройте «Документы» и проверьте «Сохранённые версии».',
          ],
        },
        {
          id: 'closed', title: 'Открыть выданный наряд',
          paragraphs: ['Из журнала или истории визитов можно открыть выданный заказ, проверить сохранённые детали и распечатать форму. Форма приёмки у закрытого заказа предназначена для просмотра. Для остатка по оплате откройте вкладку «Оплаты» с нужными правами.'],
        },
      ],
      related: ['detailing-intake-documents-payment', 'detailing-settings-organization', 'detailing-finance-payments'],
    },
    {
      id: 'detailing-finance-period', group: 'detail-finance', title: 'Сверка финансов и выгрузка отчёта',
      summary: 'Сверьте деньги за период по датам операций и отдельно проверьте маржу выданных нарядов.',
      sections: [
        {
          id: 'period', title: 'Выбрать период',
          steps: [
            'Откройте «Финансы» с учётной записью, у которой есть доступ. Задайте «Начало периода» и «Конец периода» или нажмите «Сегодня».',
            'Для быстрой сверки в календаре можно выбрать «Этот месяц», «Прошлый месяц» или «Этот квартал». Границы периода учтены по московскому времени.',
          ],
          images: [{ src: './media/guide-finance.webp', width: 1384, height: 495, alt: 'Поля дат, сводка за период и кнопка «Выгрузить отчёт».', caption: 'Поля дат, сводка за период и кнопка «Выгрузить отчёт».' }],
        },
        {
          id: 'totals', title: 'Поступления, возвраты, расходы и разница',
          paragraphs: ['«Поступления» суммируют записанные оплаты в выбранных датах. «Возвраты» и «Расходы» — операции по их собственным датам. «Разница» получается, если из поступлений вычесть возвраты и расходы. В «Оплаты по способам» показаны поступления по каждому способу.'],
        },
        {
          id: 'margin', title: 'Маржа по закрытым нарядам',
          paragraphs: ['Раскройте «Маржа по закрытым нарядам». Этот блок берёт наряды, выданные в выбранном периоде. Сверьте выручку, известную себестоимость и маржу по работам и материалам. Если часть затрат не заполнена, приложение показывает это под таблицей. «Оплачено» и «Долг клиентов» помогают отдельно сверить расчёты по этим заказам.'],
        },
        {
          id: 'export', title: 'Сохранить отчёт',
          steps: ['Нажмите «Выгрузить отчёт» и проверьте период в окне отчёта.', 'Для таблицы выберите «Выгрузить CSV». Для бумажного экземпляра или файла выберите «Печать / PDF» и нужное действие в окне печати.'],
        },
      ],
      related: ['detailing-finance-payments', 'detailing-finance-expense', 'detailing-orders-journal', 'detailing-staff-payouts'],
    },
    {
      id: 'detailing-finance-payments', group: 'detail-finance', title: 'Оплата, возврат и отмена ошибочной записи',
      summary: 'Проверьте остаток по наряду и выберите действие в зависимости от того, поступали ли деньги.',
      sections: [
        {
          id: 'payment', title: 'Записать полученную оплату',
          steps: [
            'Откройте вкладку «Оплаты» сохранённого наряда. Сверьте «Поступило» и «Долг». Если есть доступ и осталась сумма, нажмите «Записать оплату».',
            'Выберите сумму и способ. Наличные и перевод позволяют записать всю сумму или часть. Доступность карты и СБП зависит от настроек филиала. Для заказа на организацию используется «По счёту».',
            'После подтверждения проверьте, что платёж появился в списке и остаток изменился. Если платёж проходит через подключённое оборудование или СБП, дождитесь результата операции.',
          ],
        },
        {
          id: 'refund', title: 'Оформить возврат',
          steps: [
            'В меню «Действия с оплатой» выберите «Оформить возврат». Если приложение попросит, выберите исходный платёж.',
            'Укажите сумму в пределах доступного остатка исходного платежа и «Причина возврата». Нажмите «Записать возврат» и проверьте его строку в наряде.',
          ],
          notes: ['Для платежей, принятых через связанный терминал или динамическую СБП, применяйте предусмотренный подключением порядок возврата. Ручное действие доступно для подходящих платежей.'],
        },
        {
          id: 'void', title: 'Исправить ошибочно записанный платёж',
          paragraphs: ['При наличии нужного права откройте «Действия с оплатой» → «Отменить платёж». Выберите запись и подтвердите паролем текущей учётной записи. Платёж с возвратом отменить нельзя. Если деньги действительно были получены и их возвращают клиенту, оформите возврат.'],
        },
      ],
      related: ['detailing-intake-documents-payment', 'detailing-finance-period', 'detailing-settings-plugins'],
    },
    {
      id: 'detailing-finance-expense', group: 'detail-finance', title: 'Записать расход студии',
      summary: 'Добавьте отдельный расход и убедитесь, что он отражён в отчёте.',
      sections: [
        {
          id: 'record', title: 'Добавить и проверить расход',
          steps: [
            'Откройте «Финансы» → «Расходы». Укажите «Назначение» и «Сумма, ₽». Например, запишите оплату доставки материалов.',
            'Нажмите «Записать расход». Проверьте, что операция появилась в списке с сегодняшней датой и нужной суммой.',
            'Откройте отчёт за день операции и сверьте строку. Получение товара и изменение его остатков проверяйте отдельно в разделе «Склад».',
          ],
        },
      ],
      related: ['detailing-finance-period', 'detailing-stock-movements', 'detailing-stock-procurements'],
    },
  ],
  en: [
    {
      id: 'detailing-main-workday', group: 'detail-main', title: 'The studio workday',
      summary: 'Start with upcoming bookings, check vehicles on the bays, and prepare vehicles for pickup.',
      sections: [
        {
          id: 'dashboard', title: 'The dashboard',
          paragraphs: [
            'Under Today’s bookings («Записи на сегодня»), open a visit by order number or vehicle. Upcoming bookings («Записи») lists scheduled visits on later dates.',
            'Vehicles in the studio («Автомобили в студии») lists queued, active, and paused jobs. The studio summary helps you spot holds and overdue work.',
            'Under Ready for pickup («Готовы к выдаче»), open the order and check if the customer was notified and whether a balance remains.',
          ],
          images: [{ src: './media/detailing-dashboard.webp', width: 1680, height: 1100, alt: 'Solve dashboard with bookings and vehicles in the studio', caption: 'The dashboard in the demo studio.' }],
        },
        {
          id: 'start-visit', title: 'Start a visit',
          steps: ['For a future visit, select Create booking («Создать запись») and choose a time in the calendar.', 'For a walk-in, select Check in vehicle («Принять машину»). For a booked visit, continue check-in in the existing order.', 'If check-in was started already, check Drafts («Черновики») and Vehicles in the studio («Автомобили в студии»). A saved order has a Check-in incomplete («Приёмка не завершена») label.'],
        },
        {
          id: 'bay-cameras', title: 'Bay cameras on the dashboard',
          paragraphs: [
            'When the Cameras plugin is enabled, Bay cameras («Камеры на постах») appears below the appointments and work order lists on the dashboard. With camera events connected, each bay card shows its occupancy, the latest vehicle passage, and the recognized plate.',
            'When Solve finds a related work order, you can open it from the bay card. Plate mismatches and lost signals appear in the same panel.',
          ],
          images: [{ src: './media/plugin-camera-workday.webp', width: 1680, height: 1149, alt: 'Studio dashboard showing appointments, work orders, and the highlighted Bay cameras panel.', caption: 'Bay cameras below appointments and work orders on the demo studio dashboard.' }],
        },
      ],
      related: ['detailing-main-intake', 'detailing-main-drafts', 'detailing-booking-create', 'detailing-orders-intake', 'detailing-plugin-cameras'],
    },
    {
      id: 'detailing-main-drafts', group: 'detail-main', title: 'Save and resume check-in',
      summary: 'Reopen an incomplete check-in from the dashboard and finish saving after reconnecting.',
      sections: [
        {
          id: 'save-draft', title: 'Save an incomplete form',
          steps: ['Select the dashboard («Главное») at the top of the form. Unsaved changes open the exit confirmation («Выйти из приёмки?»).', 'Select Save and exit («Сохранить и выйти»). If the form has enough data for a work order and its photos have uploaded, the new visit appears under Vehicles in the studio («Автомобили в студии») as Queued («В очереди») with a Check-in incomplete («Приёмка не завершена») label. Edits to existing work orders are saved there.', 'If the form was saved as a draft, reopen it under Drafts («Черновики») on the dashboard. For a booked vehicle, open the existing visit.'],
        },
        {
          id: 'offline-draft', title: 'Resume after losing connection',
          paragraphs: ['If Solve shows that the draft was saved on this device («Черновик сохранён на устройстве»), continue on the same computer or phone. After reconnecting, wait for the draft and photos to sync, then reopen the form and finish saving.'],
          notes: ['If the work order was updated on another device, the app may keep your edits in a separate draft. Review them against the current work order before saving.'],
        },
      ],
      related: ['detailing-main-intake', 'detailing-devices-phone-tablet', 'detailing-orders-journal'],
    },
    {
      id: 'detailing-main-navigation', group: 'detail-main', title: 'Search, notifications, and support',
      summary: 'Find a record in the app, open an event, or contact Solve support.',
      sections: [
        {
          id: 'app-search', title: 'Search inside the app',
          steps: ['Select the search icon at the top of the workspace or press Ctrl+K. You can search pages, work orders, and customer data available to your role.', 'Open the matching result. To search only the work order journal, use its own search and filters.'],
        },
        {
          id: 'notifications', title: 'Notifications',
          paragraphs: ['Select the bell to open notification history. Events depend on your role and enabled features. Select a notification to go to its work order, lead, or section when a link is available.'],
        },
        {
          id: 'support', title: 'Contact support',
          steps: ['Open Support chat («Чат с поддержкой») using the headset icon if your role has access.', 'Include the branch, section, action, and result. For a work order issue, give its number. Use Attach a file or screenshot («Прикрепить файл или скриншот») for an example.', 'To request a plugin, give the branch and describe what you need it for. Once support confirms access, return to that plugin’s settings.'],
        },
      ],
      related: ['detailing-orders-journal', 'detailing-settings-plugins'],
    },
    {
      id: 'detailing-orders-journal', group: 'detail-orders', title: 'Find a work order in the journal',
      summary: 'Filter by creation date and status or search by order number, customer, or vehicle.',
      sections: [
        {
          id: 'search', title: 'Search by number or customer',
          steps: ['Open Work orders («Заказы») and select the order search icon («Поиск по заказам»). Enter a plate, VIN, customer name, or order number.', 'Check the selected date and status if the row is missing. Select the matching row or its number to open the order.'],
          images: [{ src: './media/manual-order-journal.webp', width: 1334, height: 199, alt: 'Date, status, and search controls are highlighted in the work order journal.', caption: 'Date, status, and search controls are highlighted in the work order journal.' }],
        },
        {
          id: 'filters', title: 'Day, date range, and status',
          steps: ['Use the arrows to go one day at a time or the calendar to select a date. The date label takes you back to today’s orders.', 'For several days, open the calendar, select Date range («Период»), set the dates, and select Apply («Применить»). The filter uses the date the order was opened.', 'Choose a status from All statuses («Все статусы»). For example, Ready («Готов») finds orders with completed work that can be handed over.'],
        },
        {
          id: 'columns', title: 'Read the journal rows',
          paragraphs: ['The journal shows the number, status, customer and phone when available, opening and closing dates, vehicle, amount, and technician. Outstanding orders show a balance («Остаток»). Financial access also shows profit («Прибыль») and refund markers.'],
          notes: ['For a walk-in, use Check in vehicle («Принять машину») on the dashboard. For a future visit, start in Bookings («Записи»).'],
        },
      ],
      related: ['detailing-orders-intake', 'detailing-orders-documents', 'detailing-booking-calendar'],
    },
    {
      id: 'detailing-orders-intake', group: 'detail-orders', title: 'Take a work order from check-in through pickup',
      summary: 'Update the status as work progresses and record the handover to the customer.',
      sections: [
        {
          id: 'accept', title: 'Booked to Queued',
          steps: ['Open the existing visit or start check-in on the dashboard. Fill in the customer and vehicle, inspection, overall photos, and approved services.', 'Select Check in vehicle («Принять автомобиль») or Save check-in («Сохранить приёмку») on an existing order. The vehicle moves into the queue until work begins. If it has a Check-in incomplete («Приёмка не завершена») label, reopen the order and complete check-in.'],
        },
        {
          id: 'work', title: 'In progress, on hold, and ready',
          steps: ['When the technician starts, select Start work («Начать работу») and confirm. Check assignees, bay, readiness time, and approved items.', 'To pause, select Put on hold («Поставить в ожидание»), specify a reason («Причина ожидания»), and save. Use Resume work («Продолжить работу») when work resumes.', 'Issue reserved materials and resolve any pending approvals. Select Finish work («Завершить работу») when the vehicle is ready. If more work is needed, select Return to work («Вернуть в работу») and obtain approval for the new items.'],
        },
        {
          id: 'delivery', title: 'Notify the customer and hand over the vehicle',
          steps: ['Contact the customer and record it with Customer notified («Клиент уведомлён»). The order stores the time of this action.', 'At pickup, select Hand over vehicle («Выдать автомобиль») and check the balance. If you collect payment, choose the amount and method, and wait for confirmation when an integration processes the payment.', 'Confirm handover («Отметить выдачу») or use Handover with balance («Выдать с долгом») if it is available and the customer still owes money. Check the Handed over status («Выдан») and print the release document if required.'],
        },
        {
          id: 'cancellation', title: 'Cancel a work order',
          paragraphs: ['If work is canceled and Cancel order («Отменить заказ») is available, select it and confirm. For an order with a recorded payment, check the Payments tab and its available actions first. The canceled order remains in the journal.'],
        },
      ],
      related: ['detailing-main-intake', 'detailing-orders-works', 'detailing-orders-documents', 'detailing-finance-payments'],
    },
    {
      id: 'detailing-orders-works', group: 'detail-orders', title: 'Work, materials, and approvals',
      summary: 'Update the work order, get approval for extra services, and issue reserved materials.',
      sections: [
        {
          id: 'edit-items', title: 'Update the work items',
          steps: ['On the Work order tab («Наряд»), open Services and materials («Услуги и материалы»). Use Services («Услуги») for catalog work, Materials («Материалы») for stock, or «+» for a one-off service.', 'Check quantities («Кол-во») and, with the required permissions, prices. Check duration and the new total, then save.'],
          notes: ['Changing the duration or quantity of an approved service affects the estimate. Check the readiness time promised to the customer.'],
        },
        {
          id: 'approval', title: 'Get approval for extra work',
          steps: ['A new service on an in-progress order is Pending approval («Ждёт согласования»). Open the item’s approval details. Record the reason («Причина допработ») and attach an existing defect photo («Фото дефекта») if available.', 'Save, then select Create customer link («Создать ссылку для клиента») and Copy link («Скопировать ссылку») if you need to share the estimate. Check the expiry displayed beside the link.', 'After the customer decides, check Item approval («Согласование позиции»). For a manual decision, select Approved («Подтверждено»), Declined («Отклонено»), or Deferred until the next visit («Отложено до следующего визита»). Fill in who approved it («Кто подтвердил») when the field appears.'],
          notes: ['Pending, declined, and deferred items are excluded from the billable work. Review outstanding decisions before finishing.'],
        },
        {
          id: 'issue-stock', title: 'Issue a reserved material',
          paragraphs: ['Saved stock items can show Reserved («В резерве») and Issued («Выдано»). Once you take the stock for the job, select Issue from stock («Выдать со склада») on the item when available and confirm. The stock movement is logged.'],
        },
      ],
      related: ['detailing-intake-items', 'detailing-stock-order-reserves', 'detailing-stock-movements', 'detailing-orders-intake'],
    },
    {
      id: 'detailing-orders-documents', group: 'detail-orders', title: 'Work order tabs, documents, and history',
      summary: 'Switch between the saved work order, its documents, events, and payments.',
      sections: [
        {
          id: 'documents', title: 'What each tab contains',
          paragraphs: ['Work order («Наряд») contains the check-in, diagram, photos, items, assignees, and timing. Documents («Документы») opens printable forms for the saved order.', 'History («История») shows events, and Payments («Оплаты») shows receipts, refunds, and debt. Payment visibility depends on your role. Save new data before preparing a document from it.'],
        },
        {
          id: 'history', title: 'Read the work order history',
          steps: ['Open History and find the event by time or type. The list records creation, timing and status changes, photos, inventory operations, and recorded payments on this order.', 'Check the actor and event details when shown. For a saved document, open Documents and check Saved versions («Сохранённые версии»).'],
        },
        {
          id: 'closed', title: 'Open a handed-over work order',
          paragraphs: ['Open the order from the journal or visit history to review its saved details and print a form. The closed check-in form is for viewing. Use Payments for outstanding amounts if your role has access.'],
        },
      ],
      related: ['detailing-intake-documents-payment', 'detailing-settings-organization', 'detailing-finance-payments'],
    },
    {
      id: 'detailing-finance-period', group: 'detail-finance', title: 'Review finances and export a report',
      summary: 'Review cash movements by transaction date and separately check margins on handed-over work orders.',
      sections: [
        {
          id: 'period', title: 'Choose a reporting period',
          steps: ['Open Finance («Финансы») with a role that has access. Set the period start («Начало периода») and end («Конец периода»), or select Today («Сегодня»).', 'The date picker also offers This month («Этот месяц»), Last month («Прошлый месяц»), and This quarter («Этот квартал»). Date boundaries use Moscow time.'],
          images: [{ src: './media/guide-finance.webp', width: 1384, height: 495, alt: 'Date fields, the period summary, and the Export report button.', caption: 'Date fields, the period summary, and the Export report button.' }],
        },
        {
          id: 'totals', title: 'Receipts, refunds, expenses, and net amount',
          paragraphs: ['Receipts («Поступления») totals recorded payments in the period. Refunds («Возвраты») and Expenses («Расходы») use their own transaction dates. Net amount («Разница») is receipts minus refunds and expenses. Payments by method («Оплаты по способам») breaks down incoming payments by method.'],
        },
        {
          id: 'margin', title: 'Margin on closed work orders',
          paragraphs: ['Expand Margin on closed work orders («Маржа по закрытым нарядам»). It uses orders handed over in the selected period. Review revenue, recorded costs, and margins for work and materials. The app flags missing cost data. Paid and Customer debt separately show what was paid and what remains due on those orders.'],
        },
        {
          id: 'export', title: 'Export the report',
          steps: ['Select Export report («Выгрузить отчёт») and review the period in the report window.', 'Choose Export CSV («Выгрузить CSV») for a spreadsheet or Print / PDF («Печать / PDF») to print or save a PDF.'],
        },
      ],
      related: ['detailing-finance-payments', 'detailing-finance-expense', 'detailing-orders-journal', 'detailing-staff-payouts'],
    },
    {
      id: 'detailing-finance-payments', group: 'detail-finance', title: 'Record a payment, refund, or void',
      summary: 'Check the balance and use the appropriate action for money received or an incorrect entry.',
      sections: [
        {
          id: 'payment', title: 'Record a payment',
          steps: ['Open Payments («Оплаты») in a saved work order. Check Received («Поступило») and Balance due («Долг»). If your role can accept payment and a balance remains, select Record payment («Записать оплату»).', 'Enter the amount and method. Cash and bank transfer can cover all or part of the balance. Card and SBP depend on branch integrations. Orders for organizations use Invoice («По счёту»).', 'After confirming, check the payment list and remaining balance. Wait for the result when using a connected terminal or SBP.'],
        },
        {
          id: 'refund', title: 'Record a refund',
          steps: ['Open Payment actions («Действия с оплатой») and select Refund («Оформить возврат»). Select the original payment if prompted.', 'Enter an amount up to the remaining refundable balance and the refund reason («Причина возврата»). Select Record refund («Записать возврат») and verify the resulting entry.'],
          notes: ['Use the refund procedure for the integration on payments processed by a connected terminal or dynamic SBP. The manual action is available on eligible payments.'],
        },
        {
          id: 'void', title: 'Correct an incorrectly recorded payment',
          paragraphs: ['With the required permission, open Payment actions and select Void payment («Отменить платёж»). Choose the entry and confirm with your own account password. A payment with a refund cannot be voided. If money was received and is being returned, record a refund.'],
        },
      ],
      related: ['detailing-intake-documents-payment', 'detailing-finance-period', 'detailing-settings-plugins'],
    },
    {
      id: 'detailing-finance-expense', group: 'detail-finance', title: 'Record a studio expense',
      summary: 'Record a separate expense and check the resulting report entry.',
      sections: [
        {
          id: 'record', title: 'Record and verify the expense',
          steps: ['Open Finance («Финансы») → Expenses («Расходы»). Enter the purpose («Назначение») and amount («Сумма, ₽»). For example, record material delivery costs.', 'Select Record expense («Записать расход»). Check the new row for today’s date and the right amount.', 'Open the report for the date of the transaction and verify the row. Confirm receipt of goods and any stock changes separately in Inventory («Склад»).'],
        },
      ],
      related: ['detailing-finance-period', 'detailing-stock-movements', 'detailing-stock-procurements'],
    },
  ],
}
