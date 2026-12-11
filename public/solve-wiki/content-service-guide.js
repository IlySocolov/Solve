function screenshot(name, width, height, caption) {
  return { src: `./media/service-guide-${name}.webp`, width, height, alt: caption, caption }
}

export const serviceCoreArticles = {
  ru: [
    {
      id: 'service-workday', group: 'detail-main', title: 'Рабочий день автосервиса',
      summary: 'Начните визит, найдите автомобили на приёмке, в работе и к выдаче.',
      sections: [
        { id: 'dashboard', title: 'Что видно на «Главной»', paragraphs: [
          'На «Главной» блок «На приёмке» показывает автомобили, которые ждут начала работ. «В работе» и «Ожидание» разделяют активные наряды и поставленные на паузу. В сводке «В работе на СТО» видны количество активных работ, пауз и просрочек.',
          'В блоке «Записи» откройте будущий визит. В блоке «К выдаче» откройте готовый наряд и проверьте остаток оплаты. Нажатие на строку открывает связанный заказ.',
        ], images: [screenshot('workday', 1440, 1010, 'Главная автосервиса с блоками рабочего дня.')] },
        { id: 'start-visit', title: 'Выбрать точку входа', steps: [
          'Если автомобиль уже на СТО без записи, нажмите «Открыть наряд». Заполните данные и нажмите «Создать заказ».',
          'Для будущего визита нажмите «Создать запись». Если клиент уже есть в календаре, откройте его визит и нажмите «Принять автомобиль».',
          'Для подготовки филиала проверьте «Реквизиты и рабочие часы», «Посты», «Каталог» и карточки назначаемых мастеров.',
        ] },
      ], related: ['service-work-orders', 'service-bookings', 'service-settings-work-order'],
    },
    {
      id: 'service-workspace-guide', group: 'detail-main', title: 'Меню и форма автосервиса',
      summary: 'Выберите филиал автосервиса и найдите рабочие, финансовые и административные разделы.',
      sections: [
        { id: 'branches', title: 'Выбрать филиал и раздел', paragraphs: [
          'В кабинете компании откройте филиал автосервиса. Для возвращения к списку используйте «Филиалы компании» в меню профиля. Перед добавлением записи, расхода или сотрудника проверьте филиал.',
          'В верхнем меню «Главная», «Записи» и «Заказы» ведут к визитам и работам. «Склад», «Клиенты», «Сотрудники» и «Настройки» открывают свои подразделы. «Финансы», «Маркетинг» и «Messenger» появляются в пределах роли и подключений.',
        ] },
        { id: 'service-form', title: 'Как устроен наряд автосервиса', paragraphs: [
          'На вкладке «Наряд» доступны приёмка, диагностика, работы и материалы, пост и исполнитель. В отдельных вкладках находятся «Фото», «Документы», «История» и «Оплаты». Если доступен «Осмотр», его можно заполнить в наряде или передать на вспомогательное устройство.',
          'Для наряда автосервиса можно выбрать «Компанию-исполнителя», назначить мастера на весь заказ или на отдельную работу и добавить закупку у поставщика. Для поиска страницы, клиента или наряда нажмите лупу вверху или Ctrl+K.',
        ] },
      ], related: ['service-order-intake', 'service-stock-procurement', 'detailing-settings-plugins'],
    },
    {
      id: 'service-bookings', group: 'detail-booking', title: 'Записать клиента на СТО',
      summary: 'Посмотрите загрузку постов и сохраните будущий визит с контактами либо полным заказ-нарядом.',
      sections: [
        { id: 'calendar', title: 'День, неделя и загрузка', paragraphs: [
          'Откройте «Записи». В режиме «День» строки слева подписаны по постам, время идёт слева направо. «Неделя» показывает визиты по дням. Нажмите дату в недельном виде, чтобы открыть соответствующий день.',
          'Фильтр «Все» показывает расписание с текущими работами. «Записи» оставляет запланированные визиты. Календарь и стрелки меняют дату, часы указаны по Москве.',
        ], images: [screenshot('booking-calendar', 1384, 571, 'Дневной график со шкалой времени и строками постов.')] },
        { id: 'select-time', title: 'Найти время приёма', steps: [
          'Нажмите свободную ячейку на нужном посту или кнопку с плюсом «Создать запись». В окне «Время приёма» выберите день и подходящий вариант.',
          'Проверьте время и пост в «Новой записи». Если пост занят действующей работой и запись разрешена, уточните, когда мастер освободит пост.',
        ], images: [screenshot('booking-slot', 728, 760, 'Выбор времени визита и поста.'), screenshot('booking-choice', 488, 192, 'Выбор быстрой записи или полного заказ-наряда.')] },
        { id: 'quick', title: 'Сохранить быструю запись', steps: [
          'Нажмите «Быстрая запись». Введите имя клиента и госномер. Добавьте телефон и «Комментарий», если данные есть. Для существующего клиента выберите нужную машину из подсказок.',
          'Нажмите «Записать» и проверьте номер. Кнопка «К расписанию» возвращает к графику, «Открыть заказ-наряд» открывает соответствующий визит.',
        ], notes: ['Без связи быстрая запись может сохраниться на устройстве. После синхронизации проверьте, что визит принят и открыт по номеру.'], images: [screenshot('booking-quick', 488, 542, 'Форма быстрой записи на выбранное время.')] },
        { id: 'full', title: 'Заполнить наряд при записи', steps: [
          'После выбора времени нажмите «Заказ-наряд». Заполните данные клиента и автомобиля, причину обращения и известные работы. Проверьте «Дата и время записи» и «Обещали подготовить к».',
          'Нажмите «Записать». В день визита откройте эту карточку, обновите данные приёмки и нажмите «Принять автомобиль».',
        ] },
      ], related: ['service-booking-reschedule', 'service-work-orders', 'service-order-intake'],
    },
    {
      id: 'service-booking-reschedule', group: 'detail-booking', title: 'Перенести запись или изменить срок готовности',
      summary: 'Переставьте визит мышью в пределах смены или измените дату и пост через наряд.',
      sections: [
        { id: 'drag', title: 'Перетаскивание в режиме «День»', steps: [
          'В дневном расписании захватите мышью карточку «Записан». Перетащите её вдоль строки на другое время или в строку другого поста. Отпустите на нужной ячейке. Длительность блока сохраняется, а допустимый перенос записывается сразу.',
          'Чтобы поменять только окончание, потяните за правый край карточки. Место начала и пост сохраняются. Нажмите Esc до отпускания, если хотите отменить перетаскивание.',
        ], notes: ['Перетаскиваются синхронизированные записи, которые помещаются в рабочую смену выбранного дня. Для нового начала выбирайте время, которое ещё не наступило. Сетка использует шаг 30 минут.'] },
        { id: 'edit', title: 'Ручной перенос, другой день или телефон', steps: [
          'Нажмите карточку в режимах «День» или «Неделя». На телефоне прокручивайте дневной график свайпом и касайтесь карточки, чтобы открыть наряд.',
          'В блоке «Пост и исполнитель» обновите «Пост СТО», «Дата и время записи» и при необходимости «Обещали подготовить к». Нажмите «Сохранить». Проверьте новую дату и время в графике.',
        ], images: [screenshot('order-schedule', 673, 278, 'Дата визита, пост и обещанный срок готовности в наряде.')] },
        { id: 'availability', title: 'Проверить часы и соседние записи', paragraphs: [
          'Два пересекающихся визита на одном посту сохранить нельзя. В графике запланированный визит может пересекаться с машиной, которая уже «В работе». Уточните фактическое время освобождения. При конфликте выберите другое время или пост.',
          'После ручного изменения срока проверьте, что обещанный клиенту срок по-прежнему актуален. Для возврата к автоматическому расчёту воспользуйтесь «Рассчитать по услугам» в наряде, когда кнопка доступна.',
        ] },
      ], related: ['service-bookings', 'service-order-estimate'],
    },
    {
      id: 'service-work-orders', group: 'detail-orders', title: 'Открыть и найти заказ-наряд',
      summary: 'Используйте «Главную» или имеющуюся запись, чтобы начать визит. Возвращайтесь к сохранённым нарядам из журнала.',
      sections: [
        { id: 'open', title: 'Создать наряд при приезде', steps: [
          'Для визита без записи откройте «Главная» → «Открыть наряд». Найдите клиента и машину или заполните сведения о новом автомобиле.',
          'Проверьте «Компания-исполнитель» и добавьте причину обращения. Нажмите «Создать заказ» и подтвердите. Для клиента по записи откройте существующий визит и нажмите «Принять автомобиль».',
          'После сохранения проверьте номер. Автомобиль в статусе «В очереди» появится в блоке «На приёмке».',
        ] },
        { id: 'journal', title: 'Найти сохранённый наряд', steps: [
          'Откройте «Заказы». На странице «Заказ-наряды» выберите день открытия или «Период» в календаре. По умолчанию открыт сегодняшний день.',
          'При необходимости установите статус. Нажмите «Поиск по заказам» и введите госномер, VIN, клиента или номер наряда. Нажмите строку или номер. Если наряд не найден, проверьте диапазон дат и статус.',
        ], images: [screenshot('order-journal', 1356, 410, 'Журнал заказ-нарядов автосервиса.')] },
        { id: 'drafts', title: 'Продолжить черновик', paragraphs: [
          'Если недоступно обычное сохранение, нажмите «Сохранить черновик», когда кнопка есть. При закрытии изменённой формы может открыться окно «Сохранить черновик?». В форме наряда раскройте «Черновики» и нажмите «Продолжить черновик».',
          'После восстановления связи дождитесь отправки данных и фото. При смене версии откройте актуальный заказ и проверьте изменения перед повторным сохранением.',
        ] },
      ], related: ['service-bookings', 'service-order-intake', 'service-order-work', 'service-order-delivery'],
    },
    {
      id: 'service-order-intake', group: 'detail-orders', title: 'Приёмка, осмотр и диагностика',
      summary: 'Проверьте клиента и автомобиль, запишите состояние и объясните результаты диагностики.',
      sections: [
        { id: 'client', title: 'Заполнить данные клиента и машины', steps: [
          'В «Наряде» найдите существующего клиента по имени, госномеру, VIN или телефону. Выберите нужный автомобиль из совпадений. Проверьте данные, особенно если у клиента несколько автомобилей.',
          'Для нового автомобиля заполните данные вручную. В «Причина обращения» кратко запишите, что рассказал клиент. Для корпоративного визита при наличии поля выберите «Организация заказчика».',
        ], images: [screenshot('order-client', 775, 278, 'Данные клиента и автомобиля на вкладке «Наряд».')] },
        { id: 'diagnosis', title: 'Указать состояние, пробег и причину работ', steps: [
          'Откройте «Пробег, приёмка и диагностика». Запишите «Пробег, км», «Состояние кузова при приёмке» и «Комплектность и переданные вещи». Например, отметьте скол на стекле и принятый ключ.',
          'В поле «Диагностика» внесите найденную причину неисправности. В «Рекомендации» добавьте работы на будущее. Сохраните изменения в наряде.',
        ], images: [screenshot('order-diagnosis', 808, 302, 'Пробег, состояние автомобиля, принятые вещи и диагностика.')] },
        { id: 'inspection', title: 'Уточнить осмотр на схеме и по листу', steps: [
          'Если доступен «Осмотр», откройте вкладку или нажмите «Открыть осмотр». Отметьте проверенные пункты листа и дефекты на схеме. Если видимых дефектов нет, нажмите «Без дефектов».',
          'Добавьте снимки и «Заметка по осмотру». В сохранённом наряде нажмите «Сохранить осмотр». Если отправляете его на телефон или планшет, нажмите «Передать на устройство» и дождитесь отметки «Осмотр получен».',
        ], images: [screenshot('order-inspection', 1418, 659, 'Лист осмотра, схема кузова и фотографии приёмки.'), screenshot('order-defects', 1440, 1010, 'Выбор типа повреждения на схеме осмотра.')] },
      ], related: ['service-order-photos', 'service-order-estimate', 'service-order-documents'],
    },
    {
      id: 'service-order-estimate', group: 'detail-orders', title: 'Смета, цены и расчёт готовности',
      summary: 'Соберите смету из каталога, добавьте разовую работу и проверьте сроки и итоговую стоимость.',
      sections: [
        { id: 'add-items', title: 'Добавить работу или материал', steps: [
          'В «Работы и материалы» введите название в «Добавить позицию» и выберите совпадение. Кнопка «Открыть каталог» позволяет выбрать несколько позиций, затем нажать «Добавить».',
          'Для разовой работы введите название и нажмите плюс «Добавить свою работу». Для складской позиции используйте «Со склада». Деталь от поставщика добавляйте через «Под заказ».',
          'Проверьте количество, цену и длительность работ. При необходимости откройте «Скидка и затраты» и скорректируйте скидку или затраты с доступными правами. Сохраните наряд.',
        ], images: [screenshot('order-work', 1426, 559, 'Позиции сметы и кнопки добавления работ и материалов.')] },
        { id: 'readiness', title: 'Рассчитать или вручную задать готовность', steps: [
          'В «Пост и исполнитель» проверьте длительность строки «Работы». Время работ, которые ждут решения клиента, указано отдельно в «На согласовании».',
          'Нажмите «Рассчитать по услугам», если хотите применять расчётное время. Оно учитывает согласованные работы, количество, рабочие часы и фактическое начало после запуска работ. Вручную измените поле «Обещали подготовить к», чтобы сохранить своё обещание.',
          'Например, для диагностики 60 минут и согласованной работы 30 минут сверьте длительность 90 минут. После добавления других работ проверьте, совпадает ли срок на экране с договорённостью клиента.',
        ] },
      ], related: ['service-order-approval', 'service-stock-and-parts', 'service-order-work'],
    },
    {
      id: 'service-order-approval', group: 'detail-orders', title: 'Согласовать дополнительные работы',
      summary: 'Зафиксируйте причину дополнительной работы, передайте ссылку и обновите смету по результату.',
      sections: [
        { id: 'pending', title: 'Подготовить позицию к согласованию', steps: [
          'В наряде «В работе» новая работа по умолчанию ожидает согласования. В строке откройте «Согласование» и проверьте «Согласование позиции» → «Ждёт согласования».',
          'Заполните «Причина допработ». Если в сохранённом наряде есть подходящее фото, выберите «Фото дефекта». Сохраните наряд.',
        ] },
        { id: 'send-link', title: 'Передать список работ клиенту', steps: [
          'В меню «Действия с заказ-нарядом» выберите «Ссылка на согласование». Нажмите «Создать ссылку для клиента», затем «Скопировать ссылку». Проверьте срок действия и передайте адрес клиенту.',
          'После ответа клиента откройте наряд и сверьте статус позиции, итог и срок готовности. В «Истории» проверьте записанное решение.',
        ], images: [screenshot('order-approval', 1440, 207, 'Действие «Ссылка на согласование» в меню наряда.'), screenshot('order-approval-link', 518, 246, 'Окно согласования с ожидающей решения работой.')] },
        { id: 'manual-decision', title: 'Зафиксировать договорённость вручную', paragraphs: [
          'В «Согласование позиции» выберите «Подтверждено», «Отклонено» или «Отложено до следующего визита». При подтверждении заполните «Кто подтвердил», если поле появилось. Сохраните изменения.',
          'Ожидающие, отклонённые и отложенные позиции не увеличивают сумму к оплате. Перед готовностью проверьте все незакрытые согласования и актуальный состав сметы.',
        ] },
      ], related: ['service-order-estimate', 'service-order-photos', 'service-order-work'],
    },
    {
      id: 'service-order-work', group: 'detail-orders', title: 'Назначить мастера и провести работы',
      summary: 'Поставьте автомобиль на пост, распределите позиции и фиксируйте начало, ожидание и готовность.',
      sections: [
        { id: 'assignment', title: 'Указать пост и исполнителя', steps: [
          'В «Пост и исполнитель» выберите «Пост СТО» и «Исполнитель по наряду». Если у отдельной работы другой мастер, откройте настройки позиции и укажите её «Исполнитель». Сохраните назначение.',
          'Проверьте, что в списке выбран действующий сотрудник и пост свободен. При начале работ нужны действующий пост и исполнитель в наряде или в рабочих позициях.',
        ] },
        { id: 'start-and-wait', title: 'Начать работу или поставить её на паузу', steps: [
          'Откройте принятый наряд и нажмите «Начать работу». В режиме расчётной готовности проверьте новый срок после фактического начала.',
          'Если работа прервалась, в «Действия с заказ-нарядом» нажмите «Поставить в ожидание». Введите причину, например ожидание поставки. Кнопка «Продолжить работу» вернёт наряд в работу.',
        ] },
        { id: 'ready', title: 'Отметить готовность', steps: [
          'Проверьте согласования, выполненные работы, выдачу материалов и применённую скидку. Нажмите «Отметить готовность» и подтвердите. Наряд будет виден в блоке «К выдаче».',
          'Если работы необходимо продолжить, выберите «Вернуть в работу» в меню наряда. Добавьте или исправьте позиции, согласуйте новые работы и повторно отметьте готовность.',
        ] },
      ], related: ['service-order-approval', 'service-stock-and-parts', 'service-order-delivery'],
    },
    {
      id: 'service-order-photos', group: 'detail-orders', title: 'Фотографии наряда и передача осмотра',
      summary: 'Снимите состояние машины при приёмке, в работе и на выдаче. Привяжите кадры к детали или всему автомобилю.',
      sections: [
        { id: 'desktop', title: 'Добавить фотографии с компьютера', steps: [
          'В сохранённом наряде откройте «Фото» и нажмите «Добавить фото». Выберите один или несколько файлов JPEG, PNG или WebP до 10 МБ каждый.',
          'В окне «Добавить фотографии» проверьте «Этап» и «Деталь кузова». Выберите «Приёмка», «Работа» или «Выдача» и нужную деталь либо весь автомобиль. Нажмите «Прикрепить» и проверьте галерею.',
        ], images: [screenshot('order-photos-attach', 518, 344, 'Выбор этапа и детали перед добавлением фотографий.'), screenshot('order-photos', 1080, 512, 'Фото приёмки в галерее наряда и фильтры по этапу и детали.')] },
        { id: 'mobile', title: 'Снять или найти кадр на телефоне', steps: [
          'В «Фото» выберите «Этап съёмки» и «Деталь», затем нажмите «Снять фото», если кнопка показана. Для готового файла нажмите «Добавить фото».',
          'Чтобы найти загруженный кадр, выберите «Этап» и «Деталь кузова или салона». Нажмите фото для просмотра. При работе без связи проверьте отметку синхронизации перед закрытием наряда.',
        ] },
        { id: 'handoff', title: 'Передать осмотр на отдельное устройство', paragraphs: [
          'Для передачи используйте «Передать на устройство» во вкладке «Осмотр». На телефоне или планшете войдите во вспомогательный аккаунт филиала. Проверьте открывшийся автомобиль, добавьте нужные отметки и фото, нажмите «Передать осмотр».',
          'На компьютере откройте тот же наряд и убедитесь, что появилось «Осмотр получен». Сохраните оставшиеся сведения приёмки в этом заказе.',
        ] },
      ], related: ['service-order-intake', 'service-order-documents', 'service-staff-app'],
    },
    {
      id: 'service-order-documents', group: 'detail-orders', title: 'Документы и сохранённые версии',
      summary: 'Выберите печатную форму, проверьте реквизиты и сохраните её для последующей печати.',
      sections: [
        { id: 'document-types', title: 'Выбрать нужную форму', paragraphs: [
          'Откройте «Документы» сохранённого наряда. «Заказ-наряд» показывает согласованный состав, «Заявка» фиксирует обращение, «Акт приёма» нужен для состояния и комплектности при приёмке, «Акт выдачи» — для передачи автомобиля.',
          'Для корпоративного заказа проверьте «Организация заказчика» и реквизиты перед формированием «Счёт» или «УПД». Если форма недоступна, прочитайте подсказку. Для части документов требуются согласованные работы, нужный статус или заполненные банковские реквизиты.',
        ], images: [screenshot('order-documents', 1440, 506, 'Доступные печатные формы в заказ-наряде автосервиса.')] },
        { id: 'issuer-and-print', title: 'Проверить компанию и распечатать', steps: [
          'На вкладке «Наряд» проверьте «Компания-исполнитель» и сохраните изменения. Если не хватает реквизитов, откройте их настройку из «Документов», сохраните и нажмите «Вернуться к наряду».',
          'Выберите форму и сверьте предпросмотр. Для копии текущего документа нажмите «Печать / PDF». Чтобы зафиксировать этот вариант для истории, нажмите «Сохранить версию».',
          'Позже раскройте «Сохранённые версии», выберите нужную дату и распечатайте сохранённую форму.',
        ] },
      ], related: ['service-order-intake', 'service-order-delivery', 'service-settings-work-order'],
    },
    {
      id: 'service-order-delivery', group: 'detail-orders', title: 'Оплата, выдача и исправление выданного наряда',
      summary: 'Сверьте готовность и задолженность, оформите передачу машины и откройте завершённый наряд для проверки.',
      sections: [
        { id: 'handover', title: 'Отметить выдачу автомобиля', steps: [
          'Откройте готовый наряд из «Главная» → «К выдаче». Сверьте работы, документы и остаток. Нажмите «Отметить выдачу», чтобы открыть «Выдача автомобиля».',
          'Если получили оплату, проверьте поля «Сумма оплаты, ₽» и «Способ оплаты». При подключённой оплате дождитесь подтверждения операции. Нажмите «Отметить выдачу» или «Выдать с долгом», если остаётся задолженность и действие доступно.',
          'Проверьте статус «Выдан» и при необходимости распечатайте «Акт выдачи».',
        ], images: [screenshot('order-delivery', 518, 300, 'Окно выдачи автомобиля с остатком и способом оплаты.')] },
        { id: 'payment', title: 'Записать оплату и сверить долг', steps: [
          'В «Оплаты» нажмите «Записать оплату», проверьте «Сумма, ₽» и «Способ оплаты». Для наряда на организацию используется «По счёту». При подключённой карте или СБП приложение показывает соответствующее действие и статус.',
          'Для ручного платежа подтвердите только фактически полученную сумму. После сохранения проверьте строку оплаты и изменившийся долг. Когда остаток получен после выдачи, используйте вкладку «Оплаты» либо «Внести оплату», если это действие есть в меню.',
        ], images: [screenshot('order-payments', 559, 299, 'Вкладка «Оплаты» с итогами и действиями.')] },
        { id: 'correction', title: 'Проверить или исправить закрытый наряд', paragraphs: [
          'Откройте выданный наряд из журнала и проверьте вкладку «История». Состав и документы доступны для просмотра. Если у вас есть права и нужно исправить сохранённые данные, в меню выберите «Редактировать завершённый наряд», затем «Открыть редактирование».',
          'При отмене заказа проверьте сохранённые платежи и складские позиции. Пока в заказе есть принятая оплата, действие «Отменить заказ» недоступно. Для возврата и исправления ошибочной оплаты используйте действия во вкладке «Оплаты».',
        ] },
      ], related: ['service-order-documents', 'service-order-work', 'detailing-finance-period'],
    },
    {
      id: 'service-stock-and-parts', group: 'detail-stock', title: 'Материалы со склада, резерв и выдача',
      summary: 'Добавьте складскую позицию в наряд, проверьте резерв и отразите фактическую передачу мастеру.',
      sections: [
        { id: 'select-stock', title: 'Подобрать позицию со склада', steps: [
          'В «Работы и материалы» нажмите «Со склада». Найдите нужную запчасть или расходник. Проверьте склад, доступный остаток и единицу измерения.',
          'Укажите нужное количество и подтвердите выбор. Проверьте новую строку в «Запчасти» или «Расходные материалы». Сохраните наряд.',
        ], images: [screenshot('stock-picker', 1440, 650, 'Выбор материалов и доступные остатки по складам.')] },
        { id: 'reserve-and-issue', title: 'Проверить резерв и выдать в работу', steps: [
          'В строке сохранённой согласованной позиции проверьте количество в резерве. При недостатке остатков проверьте другой склад или измените количество. Для будущей поставки создайте закупку по наряду.',
          'При фактической передаче мастеру нажмите в строке «Выдать в работу», если действие доступно, и подтвердите операцию. Перед выдачей сохраните изменения и убедитесь, что работы уже начались.',
          'Сверьте выдачу в карточке позиции и в «Склад» → «Движения». Остатки и резервы по складам видны в «Остатки».',
        ], images: [screenshot('order-stock-issue', 749, 131, 'Резерв позиции и выдача материала в работу.')] },
      ], related: ['service-stock-procurement', 'service-work-orders', 'detailing-stock-balances'],
    },
    {
      id: 'service-stock-procurement', group: 'detail-stock', title: 'Заказать запчасть у поставщика',
      summary: 'Отметьте заказ детали, полученную поставку и выдачу по конкретному наряду.',
      sections: [
        { id: 'supplier-order', title: 'Создать закупку в заказ-наряде', steps: [
          'Введите название детали в «Добавить позицию» и нажмите «Под заказ». В добавленной строке откройте «Закупка у поставщика».',
          'Укажите «Поставщик из справочника» или заполните «Название поставщика» вручную. Задайте «Срок поставки», проверьте статус «Заказано» и сохраните наряд. Если заполняете «Цена закупки, ₽», внесите закупочную цену одной единицы.',
        ], images: [screenshot('order-procurement', 749, 138, 'Поставщик, ожидаемая дата и статус закупки в наряде.')] },
        { id: 'receive-and-issue', title: 'Отметить поступление и передачу мастеру', steps: [
          'Когда деталь привезли, в той же строке установите «Статус закупки» → «Получено» и сохраните. Затем, когда деталь фактически передана на работы по сохранённому наряду, нажмите «Выдать в работу» и подтвердите.',
          'Проверьте статус «Выдано в работу». Если закупка не состоится, проверьте доступность «Отменено» в той же строке и сохраните изменение.',
        ], images: [screenshot('order-procurement-issue', 749, 189, 'Выдача в работу запчасти со статусом «Получено».'), screenshot('order-procurement-confirm', 518, 202, 'Подтверждение выдачи запчасти в работу.')] },
        { id: 'journal', title: 'Найти поставку в журнале закупок', paragraphs: [
          'Откройте «Склад» → «Закупки». Используйте поиск по позиции, поставщику или номеру наряда и фильтр «Статус закупки». Нажмите номер, чтобы открыть наряд и исправить данные закупки.',
          'Закупка по наряду отслеживается в его строке. Если товары поступают на склад для разных заказов, отразите приход отдельно в «Движения».',
        ], images: [screenshot('stock-purchases', 1384, 317, 'Журнал закупок по заказ-нарядам.')] },
      ], related: ['service-stock-and-parts', 'service-order-estimate', 'detailing-stock-movements'],
    },
    {
      id: 'service-staff-app', group: 'detail-orders', title: 'Кабинет мастера и фотографии назначенных работ',
      summary: 'Выдайте мастеру доступ к его нарядам, чтобы он мог сверить назначения и прикрепить фото по этапам.',
      sections: [
        { id: 'share', title: 'Подготовить вход сотрудника', steps: [
          'В «Сотрудники» → «Карточки сотрудников» сохраните номер телефона мастера. Для входа по телефону настройте шестизначный пароль в блоке «Вход в приложение». Передайте ссылку или QR-код филиала из окна «Приложение сотрудника».',
          'Для существующего аккаунта с ролью «Фото по нарядам» проверьте привязку к карточке в «Доступы команды». Из кабинета компании сотрудник с таким доступом может открыть «Мои наряды».',
        ] },
        { id: 'assigned-work', title: 'Открыть работу и добавить фото', paragraphs: [
          'После входа в «Мои наряды» найдите автомобиль и проверьте назначенные работы. Если нужного наряда нет, попросите приёмщика проверить назначение по наряду или по строке работы.',
          'В открытом назначенном наряде выберите этап «Приёмка», «Работа» или «Выдача», укажите деталь при необходимости и добавьте фото. Статус и состав заказа ведёт приёмщик в рабочем приложении.',
        ] },
      ], related: ['service-order-work', 'service-order-photos', 'detailing-staff-cards'],
    },
    {
      id: 'service-settings-work-order', group: 'detail-main', title: 'Подготовить шаблоны для приёмки и наряда',
      summary: 'Настройте повторяющиеся работы, лист осмотра и тексты печатных форм.',
      sections: [
        { id: 'standard-work', title: 'Подготовить работы по умолчанию', paragraphs: [
          'В «Настройки» → «Реквизиты и рабочие часы» найдите «Работы по умолчанию». Нажмите «Выбрать из каталога», добавьте позиции для новых нарядов и нажмите «Сохранить работы».',
          'Откройте новый наряд и проверьте предварительно добавленные позиции. Для конкретного визита поправьте состав и количество до сохранения.',
        ], images: [screenshot('company-default-works', 1384, 211, 'Настройка работ по умолчанию.')] },
        { id: 'inspection-template', title: 'Настроить лист осмотра', paragraphs: [
          'В «Лист осмотра» нажмите «Добавить пункт», введите название и нажмите «Сохранить». Проверьте список во вкладке «Осмотр» сохранённого наряда.',
          'Выберите понятные мастеру формулировки, например «Проверить передние фары» и «Проверить стекло». Во время визита отметьте результат проверки и сфотографируйте дефект, если он обнаружен.',
        ], images: [screenshot('company-checklist', 1384, 404, 'Редактор листа осмотра.')] },
        { id: 'document-text', title: 'Уточнить реквизиты и текст формы', paragraphs: [
          'Проверьте реквизиты основной и дополнительных компаний, от которых оформляете документы. В блоке «Тексты документов» выберите «Документ», заполните «Текст в конце документа» и нажмите «Сохранить текст».',
          'Откройте «Документы» в наряде, выберите форму и проверьте предпросмотр. Проверьте, что выбрана та же «Компания-исполнитель», от которой оформляете заказ.',
        ], images: [screenshot('company', 1356, 701, 'Реквизиты компании и рабочие часы филиала.'), screenshot('company-document-text', 1384, 420, 'Текст для печати в конце документа.')] },
      ], related: ['service-workday', 'service-order-intake', 'service-order-documents'],
    },
  ],
  en: [
    {
      id: 'service-workday', group: 'detail-main', title: 'The auto repair workday',
      summary: 'Start a visit and find vehicles at check-in, in progress, and ready for pickup.',
      sections: [
        { id: 'dashboard', title: 'Read the dashboard', paragraphs: [
          'On the dashboard («Главная»), At check-in («На приёмке») shows vehicles waiting for work. In progress («В работе») and On hold («Ожидание») separate active jobs from paused jobs. In the workshop («В работе на СТО») shows active, paused, and overdue work.',
          'Open a future visit from Bookings («Записи»). Use Ready for pickup («К выдаче») to open finished jobs and check their balances. Select a row to open the associated order.',
        ], images: [screenshot('workday', 1440, 1010, 'Auto repair dashboard and workday panels.')] },
        { id: 'start-visit', title: 'Choose where to start', steps: [
          'For a walk-in vehicle, select Open work order («Открыть наряд»). Fill in the form and select Create order («Создать заказ»).',
          'For a future visit, select Create booking («Создать запись»). If the customer already has a booking, open it and select Check in vehicle («Принять автомобиль»).',
          'Before opening the branch, review Company details and working hours («Реквизиты и рабочие часы»), Bays («Посты»), the Catalog («Каталог»), and employee records for technicians you assign.',
        ] },
      ], related: ['service-work-orders', 'service-bookings', 'service-settings-work-order'],
    },
    {
      id: 'service-workspace-guide', group: 'detail-main', title: 'Auto repair menus and work order form',
      summary: 'Choose an auto repair branch and find its operations, finance, and administration screens.',
      sections: [
        { id: 'branches', title: 'Choose a branch and section', paragraphs: [
          'Open the auto repair branch in the company account. Use Company branches («Филиалы компании») in the profile menu to return to the list. Verify the branch before creating a booking, expense, or employee.',
          'Dashboard («Главная»), Bookings («Записи»), and Orders («Заказы») lead to visits and jobs. Inventory («Склад»), Customers («Клиенты»), Staff («Сотрудники»), and Settings («Настройки») open their subsections. Finance («Финансы»), Marketing («Маркетинг»), and Messenger depend on your role and enabled features.',
        ] },
        { id: 'service-form', title: 'How an auto repair work order is organized', paragraphs: [
          'The Work order tab («Наряд») contains intake, diagnostics, work and materials, the bay, and the technician. Photos («Фото»), Documents («Документы»), History («История»), and Payments («Оплаты») are separate tabs. If Inspection («Осмотр») is available, complete it in the order or send it to an auxiliary device.',
          'An auto repair order lets you select the company performing the work («Компания-исполнитель»), assign a technician to the whole job or an individual service, and add a supplier purchase. Use the search icon or Ctrl+K to find a page, customer, or order.',
        ] },
      ], related: ['service-order-intake', 'service-stock-procurement', 'detailing-settings-plugins'],
    },
    {
      id: 'service-bookings', group: 'detail-booking', title: 'Book a workshop visit',
      summary: 'Check bay availability and save a future visit with contact details or a full work order.',
      sections: [
        { id: 'calendar', title: 'Day, week, and bay availability', paragraphs: [
          'Open Bookings («Записи»). In Day («День»), each bay has a row, with time running left to right. Week («Неделя») shows visits by day. Select a date in the week view to open that day.',
          'All («Все») includes active jobs. Bookings («Записи») shows scheduled visits. Use the calendar and arrows to change the date. Times are shown in Moscow time.',
        ], images: [screenshot('booking-calendar', 1384, 571, 'Horizontal schedule with time slots and bay rows.')] },
        { id: 'select-time', title: 'Find an appointment time', steps: [
          'Choose an open slot on the appropriate bay, or select the Create booking plus button («Создать запись»). In the appointment picker («Время приёма»), choose a day and an available time.',
          'Verify the time and bay in New booking («Новая запись»). If the app allows a booking alongside an active job, check when the technician expects the bay to be free.',
        ], images: [screenshot('booking-slot', 728, 760, 'Choose a visit time and bay.'), screenshot('booking-choice', 488, 192, 'After choosing the time, open a quick booking or a full work order.')] },
        { id: 'quick', title: 'Save a quick booking', steps: [
          'Select Quick booking («Быстрая запись»). Enter the customer name and license plate. Add a phone number and comment («Комментарий») if available. For an existing customer, choose the correct vehicle from the results.',
          'Select Book («Записать») and check the number. Back to schedule («К расписанию») returns to the calendar. Open work order («Открыть заказ-наряд») opens the visit.',
        ], notes: ['A quick booking can be saved on the device while offline. After it syncs, verify that it appears and opens by its order number.'], images: [screenshot('booking-quick', 488, 542, 'Quick booking for the selected time.')] },
        { id: 'full', title: 'Fill in a work order while booking', steps: [
          'After choosing the time, select Work order («Заказ-наряд»). Fill in customer and vehicle details, the reason for the visit, and known work items. Check Booking date and time («Дата и время записи») and Promised completion («Обещали подготовить к»).',
          'Select Book («Записать»). On the appointment day, reopen the same order, update the intake details, and select Check in vehicle («Принять автомобиль»).',
        ] },
      ], related: ['service-booking-reschedule', 'service-work-orders', 'service-order-intake'],
    },
    {
      id: 'service-booking-reschedule', group: 'detail-booking', title: 'Reschedule a booking or change completion',
      summary: 'Move a visit with the mouse within the shift or change its date and bay in the work order.',
      sections: [
        { id: 'drag', title: 'Drag a booking in the day view', steps: [
          'In Day («День»), drag a card marked Booked («Записан») along its row for a new time or into another bay row. Drop it on the target slot. The block keeps its length and a valid move saves immediately.',
          'To change only completion time, drag the card’s right edge. The start and bay stay in place. Press Esc before releasing the card to cancel the drag.',
        ], notes: ['Dragging is available for synced bookings that fit within the selected shift. Choose a future start time. The grid uses 30-minute slots.'] },
        { id: 'edit', title: 'Edit on a phone or move to another day', steps: [
          'Select the card in the day or week view. On a phone, swipe across the day schedule and tap the card to open the work order.',
          'Under Bay and technician («Пост и исполнитель»), update the workshop bay («Пост СТО»), booking date and time («Дата и время записи»), and promised completion («Обещали подготовить к») as needed. Select Save («Сохранить») and verify the booking in the schedule.',
        ], images: [screenshot('order-schedule', 673, 278, 'Visit date, bay, and promised completion in the work order.')] },
        { id: 'availability', title: 'Check hours and nearby bookings', paragraphs: [
          'Two overlapping bookings cannot be saved on the same bay. A planned visit can overlap with a vehicle already in progress («В работе»). Confirm when the bay will be free. If there is a conflict, choose a different time or bay.',
          'After manually changing completion time, check the promise you made to the customer. To return to a calculated time, use Calculate from services («Рассчитать по услугам») in the order when available.',
        ] },
      ], related: ['service-bookings', 'service-order-estimate'],
    },
    {
      id: 'service-work-orders', group: 'detail-orders', title: 'Open and find a work order',
      summary: 'Start on the dashboard or from a booking, and find saved work orders in the journal.',
      sections: [
        { id: 'open', title: 'Create a work order at arrival', steps: [
          'For a walk-in, open Dashboard → Open work order («Главная» → «Открыть наряд»). Find the customer and vehicle, or enter details for a new vehicle.',
          'Check the company performing the work («Компания-исполнитель») and enter the reason for the visit. Select Create order («Создать заказ») and confirm. For a booked customer, open the existing visit and select Check in vehicle («Принять автомобиль»).',
          'After saving, verify the number. A queued vehicle («В очереди») appears under At check-in («На приёмке»).',
        ] },
        { id: 'journal', title: 'Find a saved work order', steps: [
          'Open Orders («Заказы»). On Work orders («Заказ-наряды»), choose an opening date or a date range («Период») in the calendar. The default is today.',
          'Set a status if needed. Select Search orders («Поиск по заказам») and enter the license plate, VIN, customer, or order number. Select the row or number. If you cannot find it, check the dates and status.',
        ], images: [screenshot('order-journal', 1356, 410, 'The auto repair work order journal.')] },
        { id: 'drafts', title: 'Resume a draft', paragraphs: [
          'If you cannot save the order normally, select Save draft («Сохранить черновик») when it is available. Leaving an edited form may show a Save draft prompt («Сохранить черновик?»). In the work order form, expand Drafts («Черновики») and choose Resume draft («Продолжить черновик»).',
          'When your connection returns, wait for data and photos to sync. If the order has changed, open its current version and review your changes before saving again.',
        ] },
      ], related: ['service-bookings', 'service-order-intake', 'service-order-work', 'service-order-delivery'],
    },
    {
      id: 'service-order-intake', group: 'detail-orders', title: 'Check-in, inspection, and diagnostics',
      summary: 'Verify the customer and vehicle, record their condition, and document diagnostic findings.',
      sections: [
        { id: 'client', title: 'Enter customer and vehicle details', steps: [
          'In the Work order tab («Наряд»), find the existing customer by name, plate, VIN, or phone. Choose the correct vehicle from the matches and verify the details, especially for customers with multiple vehicles.',
          'Enter a new vehicle manually. Record what the customer reported in Reason for visit («Причина обращения»). For a business order, select the customer organization («Организация заказчика») if that field is available.',
        ], images: [screenshot('order-client', 775, 278, 'Customer and vehicle details in the Work order tab.')] },
        { id: 'diagnosis', title: 'Enter condition, mileage, and diagnostic findings', steps: [
          'Open Mileage, check-in, and diagnostics («Пробег, приёмка и диагностика»). Fill in Mileage («Пробег, км»), Body condition at intake («Состояние кузова при приёмке»), and Items received («Комплектность и переданные вещи»). For example, note a windshield chip and the key you received.',
          'Enter the diagnosis in Diagnostics («Диагностика») and future work in Recommendations («Рекомендации»). Save the work order.',
        ], images: [screenshot('order-diagnosis', 808, 302, 'Mileage, condition, items received, and diagnostics.')] },
        { id: 'inspection', title: 'Complete the diagram and checklist', steps: [
          'If Inspection («Осмотр») is available, open that tab or choose Open inspection («Открыть осмотр»). Complete the inspection checklist and mark damage on the diagram. If there is no visible damage, select No defects («Без дефектов»).',
          'Add photos and an inspection note («Заметка по осмотру»). In a saved order, choose Save inspection («Сохранить осмотр»). To complete it on a phone or tablet, select Send to device («Передать на устройство») and wait for Inspection received («Осмотр получен»).',
        ], images: [screenshot('order-inspection', 1418, 659, 'Inspection checklist, body diagram, and intake photos.'), screenshot('order-defects', 1440, 1010, 'Selecting a defect type on the inspection diagram.')] },
      ], related: ['service-order-photos', 'service-order-estimate', 'service-order-documents'],
    },
    {
      id: 'service-order-estimate', group: 'detail-orders', title: 'Estimates, pricing, and completion time',
      summary: 'Build an estimate from the catalog, add custom work, and check its timing and total.',
      sections: [
        { id: 'add-items', title: 'Add work or materials', steps: [
          'In Work and materials («Работы и материалы»), type a name in Add item («Добавить позицию») and select a match. Open catalog («Открыть каталог») lets you select several items and choose Add («Добавить»).',
          'For a custom job, enter a name and select the Add custom work plus button («Добавить свою работу»). For stocked materials, use From stock («Со склада»). For a supplier part, use To order («Под заказ»).',
          'Verify quantities, prices, and labor times. If you have permission, open Discounts and costs («Скидка и затраты») to adjust them. Save the work order.',
        ], images: [screenshot('order-work', 1426, 559, 'Estimate lines and controls for adding work and materials.')] },
        { id: 'readiness', title: 'Calculate or enter the completion time', steps: [
          'Under Bay and technician («Пост и исполнитель»), check the labor time under Work («Работы»). Time for items waiting for the customer’s decision appears separately under Pending approval («На согласовании»).',
          'Select Calculate from services («Рассчитать по услугам») for a calculated time. It uses approved work, quantities, working hours, and the actual start after work begins. Edit Promised completion («Обещали подготовить к») to keep a time you have chosen.',
          'For example, one hour of diagnostics and an approved 30-minute job add up to 90 minutes. After adding work, check that the new completion time matches what you agreed with the customer.',
        ] },
      ], related: ['service-order-approval', 'service-stock-and-parts', 'service-order-work'],
    },
    {
      id: 'service-order-approval', group: 'detail-orders', title: 'Get approval for additional work',
      summary: 'Record why extra work is needed, share an approval link, and update the estimate after the decision.',
      sections: [
        { id: 'pending', title: 'Prepare an item for approval', steps: [
          'In an in-progress order («В работе»), new work is pending by default. Open the line’s Approval section («Согласование») and check Item approval → Pending approval («Согласование позиции» → «Ждёт согласования»).',
          'Enter the reason («Причина допработ»). If a useful photo is already attached, select it under Defect photo («Фото дефекта»). Save the work order.',
        ] },
        { id: 'send-link', title: 'Share the list with the customer', steps: [
          'From Work order actions («Действия с заказ-нарядом»), choose Approval link («Ссылка на согласование»). Select Create customer link («Создать ссылку для клиента»), then Copy link («Скопировать ссылку»). Check the expiry and send the link to the customer.',
          'After the customer responds, open the order and verify the item status, total, and completion time. Review the saved decision in History («История»).',
        ], images: [screenshot('order-approval', 1440, 207, 'Approval link in the work order menu.'), screenshot('order-approval-link', 518, 246, 'Approval dialog with a pending work item.')] },
        { id: 'manual-decision', title: 'Record an agreement manually', paragraphs: [
          'In Item approval («Согласование позиции»), select Approved («Подтверждено»), Declined («Отклонено»), or Deferred until the next visit («Отложено до следующего визита»). When approving, fill in Who approved («Кто подтвердил») if it appears. Save your changes.',
          'Pending, declined, and deferred items do not add to the amount due. Before marking the job ready, review outstanding decisions and the current estimate.',
        ] },
      ], related: ['service-order-estimate', 'service-order-photos', 'service-order-work'],
    },
    {
      id: 'service-order-work', group: 'detail-orders', title: 'Assign a technician and manage work',
      summary: 'Assign the bay and work, then track the job from start through holds to completion.',
      sections: [
        { id: 'assignment', title: 'Assign a bay and technician', steps: [
          'Under Bay and technician («Пост и исполнитель»), choose the workshop bay («Пост СТО») and the assigned technician («Исполнитель по наряду»). If someone else is doing a particular job, open that line’s settings and set its technician («Исполнитель»). Save the assignment.',
          'Make sure the technician is active and the bay is available. Starting work requires an active bay and a technician on the order or a work item.',
        ] },
        { id: 'start-and-wait', title: 'Start work or put it on hold', steps: [
          'Open the checked-in order and select Start work («Начать работу»). If the completion time is calculated, check the updated estimate after work starts.',
          'If work pauses, choose Put on hold («Поставить в ожидание») from Work order actions («Действия с заказ-нарядом»). Enter a reason, such as a pending delivery. Select Resume work («Продолжить работу») to restart the job.',
        ] },
        { id: 'ready', title: 'Mark the work ready', steps: [
          'Review approvals, completed work, materials issued, and the discount. Select Mark ready («Отметить готовность») and confirm. The order appears under Ready for pickup («К выдаче»).',
          'If more work is needed, choose Return to work («Вернуть в работу») from the order menu. Update the items, get approval for the new work, and mark the order ready again.',
        ] },
      ], related: ['service-order-approval', 'service-stock-and-parts', 'service-order-delivery'],
    },
    {
      id: 'service-order-photos', group: 'detail-orders', title: 'Work order photos and inspection handoff',
      summary: 'Photograph the vehicle at check-in, during work, and at pickup. Associate photos with a part or the whole vehicle.',
      sections: [
        { id: 'desktop', title: 'Add photos from a computer', steps: [
          'In a saved order, open Photos («Фото») and choose Add photo («Добавить фото»). Select one or more JPEG, PNG, or WebP files up to 10 MB each.',
          'In Add photos («Добавить фотографии»), check Stage («Этап») and Body part («Деталь кузова»). Choose Intake («Приёмка»), Work («Работа»), or Handover («Выдача»), and pick a part or the whole vehicle. Select Attach («Прикрепить») and check the gallery.',
        ], images: [screenshot('order-photos-attach', 518, 344, 'Select a stage and vehicle part before attaching photos.'), screenshot('order-photos', 1080, 512, 'An intake photo in the work order gallery with stage and part filters.')] },
        { id: 'mobile', title: 'Take or find a photo on a phone', steps: [
          'In Photos, choose Photo stage («Этап съёмки») and Part («Деталь»), then select Take photo («Снять фото») if available. Use Add photo («Добавить фото») for an existing file.',
          'Filter the gallery by Stage («Этап») and Body or interior part («Деталь кузова или салона»). Select a photo to view it. When offline, check the sync status before closing the order.',
        ] },
        { id: 'handoff', title: 'Send the inspection to another device', paragraphs: [
          'Choose Send to device («Передать на устройство») in Inspection («Осмотр»). Sign in to the branch’s auxiliary account on a phone or tablet. Verify the vehicle, add the findings and photos, then choose Send inspection («Передать осмотр»).',
          'Open the same order on the computer and check for Inspection received («Осмотр получен»). Save the remaining intake details in that order.',
        ] },
      ], related: ['service-order-intake', 'service-order-documents', 'service-staff-app'],
    },
    {
      id: 'service-order-documents', group: 'detail-orders', title: 'Documents and saved versions',
      summary: 'Choose a printable form, verify the company details, and keep a version for later printing.',
      sections: [
        { id: 'document-types', title: 'Choose the document', paragraphs: [
          'Open Documents («Документы») in a saved order. Work order («Заказ-наряд») shows approved items, Request («Заявка») records the request, Intake form («Акт приёма») records condition and items received, and Handover form («Акт выдачи») records pickup.',
          'For a business order, check Customer organization («Организация заказчика») and its details before preparing Invoice («Счёт») or the Universal Transfer Document («УПД»). If a form is unavailable, read its message. Some documents need approved work, a particular status, or bank details.',
        ], images: [screenshot('order-documents', 1440, 506, 'Available printable forms for the auto repair work order.')] },
        { id: 'issuer-and-print', title: 'Verify the company and print', steps: [
          'In the Work order tab, verify the company performing the work («Компания-исполнитель») and save your changes. If details are missing, open company settings from Documents, save the details, and choose Return to order («Вернуться к наряду»).',
          'Choose a form and review its preview. Select Print / PDF («Печать / PDF») to get a copy. To keep this form in the order history, select Save version («Сохранить версию»).',
          'Later, expand Saved versions («Сохранённые версии»), choose the date, and print the saved form.',
        ] },
      ], related: ['service-order-intake', 'service-order-delivery', 'service-settings-work-order'],
    },
    {
      id: 'service-order-delivery', group: 'detail-orders', title: 'Payment, pickup, and closed-order corrections',
      summary: 'Check that work is ready and review the balance before handover. Reopen a closed order to verify its details.',
      sections: [
        { id: 'handover', title: 'Record vehicle handover', steps: [
          'Open a ready order from Dashboard → Ready for pickup («Главная» → «К выдаче»). Verify work, documents, and the balance. Select Mark handover («Отметить выдачу») to open Vehicle handover («Выдача автомобиля»).',
          'If you received money, check Payment amount («Сумма оплаты, ₽») and Payment method («Способ оплаты»). For an integrated payment, wait for confirmation. Then select Mark handover («Отметить выдачу») or Hand over with a balance («Выдать с долгом») if money remains due and the action is available.',
          'Verify Delivered («Выдан») and print the Handover form («Акт выдачи») if needed.',
        ], images: [screenshot('order-delivery', 518, 300, 'Vehicle handover dialog with the balance and payment method.')] },
        { id: 'payment', title: 'Record a payment and check the balance', steps: [
          'In Payments («Оплаты»), choose Record payment («Записать оплату»). Verify Amount («Сумма, ₽») and Payment method («Способ оплаты»). Use By invoice («По счёту») for an organization. When a linked terminal or SBP checkout is available, the app shows its action and status.',
          'For a manual payment, confirm the amount you actually received. After saving, check the payment line and outstanding balance. To record payment after handover, use Payments or Record a payment («Внести оплату») if it appears in the menu.',
        ], images: [screenshot('order-payments', 559, 299, 'Payments tab with totals and actions.')] },
        { id: 'correction', title: 'Review or correct a closed order', paragraphs: [
          'Open the delivered order from the journal and check History («История»). Its items and documents are available for review. If you have permission to change saved data, select Edit completed work order («Редактировать завершённый наряд»), then Open editing («Открыть редактирование»).',
          'Before cancelling an order, check saved payments and inventory items. Cancel order («Отменить заказ») is unavailable while the order has a received payment. Use the Payments tab to record a refund or correct a mistaken payment entry.',
        ] },
      ], related: ['service-order-documents', 'service-order-work', 'detailing-finance-period'],
    },
    {
      id: 'service-stock-and-parts', group: 'detail-stock', title: 'Stock materials, reservations, and issue',
      summary: 'Add a stock item, verify its reservation, and record its actual handover to the technician.',
      sections: [
        { id: 'select-stock', title: 'Choose an item from stock', steps: [
          'Under Work and materials («Работы и материалы»), select From stock («Со склада»). Find the part or consumable. Check the warehouse, available quantity, and unit.',
          'Enter the required quantity and confirm the selection. Check the new line under Parts («Запчасти») or Consumables («Расходные материалы») and save the order.',
        ], images: [screenshot('stock-picker', 1440, 650, 'Select materials and check stock available by warehouse.')] },
        { id: 'reserve-and-issue', title: 'Review the reservation and issue the item', steps: [
          'Check the reserved quantity on the saved approved line. If stock is short, check another warehouse or change the quantity. For a future delivery, create a supplier purchase on the order.',
          'When you hand the item to the technician, select Issue for work («Выдать в работу») if available, then confirm. Save any changes before issuing and check that work has begun.',
          'Check the issue in the item row and under Inventory → Movements («Склад» → «Движения»). Stock and reservations by warehouse are in Balances («Остатки»).',
        ], images: [screenshot('order-stock-issue', 749, 131, 'The reserved quantity and the action to issue the item.')] },
      ], related: ['service-stock-procurement', 'service-work-orders', 'detailing-stock-balances'],
    },
    {
      id: 'service-stock-procurement', group: 'detail-stock', title: 'Order a part from a supplier',
      summary: 'Track the supplier order, receipt, and issue of a part for a particular work order.',
      sections: [
        { id: 'supplier-order', title: 'Create a purchase on the work order', steps: [
          'Enter the part name in Add item («Добавить позицию») and choose To order («Под заказ»). Open Supplier purchase («Закупка у поставщика») in the new line.',
          'Choose Supplier from directory («Поставщик из справочника») or enter Supplier name («Название поставщика») manually. Set Expected delivery («Срок поставки»), check Ordered («Заказано»), and save the work order. If you fill in Purchase price («Цена закупки, ₽»), enter the cost per unit.',
        ], images: [screenshot('order-procurement', 749, 138, 'Supplier, expected date, and purchase status in the work order.')] },
        { id: 'receive-and-issue', title: 'Mark receipt and issue the part', steps: [
          'When the part arrives, set Purchase status → Received («Статус закупки» → «Получено») in the same line and save. Once the part is handed over for work on the saved order, choose Issue for work («Выдать в работу») and confirm.',
          'Verify Issued for work («Выдано в работу»). If the purchase will not go ahead, choose Cancelled («Отменено») in the same line if available and save.',
        ], images: [screenshot('order-procurement-issue', 749, 189, 'Issue action for a supplier part marked Received.'), screenshot('order-procurement-confirm', 518, 202, 'Confirm that the part was handed over for work.')] },
        { id: 'journal', title: 'Find a delivery in the purchase journal', paragraphs: [
          'Open Inventory → Purchases («Склад» → «Закупки»). Search by part, supplier, or order number and filter by Purchase status («Статус закупки»). Select the number to open the order and update purchase details.',
          'A purchase for a work order is recorded on that order’s line. Use Movements («Движения») to record a warehouse receipt when the stock is for several jobs.',
        ], images: [screenshot('stock-purchases', 1384, 317, 'Purchase journal for work orders.')] },
      ], related: ['service-stock-and-parts', 'service-order-estimate', 'detailing-stock-movements'],
    },
    {
      id: 'service-staff-app', group: 'detail-orders', title: 'Technician access and assigned work photos',
      summary: 'Give a technician access to assigned orders so they can check jobs and attach photos at each stage.',
      sections: [
        { id: 'share', title: 'Set up employee access', steps: [
          'Under Staff → Employee records («Сотрудники» → «Карточки сотрудников»), save the technician’s phone number. Set a six-digit passcode under App sign-in («Вход в приложение»). Share the branch link or QR code from Staff app («Приложение сотрудника»).',
          'For an existing Work order photos user («Фото по нарядам»), check their linked employee record in Team access («Доступы команды»). Users with this access can open My work orders («Мои наряды») from the company account.',
        ] },
        { id: 'assigned-work', title: 'Open the assigned job and add photos', paragraphs: [
          'After signing in to My work orders, find the vehicle and check the assigned work. If the order is missing, ask the service advisor to check assignment at work order or item level.',
          'In the assigned order, choose Intake («Приёмка»), Work («Работа»), or Handover («Выдача»), indicate a part if needed, and add photos. The service advisor manages order status and work items in the main app.',
        ] },
      ], related: ['service-order-work', 'service-order-photos', 'detailing-staff-cards'],
    },
    {
      id: 'service-settings-work-order', group: 'detail-main', title: 'Prepare check-in and work order templates',
      summary: 'Set up common work items, the inspection checklist, and text for printed forms.',
      sections: [
        { id: 'standard-work', title: 'Set up default work', paragraphs: [
          'Open Settings → Company details and working hours («Настройки» → «Реквизиты и рабочие часы») and find Default work («Работы по умолчанию»). Select Choose from catalog («Выбрать из каталога»), add the items to include in new orders, and choose Save work items («Сохранить работы»).',
          'Open a new work order and check its prefilled items. Adjust the items and quantities as needed before saving that visit.',
        ], images: [screenshot('company-default-works', 1384, 211, 'Default work settings.')] },
        { id: 'inspection-template', title: 'Set up the inspection checklist', paragraphs: [
          'In Inspection checklist («Лист осмотра»), choose Add item («Добавить пункт»), enter a name, and choose Save («Сохранить»). Verify the list in the Inspection tab of a saved work order.',
          'Use instructions a technician can follow, such as Check headlights and Check windshield. During intake, record the result and photograph any damage you find.',
        ], images: [screenshot('company-checklist', 1384, 404, 'Inspection checklist editor.')] },
        { id: 'document-text', title: 'Update issuer details and form text', paragraphs: [
          'Check details for the main and additional companies that issue forms. Under Document text («Тексты документов»), select Document («Документ»), enter the footer text («Текст в конце документа»), and select Save text («Сохранить текст»).',
          'Open Documents in the order, select the form, and inspect its preview. Verify that the company performing the work («Компания-исполнитель») matches the issuer.',
        ], images: [screenshot('company', 1356, 701, 'Company details and branch working hours.'), screenshot('company-document-text', 1384, 420, 'Text printed at the end of the document.')] },
      ], related: ['service-workday', 'service-order-intake', 'service-order-documents'],
    },
  ],
}
