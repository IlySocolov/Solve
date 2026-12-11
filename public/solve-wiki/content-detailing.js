import { bookingArticles } from './content-bookings.js'
import { integrationArticles } from './content-integrations.js'
import { operationArticles } from './content-operations.js'
import { recordArticles } from './content-records.js'
import { settingsArticles } from './content-settings.js'
import { staffArticles } from './content-staff.js'

export const detailingTopics = {
  ru: [
    { id: 'detail-main', title: 'Главное', summary: 'Приём машины, записи на сегодня, автомобили в студии и черновики.' },
    { id: 'detail-booking', title: 'Записи', summary: 'Календарь по постам, карточки визитов, быстрая запись и перенос.' },
    { id: 'detail-orders', title: 'Заказы', summary: 'Журнал нарядов, приёмка, работы, документы и выдача.' },
    { id: 'detail-stock', title: 'Склад', summary: 'Остатки материалов, движения и закупки.' },
    { id: 'detail-clients', title: 'Клиенты', summary: 'Карточки клиентов, автомобили и организации.' },
    { id: 'detail-marketing', title: 'Маркетинг', summary: 'Журнал звонков и заявки с сайта после подключения плагинов.' },
    { id: 'detail-messenger', title: 'Messenger', summary: 'Переписка с клиентами в подключённых каналах.' },
    { id: 'detail-staff', title: 'Сотрудники', summary: 'Доступы, смены, мотивации, бригады, отделы, история работ и выплаты.' },
    { id: 'detail-finance', title: 'Финансы', summary: 'Поступления, возвраты, расходы и выгрузка отчёта.' },
    { id: 'detail-settings', title: 'Настройки', summary: 'Реквизиты, рабочие часы, каталог, посты, склады и плагины.' },
    { id: 'detail-devices', title: 'Другие устройства', summary: 'Как работать с телефоном и планшетом.' },
    { id: 'detail-install', title: 'Установка приложений', summary: 'Solve Team и код филиала для входа.' },
  ],
  en: [
    { id: 'detail-main', title: 'Dashboard', summary: 'Vehicle check-in, today’s bookings, vehicles in the studio, and drafts.' },
    { id: 'detail-booking', title: 'Bookings', summary: 'Read the bay schedule and appointment cards, book a visit, or reschedule it.' },
    { id: 'detail-orders', title: 'Work orders', summary: 'Find work orders and follow them from check-in through pickup.' },
    { id: 'detail-stock', title: 'Inventory', summary: 'Stock levels, inventory movements, and purchases.' },
    { id: 'detail-clients', title: 'Customers', summary: 'Customer profiles, vehicles, and organizations.' },
    { id: 'detail-marketing', title: 'Marketing', summary: 'Review calls and website leads after enabling the relevant plugins.' },
    { id: 'detail-messenger', title: 'Messenger', summary: 'Manage customer conversations in connected channels.' },
    { id: 'detail-staff', title: 'Staff', summary: 'Access, shifts, incentives, crews, departments, work history, and payouts.' },
    { id: 'detail-finance', title: 'Finance', summary: 'Payments, refunds, expenses, and report exports.' },
    { id: 'detail-settings', title: 'Settings', summary: 'Company details, business hours, catalog, bays, warehouses, and plugins.' },
    { id: 'detail-devices', title: 'Other devices', summary: 'How to use a phone or tablet.' },
    { id: 'detail-install', title: 'Install apps', summary: 'Solve Team and the branch sign-in code.' },
  ],
}

const intakeArticleRu = {
  id: 'detailing-main-intake',
  group: 'detail-main',
  title: 'Приём машины',
  summary: 'Оформите клиента и автомобиль, проведите осмотр с фото, добавьте услуги и материалы, назначьте мастеров и доведите заказ до выдачи.',
  sections: [
    {
      id: 'start',
      title: 'Открыть приёмку',
      paragraphs: [
        'На компьютере разделы приёмки видны на одной странице. На телефоне или планшете переключайте шаги в верхней панели или кнопкой «Далее».',
      ],
      steps: [
        'Если машина приехала без записи, на экране «Главное» нажмите «Принять машину». Откроется форма «Приёмка автомобиля» для нового заказ-наряда.',
        'Если клиент записан, откройте его визит в блоке «Записи на сегодня» или в календаре «Записи». Продолжайте приёмку в этом наряде.',
      ],
      images: [
        {
          src: './media/detailing-intake-start.webp',
          width: 980,
          height: 122,
          alt: '«Принять машину» на экране «Главное»',
          caption: '«Принять машину» на экране «Главное»',
        },
      ],
    },
    {
      id: 'client',
      title: 'Клиент и автомобиль',
      steps: [
        'Начните с поля «Госномер». Если автомобиль уже есть в базе, выберите подходящую строку из подсказок. Данные машины и клиента подставятся в форму.',
        'Автомобиль также можно найти через «Имя клиента» или «Телефон». Если у постоянного клиента новая машина, введите её госномер, затем телефон клиента и выберите подсказку «Добавить введённый автомобиль клиенту».',
        'Для новой машины заполните «Госномер», «Марка и модель», «Имя клиента» и «Телефон». Укажите «VIN» и «Пробег, км», если они известны. Перед осмотром сверьте, что форма открыта для нужной машины.',
      ],
      images: [
        {
          src: './media/detailing-intake-client.webp',
          width: 576,
          height: 320,
          alt: 'Поля клиента и автомобиля при новой приёмке',
          caption: 'Поля клиента и автомобиля при новой приёмке',
        },
      ],
    },
    {
      id: 'inspection-desktop',
      title: 'Осмотр на компьютере',
      steps: [
        'В блоке «Осмотр автомобиля» нажмите на схему кузова, чтобы открыть её на весь экран.',
        'Нажмите на место повреждения на схеме и выберите тип дефекта, например «Царапина» или «Скол». В списке «Отметки осмотра» выберите созданную отметку. При необходимости заполните «Комментарий» и нажмите «Загрузить», чтобы прикрепить снимок именно к этой отметке.',
        'Если видимых повреждений нет, нажмите «Без дефектов». В поле «Заметка по осмотру» можно описать общее состояние кузова или салона. Когда закончите, нажмите «Закрыть», чтобы вернуться к наряду.',
      ],
      notes: [
        'Для приёмки также нужен хотя бы один общий снимок из блока «Фото приёмки».',
      ],
      images: [
        {
          src: './media/detailing-intake-inspection-map.webp',
          width: 1440,
          height: 466,
          alt: 'Выбор типа повреждения на развёртке кузова',
          caption: 'Выбор типа повреждения на развёртке кузова',
        },
      ],
    },
    {
      id: 'inspection-account',
      title: 'Вспомогательный аккаунт для осмотра',
      steps: [
        'С правами владельца или управляющего откройте «Сотрудники» → «Вспомогательный аккаунт» в нужном филиале. Заполните «Номер телефона» и «Пароль», затем нажмите «Сохранить аккаунт».',
        'Откройте «Сотрудники» → «Карточки сотрудников» и нажмите «Приложение сотрудника». На рабочем телефоне или планшете отсканируйте QR-код филиала или откройте показанную ссылку. Для ручного входа используйте код филиала.',
        'На устройстве введите номер телефона и пароль вспомогательного аккаунта. Когда появится «Ждём автомобиль», оставьте этот экран открытым для получения осмотра.',
      ],
      images: [{
        src: './media/detailing-handoff-account.webp',
        width: 709,
        height: 258,
        alt: 'Поля номера телефона и пароля вспомогательного аккаунта',
        caption: 'Настройка вспомогательного аккаунта в филиале.',
      }],
    },
    {
      id: 'inspection-device',
      title: 'Передать осмотр на телефон или планшет',
      steps: [
        'На компьютере откройте приёмку. Для нового визита нажмите «Главное» → «Принять машину». Новую приёмку можно отправить до заполнения клиента и услуг.',
        'В блоке «Осмотр автомобиля» нажмите «Передать на устройство». На компьютере появится отметка «Осмотр передан на устройство».',
        'На телефоне или планшете, где открыт вспомогательный аккаунт этого филиала, автоматически появятся номер наряда и схема кузова. Сверьте номер наряда перед осмотром.',
      ],
      images: [{
        src: './media/detailing-handoff-send.webp',
        width: 503,
        height: 298,
        alt: 'Кнопка «Передать на устройство» рядом со схемой кузова',
        caption: 'Передача осмотра из наряда на компьютере.',
      }],
    },
    {
      id: 'inspection-return',
      title: 'Провести осмотр и вернуть его в наряд',
      steps: [
        'Нажмите на место повреждения на схеме телефона и выберите тип дефекта. В карточке отметки можно заполнить «Комментарий», нажать «Снять фото» или «Выбрать фото». Если повреждений нет, нажмите «Без дефектов».',
        'При необходимости заполните «Заметка по осмотру». В блоке «Фотографии автомобиля» нажмите «Снять фото автомобиля» и выберите ракурс для общего снимка.',
        'На телефоне нажмите «Передать осмотр». Появится подтверждение «Осмотр передан», а устройство снова покажет «Ждём автомобиль».',
        'В открытом наряде на компьютере дождитесь отметки «Осмотр получен». Проверьте дефекты на схеме, заметку и фото, затем продолжите приёмку в этом наряде.',
      ],
      images: [
        {
          src: './media/detailing-handoff-scheme.webp',
          width: 412,
          height: 900,
          shape: 'phone',
          alt: 'Номер наряда и схема кузова на телефоне после передачи осмотра',
          caption: 'Схема, которую получил вспомогательный аккаунт.',
        },
        {
          src: './media/detailing-handoff-return.webp',
          width: 412,
          height: 900,
          shape: 'phone',
          alt: 'Кнопка «Передать осмотр» под фотографиями автомобиля',
          caption: 'Возврат отметок, заметки и фотографий в наряд.',
        },
      ],
    },
    {
      id: 'services',
      title: 'Выберите услуги из каталога',
      steps: [
        'В блоке «Услуги и материалы» нажмите «Услуги». В окне «Каталог» раскройте папку в списке «Категории» или введите название услуги либо папки в поиск «Название или категория».',
        'Отметьте нужные услуги галочками. Проверьте список «Выбрано» и нажмите «Добавить», чтобы перенести все отмеченные услуги в наряд.',
        'В списке «Услуги» проверьте длительность и «Кол-во» каждой позиции. Цена подставится из каталога. Если у вас есть финансовый доступ, цену можно скорректировать прямо в наряде.',
      ],
      images: [
        {
          src: './media/detailing-intake-services.webp',
          width: 884,
          height: 714,
          alt: 'Раскрытая папка, отмеченная услуга и кнопка «Добавить»',
          caption: 'Раскрытая папка, отмеченная услуга и кнопка «Добавить»',
        },
      ],
    },
    {
      id: 'materials',
      title: 'Добавьте материалы со склада',
      steps: [
        'Нажмите «Материалы». В окне «Со склада» введите название или артикул. При необходимости укажите «Склад», выберите «Расходный материал» в фильтре «Тип позиции» и проверьте «Наличие».',
        'Проверьте колонку «Доступно» и склад в строке материала. Нажмите «+» у нужной строки. В списке «Выбрано» укажите количество в единицах этой позиции в пределах свободного остатка.',
        'Нажмите «Добавить в наряд» и проверьте позиции в блоке «Материалы со склада».',
      ],
      notes: [
        'При сохранении наряда согласованные материалы резервируются на выбранном складе. Когда наряд принят в работу и вы фактически берёте материал, нажмите «Выдать со склада» в строке материала.',
      ],
      images: [
        {
          src: './media/detailing-intake-materials.webp',
          width: 1440,
          height: 980,
          alt: 'Поиск по складу, кнопка «+», количество и добавление в наряд',
          caption: 'Поиск по складу, кнопка «+», количество и добавление в наряд',
        },
      ],
    },
    {
      id: 'extra-work',
      title: 'Добавьте дополнительную работу',
      steps: [
        'Если нужной услуги нет в каталоге, нажмите «+» рядом с кнопками «Услуги» и «Материалы». Откроется окно «Дополнительная работа».',
        'Заполните «Название работы», «Цена, ₽» и «Длительность, мин». Нажмите «Добавить в наряд». Работа появится в списке «Услуги» текущего наряда.',
        'Если наряд уже в статусе «В работе», новая услуга получит статус «Ждёт согласования». Откройте настройки согласования этой позиции, укажите «Причина допработ» и при необходимости выберите «Фото дефекта» из фотографий наряда.',
        'После согласия клиента выберите «Подтверждено», заполните «Кто подтвердил» и сохраните изменения наряда.',
      ],
      images: [
        {
          src: './media/detailing-intake-tools.webp',
          width: 237,
          height: 59,
          alt: 'Кнопка «+» для отдельной работы в наряде',
          caption: 'Кнопка «+» для отдельной работы в наряде',
        },
        {
          src: './media/detailing-intake-extra.webp',
          width: 464,
          height: 302,
          alt: 'Пример заполнения окна «Дополнительная работа»',
          caption: 'Пример заполнения окна «Дополнительная работа»',
        },
      ],
    },
    {
      id: 'photos',
      title: 'Фото приёмки',
      steps: [
        'В блоке «Фото приёмки» выберите «Ракурс». Для первого снимка используйте «Весь автомобиль». Можно добавить вид спереди, сзади, оба борта, салон и багажник.',
        'На компьютере нажмите «Загрузить фото» и выберите файлы. В обычной приёмке на телефоне можно сразу нажать «Снять фото». При осмотре через вспомогательный аккаунт используйте «Снять фото автомобиля» или «Выбрать фото» и укажите ракурс. Нажмите «Передать осмотр», чтобы фото появились в наряде на компьютере.',
        'Дождитесь появления снимков в галерее. В поле «Комплектность при приёмке» укажите, какие ключи, принадлежности и вещи клиент оставил вместе с машиной.',
      ],
      notes: [
        'Для завершения приёмки нужен хотя бы один общий снимок в этом блоке. Фото отдельных дефектов хранятся в отметках осмотра. Для общих снимков подходят JPEG, PNG и WebP. Исходный файл может весить до 25 МБ. Приложение сжимает крупные снимки и преобразует HEIC или AVIF, если браузер открывает этот формат.',
      ],
      images: [
        {
          src: './media/detailing-intake-photos.webp',
          width: 695,
          height: 282,
          alt: 'Выбор ракурса и загрузка фото на компьютере',
          caption: 'Выбор ракурса и загрузка фото на компьютере',
        },
      ],
    },
    {
      id: 'performers',
      title: 'Исполнители',
      steps: [
        'Откройте блок «Исполнители и сроки». На телефоне или планшете он входит в шаг «Итог».',
        'В поле «Исполнитель» выберите мастера. Для работы командой повторите выбор для каждого участника. Список включает действующих мастеров филиала.',
        'Если вам доступны финансовые настройки, проверьте поле «Доля с работ, %». Для сотрудника с настроенной мотивацией Solve подставляет ставку из его схемы.',
      ],
      images: [
        {
          src: './media/detailing-intake-performers.webp',
          width: 657,
          height: 224,
          alt: 'Назначенный мастер, доля и выбор следующего исполнителя',
          caption: 'Назначенный мастер, доля и выбор следующего исполнителя',
        },
      ],
    },
    {
      id: 'timing',
      title: 'Пост и сроки',
      steps: [
        'Укажите рабочую зону в поле «Пост». Для машины по записи проверьте «Время записи (МСК)».',
        'Задайте обещанные клиенту дату и время в поле «Плановая готовность (МСК)». Если появилась кнопка «Подставить» с расчётным временем, её можно нажать и затем проверить результат.',
        'Сверьте «Плановое время» в сводке и внесите договорённости в «Комментарий к заказу». Если приложение сообщает, что пост занят, выберите другой пост или скорректируйте время.',
      ],
      notes: [
        'Расчётное время складывается из длительности согласованных услуг с учётом количества и рабочих часов филиала. Если у услуги нет длительности, укажите плановую готовность вручную.',
      ],
      images: [
        {
          src: './media/detailing-intake-timing.webp',
          width: 657,
          height: 223,
          alt: 'Выбор поста и расчётное время в блоке «Исполнители и сроки»',
          caption: 'Выбор поста и расчётное время в блоке «Исполнители и сроки»',
        },
      ],
    },
    {
      id: 'complete',
      title: 'Завершение приёмки',
      steps: [
        'Сверьте автомобиль, клиента, отметки осмотра, общие фото, состав и сумму заказа. Для приёмки требуется хотя бы одна согласованная услуга.',
        'В новом визите или записи нажмите «Принять автомобиль». Если визит уже сохранён для осмотра на вспомогательном устройстве, нажмите «Сохранить приёмку». Если приложение укажет на незаполненный блок, заполните его и повторите действие.',
        'Когда наряд получит статус «В очереди», его можно открыть в «Автомобили в студии» на экране «Главное» или через «Заказы».',
      ],
      images: [
        {
          src: './media/detailing-intake-complete.webp',
          width: 235,
          height: 67,
          alt: 'Кнопка «Принять автомобиль» внизу формы',
          caption: 'Кнопка «Принять автомобиль» внизу формы',
        },
      ],
    },
    {
      id: 'documents',
      title: 'Документы',
      paragraphs: [
        'Сохраните изменения и откройте вкладку «Документы» в наряде. Выберите нужную форму по задаче.',
        '«Заказ-наряд» содержит согласованные услуги, материалы и стоимость. «Заявка» фиксирует обращение клиента, заявленные работы и сроки.',
        '«Акт приёма-передачи» фиксирует состояние машины, отметки на схеме и комплектность. «Акт выдачи» подтверждает передачу автомобиля после работ.',
        '«Счёт» содержит сумму и банковские реквизиты. «УПД» оформляют по завершённым работам и согласованным позициям.',
      ],
      steps: [
        'Нажмите на название документа и проверьте в предпросмотре данные клиента, машины и исполнителя.',
        'Выберите «Печать / PDF» напротив нужного документа. В окне печати браузера выберите принтер или сохранение в PDF.',
        'Если нужно оставить экземпляр в наряде, нажмите «Сохранить версию». Документ можно снова открыть и распечатать из списка «Сохранённые версии».',
      ],
      notes: ['Для счёта нужны банковские реквизиты. «Акт выдачи» и «УПД» доступны после завершения работ. Если форма недоступна, проверьте подсказку рядом с ней.'],
      images: [{
        src: './media/detailing-intake-documents.webp',
        width: 1384,
        height: 533,
        alt: 'Вкладка «Документы», список форм и кнопка «Печать / PDF»',
        caption: 'Варианты документов и предпросмотр акта приёма-передачи.',
      }],
    },
    {
      id: 'payments',
      title: 'Оплата',
      paragraphs: [
        'В сохранённом наряде откройте вкладку «Оплаты». Здесь видны поступления, остаток долга и возвраты. Для заказов физлиц базовые способы — «Наличные» и «Перевод».',
        'Набор способов зависит от плагинов и оборудования филиала. «Карта» доступна при подключении совместимого платёжного терминала и кассы. «СБП» доступна при настроенном QR-коде филиала или динамической оплате по ссылке либо QR-коду. Для наряда на организацию используется «По счёту».',
      ],
      steps: [
        'Нажмите «Записать оплату», проверьте «Сумма, ₽» и выберите «Способ оплаты». Для наличных или перевода укажите полученную сумму, полную или частичную, и подтвердите запись.',
        'При оплате через подключённый терминал дождитесь подтверждения операции. Если настроена динамическая СБП, нажмите «Создать ссылку» и передайте клиенту ссылку или покажите QR-код. Подтверждённая оплата появится в наряде.',
        'Проверьте поступление и остаток. При выдаче остаток можно принять через «Выдать автомобиль» и поле «Оплата при выдаче, ₽», если у вас есть доступ к оплате.',
      ],
      images: [
        {
          src: './media/detailing-intake-payments.webp',
          width: 1384,
          height: 557,
          alt: 'Вкладка «Оплаты» и форма «Новая оплата» с суммой и способом',
          caption: 'Запись оплаты в сохранённом наряде.',
        },
        {
          src: './media/detailing-intake-payment-methods.webp',
          width: 559,
          height: 309,
          alt: 'В раскрытом списке выделены «Наличные» и «Перевод»',
          caption: 'Базовые способы оплаты в филиале без дополнительных подключений.',
        },
      ],
    },
    {
      id: 'work',
      title: 'Работа по наряду и выдача',
      steps: [
        'Когда мастер приступит к машине, откройте наряд в приложении и нажмите «Начать работу». Для паузы нажмите «Поставить в ожидание» и укажите причину. Для возобновления нажмите «Продолжить работу».',
        'С доступом «Фото по нарядам» мастер может открыть кабинет «Мои наряды» через личный кабинет филиала и выбрать назначенный наряд. В «Назначенных работах» видны его согласованные услуги. В «Фотографии автомобиля» выберите этап «Приёмка», «Работа» или «Выдача» и нажмите «Снять фото» либо «Добавить фото».',
        'Перед завершением проверьте согласования и выдачу материалов. Нажмите «Завершить работу», свяжитесь с клиентом и отметьте «Клиент уведомлён». При передаче машины нажмите «Выдать автомобиль» и подтвердите выдачу. Если вам доступна оплата, в этом же окне укажите полученную сумму и способ оплаты.',
      ],
      images: [
        {
          src: './media/detailing-intake-work.webp',
          width: 345,
          height: 66,
          alt: 'Кнопка «Начать работу» в принятом заказ-наряде',
          caption: 'Кнопка «Начать работу» в принятом заказ-наряде',
        },
        {
          src: './media/detailing-intake-work-active.webp',
          width: 603,
          height: 66,
          alt: 'Пауза и завершение работ в активном заказе',
          caption: 'Пауза и завершение работ в активном заказе',
        },
      ],
    },
  ],
  related: ['detailing-main-drafts', 'detailing-booking-reschedule', 'detailing-orders-intake', 'detailing-devices-phone-tablet'],
}

const intakeArticleEn = {
  id: 'detailing-main-intake',
  group: 'detail-main',
  title: 'Vehicle check-in',
  summary: 'Record customer and vehicle details, inspect and photograph the vehicle, add services and materials, assign technicians, and track the job through pickup.',
  sections: [
    {
      id: 'start',
      title: 'Open vehicle check-in',
      paragraphs: [
        'On a computer, the form sections appear on one page. On a phone or tablet, use the tabs at the top or Next («Далее») to move between steps.',
      ],
      steps: [
        'For a walk-in, open the dashboard («Главное») and select Check in vehicle («Принять машину»). The check-in form («Приёмка автомобиля») opens for a new work order.',
        'For a booked visit, open it in Today’s bookings («Записи на сегодня») or in the Bookings calendar («Записи»). Continue check-in in that work order.',
      ],
      images: [
        {
          src: './media/detailing-intake-start.webp',
          width: 980,
          height: 122,
          alt: 'Vehicle check-in button on the dashboard',
          caption: 'Vehicle check-in button on the dashboard',
        },
      ],
    },
    {
      id: 'client',
      title: 'Customer and vehicle',
      steps: [
        'Start with the license plate («Госномер»). If the vehicle is already on file, choose the matching suggestion to fill in the vehicle and customer details.',
        'You can also look up a vehicle by customer name («Имя клиента») or phone («Телефон»). To link a new vehicle to an existing customer, enter the new plate and the customer’s phone number, then choose the suggestion to add the vehicle to that customer («Добавить введённый автомобиль клиенту»).',
        'For a new vehicle, fill in the license plate («Госномер»), make and model («Марка и модель»), customer name («Имя клиента»), and phone («Телефон»). Enter the VIN («VIN») and odometer reading («Пробег, км») if available. Verify the vehicle before starting the inspection.',
      ],
      images: [
        {
          src: './media/detailing-intake-client.webp',
          width: 576,
          height: 320,
          alt: 'Customer and vehicle fields for a new check-in',
          caption: 'Customer and vehicle fields for a new check-in',
        },
      ],
    },
    {
      id: 'inspection-desktop',
      title: 'Inspect the vehicle on a computer',
      steps: [
        'Under Vehicle inspection («Осмотр автомобиля»), select the body diagram to open it full screen.',
        'Select the damaged spot on the diagram and choose the defect type, such as a scratch («Царапина») or chip («Скол»). Open the resulting marker in the Inspection markers list («Отметки осмотра»). Use the comment field («Комментарий») if needed and select Upload («Загрузить») to attach a photo to that marker.',
        'If there is no visible damage, select No defects («Без дефектов»). Use the inspection notes field («Заметка по осмотру») for the overall condition of the body or interior. When finished, select Close («Закрыть») to return to the work order.',
      ],
      notes: [
        'Check-in also requires at least one overall vehicle photo in Check-in photos («Фото приёмки»).',
      ],
      images: [
        {
          src: './media/detailing-intake-inspection-map.webp',
          width: 1440,
          height: 466,
          alt: 'Choosing a defect type on the body diagram',
          caption: 'Choosing a defect type on the body diagram',
        },
      ],
    },
    {
      id: 'inspection-account',
      title: 'Set up the auxiliary inspection account',
      steps: [
        'As an owner or manager, open Staff («Сотрудники») → Auxiliary account («Вспомогательный аккаунт») in the relevant branch. Enter the phone number («Номер телефона») and password («Пароль»), then select Save account («Сохранить аккаунт»).',
        'Open Staff («Сотрудники») → Employee profiles («Карточки сотрудников») and select Employee app («Приложение сотрудника»). On the work phone or tablet, scan the branch’s QR code or open the link shown. You can also sign in using the branch code.',
        'On the device, enter the auxiliary account’s phone number and password. Leave the Waiting for vehicle screen («Ждём автомобиль») open to receive the inspection.',
      ],
      images: [{
        src: './media/detailing-handoff-account.webp',
        width: 709,
        height: 258,
        alt: 'Phone number and password fields for the auxiliary account',
        caption: 'Setting up the auxiliary account for a branch.',
      }],
    },
    {
      id: 'inspection-device',
      title: 'Send the inspection to a phone or tablet',
      steps: [
        'Open check-in on the computer. For a new visit, go to the dashboard («Главное») and select Check in vehicle («Принять машину»). You can send a new inspection before entering customer details or services.',
        'Under Vehicle inspection («Осмотр автомобиля»), select Send to device («Передать на устройство»). The computer displays Inspection sent to device («Осмотр передан на устройство»).',
        'The work order number and body diagram automatically appear on the device signed in with that branch’s auxiliary account. Verify the work order number before starting.',
      ],
      images: [{
        src: './media/detailing-handoff-send.webp',
        width: 503,
        height: 298,
        alt: 'Send to device button next to the body diagram',
        caption: 'Sending the inspection from the work order on the computer.',
      }],
    },
    {
      id: 'inspection-return',
      title: 'Inspect the vehicle and send the results back',
      steps: [
        'Tap the damaged spot on the phone’s diagram and choose a defect type. In the marker details, add a comment («Комментарий»), take a photo («Снять фото»), or choose a photo («Выбрать фото»). If there is no damage, select No defects («Без дефектов»).',
        'Add an inspection note («Заметка по осмотру») if needed. Under Vehicle photos («Фотографии автомобиля»), select Take vehicle photo («Снять фото автомобиля») and choose an angle for the overall photo.',
        'Select Send inspection («Передать осмотр») on the phone. The device displays Inspection sent («Осмотр передан») and returns to Waiting for vehicle («Ждём автомобиль»).',
        'In the open work order on the computer, wait for Inspection received («Осмотр получен»). Review the diagram, note, and photos, then continue check-in in that work order.',
      ],
      images: [
        {
          src: './media/detailing-handoff-scheme.webp',
          width: 412,
          height: 900,
          shape: 'phone',
          alt: 'The work order number and body diagram on the phone after the inspection arrives',
          caption: 'The diagram received by the auxiliary account.',
        },
        {
          src: './media/detailing-handoff-return.webp',
          width: 412,
          height: 900,
          shape: 'phone',
          alt: 'Send inspection button below the vehicle photos',
          caption: 'Sending the inspection markers, note, and photos back to the work order.',
        },
      ],
    },
    {
      id: 'services',
      title: 'Select services from the catalog',
      steps: [
        'Under Services and materials («Услуги и материалы»), click Services («Услуги»). In the catalog («Каталог»), open a folder under Categories («Категории») or search for a service or folder by name.',
        'Select the checkboxes for the services you need. Review the Selected list («Выбрано») and click Add («Добавить») to add all checked services to the work order.',
        'In the Services list, check the duration and quantity («Кол-во») of each service. The price comes from the catalog. Staff with financial access can adjust it in the work order.',
      ],
      images: [
        {
          src: './media/detailing-intake-services.webp',
          width: 884,
          height: 714,
          alt: 'An open folder, a selected service, and the Add button',
          caption: 'An open folder, a selected service, and the Add button',
        },
      ],
    },
    {
      id: 'materials',
      title: 'Add materials from stock',
      steps: [
        'Click Materials («Материалы»). In the stock picker («Со склада»), enter the item name or SKU. Use Warehouse («Склад»), Item type («Тип позиции»), and Availability («Наличие») to narrow the results. Consumables are listed as «Расходный материал».',
        'Check the Available column («Доступно») and the warehouse in the item row. Click «+» next to the item. In the Selected list («Выбрано»), enter the quantity in the unit shown, up to the available amount.',
        'Click Add to work order («Добавить в наряд») and check the new lines under Materials from stock («Материалы со склада»).',
      ],
      notes: [
        'Saving the work order reserves approved materials at the selected warehouse. Once work is underway and you take a material from stock, click Issue from stock («Выдать со склада») on its row.',
      ],
      images: [
        {
          src: './media/detailing-intake-materials.webp',
          width: 1440,
          height: 980,
          alt: 'Stock search, add control, selected quantity, and confirmation',
          caption: 'Stock search, add control, selected quantity, and confirmation',
        },
      ],
    },
    {
      id: 'extra-work',
      title: 'Add an extra job',
      steps: [
        'If a service is missing from the catalog, click «+» next to Services («Услуги») and Materials («Материалы»). The Extra job dialog («Дополнительная работа») opens.',
        'Enter the job name («Название работы»), price in rubles («Цена, ₽»), and duration in minutes («Длительность, мин»). Click Add to work order («Добавить в наряд»). The job appears in the Services list for this work order.',
        'On an In progress work order («В работе»), a new service starts as Awaiting approval («Ждёт согласования»). Open the line’s approval details, enter why the work is needed («Причина допработ»), and choose a defect photo («Фото дефекта») from the work order if needed.',
        'Once the customer agrees, select Approved («Подтверждено»), enter who approved it («Кто подтвердил»), and save the work order.',
      ],
      images: [
        {
          src: './media/detailing-intake-tools.webp',
          width: 237,
          height: 59,
          alt: 'The plus button for adding a custom job',
          caption: 'The plus button for adding a custom job',
        },
        {
          src: './media/detailing-intake-extra.webp',
          width: 464,
          height: 302,
          alt: 'A filled example of the Additional work dialog',
          caption: 'A filled example of the Additional work dialog',
        },
      ],
    },
    {
      id: 'photos',
      title: 'Intake photos',
      steps: [
        'In Intake photos («Фото приёмки»), choose an angle («Ракурс»). Start with a whole-vehicle photo («Весь автомобиль»). You can also add the front, rear, both sides, cabin, and trunk.',
        'On a computer, select Upload photos («Загрузить фото») and choose your files. In the regular check-in form on a phone, select Take photo («Снять фото»). In the auxiliary account, select Take vehicle photo («Снять фото автомобиля») or Choose photo («Выбрать фото») and choose an angle. Select Send inspection («Передать осмотр») to make the photos available in the work order on the computer.',
        'Wait for the photos to appear in the gallery. Use the intake inventory field («Комплектность при приёмке») to record keys, accessories, and belongings the customer left with the vehicle.',
      ],
      notes: [
        'To complete check-in, add at least one overall photo here. Keep close-ups with the corresponding inspection marks. JPEG, PNG, and WebP are supported for overall photos. Solve can resize a source image of up to 25 MB and convert HEIC or AVIF if the browser can open the format.',
      ],
      images: [
        {
          src: './media/detailing-intake-photos.webp',
          width: 695,
          height: 282,
          alt: 'Choosing an angle and uploading photos on a computer',
          caption: 'Choosing an angle and uploading photos on a computer',
        },
      ],
    },
    {
      id: 'performers',
      title: 'Assignees',
      steps: [
        'Open Assignees and timing («Исполнители и сроки»). On a phone or tablet, it is part of the Review step («Итог»).',
        'Choose a technician in the Assignee field («Исполнитель»). Repeat for each team member. The list shows active technicians at this branch.',
        'If your role grants access to financial settings, check the labor share («Доля с работ, %»). For a technician with a pay plan, Solve fills in the rate from that plan.',
      ],
      images: [
        {
          src: './media/detailing-intake-performers.webp',
          width: 657,
          height: 224,
          alt: 'An assigned technician, labor share, and another assignee selector',
          caption: 'An assigned technician, labor share, and another assignee selector',
        },
      ],
    },
    {
      id: 'timing',
      title: 'Work bay and timing',
      steps: [
        'Choose a work area in the Bay field («Пост»). For a scheduled visit, check the booking time («Время записи (МСК)»).',
        'Enter the date and time promised to the customer in Planned readiness («Плановая готовность (МСК)»). If the suggested time appears beside the Fill in button («Подставить»), select it and check the result.',
        'Check the planned duration («Плановое время») in the summary and record any arrangements in the order comment («Комментарий к заказу»). If the app says the bay is occupied, choose a different bay or adjust the time.',
      ],
      notes: [
        'The estimate uses the duration and quantity of approved services and the branch’s opening hours. If a service has no duration, enter the planned readiness time manually.',
      ],
      images: [
        {
          src: './media/detailing-intake-timing.webp',
          width: 657,
          height: 223,
          alt: 'The bay selector and suggested readiness in Assignees and timing',
          caption: 'The bay selector and suggested readiness in Assignees and timing',
        },
      ],
    },
    {
      id: 'complete',
      title: 'Complete check-in',
      steps: [
        'Review the vehicle, customer, inspection marks, overall photos, and order items and total. Check-in requires at least one approved service.',
        'For a new visit or a booking, select Check in vehicle («Принять автомобиль»). If the visit was already saved for inspection on an auxiliary device, select Save check-in («Сохранить приёмку»). If the app flags an incomplete section, complete it and try again.',
        'Once the order is queued («В очереди»), open it from Vehicles in the studio («Автомобили в студии») on the dashboard («Главное») or from Work orders («Заказы»).',
      ],
      images: [
        {
          src: './media/detailing-intake-complete.webp',
          width: 235,
          height: 67,
          alt: 'The Check in vehicle button at the bottom of the form',
          caption: 'The Check in vehicle button at the bottom of the form',
        },
      ],
    },
    {
      id: 'documents',
      title: 'Documents',
      paragraphs: [
        'Save the work order changes and open the Documents tab («Документы»). Select the form you need.',
        'Work order («Заказ-наряд») lists agreed services, materials, and charges. Service request («Заявка») records the customer’s request, requested work, and dates.',
        'Vehicle handover report («Акт приёма-передачи») records the vehicle’s condition, body diagram findings, and items left with it. Vehicle release report («Акт выдачи») confirms handover after the work.',
        'Invoice («Счёт») shows the amount due and bank details. The universal transfer document («УПД») covers completed work and approved items.',
      ],
      steps: [
        'Select the document name and check the customer, vehicle, and service provider details in the preview.',
        'Select Print / PDF («Печать / PDF») next to the document. Choose a printer or Save as PDF in your browser’s print dialog.',
        'To keep a copy on the work order, select Save version («Сохранить версию»). You can reopen or print it from Saved versions («Сохранённые версии»).',
      ],
      notes: ['Invoices require bank details. Vehicle release reports and universal transfer documents are available once work is marked complete. If a form is unavailable, check the message next to it.'],
      images: [{
        src: './media/detailing-intake-documents.webp',
        width: 1384,
        height: 533,
        alt: 'Documents tab, list of forms, and Print / PDF button',
        caption: 'Document options and the vehicle handover report preview.',
      }],
    },
    {
      id: 'payments',
      title: 'Payment',
      paragraphs: [
        'Open the Payments tab («Оплаты») in a saved work order to see receipts, the balance due, and refunds. The basic methods for individual customers are Cash («Наличные») and Bank transfer («Перевод»).',
        'Available methods depend on the branch’s plugins and equipment. Card («Карта») is available with a compatible payment terminal and cash register. SBP («СБП») supports a configured branch QR code or a dynamic payment link or QR code. For a work order billed to an organization, use Invoice («По счёту»).',
      ],
      steps: [
        'Select Record payment («Записать оплату»). Check the amount («Сумма, ₽») and choose a payment method («Способ оплаты»). For cash or a transfer, enter the full or partial amount received and confirm.',
        'For a connected terminal, wait for the payment confirmation. If dynamic SBP is configured, select Create link («Создать ссылку») and share the link or show the QR code. The confirmed payment will appear in the work order.',
        'Check the recorded payment and remaining balance. If you have payment access, collect the balance through Hand over vehicle («Выдать автомобиль») and the Payment at handover field («Оплата при выдаче, ₽»).',
      ],
      images: [
        {
          src: './media/detailing-intake-payments.webp',
          width: 1384,
          height: 557,
          alt: 'Payments tab and New payment form with amount and method fields',
          caption: 'Recording a payment in a saved work order.',
        },
        {
          src: './media/detailing-intake-payment-methods.webp',
          width: 559,
          height: 309,
          alt: 'Cash and Bank transfer highlighted in the payment method list',
          caption: 'Basic payment methods at a branch without additional integrations.',
        },
      ],
    },
    {
      id: 'work',
      title: 'Track work and hand over the vehicle',
      steps: [
        'When the technician starts, open the work order in the app and select Start work («Начать работу»). To pause, select Put on hold («Поставить в ожидание») and give a reason. Select Resume work («Продолжить работу») when work resumes.',
        'With Work order photos access («Фото по нарядам»), a technician can open My work orders («Мои наряды») from the branch portal and select an assigned order. Assigned work («Назначенные работы») shows their approved services. Under Vehicle photos («Фотографии автомобиля»), choose Check-in («Приёмка»), Work («Работа»), or Pickup («Выдача»), then select Take a photo («Снять фото») or Add a photo («Добавить фото»).',
        'Before finishing work, check that approvals are settled and materials have been issued. Select Finish work («Завершить работу»), contact the customer, and record it with Customer notified («Клиент уведомлён»). At pickup, select Hand over vehicle («Выдать автомобиль») and confirm. If you have payment access, record the amount received and method in the same dialog.',
      ],
      images: [
        {
          src: './media/detailing-intake-work.webp',
          width: 345,
          height: 66,
          alt: 'Start work on a checked-in work order',
          caption: 'Start work on a checked-in work order',
        },
        {
          src: './media/detailing-intake-work-active.webp',
          width: 603,
          height: 66,
          alt: 'Put an in-progress job on hold or finish it',
          caption: 'Put an in-progress job on hold or finish it',
        },
      ],
    },
  ],
  related: ['detailing-main-drafts', 'detailing-booking-reschedule', 'detailing-orders-intake', 'detailing-devices-phone-tablet'],
}

const deviceArticleRu = {
  id: 'detailing-devices-phone-tablet',
  group: 'detail-devices',
  title: 'Телефон и планшет',
  summary: 'Как устроена мобильная форма и как получить осмотр с компьютера.',
  sections: [
    {
      id: 'compact-order',
      title: 'Пошаговый заказ-наряд на телефоне и планшете',
      steps: [
        'Войдите в рабочее приложение, откройте «Главное» → «Принять машину» или выберите существующий визит в «Записях». На телефоне и планшете форма разбита на шаги.',
        'Сверху выберите «Клиент и авто», «Дефекты», «Фото приёмки», «Услуги и материалы» или «Итог». Внизу используйте «Назад» и «Далее». В шаге «Фото приёмки» можно нажать «Снять фото».',
        'В шаге «Итог» проверьте исполнителей, пост, плановую готовность и сумму. Внизу находится кнопка сохранения. В новом визите это «Принять автомобиль», в уже начатой приёмке — «Сохранить приёмку».',
      ],
      images: [
        { src: './media/device-order-phone.webp', width: 412, height: 785, shape: 'phone', alt: 'Первый шаг на телефоне. Сверху видны все пять шагов, внизу — «Далее».', caption: 'Первый шаг на телефоне. Сверху видны все пять шагов, внизу — «Далее».' },
        { src: './media/detailing-intake-device-photos.webp', width: 824, height: 1800, shape: 'phone', alt: 'Фото приёмки в сохранённом наряде. Выберите ракурс и нажмите «Снять фото».', caption: 'Фото приёмки в сохранённом наряде. Выберите ракурс и нажмите «Снять фото».' },
        { src: './media/device-order-tablet.webp', width: 804, height: 865, alt: 'На планшете в «Итоге» видны исполнители, пост, время готовности и кнопка приёмки.', caption: 'На планшете в «Итоге» видны исполнители, пост, время готовности и кнопка приёмки.' },
      ],
    },
    {
      id: 'auxiliary-inspection',
      title: 'Осмотр на вспомогательном устройстве',
      paragraphs: ['На телефоне или планшете войдите во вспомогательный аккаунт филиала. После команды «Передать на устройство» с компьютера сразу откроется схема кузова. Отметьте состояние машины, добавьте фото и нажмите «Передать осмотр». Результат появится в том же наряде на компьютере.'],
      images: [
        { src: './media/detailing-handoff-scheme.webp', width: 412, height: 900, shape: 'phone', alt: 'Схема автомобиля на вспомогательном устройстве после команды «Передать на устройство».', caption: 'Схема автомобиля на вспомогательном устройстве после команды «Передать на устройство».' },
      ],
    },
    {
      id: 'employee-app',
      title: 'Назначенные наряды в приложении сотрудника',
      paragraphs: ['Откройте QR-код или ссылку своего филиала и войдите по телефону и паролю, который настроил управляющий. В «Мои наряды» видны назначенные автомобили, номера нарядов, их статусы и сроки готовности. Из этого экрана можно перейти к списку постов.'],
      images: [
        { src: './media/staff-app-assigned-orders.webp', width: 364, height: 372, shape: 'phone', alt: 'Список назначений сотрудника после входа по телефону.', caption: 'Список назначений сотрудника после входа по телефону.' },
      ],
    },
  ],
  related: ['detailing-main-intake', 'detailing-intake-inspection', 'detailing-staff-app', 'detailing-staff-inspection-account'],
}

const deviceArticleEn = {
  id: 'detailing-devices-phone-tablet',
  group: 'detail-devices',
  title: 'Phone and tablet',
  summary: 'How the mobile form works and how to receive an inspection from a computer.',
  sections: [
    {
      id: 'compact-order',
      title: 'A step-by-step work order on phones and tablets',
      steps: [
        'Sign in to the workspace and select Check in vehicle («Главное» → «Принять машину»), or open an existing appointment in Bookings («Записи»). On phones and tablets the form is split into steps.',
        'Choose Customer and vehicle («Клиент и авто»), Defects («Дефекты»), Check-in photos («Фото приёмки»), Services and materials («Услуги и материалы»), or Summary («Итог») at the top. Use Back («Назад») and Next («Далее») at the bottom. Under Check-in photos, you can select Take photo («Снять фото»).',
        'Under Summary, check the assignees, bay, planned readiness time, and total. Save using the button at the bottom. A new visit uses Check in vehicle («Принять автомобиль»), and check-in already in progress uses Save check-in («Сохранить приёмку»).',
      ],
      images: [
        { src: './media/device-order-phone.webp', width: 412, height: 785, shape: 'phone', alt: 'The first step on a phone, with all five steps at the top and Next at the bottom.', caption: 'The first step on a phone, with all five steps at the top and Next at the bottom.' },
        { src: './media/detailing-intake-device-photos.webp', width: 824, height: 1800, shape: 'phone', alt: 'Check-in photos on a saved work order. Choose an angle and select Take photo.', caption: 'Check-in photos on a saved work order. Choose an angle and select Take photo.' },
        { src: './media/device-order-tablet.webp', width: 804, height: 865, alt: 'The tablet Summary shows assignees, bay, readiness time, and the check-in button.', caption: 'The tablet Summary shows assignees, bay, readiness time, and the check-in button.' },
      ],
    },
    {
      id: 'auxiliary-inspection',
      title: 'Inspecting on an auxiliary device',
      paragraphs: ['Sign in to the branch’s auxiliary account on the phone or tablet. When the computer sends the inspection («Передать на устройство»), the body diagram opens on the device. Record the vehicle’s condition, add photos, and select Send inspection («Передать осмотр»). The results appear in the same work order on the computer.'],
      images: [
        { src: './media/detailing-handoff-scheme.webp', width: 412, height: 900, shape: 'phone', alt: 'The body diagram on the auxiliary device after the computer sends the inspection.', caption: 'The body diagram on the auxiliary device after the computer sends the inspection.' },
      ],
    },
    {
      id: 'employee-app',
      title: 'Assigned work orders in the employee app',
      paragraphs: ['Open the branch QR code or link and sign in using your phone number and the password set up by your manager. My work orders («Мои наряды») lists assigned vehicles, order numbers, statuses, and readiness times. You can also open the list of bays.'],
      images: [
        { src: './media/staff-app-assigned-orders.webp', width: 364, height: 372, shape: 'phone', alt: 'An employee’s assignments after signing in by phone.', caption: 'An employee’s assignments after signing in by phone.' },
      ],
    },
  ],
  related: ['detailing-main-intake', 'detailing-intake-inspection', 'detailing-staff-app', 'detailing-staff-inspection-account'],
}

const intakeChapterDefinitions = [
  {
    id: 'detailing-intake-inspection',
    sections: ['inspection-desktop', 'inspection-account', 'inspection-device', 'inspection-return', 'photos'],
    related: ['detailing-intake-items', 'detailing-staff-inspection-account', 'detailing-devices-phone-tablet'],
    ru: { title: 'Осмотр и фото приёмки', summary: 'Осмотрите машину на компьютере или отправьте схему на вспомогательное устройство. Добавьте общие фото и снимки дефектов.' },
    en: { title: 'Inspection and check-in photos', summary: 'Inspect the vehicle on a computer or send the diagram to an auxiliary device. Add overall photos and defect close-ups.' },
  },
  {
    id: 'detailing-intake-items',
    sections: ['services', 'materials', 'extra-work'],
    related: ['detailing-intake-completion', 'detailing-stock-order-reserves', 'detailing-settings-catalog'],
    ru: { title: 'Услуги, материалы и допработы', summary: 'Выберите услуги из папок, добавьте материалы со склада и внесите отдельную работу в наряд.' },
    en: { title: 'Services, materials, and additional work', summary: 'Select services from the catalog, add stock items, and enter a custom job.' },
  },
  {
    id: 'detailing-intake-completion',
    sections: ['performers', 'timing', 'complete', 'work'],
    related: ['detailing-intake-documents-payment', 'detailing-orders-intake', 'detailing-staff-order-shares'],
    ru: { title: 'Исполнители, сроки и завершение', summary: 'Назначьте мастеров и пост, укажите срок, завершите приёмку и ведите наряд до выдачи.' },
    en: { title: 'Assignees, timing, and completion', summary: 'Assign technicians and a bay, set the readiness time, complete check-in, and track work through pickup.' },
  },
  {
    id: 'detailing-intake-documents-payment',
    sections: ['documents', 'payments'],
    related: ['detailing-orders-documents', 'detailing-finance-payments'],
    ru: { title: 'Документы и оплата', summary: 'Выберите форму документа, сохраните её версию и запишите оплату в наряде.' },
    en: { title: 'Documents and payment', summary: 'Choose a document, save a version, and record payment on the work order.' },
  },
]

const staffAppUrl = 'https://staff.solveerp.ru/'
const staffAppQr = { src: './media/solve-team-qr.png', width: 264, height: 264 }
const installArticleRu = {
  id: 'detailing-install-team', group: 'detail-install', title: 'Solve Team',
  summary: 'Приложение для сотрудников детейлинга.',
  sections: [
    {
      id: 'open-app',
      title: 'Открыть на телефоне',
      links: [{ href: staffAppUrl, title: 'Открыть Solve Team' }],
      images: [{ ...staffAppQr, alt: 'QR-код общего входа в Solve Team', caption: 'Отсканируйте QR-код камерой телефона, чтобы открыть общий вход.' }],
    },
    {
      id: 'branch-code',
      title: 'Где взять код филиала',
      paragraphs: [
        'Управляющий найдёт код через «Сотрудники» → «Карточки сотрудников» → «Приложение сотрудника». В этом окне показаны «Код филиала», ссылка и QR-код для выбранного филиала.',
        'При входе по общему QR-коду введите код филиала и нажмите «Продолжить». Если управляющий передал ссылку или QR-код филиала, сразу откроется форма входа.',
      ],
      images: [{ src: './media/team-login-branch-code.webp', width: 412, height: 342, shape: 'phone', alt: 'Экран общего входа с полем «Код филиала» и кнопкой «Продолжить».', caption: 'При общем входе сначала выберите филиал по коду.' }],
    },
    {
      id: 'employee-sign-in',
      title: 'Вход сотрудника',
      paragraphs: ['Введите номер телефона из карточки сотрудника и пароль, который выдал управляющий. Нажмите «Войти». Если открыли другой филиал, выберите «Сменить филиал» и введите нужный код.'],
      images: [{ src: './media/team-login-phone.webp', width: 412, height: 452, shape: 'phone', alt: 'Экран входа сотрудника с полями «Номер телефона», «Пароль» и кнопкой «Войти».', caption: 'Форма входа сотрудника после выбора филиала.' }],
    },
  ],
  related: ['detailing-staff-app'],
}

const installArticleEn = {
  id: 'detailing-install-team', group: 'detail-install', title: 'Solve Team',
  summary: 'The app for detailing staff.',
  sections: [
    {
      id: 'open-app',
      title: 'Open on a phone',
      links: [{ href: staffAppUrl, title: 'Open Solve Team' }],
      images: [{ ...staffAppQr, alt: 'QR code for the Solve Team sign-in page', caption: 'Scan the QR code with your phone camera to open the sign-in page.' }],
    },
    {
      id: 'branch-code',
      title: 'Where to find the branch code',
      paragraphs: [
        'In the workspace, a manager can open Staff («Сотрудники») → Employee records («Карточки сотрудников») → Employee app («Приложение сотрудника»). The dialog shows the selected branch’s code, link, and QR code.',
        'If you use the general QR code, enter the branch code and select Continue («Продолжить»). A branch-specific link or QR code takes you straight to the sign-in form.',
      ],
      images: [{ src: './media/team-login-branch-code.webp', width: 412, height: 342, shape: 'phone', alt: 'The general sign-in screen with a branch code field and Continue button.', caption: 'Use the branch code to choose a location on the general sign-in screen.' }],
    },
    {
      id: 'employee-sign-in',
      title: 'Employee sign-in',
      paragraphs: ['Enter the phone number on your employee record and the password provided by your manager. Select Sign in («Войти»). To open a different branch, select Change branch («Сменить филиал») and enter its code.'],
      images: [{ src: './media/team-login-phone.webp', width: 412, height: 452, shape: 'phone', alt: 'The employee sign-in screen with phone, password, and Sign in controls.', caption: 'The employee sign-in form after choosing a branch.' }],
    },
  ],
  related: ['detailing-staff-app'],
}

function intakeGuide(guide, language) {
  const sections = new Map(guide.sections.map((section) => [section.id, section]))
  const chapters = intakeChapterDefinitions.map(({ id, sections: sectionIds, related, ...translations }) => ({
    id,
    group: guide.group,
    ...translations[language],
    sections: sectionIds.map((sectionId) => sections.get(sectionId)),
    related: [guide.id, ...related],
  }))

  const chapterBySection = new Map(chapters.flatMap((chapter) => chapter.sections.map(({ id }) => [id, chapter.id])))
  const sectionRedirects = new Map(guide.sections.flatMap(({ id }, index) => {
    const article = chapterBySection.get(id)
    return article ? [[id, { article, section: id }], [String(index + 1), { article, section: id }]] : []
  }))

  return [{
    ...guide,
    sections: guide.sections.filter(({ id }) => !chapterBySection.has(id)),
    chapters: chapters.map(({ id }) => id),
    chaptersTitle: language === 'ru' ? 'Инструкции по приёмке' : 'Check-in instructions',
    sectionRedirects,
  }, ...chapters]
}

export const detailingArticles = {
  ru: [...intakeGuide(intakeArticleRu, 'ru'), ...operationArticles.ru, ...bookingArticles.ru, ...recordArticles.ru, ...staffArticles.ru, ...settingsArticles.ru, ...integrationArticles.ru, deviceArticleRu, installArticleRu],
  en: [...intakeGuide(intakeArticleEn, 'en'), ...operationArticles.en, ...bookingArticles.en, ...recordArticles.en, ...staffArticles.en, ...settingsArticles.en, ...integrationArticles.en, deviceArticleEn, installArticleEn],
}
