export const staffArticles = {
  ru: [
    {
      id: 'detailing-staff-cards', group: 'detail-staff', title: 'Карточки сотрудников',
      summary: 'Создайте карточку для назначений в студии, укажите регулярные рабочие дни и прикрепите документы.',
      sections: [
        { id: 'create', title: 'Добавить сотрудника', steps: [
          'Откройте «Сотрудники» → «Карточки сотрудников» и нажмите «Добавить». Укажите «ФИО сотрудника» и выберите «Роль сотрудника». В стандартном списке есть «Управляющий», «Администратор», «Мастер-приёмщик» и «Мастер».',
          'Укажите «Телефон», если сотруднику нужен вход в приложение. При необходимости заполните «Подразделение», «Бригада» и «Мотивация». Отметьте «Рабочие дни недели» для регулярного графика и нажмите «Сохранить».',
          'Чтобы вернуться к карточке, введите имя, должность или телефон в поле поиска. Список можно сузить по статусу, подразделению и бригаде.',
        ], notes: ['Поле «Роль сотрудника» описывает должность в студии. Права на вход в филиал по приглашению настраивает владелец в «Доступах команды».'],
          images: [{ src: './media/guide-staff.webp', width: 498, height: 682, alt: 'Список сотрудников, кнопка «Добавить» и вход в настройки вспомогательного аккаунта.', caption: 'Список сотрудников, кнопка «Добавить» и вход в настройки вспомогательного аккаунта.' }],
        },
        { id: 'documents', title: 'Прикрепить документ', steps: [
          'Откройте сохранённую карточку. В блоке «Документы» нажмите «Прикрепить файл». Поддерживаются PDF, JPEG, PNG и DOCX до 10 МБ на файл.',
          'Нажмите «Скачать», чтобы получить копию. Чтобы убрать лишний файл, нажмите «Удалить», затем «Удалить файл».',
        ] },
        { id: 'employment-status', title: 'Обновить статус сотрудника', steps: [
          'В карточке выберите «Уволен» в поле «Статус», укажите «Дата увольнения» и нажмите «Сохранить». Дата может быть сегодняшней или более ранней.',
          'Для поиска архивной карточки переключите список на «Уволенные» или «Все сотрудники». При возвращении сотрудника откройте его карточку, выберите «Работает» и сохраните.',
        ], notes: ['Уволенный сотрудник остаётся в истории и доступен для записи фактической выплаты. Проверьте его доступ в приложении и в кабинете компании.'] },
      ], related: ['detailing-staff-access', 'detailing-staff-app', 'detailing-staff-shifts'],
    },
    {
      id: 'detailing-staff-access', group: 'detail-staff', title: 'Приглашения и доступ к филиалам',
      summary: 'Выдайте доступ в рабочее пространство управляющему или администратору и при необходимости свяжите аккаунт с карточкой сотрудника.',
      sections: [
        { id: 'invite', title: 'Создать приглашение', steps: [
          'Под аккаунтом владельца откройте в меню профиля «Доступы команды». На вкладке «Команда» найдите форму «Пригласить сотрудника».',
          'Заполните «Электронная почта». Поле «ФИО» можно оставить пустым. Тогда сотрудник укажет имя при входе. В поле «Роль» выберите «Управляющий» или «Администратор», отметьте доступные ему филиалы и нажмите «Создать приглашение».',
          'Проверьте статус отправки. При необходимости используйте «Скопировать» рядом с полем «Одноразовая ссылка». В «Ожидающие приглашения» виден срок действия ссылки. Кнопка «Отозвать» закрывает неиспользованное приглашение.',
        ],
          images: [
            { src: './media/staff-team-menu.webp', width: 279, height: 375, alt: 'Пункт «Доступы команды» в меню профиля владельца.', caption: 'Пункт «Доступы команды» в меню профиля владельца.' },
            { src: './media/staff-team-invitation.webp', width: 1188, height: 540, alt: 'Форма приглашения с ролью, отмеченным филиалом и кнопкой создания.', caption: 'Форма приглашения с ролью, отмеченным филиалом и кнопкой создания.' },
          ],
        },
        { id: 'accept', title: 'Принять приглашение', steps: [
          'Откройте полученную ссылку. В поле «Электронная почта» введите адрес, который указал владелец. Заполните «ФИО», если форма его запрашивает.',
          'Введите «Пароль» существующего аккаунта или задайте пароль от 8 символов для нового. Нажмите «Принять приглашение» и выберите нужный филиал.',
        ],
          images: [
            { src: './media/staff-team-accept-invitation.webp', width: 412, height: 900, shape: 'phone', alt: 'Сотрудник открывает ссылку, заполняет данные и нажимает «Принять приглашение».', caption: 'Сотрудник открывает ссылку, заполняет данные и нажимает «Принять приглашение».' },
          ],
        },
        { id: 'link-employee', title: 'Связать аккаунт с карточкой и изменить права', steps: [
          'В блоке «Доступ сотрудников» нажмите «Изменить» рядом с нужным аккаунтом. Проверьте «Роль» и «Доступ к филиалам».',
          'Если для выбранной роли появилось поле «Карточка сотрудника · …», укажите действующую карточку в этом филиале. Поле доступно для ролей «Сотрудник», «Приёмщик» и существующей роли «Фото по нарядам». Нажмите «Сохранить доступ».',
          'Чтобы отозвать вход в компанию, выберите «Доступ отозван» в поле «Статус» и сохраните. Чтобы убрать только один филиал, снимите его отметку в «Доступ к филиалам» и сохраните.',
        ],
          images: [
            { src: './media/staff-team-branch-access.webp', width: 593, height: 449, alt: 'Выбор филиала, связанной карточки сотрудника и статуса доступа.', caption: 'Выбор филиала, связанной карточки сотрудника и статуса доступа.' },
          ],
        },
      ], related: ['detailing-staff-cards', 'detailing-staff-app'],
    },
    {
      id: 'detailing-staff-app', group: 'detail-staff', title: 'Приложение сотрудника и вход по телефону',
      summary: 'Передайте сотруднику QR-код, ссылку или код филиала и настройте личный шестизначный пароль.',
      sections: [
        { id: 'share-branch', title: 'Открыть вход в нужный филиал', steps: [
          'Откройте «Сотрудники» → «Карточки сотрудников». Нажмите «Приложение сотрудника» вверху страницы.',
          'Покажите QR-код на экране или нажмите «Скопировать ссылку». Для ввода вручную нажмите «Общий вход» и передайте сотруднику «Код филиала». В раскрывающемся блоке доступен «Полный код филиала».',
        ], notes: ['Ссылка, QR-код и код филиала открывают форму входа. Для входа понадобятся личный телефон и пароль сотрудника.'],
          images: [
            { src: './media/staff-app-entry.webp', width: 1384, height: 70, alt: 'Кнопка «Приложение сотрудника» вверху карточек сотрудников.', caption: 'Кнопка «Приложение сотрудника» вверху карточек сотрудников.' },
            { src: './media/staff-app-branch-qr.webp', width: 488, height: 722, alt: 'Окно со ссылкой, QR-кодом и кодом филиала. На снимке демонстрационный филиал.', caption: 'Окно со ссылкой, QR-кодом и кодом филиала. На снимке демонстрационный филиал.' },
          ],
        },
        { id: 'set-pin', title: 'Установить, сбросить или отправить пароль', steps: [
          'Откройте карточку работающего сотрудника и сохраните актуальный «Телефон». В блоке «Вход в приложение» нажмите «Настроить пароль». Введите шесть цифр в поле «Новый пароль» и нажмите «Сохранить пароль».',
          'Если филиал поддерживает отправку SMS, можно воспользоваться кнопкой «Отправить пароль». Сообщение уйдёт на сохранённый номер. Когда провайдер передаст ответ, появится отметка «Доставлено» или «Не доставлено».',
          'Для замены пароля нажмите «Сбросить пароль» и сохраните новую комбинацию. Для отзыва входа нажмите «Отключить доступ» и «Подтвердить отключение».',
        ],
          images: [
            { src: './media/staff-app-set-pin.webp', width: 851, height: 187, alt: 'Поле для шестизначного пароля находится в блоке «Вход в приложение» карточки сотрудника.', caption: 'Поле для шестизначного пароля находится в блоке «Вход в приложение» карточки сотрудника.' },
          ],
        },
        { id: 'employee-view', title: 'Что видит сотрудник после входа', paragraphs: [
          'По ссылке филиала сотрудник заполняет «Номер телефона» и «Пароль», затем нажимает «Войти». Экран «Мои наряды» показывает активные назначения, автомобиль, госномер, статус и срок готовности, если он задан.',
          'Кнопка «Посты» открывает экран рабочих мест, а «К нарядам» возвращает к списку. Чтобы открыть другой филиал через общий вход, нажмите «Сменить филиал», если эта ссылка отображается.',
        ],
          images: [
            { src: './media/team-login-phone.webp', width: 412, height: 452, shape: 'phone', alt: 'Форма входа по номеру телефона и паролю.', caption: 'Форма входа по номеру телефона и паролю.' },
            { src: './media/staff-app-assigned-orders.webp', width: 364, height: 372, shape: 'phone', alt: 'Назначенные наряды, сроки и кнопка «Посты» после входа сотрудника.', caption: 'Назначенные наряды, сроки и кнопка «Посты» после входа сотрудника.' },
          ],
        },
        { id: 'app-workplaces', title: 'Открыть посты в приложении', paragraphs: [
          'На экране «Посты» виден список рабочих мест филиала. Если доступны изменения, можно нажать «Добавить пост», обновить название, поменять порядок или выбрать «Включить» или «Отключить». Нажмите «Сохранить» и подтвердите изменения. Этот же список используется в рабочем пространстве филиала.',
        ] },
      ], related: ['detailing-staff-access', 'detailing-staff-inspection-account', 'detailing-settings-bays'],
    },
    {
      id: 'detailing-staff-inspection-account', group: 'detail-staff', title: 'Вспомогательный аккаунт осмотра',
      summary: 'Подготовьте вход на телефоне или планшете, куда приёмщик передаёт схему осмотра автомобиля.',
      sections: [
        { id: 'configure', title: 'Настроить вход на устройство', steps: [
          'Владелец или управляющий открывает «Сотрудники» → «Вспомогательный аккаунт». Тот же экран открывается из строки «Вспомогательный аккаунт» в списке карточек.',
          'Укажите «Номер телефона» и «Пароль» от 8 символов. Нажмите «Сохранить аккаунт». Для смены пароля заполните это поле снова. Если меняете только телефон, оставьте поле пароля пустым.',
          'На устройстве откройте ссылку филиала из окна «Приложение сотрудника» и войдите с данными вспомогательного аккаунта. Экран «Ждём автомобиль» означает, что устройство готово принять осмотр.',
        ],
          images: [
            { src: './media/guide-staff.webp', width: 498, height: 682, alt: 'Строка «Вспомогательный аккаунт» над списком сотрудников.', caption: 'Строка «Вспомогательный аккаунт» над списком сотрудников.' },
            { src: './media/detailing-handoff-account.webp', width: 709, height: 258, alt: 'Настройка номера и пароля для вспомогательного аккаунта.', caption: 'Настройка номера и пароля для вспомогательного аккаунта.' },
          ],
        },
        { id: 'receive-inspection', title: 'Получить наряд и вернуть осмотр', steps: [
          'В наряде на компьютере нажмите «Передать на устройство». На телефоне или планшете откроется переданный автомобиль.',
          'Внесите результаты осмотра и нажмите «Передать осмотр». На компьютере проверьте отметку «Осмотр получен» и продолжите работу в том же наряде.',
        ],
          images: [
            { src: './media/staff-auxiliary-waiting.webp', width: 412, height: 854, shape: 'phone', alt: 'Вспомогательный аккаунт вошёл в филиал и ждёт машину.', caption: 'Вспомогательный аккаунт вошёл в филиал и ждёт машину.' },
            { src: './media/detailing-handoff-send.webp', width: 503, height: 298, alt: 'Отправка схемы на устройство из наряда.', caption: 'Отправка схемы на устройство из наряда.' },
          ],
        },
      ], related: ['detailing-staff-app', 'detailing-main-intake', 'detailing-devices-phone-tablet'],
    },
    {
      id: 'detailing-staff-shifts', group: 'detail-staff', title: 'Смены и недельный график',
      summary: 'Настройте регулярные дни, создайте смены на выбранные даты и уточняйте часы отдельных смен.',
      sections: [
        { id: 'read-week', title: 'Прочитать график', paragraphs: [
          'Откройте «Сотрудники» → «Смены» или нажмите «График смен» над карточками. Перелистывайте недели стрелками. Кнопка «Текущая неделя» возвращает к сегодняшней дате. Время указано по Москве.',
          'Строки «По графику» строятся по «Рабочим дням недели» в карточке и часам работы предприятия. Когда на дату сохранена отдельная смена, ячейка показывает её часы. Для ночной смены время после полуночи видно в ячейке следующего дня.',
        ] },
        { id: 'add-period', title: 'Создать одну смену или период', steps: [
          'Нажмите «Добавить смену» либо плюс в ячейке нужного сотрудника и дня. Проверьте поле «Сотрудник».',
          'Укажите «Дата начала» и «Дата окончания». Для одной смены выберите одинаковые даты. Для нескольких смен укажите период до 366 календарных дней включительно. На каждый день этого периода создаётся смена по часам предприятия, включая выходные.',
          'При необходимости заполните «Комментарий» и нажмите «Сохранить». Если появляется сообщение о пересечении с существующей сменой, проверьте указанную дату и исправьте интервал или существующую смену.',
        ] },
        { id: 'edit-shift', title: 'Уточнить или удалить отдельную смену', steps: [
          'Нажмите сохранённую смену в таблице. В окне «Редактировать смену» укажите «Начало» и «Окончание». Если смена заканчивается после полуночи, укажите следующую дату в поле окончания.',
          'Нажмите «Сохранить». Для удаления выберите «Удалить», затем «Удалить смену». Чтобы скорректировать повторяющиеся строки «По графику», обновите рабочие дни в карточке или часы предприятия.',
        ] },
      ], related: ['detailing-staff-cards', 'detailing-settings-organization'],
    },
    {
      id: 'detailing-staff-motivations', group: 'detail-staff', title: 'Мотивации и правила начисления',
      summary: 'Соберите схему из оклада и правил по заказам, назначьте её сотруднику и проверьте применимость выбранной базы в детейлинге.',
      sections: [
        { id: 'create-scheme', title: 'Создать и назначить мотивацию', steps: [
          'Откройте «Сотрудники» → «Мотивации». Нажмите «Добавить» и заполните «Название», например «Мастер · оклад и доля». Для каждого условия выберите базу в поле «От чего начислять».',
          'Чтобы объединить оклад и начисления по нарядам, нажмите «Добавить правило». В одной мотивации можно сохранить от 1 до 50 правил. После «Сохранить» выберите сотрудника и нажмите «Назначить» или «Переназначить».',
          'Чтобы снять назначение, нажмите «Убрать» рядом с сотрудником. Ту же мотивацию можно назначить или снять в поле «Мотивация» его карточки. Если в старой карточке схемы вместо списка видна кнопка «Настроить правила», она откроет редактор с правилом на основе сохранённой схемы.',
        ],
          images: [{ src: './media/guide-motivation-editor.webp', width: 851, height: 423, alt: 'Редактор мотивации с основанием, условием и способом начисления.', caption: 'Редактор мотивации с основанием, условием и способом начисления.' }],
        },
        { id: 'choose-basis', title: 'Выбрать основание начисления', paragraphs: [
          '«Оклад за месяц» начисляет фиксированную сумму по окончании месяца. Введите её в поле «Оклад, ₽». Например, 45 000 ₽ образуют одну запись за закрытый месяц в «Журнале начислений».',
          '«Свои выполненные работы» привязывает правило к работам. В новом наряде детейлинга доли исполнителей рассчитываются от общей прибыли по согласованным услугам наряда. «Сумма заказ-наряда» у исполнителя детейлинга приводится к этой же базе услуг.',
          '«Выручка за запчасти и материалы» означает стоимость продажи позиций, а «Прибыль с запчастей и материалов» учитывает их себестоимость. Эти варианты доступны в общем редакторе схем. При командном начислении исполнителям детейлинга материалы и запчасти исключены из базы, и правила по ним не дают начисления.',
        ] },
        { id: 'choose-trigger-and-method', title: 'Указать событие, сумму или процент', paragraphs: [
          'Для оклада поля «Когда начислять» и «Способ начисления» заданы как «По окончании месяца» и «Фиксированная сумма». Для остальных оснований выберите «Готов к выдаче», «Выдан / закрыт» или «Полностью оплачен». Последнее условие срабатывает при полной оплате итоговой суммы с учётом возвратов.',
          'В поле «Способ начисления» доступны «Фиксированная сумма», «Процент до вычета скидки» и «Процент после вычета скидки». Заполните «Сумма за наряд, ₽» либо «Процент, %» от 0,01 до 100. Например, фиксированные 500 ₽ при «Выдан / закрыт» дают разовое начисление 500 ₽ за подходящий наряд.',
          'Командная доля в новом наряде детейлинга считается от прибыли по согласованным услугам после скидки и за вычетом себестоимости услуг. Например, при выручке по услугам 10 000 ₽ после скидки и себестоимости 2 000 ₽ ставка 15% даст 1 200 ₽. Процент в наряде можно изменить отдельно для каждого события, если у сотрудника несколько процентных правил.',
        ], notes: ['После достижения события применённые правила сохраняются в наряде. Если после начисления меняется состав работ или оплата, в журнале могут появиться корректирующие строки.'] },
      ], related: ['detailing-staff-order-shares', 'detailing-staff-payouts', 'detailing-staff-cards'],
    },
    {
      id: 'detailing-staff-order-shares', group: 'detail-staff', title: 'Исполнители и доли в наряде',
      summary: 'Добавьте команду в заказ и проверьте ставки по мотивации или ручные доли сотрудников.',
      sections: [
        { id: 'assign-team', title: 'Добавить исполнителей', steps: [
          'В наряде откройте «Исполнители и сроки» на компьютере или шаг «Итог» на телефоне. В блоке «Исполнители» выберите человека в поле «Исполнитель». Повторите для всех участников работ.',
          'Если нужного человека нет в списке, проверьте его карточку и доступ к назначениям в этом филиале. После добавления сохраните изменения в наряде.',
        ] },
        { id: 'edit-shares', title: 'Проверить и изменить доли по заказу', steps: [
          'Для сотрудника с процентной мотивацией в «Доля с работ, %» показана ставка схемы. Если правил несколько, рядом указан момент начисления, например «при готовности» или «при оплате». Можно изменить ставку для этого наряда. Очистите введённое значение, чтобы вернуть ставку схемы.',
          'Если сотрудник добавлен без мотивации, укажите ручную «Доля с работ, %». Она начисляется при готовности заказа. Проверьте, чтобы общая сумма процентных долей команды по всем правилам и ручным ставкам не превышала 100%.',
          'После достижения нужного статуса или полной оплаты откройте «Начисления и выплаты» → «Журнал начислений». Проверьте записи по каждому исполнителю и откройте наряд по номеру.',
        ], notes: ['При нулевой или отрицательной прибыли по услугам процентной доли нет. Фиксированные правила и оклад проверяются отдельно.'] },
      ], related: ['detailing-staff-motivations', 'detailing-staff-payouts', 'detailing-main-intake'],
    },
    {
      id: 'detailing-staff-brigades', group: 'detail-staff', title: 'Бригады',
      summary: 'Соберите рабочую команду и поддерживайте актуальный список участников.',
      sections: [
        { id: 'create-brigade', title: 'Создать или переименовать бригаду', steps: [
          'Откройте «Сотрудники» → «Бригады». Нажмите «Добавить», заполните «Название» и нажмите «Сохранить». Чтобы переименовать бригаду, выберите её в списке, измените название и сохраните.',
        ] },
        { id: 'assign-brigade', title: 'Изменить состав', steps: [
          'Откройте бригаду и в блоке «Сотрудники» выберите человека. Нажмите «Назначить». Если в скобках рядом с именем видна другая бригада, «Переназначить» переведёт человека в выбранную бригаду.',
          'Нажмите «Убрать» рядом с участником, чтобы снять назначение. В «Карточках сотрудников» можно отфильтровать список по полю «Бригада».',
        ] },
      ], related: ['detailing-staff-cards', 'detailing-staff-departments', 'detailing-staff-order-shares'],
    },
    {
      id: 'detailing-staff-departments', group: 'detail-staff', title: 'Подразделения',
      summary: 'Разделите сотрудников по направлениям студии и используйте подразделения для поиска карточек.',
      sections: [
        { id: 'create-department', title: 'Завести подразделение', steps: [
          'Откройте «Сотрудники» → «Подразделения». Нажмите «Добавить». Введите «Название», например «Приёмка» или «Оклейка», и нажмите «Сохранить».',
        ] },
        { id: 'assign-department', title: 'Назначить или перевести сотрудника', steps: [
          'В сохранённом подразделении выберите сотрудника и нажмите «Назначить». Если человек уже относится к другому подразделению, нажмите «Переназначить».',
          'Чтобы снять назначение, нажмите «Убрать» напротив сотрудника. В карточке сотрудника можно настроить «Подразделение» и «Бригада» независимо.',
        ] },
      ], related: ['detailing-staff-cards', 'detailing-staff-brigades'],
    },
    {
      id: 'detailing-staff-work-history', group: 'detail-staff', title: 'История работ сотрудников',
      summary: 'Найдите согласованную работу по исполнителю и периоду, затем откройте связанный наряд.',
      sections: [
        { id: 'filter-history', title: 'Отобрать работы', steps: [
          'Откройте «Сотрудники» → «История работ». Выберите «Сотрудник» или «Все сотрудники» и укажите даты «С» и «По».',
          'Проверьте колонки «Мастер», «Работа», «Статус наряда» и «Ручное начисление». Чтобы перейти к заказу, нажмите номер в колонке «Наряд».',
        ], notes: ['История показывает согласованные услуги из действующих и завершённых нарядов. Дата берётся по выдаче, затем по завершению работ, а если этих событий ещё не было — по созданию наряда.'] },
        { id: 'reconcile-history', title: 'Найти начисления всей команды', paragraphs: [
          'В таблице показан исполнитель из строки услуги или ответственный по наряду. В новом командном заказе детейлинга ответственным становится первый добавленный исполнитель. Доли всех участников смотрите в «Журнале начислений» после наступления нужного события.',
        ] },
      ], related: ['detailing-staff-order-shares', 'detailing-staff-payouts'],
    },
    {
      id: 'detailing-staff-payouts', group: 'detail-staff', title: 'Начисления и выплаты',
      summary: 'Сверяйте суммы по мотивации и ручным начислениям, записывайте фактические выплаты и исправляйте ошибки в журнале.',
      sections: [
        { id: 'reconcile-accruals', title: 'Сверить начисления и выплаченные суммы', steps: [
          'Откройте «Сотрудники» → «Начисления и выплаты». Выберите «Сотрудник» и даты «С» и «По». По умолчанию открыт период с начала месяца по сегодня.',
          'В «Журнале начислений» проверьте «Дата начисления», «Основание» и сумму. Нажмите номер наряда для проверки работ. У начисления оклада номер наряда отсутствует.',
          'Переключитесь на «Журнал выплат» и сравните «Начислено» с «Выплачено» за выбранные даты. Первая сумма учитывает мотивацию и ручные начисления, вторая — только действующие записи о выплатах.',
        ] },
        { id: 'record-payout', title: 'Записать фактическую выплату', steps: [
          'После выплаты нажмите «Записать выплату». Выберите «Сотрудник» и «Вид выплаты». Доступны «Сдельная выплата», «Оклад», «Аванс» и «Другое».',
          'Укажите «Дата выплаты» и «Сумма, ₽», при необходимости добавьте «Комментарий». Выберите сегодняшнюю или прошедшую дату. Нажмите «Записать» и проверьте появление строки в «Журнале выплат».',
        ] },
        { id: 'cancel-payout', title: 'Исправить ошибку в журнале', steps: [
          'В «Журнале выплат» найдите ошибочную строку и нажмите «Отменить». Сверьте запись и нажмите «Отменить выплату». Строка сохранится со статусом «Отменена».',
          'Если фактическая выплата была, создайте правильную запись с нужной датой, сотрудником и суммой.',
        ] },
      ], related: ['detailing-staff-motivations', 'detailing-staff-order-shares', 'detailing-staff-work-history'],
    },
  ],
  en: [
    {
      id: 'detailing-staff-cards', group: 'detail-staff', title: 'Employee records',
      summary: 'Create a record for studio assignments, set regular workdays, and attach documents.',
      sections: [
        { id: 'create', title: 'Add an employee', steps: [
          'Open Staff → Employee records («Сотрудники» → «Карточки сотрудников») and select Add («Добавить»). Enter the full name («ФИО сотрудника») and choose a job role («Роль сотрудника»). Default roles include manager («Управляющий»), administrator («Администратор»), service advisor («Мастер-приёмщик»), and technician («Мастер»).',
          'Enter a phone number («Телефон») if the employee needs app access. Set Department («Подразделение»), Crew («Бригада»), and Compensation plan («Мотивация») as needed. Select the regular workdays («Рабочие дни недели») and choose Save («Сохранить»).',
          'Search by name, job title, or phone to reopen the record. You can filter the list by status, department, and crew.',
        ], notes: ['The job role describes the employee’s work in the studio. The owner manages access to branches through Team access («Доступы команды»).'],
          images: [{ src: './media/guide-staff.webp', width: 498, height: 682, alt: 'Employee list, Add button, and auxiliary account settings.', caption: 'Employee list, Add button, and auxiliary account settings.' }],
        },
        { id: 'documents', title: 'Attach a document', steps: [
          'Open a saved record. Under Documents («Документы»), select Attach file («Прикрепить файл»). Supported formats are PDF, JPEG, PNG, and DOCX, up to 10 MB per file.',
          'Select Download («Скачать») to get a copy. To remove an attachment, select Delete («Удалить»), then Delete file («Удалить файл»).',
        ] },
        { id: 'employment-status', title: 'Update employment status', steps: [
          'In the employee record, select Former employee («Уволен») in Status («Статус»). Set the end date («Дата увольнения») to today or an earlier date and select Save («Сохранить»).',
          'To find an archived record, switch the list to Former employees («Уволенные») or All employees («Все сотрудники»). For a returning employee, open the record, select Active («Работает»), and save it.',
        ], notes: ['Former employees remain in the history and can still be selected when recording a payment. Review their access to the staff app and company account.'] },
      ], related: ['detailing-staff-access', 'detailing-staff-app', 'detailing-staff-shifts'],
    },
    {
      id: 'detailing-staff-access', group: 'detail-staff', title: 'Invitations and branch access',
      summary: 'Give a manager or administrator workspace access and link their account to an employee record when needed.',
      sections: [
        { id: 'invite', title: 'Create an invitation', steps: [
          'As the owner, open Team access («Доступы команды») from the profile menu. In the Team tab («Команда»), find Invite employee («Пригласить сотрудника»).',
          'Enter the email address («Электронная почта»). You can leave the full name («ФИО») blank so the employee enters it. Choose Manager («Управляющий») or Administrator («Администратор») in Role («Роль»), select the branches, and choose Create invitation («Создать приглашение»).',
          'Check the delivery status. If needed, select Copy («Скопировать») next to One-time link («Одноразовая ссылка»). Pending invitations («Ожидающие приглашения») shows when the link expires. Select Revoke («Отозвать») to withdraw an unused invitation.',
        ],
          images: [
            { src: './media/staff-team-menu.webp', width: 279, height: 375, alt: 'Team access in the owner’s profile menu.', caption: 'Team access in the owner’s profile menu.' },
            { src: './media/staff-team-invitation.webp', width: 1188, height: 540, alt: 'The invitation form with a role, a selected branch, and the Create invitation button.', caption: 'The invitation form with a role, a selected branch, and the Create invitation button.' },
          ],
        },
        { id: 'accept', title: 'Accept an invitation', steps: [
          'Open the invitation link. Enter the email address («Электронная почта») the owner used and fill in the full name («ФИО») if prompted.',
          'Enter the existing account password or create a password of at least eight characters in Password («Пароль»). Select Accept invitation («Принять приглашение») and choose the branch.',
        ],
          images: [
            { src: './media/staff-team-accept-invitation.webp', width: 412, height: 900, shape: 'phone', alt: 'The employee opens the link, enters their details, and selects Accept invitation.', caption: 'The employee opens the link, enters their details, and selects Accept invitation.' },
          ],
        },
        { id: 'link-employee', title: 'Link an employee record and update permissions', steps: [
          'Under Employee access («Доступ сотрудников»), select Edit («Изменить») next to the account. Review Role («Роль») and Branch access («Доступ к филиалам»).',
          'If the Employee record field («Карточка сотрудника · …») appears for the selected role, choose an active record in that branch. The field is available for Employee («Сотрудник»), Receptionist («Приёмщик»), and existing users with the Work order photos role («Фото по нарядам»). Select Save access («Сохранить доступ»).',
          'To revoke access to the company, choose Access revoked («Доступ отозван») under Status («Статус») and save. To remove access to a single branch, clear its checkbox under Branch access and save.',
        ],
          images: [
            { src: './media/staff-team-branch-access.webp', width: 593, height: 449, alt: 'Selecting a branch, linked employee record, and access status.', caption: 'Selecting a branch, linked employee record, and access status.' },
          ],
        },
      ], related: ['detailing-staff-cards', 'detailing-staff-app'],
    },
    {
      id: 'detailing-staff-app', group: 'detail-staff', title: 'Staff app and phone sign-in',
      summary: 'Share the branch QR code, link, or code and set a personal six-digit passcode for the employee.',
      sections: [
        { id: 'share-branch', title: 'Open the sign-in page for the branch', steps: [
          'Open Staff → Employee records («Сотрудники» → «Карточки сотрудников»). Select Staff app («Приложение сотрудника») at the top.',
          'Show the QR code or choose Copy link («Скопировать ссылку»). For manual entry, select General sign-in («Общий вход») and share the branch code («Код филиала»). Expand Full branch code («Полный код филиала») if needed.',
        ], notes: ['The link, QR code, and branch code open the sign-in form. The employee signs in with their own phone number and passcode.'],
          images: [
            { src: './media/staff-app-entry.webp', width: 1384, height: 70, alt: 'Employee app at the top of Employee records.', caption: 'Employee app at the top of Employee records.' },
            { src: './media/staff-app-branch-qr.webp', width: 488, height: 722, alt: 'The branch link, QR code, and branch code for a demo location.', caption: 'The branch link, QR code, and branch code for a demo location.' },
          ],
        },
        { id: 'set-pin', title: 'Set, reset, or send a passcode', steps: [
          'Open an active employee’s record and save their current phone number («Телефон»). Under App sign-in («Вход в приложение»), choose Set up passcode («Настроить пароль»). Enter six digits in New passcode («Новый пароль») and select Save passcode («Сохранить пароль»).',
          'If SMS delivery is available for the branch, you can select Send passcode («Отправить пароль»). The message goes to the saved number. The provider may report Delivered («Доставлено») or Undelivered («Не доставлено»).',
          'To replace the passcode, select Reset passcode («Сбросить пароль») and save a new one. To revoke sign-in, choose Disable access («Отключить доступ») and Confirm («Подтвердить отключение»).',
        ],
          images: [
            { src: './media/staff-app-set-pin.webp', width: 851, height: 187, alt: 'The six-digit password field is in App sign-in on the employee record.', caption: 'The six-digit password field is in App sign-in on the employee record.' },
          ],
        },
        { id: 'employee-view', title: 'What employees see after signing in', paragraphs: [
          'On the branch sign-in page, the employee enters their phone number («Номер телефона») and passcode («Пароль»), then selects Sign in («Войти»). My work orders («Мои наряды») shows active assignments, the vehicle, plate, status, and planned completion if set.',
          'Select Bays («Посты») to view workstations and Back to orders («К нарядам») to return. To choose another branch from the general sign-in page, select Switch branch («Сменить филиал») if the link is available.',
        ],
          images: [
            { src: './media/team-login-phone.webp', width: 412, height: 452, shape: 'phone', alt: 'Sign in using a phone number and password.', caption: 'Sign in using a phone number and password.' },
            { src: './media/staff-app-assigned-orders.webp', width: 364, height: 372, shape: 'phone', alt: 'Assigned work orders, readiness times, and the Bays button after sign-in.', caption: 'Assigned work orders, readiness times, and the Bays button after sign-in.' },
          ],
        },
        { id: 'app-workplaces', title: 'Open bays in the staff app', paragraphs: [
          'Bays («Посты») lists the branch’s workstations. When editing is available, you can select Add bay («Добавить пост»), change a name, reorder the list, or choose Enable («Включить») or Disable («Отключить»). Select Save («Сохранить») and confirm. The branch workspace uses the same list.',
        ] },
      ], related: ['detailing-staff-access', 'detailing-staff-inspection-account', 'detailing-settings-bays'],
    },
    {
      id: 'detailing-staff-inspection-account', group: 'detail-staff', title: 'Auxiliary inspection account',
      summary: 'Set up sign-in on the phone or tablet that receives a vehicle inspection diagram from the front desk.',
      sections: [
        { id: 'configure', title: 'Set up sign-in on the device', steps: [
          'As an owner or manager, open Staff → Auxiliary account («Сотрудники» → «Вспомогательный аккаунт»). The Auxiliary account row in the employee records list opens the same screen.',
          'Enter a phone number («Номер телефона») and password («Пароль») of at least eight characters. Select Save account («Сохранить аккаунт»). Fill in the password field again to change it. Leave it empty when updating only the phone number.',
          'On the device, open the branch link from Staff app («Приложение сотрудника») and sign in with the auxiliary account. Waiting for vehicle («Ждём автомобиль») means the device is ready to receive an inspection.',
        ],
          images: [
            { src: './media/guide-staff.webp', width: 498, height: 682, alt: 'The Auxiliary account row above the employee list.', caption: 'The Auxiliary account row above the employee list.' },
            { src: './media/detailing-handoff-account.webp', width: 709, height: 258, alt: 'Phone and password settings for the auxiliary account.', caption: 'Phone and password settings for the auxiliary account.' },
          ],
        },
        { id: 'receive-inspection', title: 'Receive the order and return the inspection', steps: [
          'In the desktop work order, select Send to device («Передать на устройство»). The transferred vehicle opens on the phone or tablet.',
          'Record the inspection findings and select Send inspection («Передать осмотр»). On the computer, check for Inspection received («Осмотр получен») and continue in the same work order.',
        ],
          images: [
            { src: './media/staff-auxiliary-waiting.webp', width: 412, height: 854, shape: 'phone', alt: 'The auxiliary account is signed in to the branch and waiting for a vehicle.', caption: 'The auxiliary account is signed in to the branch and waiting for a vehicle.' },
            { src: './media/detailing-handoff-send.webp', width: 503, height: 298, alt: 'Sending the body diagram to the device from the work order.', caption: 'Sending the body diagram to the device from the work order.' },
          ],
        },
      ], related: ['detailing-staff-app', 'detailing-main-intake', 'detailing-devices-phone-tablet'],
    },
    {
      id: 'detailing-staff-shifts', group: 'detail-staff', title: 'Shifts and weekly scheduling',
      summary: 'Set regular workdays, create shifts for selected dates, and adjust individual shift hours.',
      sections: [
        { id: 'read-week', title: 'Read the schedule', paragraphs: [
          'Open Staff → Shifts («Сотрудники» → «Смены») or select Shift schedule («График смен») above the employee records. Use the arrows to change weeks. Current week («Текущая неделя») returns to today’s week. Times use Moscow time.',
          'Scheduled («По графику») rows follow the regular workdays («Рабочие дни недели») in the employee record and the branch’s working hours. When a shift is saved for a date, the cell shows its hours. For overnight shifts, hours after midnight appear in the next day’s cell.',
        ] },
        { id: 'add-period', title: 'Add one shift or a date range', steps: [
          'Select Add shift («Добавить смену») or the plus sign in the employee’s cell for that day. Verify the Employee field («Сотрудник»).',
          'Set Start date («Дата начала») and End date («Дата окончания»). Use the same date for one shift or select up to 366 calendar days inclusive. This creates a shift for every day in the range, including weekends, using the branch’s hours.',
          'Add a comment («Комментарий») if needed and select Save («Сохранить»). If a shift overlaps an existing one, check the date in the message and adjust the range or existing shift.',
        ] },
        { id: 'edit-shift', title: 'Adjust or delete an individual shift', steps: [
          'Select a saved shift in the schedule. In Edit shift («Редактировать смену»), set Start («Начало») and End («Окончание»). If the shift ends after midnight, use the next date for the end.',
          'Select Save («Сохранить»). To remove it, choose Delete («Удалить»), then Delete shift («Удалить смену»). To adjust recurring shifts («По графику»), update the employee’s workdays or the branch’s working hours.',
        ] },
      ], related: ['detailing-staff-cards', 'detailing-settings-organization'],
    },
    {
      id: 'detailing-staff-motivations', group: 'detail-staff', title: 'Compensation plans and accrual rules',
      summary: 'Combine a salary with work order rules, assign the plan, and check how each basis applies to detailing.',
      sections: [
        { id: 'create-scheme', title: 'Create and assign a plan', steps: [
          'Open Staff → Compensation plans («Сотрудники» → «Мотивации»). Select Add («Добавить») and enter a name («Название»), such as Technician salary and share. Set the basis («От чего начислять») for each rule.',
          'To combine salary and job-based accruals, select Add rule («Добавить правило»). A plan can have from 1 to 50 rules. After selecting Save («Сохранить»), choose an employee and select Assign («Назначить») or Reassign («Переназначить»).',
          'To remove an assignment, select Remove («Убрать») next to the employee. You can also set or clear Compensation plan («Мотивация») in their record. On older plans, Configure rules («Настроить правила») opens the rule editor with a rule based on the saved plan.',
        ],
          images: [{ src: './media/guide-motivation-editor.webp', width: 851, height: 423, alt: 'Incentive editor with the basis, trigger, and calculation method.', caption: 'Incentive editor with the basis, trigger, and calculation method.' }],
        },
        { id: 'choose-basis', title: 'Choose the calculation basis', paragraphs: [
          'Monthly salary («Оклад за месяц») accrues a fixed amount at month-end. Enter it under Salary, RUB («Оклад, ₽»). For example, ₽45,000 generates one line for the closed month in the Accrual log («Журнал начислений»).',
          'Own completed work («Свои выполненные работы») links the rule to services. New detailing work orders calculate team shares from the shared profit on approved services. For detailing performers, Work order total («Сумма заказ-наряда») uses the same service basis.',
          'Parts and materials revenue («Выручка за запчасти и материалы») uses their sale value. Parts and materials profit («Прибыль с запчастей и материалов») also accounts for their cost. Both options appear in the shared rule editor. Detailing team compensation excludes parts and materials, so those rules produce no team accrual.',
        ] },
        { id: 'choose-trigger-and-method', title: 'Set the event, amount, or percentage', paragraphs: [
          'For a monthly salary, When to accrue («Когда начислять») and Method («Способ начисления») are set to At month-end («По окончании месяца») and Fixed amount («Фиксированная сумма»). For an order-based rule, choose Ready for pickup («Готов к выдаче»), Delivered or closed («Выдан / закрыт»), or Paid in full («Полностью оплачен»). Paid in full uses the order total and accounts for refunds.',
          'Under Method, choose Fixed amount («Фиксированная сумма»), Percentage before discount («Процент до вычета скидки»), or Percentage after discount («Процент после вычета скидки»). Enter Amount per work order («Сумма за наряд, ₽») or Percentage («Процент, %») from 0.01 to 100. For example, a fixed ₽500 at handover produces one ₽500 accrual per qualifying order.',
          'The shared profit for a new detailing work order uses approved service revenue after discounts, minus the cost of those services. For example, if service revenue after discounts is ₽10,000 and costs are ₽2,000, a 15% share earns ₽1,200. If an employee has several percentage rules, you can adjust the rate for each event in the order.',
        ], notes: ['When a trigger is reached, the work order retains the rules applied at that point. Later changes to services or payments can produce adjustment lines in the accrual log.'] },
      ], related: ['detailing-staff-order-shares', 'detailing-staff-payouts', 'detailing-staff-cards'],
    },
    {
      id: 'detailing-staff-order-shares', group: 'detail-staff', title: 'Work order team and shares',
      summary: 'Assign the team to a work order and review plan rates or individual shares.',
      sections: [
        { id: 'assign-team', title: 'Assign team members', steps: [
          'In the work order, open Staff and timing («Исполнители и сроки») on a computer or Summary («Итог») on a phone. Under Team («Исполнители»), select a person from Performer («Исполнитель»). Repeat for each team member.',
          'If someone is missing, check their employee record and assignment eligibility in that branch. Save the work order after adding the team.',
        ] },
        { id: 'edit-shares', title: 'Review and adjust shares for this job', steps: [
          'For an employee on a percentage plan, Share of work (%) («Доля с работ, %») shows the plan rate. If the plan has multiple rules, the field shows the event, such as at completion («при готовности») or at payment («при оплате»). You can adjust the rate for this order. Clear your entry to restore the plan rate.',
          'For an employee added without a plan, enter a manual share in Share of work (%). It accrues when the work order is ready. Make sure the total of all rule percentages and manual team shares stays at or below 100%.',
          'After the relevant status change or full payment, open Accruals and payouts → Accrual log («Начисления и выплаты» → «Журнал начислений»). Review each employee’s entries and select the order number to open it.',
        ], notes: ['Zero or negative service profit yields no percentage share. Check fixed rules and monthly salaries separately.'] },
      ], related: ['detailing-staff-motivations', 'detailing-staff-payouts', 'detailing-main-intake'],
    },
    {
      id: 'detailing-staff-brigades', group: 'detail-staff', title: 'Crews',
      summary: 'Create a working crew and keep its membership up to date.',
      sections: [
        { id: 'create-brigade', title: 'Create or rename a crew', steps: [
          'Open Staff → Crews («Сотрудники» → «Бригады»). Select Add («Добавить»), enter a name («Название»), and select Save («Сохранить»). To rename a crew, select it, edit the name, and save.',
        ] },
        { id: 'assign-brigade', title: 'Update crew membership', steps: [
          'Open the crew and choose someone under Employees («Сотрудники»). Select Assign («Назначить»). If another crew appears in parentheses beside their name, Reassign («Переназначить») moves them to the selected crew.',
          'Select Remove («Убрать») next to a member to clear their assignment. Use the Crew filter («Бригада») in Employee records to find assigned employees.',
        ] },
      ], related: ['detailing-staff-cards', 'detailing-staff-departments', 'detailing-staff-order-shares'],
    },
    {
      id: 'detailing-staff-departments', group: 'detail-staff', title: 'Departments',
      summary: 'Organize employees by studio function and find their records by department.',
      sections: [
        { id: 'create-department', title: 'Create a department', steps: [
          'Open Staff → Departments («Сотрудники» → «Подразделения»). Select Add («Добавить»). Enter a name («Название»), such as Reception or Wrapping, and select Save («Сохранить»).',
        ] },
        { id: 'assign-department', title: 'Assign or transfer an employee', steps: [
          'Open the saved department, choose an employee, and select Assign («Назначить»). If the employee is already in another department, select Reassign («Переназначить»).',
          'Select Remove («Убрать») next to an employee to clear the assignment. Department («Подразделение») and Crew («Бригада») can be set independently in the employee record.',
        ] },
      ], related: ['detailing-staff-cards', 'detailing-staff-brigades'],
    },
    {
      id: 'detailing-staff-work-history', group: 'detail-staff', title: 'Employee work history',
      summary: 'Find approved services by employee and period, then open the related work order.',
      sections: [
        { id: 'filter-history', title: 'Filter the work history', steps: [
          'Open Staff → Work history («Сотрудники» → «История работ»). Choose an employee («Сотрудник») or All employees («Все сотрудники»), and set From («С») and To («По»).',
          'Review Technician («Мастер»), Service («Работа»), Work order status («Статус наряда»), and Manual accrual («Ручное начисление»). Select the order number in Work order («Наряд») to open it.',
        ], notes: ['The history includes approved services on active and completed orders. It uses the handover date when available, then the completion date, then the order creation date.'] },
        { id: 'reconcile-history', title: 'Check the full team’s accruals', paragraphs: [
          'The table shows the technician assigned to the service line or the lead assigned to the work order. In new detailing team orders, the first person added becomes the lead. Check all team members’ shares in the Accrual log («Журнал начислений») once the relevant event occurs.',
        ] },
      ], related: ['detailing-staff-order-shares', 'detailing-staff-payouts'],
    },
    {
      id: 'detailing-staff-payouts', group: 'detail-staff', title: 'Accruals and payouts',
      summary: 'Review plan and manual accruals, record payments you have made, and correct payout entries.',
      sections: [
        { id: 'reconcile-accruals', title: 'Reconcile accruals and payouts', steps: [
          'Open Staff → Accruals and payouts («Сотрудники» → «Начисления и выплаты»). Choose an employee («Сотрудник») and set From («С») and To («По»). The default period runs from the first of the month through today.',
          'In Accrual log («Журнал начислений»), check the accrual date («Дата начисления»), basis («Основание»), and amount. Select a work order number to review its services. Monthly salary entries have no order number.',
          'Switch to Payout log («Журнал выплат») and compare Accrued («Начислено») and Paid out («Выплачено») for the selected dates. Accrued includes plan and manual accruals. Paid out includes recorded payouts and excludes cancelled entries.',
        ] },
        { id: 'record-payout', title: 'Record a payout you have made', steps: [
          'After paying the employee, select Record payout («Записать выплату»). Choose Employee («Сотрудник») and Payout type («Вид выплаты»). Options are Piecework («Сдельная выплата»), Salary («Оклад»), Advance («Аванс»), and Other («Другое»).',
          'Enter Payout date («Дата выплаты») and Amount («Сумма, ₽»), with a comment («Комментарий») if needed. Use today or an earlier date. Select Record («Записать») and verify the entry in the payout log.',
        ] },
        { id: 'cancel-payout', title: 'Correct a payout entry', steps: [
          'In the payout log, find the incorrect entry and select Cancel («Отменить»). Verify the entry and select Cancel payout («Отменить выплату»). It remains in the log with the status Cancelled («Отменена»).',
          'If a payment took place, record it again with the correct employee, date, and amount.',
        ] },
      ], related: ['detailing-staff-motivations', 'detailing-staff-order-shares', 'detailing-staff-work-history'],
    },
  ],
}
