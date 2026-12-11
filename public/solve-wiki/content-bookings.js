export const bookingArticles = {
  ru: [
    {
      id: 'detailing-booking-calendar',
      group: 'detail-booking',
      title: 'Как устроен календарь',
      summary: 'Разберитесь в дневном графике по постам, переключении дат, недельном обзоре и фильтрах.',
      sections: [
        {
          id: 'day-view',
          title: 'Дневной график по постам',
          paragraphs: [
            'Откройте «Записи» и выберите «День». По горизонтали идёт время, по вертикали расположены посты. Найдите строку нужного поста и посмотрите, на какое время в ней стоят карточки.',
            'Строка «Без поста» собирает наряды, у которых рабочее место ещё не выбрано. Для сегодняшней смены линия с текущим временем помогает сверить визиты и работы, которые уже начались.',
            'Если шкала шире экрана, прокрутите график вбок. На телефоне и планшете для этого проведите пальцем по графику. Под ним есть «Записи на день» со списком нарядов, которые можно открыть касанием.',
          ],
          images: [
            {
              src: './media/detailing-booking-day.webp',
              width: 1334,
              height: 598,
              alt: 'Дневной график с постами слева, шкалой сверху и переключателями над календарём.',
              caption: 'Дневной график с постами слева, шкалой сверху и переключателями над календарём.',
            },
          ],
        },
        {
          id: 'date-navigation',
          title: 'Как выбрать дату',
          steps: [
            'Нажимайте стрелки рядом с текущей датой. В режиме «День» они двигают календарь на один день, в режиме «Неделя» — на семь дней.',
            'Чтобы сразу перейти к другой дате, нажмите поле с календарём «Дата записи» и выберите число. Чтобы вернуться к текущей смене, нажмите на подпись даты или периода между стрелками.',
          ],
          notes: [
            'Время в графике московское. Шкала строится по рабочим часам филиала. Если смена заканчивается после полуночи, её ночные часы продолжают график с даты начала смены.',
          ],
        },
        {
          id: 'week-view',
          title: 'Обзор недели',
          paragraphs: [
            'Нажмите «Неделя», чтобы увидеть семь дней с понедельника по воскресенье. Этот вид удобен, когда клиент выбирает день или нужно посмотреть загрузку на несколько дней вперёд.',
            'Нажмите подпись нужного дня, чтобы открыть его график по времени и постам. Если вы уже видите нужный визит, нажмите его карточку, чтобы сразу открыть наряд.',
          ],
          images: [
            {
              src: './media/detailing-booking-week.webp',
              width: 1334,
              height: 621,
              alt: 'Недельный обзор. Нажмите заголовок даты, чтобы открыть график на день.',
              caption: 'Недельный обзор. Нажмите заголовок даты, чтобы открыть график на день.',
            },
          ],
        },
        {
          id: 'filters',
          title: 'Фильтры «Все» и «Записи»',
          paragraphs: [
            '«Все» показывает визиты и другие наряды, попадающие в выбранный период. На сегодня можно одновременно видеть запланированные визиты и текущую работу на постах. Наряд в ожидании можно найти в списке «Записи на день».',
            '«Записи» оставляет только визиты со статусом «Записан». После приёмки такой визит ищите через «Все», «Главное» или «Заказы». Фильтр меняет отображение. Доступность времени по-прежнему проверяется по графику поста.',
          ],
        },
      ],
      related: ['detailing-booking-card', 'detailing-booking-create', 'detailing-booking-reschedule'],
    },
    {
      id: 'detailing-booking-card',
      group: 'detail-booking',
      title: 'Карточка записи и статусы',
      summary: 'Найдите номер наряда, сведения о клиенте, время, работы и пост прямо из графика.',
      sections: [
        {
          id: 'card-fields',
          title: 'Что видно на графике',
          paragraphs: [
            'На карточке дневного графика видны номер наряда и клиент, статус, а при наличии — автомобиль, госномер, телефон, причина обращения или работы. У карточки в графике есть время начала и, если рассчитана длительность или задана готовность, время окончания.',
            'Пунктирная рамка отмечает визит, у которого пока известно только время начала. Красная рамка предупреждает о пересечении на одном посту.',
            'Для короткой карточки часть текста может не поместиться. В режиме «Неделя» карточка компактнее. В ней видны время, номер наряда, госномер при наличии и статус.',
          ],
        },
        {
          id: 'details',
          title: 'Сведения о записи и полный наряд',
          steps: [
            'В режиме «День» нажмите значок информации на карточке или откройте её правой кнопкой мыши. Появятся «Начало», «Плановая готовность», «Пост», данные клиента и автомобиля, причина обращения и работы, если они заполнены.',
            'Чтобы изменить визит или перейти к приёмке, нажмите «Открыть заказ-наряд». Из графика можно сразу открыть наряд обычным нажатием на карточку.',
          ],
          images: [
            {
              src: './media/detailing-booking-card-controls.webp',
              width: 341,
              height: 101,
              alt: 'На карточке выделены значок сведений и правый край для изменения готовности.',
              caption: 'На карточке выделены значок сведений и правый край для изменения готовности.',
            },
            {
              src: './media/detailing-booking-card-details.webp',
              width: 558,
              height: 462,
              alt: 'Сведения о записи с постом, началом, готовностью и переходом в наряд.',
              caption: 'Сведения о записи с постом, началом, готовностью и переходом в наряд.',
            },
          ],
        },
        {
          id: 'statuses',
          title: 'Что означают статусы',
          paragraphs: [
            '«Записан» означает запланированный визит. После приёмки автомобиль получает статус «В очереди» и ждёт начала работ. «В работе» означает, что работы начались, а «Ожидание» — что их поставили на паузу.',
            '«Готов» означает завершение работ. «Выдан» появится после передачи автомобиля клиенту, «Отменён» — после отмены наряда. Наряды с датой визита можно найти в списке за этот день при фильтре «Все».',
            'У текущей работы можно увидеть «Готовность к …», «Готовность не указана» или «Срок прошёл». Уточните освобождение поста у мастера, если срок неизвестен или уже прошёл.',
          ],
        },
        {
          id: 'day-list',
          title: 'Список под дневным графиком',
          paragraphs: [
            'В «Записях на день» удобно читать длинный комментарий, список работ, телефон, пост, время готовности или причину ожидания. Этот список также показывает визиты с отметкой «Вне рабочего времени», которые могли не поместиться на шкале. Нажмите строку, чтобы открыть наряд.',
          ],
        },
      ],
      related: ['detailing-booking-calendar', 'detailing-booking-reschedule', 'detailing-main-intake'],
    },
    {
      id: 'detailing-booking-create',
      group: 'detail-booking',
      title: 'Записать клиента',
      summary: 'Подберите время и пост, создайте быструю запись или заполните заказ-наряд заранее. По приезде клиента оформите приёмку в том же наряде.',
      sectionRedirects: new Map([
        ['1', { article: 'detailing-booking-create', section: 'time' }],
        ['2', { article: 'detailing-booking-create', section: 'quick' }],
      ]),
      sections: [
        {
          id: 'open',
          title: 'Открыть новую запись',
          steps: [
            'В меню откройте «Записи». Чтобы перейти в календарь с главного экрана, нажмите «Создать запись» в разделе «Главное».',
            'Выберите дату. В режиме «День» посты идут по строкам, а время — слева направо. Прокрутите шкалу до нужного времени. В режиме «Неделя» нажмите дату, чтобы открыть расписание на этот день.',
            'Нажмите «+» над календарём, чтобы открыть окно «Время приёма». Если нужное окно уже видно в режиме «День», нажмите свободную ячейку в строке поста. Сразу откроется «Новая запись» с выбранным временем и постом.',
          ],
        },
        {
          id: 'time',
          title: 'Выбрать время и пост',
          steps: [
            'В окне «Время приёма» выберите дату и «Пост». Значение «Любой» поможет найти окно на доступном посту. Проверьте его название под временем.',
            'Если клиенту удобно только после определённого часа, задайте его в поле «Искать с». Выберите время начала, затем сверьте дату, время и пост в окне «Новая запись».',
            'Пункты «Занято» и «Прошло» недоступны. Если видите «Поверх работы» или «Уточнить готовность», проверьте, когда пост освободится, прежде чем обещать время клиенту.',
          ],
          notes: [
            'Расписание работает по московскому времени и учитывает рабочие часы филиала. Для «Быстрой записи» нужен конкретный пост. Для визита без поста выберите «Время приёма» → «Пост» → «Без поста», затем время и «Заказ-наряд».',
          ],
          images: [
            {
              src: './media/detailing-booking-time-picker.webp',
              width: 682,
              height: 351,
              alt: 'Выбор поста и времени приёма. Занятые интервалы выделены отдельно.',
              caption: 'Выбор поста и времени приёма. Занятые интервалы выделены отдельно.',
            },
            {
              src: './media/detailing-booking-choice.webp',
              width: 488,
              height: 214,
              alt: 'После выбора времени доступны быстрая запись и полный заказ-наряд.',
              caption: 'После выбора времени доступны быстрая запись и полный заказ-наряд.',
            },
          ],
        },
        {
          id: 'quick',
          title: 'Сделать быструю запись',
          steps: [
            'В окне «Новая запись» нажмите «Быстрая запись». Заполните «Имя клиента», «Телефон» и «Марка и модель». «Госномер» и «Комментарий» можно заполнить, если они уже известны.',
            'Для постоянного клиента начните вводить имя, номер телефона, госномер или VIN. Выберите подходящую карточку из подсказок и проверьте, какой автомобиль подставился.',
            'Нажмите «Записать». После сообщения «Запись создана» можно нажать «К расписанию» или открыть созданный заказ-наряд по номеру.',
            'Если выбранное время уже заняли, нажмите «Другое время» и подберите новое окно. Введённые данные клиента сохранятся при смене времени.',
          ],
          notes: [
            'Услуги, материалы, осмотр и фото можно добавить позже в созданном наряде.',
            'Если появилось «Запись сохранена на этом ПК», она появится на других устройствах после синхронизации. Перед переносом дождитесь отправки.',
          ],
          images: [
            {
              src: './media/detailing-booking-quick.webp',
              width: 488,
              height: 642,
              alt: 'Пример заполнения быстрой записи с демонстрационными данными.',
              caption: 'Пример заполнения быстрой записи с демонстрационными данными.',
            },
          ],
        },
        {
          id: 'full-order',
          title: 'Заполнить заказ-наряд заранее',
          steps: [
            'В окне «Новая запись» нажмите «Заказ-наряд». Заполните данные клиента и автомобиля. Выбранные в календаре время и пост подставятся в форму.',
            'В блоке «Услуги и материалы» добавьте согласованные услуги из каталога, материалы со склада и, при необходимости, дополнительную работу кнопкой «+».',
            'В блоке «Исполнители и сроки» проверьте «Пост» и «Время записи (МСК)». При необходимости добавьте исполнителей, укажите «Плановая готовность (МСК)» и внесите договорённости в «Комментарий к заказу». На телефоне этот блок находится на шаге «Итог».',
            'Нажмите «Сохранить запись» и проверьте, что визит появился в календаре со статусом «Записан».',
          ],
          images: [
            {
              src: './media/detailing-booking-full.webp',
              width: 1384,
              height: 1159,
              alt: 'Полная форма записи. В ней выделены время визита и кнопка сохранения.',
              caption: 'Полная форма записи. В ней выделены время визита и кнопка сохранения.',
            },
          ],
        },
        {
          id: 'duration',
          title: 'Проверить длительность и готовность',
          steps: [
            'Проверьте «Плановое время» в сводке наряда. Оно складывается из длительности согласованных услуг с учётом их количества.',
            'Если у всех выбранных согласованных услуг указана длительность, Solve предложит расчётную готовность с учётом рабочих часов филиала. Нажмите «Подставить» рядом с предложенными датой и временем либо укажите срок самостоятельно в поле «Плановая готовность (МСК)».',
            'Плановая готовность должна быть позже начала записи и приходиться на рабочее время. Если появилась подсказка о занятом посте, скорректируйте время или выберите другой пост.',
          ],
          notes: [
            'Быстрая запись без услуг и срока готовности отмечает в календаре только время приезда. Добавьте длительность работ или срок готовности, когда клиент подтвердит план.',
          ],
        },
        {
          id: 'arrival',
          title: 'Принять автомобиль по записи',
          steps: [
            'Когда клиент приедет, нажмите его запись в календаре или откройте её из блока «Записи на сегодня» на экране «Главное». Если вы открыли «Сведения о записи», нажмите «Открыть заказ-наряд».',
            'В этом наряде сверьте данные клиента и машины. Если при записи пропустили госномер, внесите его сейчас. Проведите осмотр кузова, добавьте хотя бы одну общую фотографию автомобиля и проверьте согласованные работы. Для приёмки нужна хотя бы одна согласованная услуга.',
            'Нажмите «Принять автомобиль». Наряд перейдёт в статус «В очереди» и появится в блоке «Автомобили в студии».',
          ],
        },
      ],
      related: ['detailing-booking-reschedule', 'detailing-main-intake', 'detailing-orders-intake', 'detailing-booking-calendar'],
    },
    {
      id: 'detailing-booking-reschedule',
      group: 'detail-booking',
      title: 'Перенести запись или изменить длительность',
      summary: 'Передвиньте карточку, перенесите её на другой пост, потяните правый край или измените дату в наряде.',
      sectionRedirects: new Map([
        ['1', { article: 'detailing-booking-reschedule', section: 'edit-booking' }],
        ['2', { article: 'detailing-booking-create', section: 'arrival' }],
      ]),
      sections: [
        {
          id: 'drag-booking',
          title: 'Перенос мышью в дневном расписании',
          steps: [
            'Откройте «Записи», выберите «День» и нужную дату. Время идёт слева направо, каждый пост занимает отдельную строку.',
            'Возьмите мышью карточку со статусом «Записан». Передвиньте её по строке для изменения времени или на другую строку для смены поста. Начало и конец блока сдвигаются вместе. Например, запись с 10:00 до 11:00 при сдвиге на полчаса займёт интервал с 10:30 до 11:30.',
            'Отпустите карточку. Перенос сохранится сразу после проверки. Чтобы прервать перетаскивание до отпускания, нажмите Esc.',
          ],
          notes: [
            'Перетаскивание доступно для синхронизированных записей, которые целиком помещаются в рабочую смену выбранного дня. Выберите время, которое ещё не наступило. Сетка использует шаг 30 минут и учитывает границы рабочих часов.',
          ],
          images: [
            {
              src: './media/detailing-booking-drag.webp',
              width: 1334,
              height: 598,
              alt: 'При переносе приложение показывает, где окажется карточка после отпускания мыши.',
              caption: 'При переносе приложение показывает, где окажется карточка после отпускания мыши.',
            },
          ],
        },
        {
          id: 'resize-booking',
          title: 'Изменение готовности правым краем карточки',
          steps: [
            'В режиме «День» наведите мышь на правый край карточки. Потяните маркер «Перетащить время готовности» влево или вправо.',
            'Отпустите маркер в нужное время. Сохранится новый срок готовности, а время визита и пост останутся прежними.',
          ],
          notes: [
            'Готовность должна быть позже начала записи. Если согласованные работы занимают больше времени, чем вы указали, занятость поста на графике всё равно учитывает продолжительность этих работ.',
          ],
          images: [
            {
              src: './media/detailing-booking-card-controls.webp',
              width: 341,
              height: 101,
              alt: 'Потяните маркер у правого края карточки, чтобы изменить готовность.',
              caption: 'Потяните маркер у правого края карточки, чтобы изменить готовность.',
            },
          ],
        },
        {
          id: 'edit-booking',
          title: 'Перенос на другую дату или редактирование с телефона',
          steps: [
            'Нажмите карточку визита в режиме «День» или «Неделя». На сенсорном экране листайте дневной график свайпом и касайтесь карточки, чтобы открыть наряд.',
            'На вкладке «Наряд» найдите «Исполнители и сроки» на компьютере или шаг «Итог» на телефоне. Измените «Пост» и «Время записи (МСК)». Если пост пока неизвестен, выберите «Не выбран». В расписании такая запись находится в строке «Без поста».',
            'Проверьте «Плановая готовность (МСК)». При ручном переносе начало и готовность редактируются отдельно. Укажите срок сами или нажмите «Подставить», если рядом есть предложенная дата и время. Затем нажмите «Сохранить запись» и проверьте новую дату и пост в расписании.',
          ],
        },
        {
          id: 'check-availability',
          title: 'Рабочие часы, длительность и пересечения',
          paragraphs: [
            'Дата и время указаны по Москве. Начало визита должно попадать в рабочие часы филиала и быть раньше закрытия. Готовность может приходиться на момент закрытия или на другой рабочий день. Для многодневной записи задайте даты и время в наряде.',
            'Расчёт готовности учитывает длительность и количество согласованных услуг, а также рабочие часы. Материалы и услуги без согласования в расчёт не входят. Если у согласованной услуги нет длительности, заполните её или укажите готовность вручную. Ручной срок, который позже расчётного, продлевает занятость поста.',
            'Две записи на одном посту не могут пересекаться. Запись может совпасть по времени с текущей работой на этом посту. Проверьте, когда пост освободится, прежде чем подтверждать время клиенту. Если график сообщает, что пост занят, выберите другое время или пост и проверьте результат после сохранения.',
          ],
          notes: [
            'Изменение существующей записи сохраняется при наличии связи. Если быстрая запись ещё ожидает отправки с устройства, дождитесь синхронизации, прежде чем переносить её.',
          ],
        },
      ],
      related: ['detailing-booking-create', 'detailing-main-intake', 'detailing-orders-intake', 'detailing-booking-card'],
    },
  ],
  en: [
    {
      id: 'detailing-booking-calendar',
      group: 'detail-booking',
      title: 'How the calendar works',
      summary: 'Read the bay schedule, move between dates, use the weekly view, and filter bookings.',
      sections: [
        {
          id: 'day-view',
          title: 'Daily schedule by bay',
          paragraphs: [
            'Open Bookings («Записи») and select Day («День»). Time runs across the top and the bays appear in rows. Find the bay you need and check where its appointments sit on the time scale.',
            'The Unassigned row («Без поста») shows work orders without a bay. During the current shift, the current-time line helps you compare upcoming visits with jobs already underway.',
            'If the schedule is wider than the screen, scroll it sideways. On a phone or tablet, swipe across it. Below the grid, Bookings for the day («Записи на день») lists work orders you can tap to open.',
          ],
          images: [
            {
              src: './media/detailing-booking-day.webp',
              width: 1334,
              height: 598,
              alt: 'The day schedule with bays on the left, the timeline across the top, and view controls above.',
              caption: 'The day schedule with bays on the left, the timeline across the top, and view controls above.',
            },
          ],
        },
        {
          id: 'date-navigation',
          title: 'Choose a date',
          steps: [
            'Use the arrows beside the date. In Day view («День») they move one day at a time. In Week view («Неделя») they move seven days at a time.',
            'To jump to another date, open the Booking date picker («Дата записи») and select a day. Click the date or date range between the arrows to return to the current shift.',
          ],
          notes: [
            'The schedule uses Moscow time and the branch’s business hours. If a shift ends after midnight, its overnight hours continue the schedule for the date the shift started.',
          ],
        },
        {
          id: 'week-view',
          title: 'Weekly overview',
          paragraphs: [
            'Select Week («Неделя») to see Monday through Sunday. Use this view when the customer is choosing a day or when comparing the schedule over several days.',
            'Select a day heading to open its schedule by time and bay. Select an appointment card to open its work order directly.',
          ],
          images: [
            {
              src: './media/detailing-booking-week.webp',
              width: 1334,
              height: 621,
              alt: 'Weekly view. Select a date heading to open that day’s schedule.',
              caption: 'Weekly view. Select a date heading to open that day’s schedule.',
            },
          ],
        },
        {
          id: 'filters',
          title: 'All and Bookings filters',
          paragraphs: [
            'All («Все») shows visits and other work orders relevant to the selected period. For today, you can see both upcoming visits and work underway in the bays. Work on hold can appear under Bookings for the day («Записи на день»).',
            'Bookings («Записи») shows only visits with the Booked status («Записан»). After check-in, use All («Все»), the dashboard («Главное»), or Work orders («Заказы») to find the order. The filter changes what you see. Availability still follows the bay schedule.',
          ],
        },
      ],
      related: ['detailing-booking-card', 'detailing-booking-create', 'detailing-booking-reschedule'],
    },
    {
      id: 'detailing-booking-card',
      group: 'detail-booking',
      title: 'Appointment cards and statuses',
      summary: 'Find the work order number, customer, timing, services, and bay directly from the calendar.',
      sections: [
        {
          id: 'card-fields',
          title: 'What the schedule shows',
          paragraphs: [
            'In Day view, the card shows the work order number, customer, and status. When available, it also shows the vehicle, plate, phone number, and reason for the visit or planned work. It shows a start time and, when duration or readiness is known, an end time.',
            'A dashed outline marks a visit with a start time only. A red outline warns of a conflict on the same bay.',
            'Some details may be clipped on shorter cards. In Week view, cards are more compact and show the time, order number, plate if available, and status.',
          ],
        },
        {
          id: 'details',
          title: 'Appointment details and the full work order',
          steps: [
            'In Day view, select the information icon on a card or right-click it. The preview shows the start («Начало»), planned readiness («Плановая готовность»), and bay («Пост»), plus customer, vehicle, visit reason, and work details when filled in.',
            'Select Open work order («Открыть заказ-наряд») to edit the visit or start check-in. You can also open the work order directly by selecting the card in the calendar.',
          ],
          images: [
            {
              src: './media/detailing-booking-card-controls.webp',
              width: 341,
              height: 101,
              alt: 'The information icon and completion-time handle are highlighted on the card.',
              caption: 'The information icon and completion-time handle are highlighted on the card.',
            },
            {
              src: './media/detailing-booking-card-details.webp',
              width: 558,
              height: 462,
              alt: 'Appointment details with the bay, start time, planned readiness, and a link to the work order.',
              caption: 'Appointment details with the bay, start time, planned readiness, and a link to the work order.',
            },
          ],
        },
        {
          id: 'statuses',
          title: 'What the statuses mean',
          paragraphs: [
            'Booked («Записан») marks a scheduled visit. Once checked in, the vehicle is Queued («В очереди»). In progress («В работе») means work has started, and On hold («Ожидание») means it is paused.',
            'Ready («Готов») means work is complete. Handed over («Выдан») follows vehicle pickup, and Canceled («Отменён») follows cancellation. Work orders with a visit date are available in that day’s list when All («Все») is selected.',
            'A job in progress can show its readiness time, no readiness time («Готовность не указана»), or an overdue marker («Срок прошёл»). Check with the technician if the bay’s release time is unknown or overdue.',
          ],
        },
        {
          id: 'day-list',
          title: 'The list below the daily schedule',
          paragraphs: [
            'Use Bookings for the day («Записи на день») to read longer notes, work details, phone numbers, bay and readiness information, or the reason a job is paused. It can also show visits labeled Outside business hours («Вне рабочего времени»). Select a row to open the work order.',
          ],
        },
      ],
      related: ['detailing-booking-calendar', 'detailing-booking-reschedule', 'detailing-main-intake'],
    },
    {
      id: 'detailing-booking-create',
      group: 'detail-booking',
      title: 'Book a customer visit',
      summary: 'Choose a time and bay, make a quick booking or fill in the work order in advance, then check in the vehicle on the same work order when it arrives.',
      sectionRedirects: new Map([
        ['1', { article: 'detailing-booking-create', section: 'time' }],
        ['2', { article: 'detailing-booking-create', section: 'quick' }],
      ]),
      sections: [
        {
          id: 'open',
          title: 'Open a new booking',
          steps: [
            'Open Bookings («Записи») from the menu. From the dashboard («Главное»), select Create booking («Создать запись») to open the calendar.',
            'Choose a date. In Day view («День»), each bay has a row and time runs from left to right. Scroll the timeline to the time you need. In Week view («Неделя»), select a date to open that day’s schedule.',
            'Select «+» above the calendar to open the intake time picker («Время приёма»). If the slot is already visible in Day view, select an empty cell on a bay’s row to open the new booking dialog («Новая запись») with that time and bay.',
          ],
        },
        {
          id: 'time',
          title: 'Choose a time and bay',
          steps: [
            'In the intake time picker («Время приёма»), choose the date and bay («Пост»). Select Any («Любой») to find an opening on an available bay. Check the bay name shown below the time.',
            'If the customer is only available after a certain time, enter it in Search from («Искать с»). Choose a start time, then confirm the date, time, and bay in the new booking dialog («Новая запись»).',
            'Occupied («Занято») and past («Прошло») slots are unavailable. If a slot is marked Overlapping work («Поверх работы») or Check readiness («Уточнить готовность»), confirm when the bay will be free before promising the time to the customer.',
          ],
          notes: [
            'The schedule uses Moscow time and the branch’s working hours. Quick booking requires a specific bay. To book without a bay, select Intake time («Время приёма») → Bay («Пост») → No bay («Без поста»), choose a time, then select Work order («Заказ-наряд»).',
          ],
          images: [
            {
              src: './media/detailing-booking-time-picker.webp',
              width: 682,
              height: 351,
              alt: 'Choose a bay and arrival time. Occupied slots are marked separately.',
              caption: 'Choose a bay and arrival time. Occupied slots are marked separately.',
            },
            {
              src: './media/detailing-booking-choice.webp',
              width: 488,
              height: 214,
              alt: 'After choosing a time, select a quick booking or a full work order.',
              caption: 'After choosing a time, select a quick booking or a full work order.',
            },
          ],
        },
        {
          id: 'quick',
          title: 'Make a quick booking',
          steps: [
            'In the new booking dialog («Новая запись»), select Quick booking («Быстрая запись»). Enter the customer name («Имя клиента»), phone number («Телефон»), and vehicle make and model («Марка и модель»). Add the license plate («Госномер») and comment («Комментарий») if known.',
            'For a returning customer, start typing their name, phone number, plate, or VIN. Select the matching suggestion and check the vehicle details populated by the app.',
            'Select Book («Записать»). When the app confirms the booking («Запись создана»), return to the schedule («К расписанию») or open the work order by its number.',
            'If the selected slot is no longer available, select Another time («Другое время») and choose a new slot. The customer details you entered will carry over.',
          ],
          notes: [
            'You can add services, materials, inspection findings, and photos to the created work order later.',
            'If the message says the booking was saved on this computer («Запись сохранена на этом ПК»), it will appear on other devices after syncing. Wait for it to sync before rescheduling.',
          ],
          images: [
            {
              src: './media/detailing-booking-quick.webp',
              width: 488,
              height: 642,
              alt: 'A completed quick booking form with demo data.',
              caption: 'A completed quick booking form with demo data.',
            },
          ],
        },
        {
          id: 'full-order',
          title: 'Fill in a work order in advance',
          steps: [
            'In the new booking dialog («Новая запись»), select Work order («Заказ-наряд»). Enter the customer and vehicle details. The time and bay you selected in the calendar will already be filled in.',
            'Under Services and materials («Услуги и материалы»), add agreed services from the catalog, materials from stock, and extra work with «+» when needed.',
            'Under Assignees and timing («Исполнители и сроки»), check the bay («Пост») and booking time («Время записи (МСК)»). Add assignees if needed, set planned readiness («Плановая готовность (МСК)»), and record any agreements in the order comment («Комментарий к заказу»). On a phone, find these fields in the Review step («Итог»).',
            'Select Save booking («Сохранить запись») and check that the visit appears on the calendar as Booked («Записан»).',
          ],
          images: [
            {
              src: './media/detailing-booking-full.webp',
              width: 1384,
              height: 1159,
              alt: 'The full booking form with the visit time and save button highlighted.',
              caption: 'The full booking form with the visit time and save button highlighted.',
            },
          ],
        },
        {
          id: 'duration',
          title: 'Check the duration and readiness time',
          steps: [
            'Check Planned duration («Плановое время») in the work order summary. It uses each agreed service’s duration and quantity.',
            'If all selected agreed services have durations, Solve suggests a readiness time based on the branch’s working hours. Select the suggested date and time with Fill in («Подставить») or enter your own in Planned readiness («Плановая готовность (МСК)»).',
            'Planned readiness must be later than the booked start and fall within working hours. If the app says the bay is occupied, adjust the time or choose a different bay.',
          ],
          notes: [
            'A quick booking without services or a readiness time marks only the arrival time on the calendar. Add work durations or the readiness time once the customer confirms the plan.',
          ],
        },
        {
          id: 'arrival',
          title: 'Check in a booked vehicle',
          steps: [
            'When the customer arrives, select their booking in the calendar or open it from Today’s bookings («Записи на сегодня») on the dashboard («Главное»). If you opened Booking details («Сведения о записи»), select Open work order («Открыть заказ-наряд»).',
            'Use the same work order to check the customer and vehicle details. Enter the plate if it was left blank. Inspect the vehicle, add at least one overall photo, and check the agreed work. At least one agreed service is required to complete check-in.',
            'Select Check in vehicle («Принять автомобиль»). The work order moves to Queued («В очереди») and appears under Vehicles in the studio («Автомобили в студии»).',
          ],
        },
      ],
      related: ['detailing-booking-reschedule', 'detailing-main-intake', 'detailing-orders-intake', 'detailing-booking-calendar'],
    },
    {
      id: 'detailing-booking-reschedule',
      group: 'detail-booking',
      title: 'Reschedule a booking or change its duration',
      summary: 'Drag the card to another slot or bay, resize its right edge, or change the date in the work order.',
      sectionRedirects: new Map([
        ['1', { article: 'detailing-booking-reschedule', section: 'edit-booking' }],
        ['2', { article: 'detailing-booking-create', section: 'arrival' }],
      ]),
      sections: [
        {
          id: 'drag-booking',
          title: 'Drag a booking in the day view',
          steps: [
            'Open Bookings («Записи»), select Day («День»), and choose a date. Time runs left to right, with a separate row for each bay.',
            'Drag a card marked Booked («Записан»). Move it along the row to change the time or to another row to change bays. The start and end move together. For example, dragging a 10:00–11:00 booking half an hour later moves it to 10:30–11:30.',
            'Release the card. The schedule saves the move as soon as it passes validation. To cancel the drag before releasing the card, press Esc.',
          ],
          notes: [
            'You can drag a synced booking that fits entirely within the selected shift. Choose a time that has yet to start. The grid uses 30-minute increments and follows the branch’s opening and closing times.',
          ],
          images: [
            {
              src: './media/detailing-booking-drag.webp',
              width: 1334,
              height: 598,
              alt: 'While you drag, the preview shows where the booking will go when released.',
              caption: 'While you drag, the preview shows where the booking will go when released.',
            },
          ],
        },
        {
          id: 'resize-booking',
          title: 'Change completion time using the right edge',
          steps: [
            'In the day view, hover at the right edge of the card. Drag the completion-time handle («Перетащить время готовности») left or right.',
            'Release the handle at the time you want. This saves the new completion time and keeps the visit time and bay as they were.',
          ],
          notes: [
            'Completion has to be later than the booking start. If the approved services take longer than the time you set, the schedule still includes their duration in the bay reservation.',
          ],
          images: [
            {
              src: './media/detailing-booking-card-controls.webp',
              width: 341,
              height: 101,
              alt: 'Drag the handle on the right edge of the card to change planned readiness.',
              caption: 'Drag the handle on the right edge of the card to change planned readiness.',
            },
          ],
        },
        {
          id: 'edit-booking',
          title: 'Change the date or edit the booking on a phone',
          steps: [
            'Select the booking card in the day or week view («День» or «Неделя»). On a touchscreen, swipe to scroll the day view and tap a card to open its work order.',
            'On the Work order tab («Наряд»), find Staff and timing («Исполнители и сроки») on a computer or the Summary step («Итог») on a phone. Edit Bay («Пост») and Booking time («Время записи (МСК)»). If you are still choosing a bay, select None («Не выбран»). The booking appears in the No bay row («Без поста»).',
            'Check Planned completion («Плановая готовность (МСК)»). When editing the order, adjust the start and completion times separately. Enter a time yourself or select the suggested date and time («Подставить»), if available. Select Save booking («Сохранить запись»), then check the new date and bay in the schedule.',
          ],
        },
        {
          id: 'check-availability',
          title: 'Check opening hours, duration, and overlaps',
          paragraphs: [
            'Dates and times use Moscow time. The visit must start during the branch’s working hours, before closing. Completion can fall at closing time or on a later working day. For a booking that spans several days, set the dates and times in the work order.',
            'The suggested completion time uses branch hours, the duration of approved services, and their quantities. It excludes materials and unapproved services. If an approved service has no duration, enter it or set completion manually. A manual completion time later than the estimate extends the bay reservation.',
            'Two bookings cannot overlap on the same bay. A booking can overlap with work already in progress on that bay. Check when the bay will be free before confirming the visit with the customer. If the schedule flags a bay as occupied, choose a different time or bay and check the result after saving.',
          ],
          notes: [
            'You need a connection to save changes to an existing booking. If a quick booking is waiting to upload from your device, let it sync before rescheduling it.',
          ],
        },
      ],
      related: ['detailing-booking-create', 'detailing-main-intake', 'detailing-orders-intake', 'detailing-booking-card'],
    },
  ],
}
