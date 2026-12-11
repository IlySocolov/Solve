export const settingsArticles = {
  ru: [
    {
      id: 'detailing-settings-overview', group: 'detail-settings', title: 'Все настройки',
      summary: 'Найдите нужную настройку филиала и проверьте, где меняется оформление, торговые данные и подключённые функции.',
      sections: [
        {
          id: 'settings-map', title: 'Что находится в настройках',
          paragraphs: [
            'В меню откройте «Настройки» → «Все настройки». На странице «Настройки предприятия» собраны ссылки на параметры филиала.',
            '«Предприятие» содержит реквизиты исполнителя и рабочие часы. «Каталог» — цены и длительности работ. «Посты» — строки дневного графика, «Склады» — места хранения материалов.',
            '«Сотрудники» ведёт к карточкам и доступам. «Плагины» показывает подключения филиала. Настройки отдельных интеграций появляются в меню по доступу и состоянию плагина.',
          ],
          images: [{ src: './media/guide-settings.webp', width: 1384, height: 560, alt: 'Темы оформления и группы настроек предприятия.', caption: 'Темы оформления и группы настроек предприятия.' }],
        },
        {
          id: 'appearance', title: 'Тема оформления',
          paragraphs: ['В строке «Тема оформления» выберите «Тёмная» или «Светлая». Переключатель меняет оформление рабочего приложения. Настройки филиала и наряды остаются доступны из того же меню.'],
        },
        {
          id: 'roles', title: 'Права и филиал',
          paragraphs: ['Перед изменениями проверьте название филиала. Набор пунктов зависит от роли и подключений. Если настройки недоступны, обратитесь к владельцу или управляющему филиала. Запросить подключение плагина можно через поддержку Solve.'],
        },
      ],
      related: ['detailing-settings-organization', 'detailing-settings-catalog', 'detailing-settings-bays', 'detailing-settings-warehouses', 'detailing-settings-plugins'],
    },
    {
      id: 'detailing-settings-organization', group: 'detail-settings', title: 'Реквизиты и рабочие часы',
      summary: 'Заполните данные компании-исполнителя для документов и часы работы для графика.',
      sections: [
        {
          id: 'company', title: 'Реквизиты исполнителя',
          steps: [
            'Откройте «Настройки» → «Реквизиты и рабочие часы». На странице «Предприятие» выберите основную компанию.',
            'В «Реквизиты предприятия» укажите название, организационно-правовую форму, ИНН и остальные известные реквизиты. Сверьте телефон и адрес, которые будут видны в документах.',
            'Для счета добавьте банк, БИК и расчётный счёт. Заполните корреспондентский счёт, если он предусмотрен реквизитами. Нажмите «Сохранить реквизиты» и проверьте индикаторы «Документы» и «Счёт».',
          ],
        },
        {
          id: 'issuers', title: 'Какая компания попадает в документы',
          steps: [
            'Новые наряды детейлинга используют основную компанию филиала. Если нужно сохранить реквизиты ещё одной компании, нажмите «Добавить компанию». Список позволяет выбирать запись для просмотра и редактирования.',
            'В разделе «Документы» наряда проверьте компанию, от которой формируется текущая форма. Если данные неполные, воспользуйтесь переходом к реквизитам, когда он доступен, сохраните их и нажмите «Вернуться к наряду».',
          ],
        },
        {
          id: 'business-hours', title: 'Открытие и закрытие филиала',
          steps: ['Выберите основную компанию и откройте «Время работы». Укажите «Открытие» и «Закрытие» по московскому времени.', 'Сохраните реквизиты. Проверьте шкалу «Записей» и выбор времени визита. Эти часы также подставляются при создании смены.'],
        },
      ],
      related: ['detailing-booking-calendar', 'detailing-staff-shifts', 'detailing-intake-documents-payment'],
    },
    {
      id: 'detailing-settings-catalog', group: 'detail-settings', title: 'Каталог и папки',
      summary: 'Организуйте прайс по папкам, чтобы приёмщик мог быстро найти нужную работу.',
      sections: [
        {
          id: 'catalog-tree', title: 'Структура каталога',
          paragraphs: ['В «Настройки» → «Каталог» слева показаны «Папки», справа — позиции выбранной папки. Например, заведите отдельные папки для полировки, ухода за салоном и защитной плёнки. «Без папки» показывает позиции верхнего уровня.'],
          images: [{ src: './media/guide-catalog.webp', width: 1359, height: 660, alt: 'Дерево каталога слева. Кнопки «Папка» и «Позиция» выделены.', caption: 'Дерево каталога слева. Кнопки «Папка» и «Позиция» выделены.' }],
        },
        {
          id: 'folders', title: 'Создать папку или подпапку',
          steps: ['Нажмите «Папка» и укажите «Название». Для папки верхнего уровня оставьте соответствующее значение в «Родительская папка».', 'Откройте существующую папку и нажмите «Добавить подпапку», если нужно разделить её позиции. Нажмите «Сохранить».', 'Чтобы изменить название или перенести папку, откройте «Изменить папку» и проверьте родительскую папку. Для обычной смены порядка используйте маркер перетаскивания, если он показан.'],
        },
        {
          id: 'folder-maintenance', title: 'Копирование, поиск и удаление',
          steps: ['«Дублировать папку» помогает создать похожую ветку. Выберите папку назначения и проверьте названия и цены в копии.', 'Чтобы найти позицию, используйте «Найти работу, запчасть или расходник». Поиск учитывает название, папку и поставщика при наличии.', 'При удалении непустой папки проверьте «Перенести позиции и подпапки в». Выберите папку назначения или верхний уровень, затем подтвердите.'],
        },
      ],
      related: ['detailing-settings-catalog-entries', 'detailing-intake-items', 'detailing-stock-balances'],
    },
    {
      id: 'detailing-settings-catalog-entries', group: 'detail-settings', title: 'Заполнить работы и позиции каталога',
      summary: 'Создайте позицию, укажите цену, длительность и затраты, затем проверьте её в наряде.',
      sections: [
        {
          id: 'work-item', title: 'Добавить работу',
          steps: ['Выберите папку и нажмите «Позиция». Заполните «Название» и сверьте «Папка каталога». В «Вид позиции» выберите «Работа».', 'Введите «Цена, ₽», укажите «Длительность, мин» и при необходимости «Затраты за ед., ₽». Длительность используют при расчёте готовности, а затраты — для оценки себестоимости.', 'Нажмите «Сохранить». Найдите позицию в выбранной папке и проверьте цену и длительность перед использованием. В наряде работа доступна через «Услуги».'],
          images: [{ src: './media/guide-catalog-entry.webp', width: 835, height: 324, alt: 'Форма позиции каталога с полем «Длительность, мин» и кнопкой сохранения.', caption: 'Форма позиции каталога с полем «Длительность, мин» и кнопкой сохранения.' }],
        },
        {
          id: 'catalog-versus-stock', title: 'Запчасти, расходники и остатки',
          paragraphs: ['В общем каталоге также есть виды «Запчасть» и «Расходник». Для них заполняют цену продажи, закупку за единицу и «Склад / поставщик», если нужно. В приёмке детейлинга материалы с фактическим остатком выбираются через «Материалы» из склада. Для прихода и учёта количества ведите складскую карточку и движения.'],
        },
        {
          id: 'update-entries', title: 'Изменить цену, переместить или скопировать',
          steps: ['Найдите позицию и нажмите «Изменить». Обновите поля и сохраните. Для переноса выберите другую «Папка каталога».', 'Для похожей услуги используйте «Дублировать позицию». Сверьте в копии папку, название, цену и длительность. Если позиция больше не нужна, удалите её через действие в строке.'],
        },
      ],
      related: ['detailing-settings-catalog', 'detailing-intake-items', 'detailing-booking-create', 'detailing-stock-balances'],
    },
    {
      id: 'detailing-settings-bays', group: 'detail-settings', title: 'Посты и порядок в графике',
      summary: 'Создайте рабочие зоны, упорядочите их и отключите посты, на которые временно не записываете.',
      sections: [
        {
          id: 'configure-posts', title: 'Создать или изменить пост',
          steps: ['Откройте «Настройки» → «Посты». Нажмите «Добавить пост» и введите понятное название, например «Зона полировки».', 'Чтобы переименовать пост, измените его название в строке. Стрелками вверх и вниз настройте порядок. Сохраните изменения и подтвердите их.', 'Откройте «Записи», чтобы проверить строки постов. В наряде проверьте тот же список в поле «Пост».'],
          images: [{ src: './media/guide-posts.webp', width: 1384, height: 468, alt: 'Список постов и кнопка «Добавить пост».', caption: 'Список постов и кнопка «Добавить пост».' }],
        },
        {
          id: 'post-state', title: 'Отключить и снова включить пост',
          steps: ['Проверьте, есть ли действующие записи и работы на этом посту. При необходимости подберите другой пост для таких нарядов.', 'Нажмите «Отключить» у строки и сохраните. Чтобы вернуть пост в рабочий список, нажмите «Включить» и снова сохраните.', 'Если приложение сообщает, что список изменился, нажмите «Сверить с актуальным списком», проверьте названия, статусы и порядок перед сохранением.'],
          notes: ['Для некоторых ролей доступен просмотр списка. Возможность изменять посты определяется правами филиала.'],
        },
      ],
      related: ['detailing-booking-calendar', 'detailing-booking-reschedule', 'detailing-intake-completion'],
    },
    {
      id: 'detailing-settings-warehouses', group: 'detail-settings', title: 'Склады филиала',
      summary: 'Добавьте место хранения, обновите его название и выберите склад по умолчанию.',
      sections: [
        {
          id: 'manage-warehouses', title: 'Создать или переименовать склад',
          steps: ['Откройте «Настройки» → «Склады». В «Списке складов» нажмите «Добавить склад».', 'Заполните «Название склада» и нажмите «Сохранить». Для существующего склада используйте «Переименовать» и подтвердите новое название.'],
          images: [{ src: './media/guide-warehouses.webp', width: 1384, height: 426, alt: 'Список складов, признак основного склада и кнопка «Добавить склад».', caption: 'Список складов, признак основного склада и кнопка «Добавить склад».' }],
        },
        {
          id: 'default-warehouse', title: 'Склад по умолчанию',
          paragraphs: ['Нажмите «Выбрать по умолчанию» у нужного склада. Убедитесь, что рядом появился статус «По умолчанию». При работе с нарядом, поступлением или перемещением сверяйте фактически выбранный склад.'],
          notes: ['Добавление склада создаёт место хранения. Начальное и последующее количество товаров отражайте складскими движениями.'],
        },
      ],
      related: ['detailing-stock-balances', 'detailing-stock-movements', 'detailing-stock-order-reserves'],
    },
  ],
  en: [
    {
      id: 'detailing-settings-overview', group: 'detail-settings', title: 'All settings',
      summary: 'Find the branch settings for app appearance, business information, and connected features.',
      sections: [
        {
          id: 'settings-map', title: 'What you can configure',
          paragraphs: ['Open Settings («Настройки») → All settings («Все настройки»). The Business settings page («Настройки предприятия») lists branch settings.', 'Business («Предприятие») holds issuer details and hours. Catalog («Каталог») holds prices and durations. Bays («Посты») are the rows in the schedule. Warehouses («Склады») are storage locations.', 'Staff («Сотрудники») opens employee profiles and access. Plugins («Плагины») shows branch connections. Integration settings appear in the menu depending on access and plugin state.'],
          images: [{ src: './media/guide-settings.webp', width: 1384, height: 560, alt: 'Color themes and groups of business settings.', caption: 'Color themes and groups of business settings.' }],
        },
        {
          id: 'appearance', title: 'Appearance theme',
          paragraphs: ['Under Theme («Тема оформления»), select Dark («Тёмная») or Light («Светлая»). The switch changes the appearance of the workspace. Branch settings and work orders remain accessible from the same menu.'],
        },
        {
          id: 'roles', title: 'Permissions and branch',
          paragraphs: ['Check the branch name before making changes. Menu items depend on your role and enabled features. If you cannot open the settings, contact the owner or branch manager. Request plugin access through Solve support.'],
        },
      ],
      related: ['detailing-settings-organization', 'detailing-settings-catalog', 'detailing-settings-bays', 'detailing-settings-warehouses', 'detailing-settings-plugins'],
    },
    {
      id: 'detailing-settings-organization', group: 'detail-settings', title: 'Company details and business hours',
      summary: 'Enter the document issuer’s details and set the opening and closing times used by the schedule.',
      sections: [
        {
          id: 'company', title: 'Enter the issuer’s details',
          steps: ['Open Settings («Настройки») → Company details and business hours («Реквизиты и рабочие часы»). On Business («Предприятие»), select the main company.', 'Under Business details («Реквизиты предприятия»), fill in the name, legal form, tax ID, and other known details. Verify the phone and address to be printed.', 'For invoices, enter the bank, BIC, and settlement account. Add the correspondent account if applicable. Select Save details («Сохранить реквизиты») and check readiness for Documents and Invoice.'],
        },
        {
          id: 'issuers', title: 'Which company appears in documents',
          steps: ['New detailing work orders use the branch’s primary company. To save another company’s details, select Add company («Добавить компанию»). Use the list to select the record to review or edit.', 'In a work order’s Documents tab, verify the issuer shown on the form. If information is missing, use the company-details shortcut when available, save, and choose Return to work order («Вернуться к наряду»).'],
        },
        {
          id: 'business-hours', title: 'Branch opening and closing times',
          steps: ['Select the main company. Under Business hours («Время работы»), enter the opening («Открытие») and closing («Закрытие») times in Moscow time.', 'Save the details and check the scale and available times in Bookings. These hours also prefill new shifts.'],
        },
      ],
      related: ['detailing-booking-calendar', 'detailing-staff-shifts', 'detailing-intake-documents-payment'],
    },
    {
      id: 'detailing-settings-catalog', group: 'detail-settings', title: 'Catalog and folders',
      summary: 'Organize your prices into folders so staff can find the right service in a work order.',
      sections: [
        {
          id: 'catalog-tree', title: 'Catalog structure',
          paragraphs: ['In Settings → Catalog («Каталог»), Folders («Папки») appear on the left and the selected folder’s items on the right. For example, use separate folders for polishing, interior care, and protective film. No folder («Без папки») shows items at the top level.'],
          images: [{ src: './media/guide-catalog.webp', width: 1359, height: 660, alt: 'The catalog tree is on the left. Add folder and Add item are highlighted.', caption: 'The catalog tree is on the left. Add folder and Add item are highlighted.' }],
        },
        {
          id: 'folders', title: 'Create a folder or subfolder',
          steps: ['Select Folder («Папка») and enter a name. For a top-level folder, leave the corresponding value in Parent folder («Родительская папка»).', 'Open a folder and select Add subfolder («Добавить подпапку») to organize its items further. Select Save («Сохранить»).', 'To rename or move a folder, select Edit folder («Изменить папку») and check the parent. Use the drag handle to reorder folders when it is available.'],
        },
        {
          id: 'folder-maintenance', title: 'Duplicate, search, or delete',
          steps: ['Duplicate folder («Дублировать папку») creates a similar branch. Choose a destination and review the names and prices in the copy.', 'Use the catalog search to find work, parts, or consumables by name, folder, or supplier when listed.', 'When deleting a populated folder, check where items and subfolders will be moved. Choose a destination folder or the top level, then confirm.'],
        },
      ],
      related: ['detailing-settings-catalog-entries', 'detailing-intake-items', 'detailing-stock-balances'],
    },
    {
      id: 'detailing-settings-catalog-entries', group: 'detail-settings', title: 'Add services and catalog items',
      summary: 'Create a catalog entry, set price, duration, and cost, then verify it in a work order.',
      sections: [
        {
          id: 'work-item', title: 'Add a service',
          steps: ['Select a folder and click Item («Позиция»). Enter a name, check Catalog folder («Папка каталога»), and select Work («Работа») as the item type.', 'Enter the price («Цена, ₽»), duration in minutes («Длительность, мин»), and cost per unit when known. Duration is used for scheduling and cost is used for margin calculation.', 'Select Save («Сохранить»). Find the item in its folder and verify its price and duration. In a work order, add it under Services («Услуги»).'],
          images: [{ src: './media/guide-catalog-entry.webp', width: 835, height: 324, alt: 'The catalog item form with the duration field and Save button.', caption: 'The catalog item form with the duration field and Save button.' }],
        },
        {
          id: 'catalog-versus-stock', title: 'Parts, consumables, and stock levels',
          paragraphs: ['The shared catalog also offers Part («Запчасть») and Consumable («Расходник»). Record selling price, purchase cost per unit, and warehouse or supplier if needed. In detailing check-in, use Materials («Материалы») to select items with stock. Use inventory product records and movements to record quantities and receipts.'],
        },
        {
          id: 'update-entries', title: 'Update a price, move, or duplicate an item',
          steps: ['Find the item and select Edit («Изменить»). Save the updated fields. To move it, change Catalog folder («Папка каталога»).', 'To start from an existing service, select Duplicate item («Дублировать позицию»). Verify the copy’s folder, name, price, and duration. Use the delete action on the row if the item is no longer needed.'],
        },
      ],
      related: ['detailing-settings-catalog', 'detailing-intake-items', 'detailing-booking-create', 'detailing-stock-balances'],
    },
    {
      id: 'detailing-settings-bays', group: 'detail-settings', title: 'Bays and schedule order',
      summary: 'Create work areas, choose their order, and disable bays that are temporarily unavailable.',
      sections: [
        {
          id: 'configure-posts', title: 'Create or edit a bay',
          steps: ['Open Settings → Bays («Посты»). Select Add bay («Добавить пост») and give it a clear name, such as Polishing.', 'To rename a bay, edit its name in the row. Use the up and down arrows to change the order. Save and confirm.', 'Open Bookings to check the bay rows. The list also appears in the Bay field («Пост») in a work order.'],
          images: [{ src: './media/guide-posts.webp', width: 1384, height: 468, alt: 'The bay list and the Add bay button.', caption: 'The bay list and the Add bay button.' }],
        },
        {
          id: 'post-state', title: 'Disable and re-enable a bay',
          steps: ['Check for active bookings and jobs on the bay. Choose another bay for them if needed.', 'Select Disable («Отключить») on the row and save. To restore it to the working list, select Enable («Включить») and save.', 'If the list changed elsewhere, select Review current list («Сверить с актуальным списком»). Check the names, statuses, and order before saving.'],
          notes: ['Some roles can view the list. Editing depends on branch permissions.'],
        },
      ],
      related: ['detailing-booking-calendar', 'detailing-booking-reschedule', 'detailing-intake-completion'],
    },
    {
      id: 'detailing-settings-warehouses', group: 'detail-settings', title: 'Branch warehouses',
      summary: 'Add a storage location, rename it, and select the default warehouse.',
      sections: [
        {
          id: 'manage-warehouses', title: 'Create or rename a warehouse',
          steps: ['Open Settings → Warehouses («Склады»). In the warehouse list, select Add warehouse («Добавить склад»).', 'Enter a warehouse name and select Save. For an existing location, use Rename («Переименовать») and save the new name.'],
          images: [{ src: './media/guide-warehouses.webp', width: 1384, height: 426, alt: 'The warehouse list, default warehouse indicator, and Add warehouse button.', caption: 'The warehouse list, default warehouse indicator, and Add warehouse button.' }],
        },
        {
          id: 'default-warehouse', title: 'Set the default warehouse',
          paragraphs: ['Select Set as default («Выбрать по умолчанию») on the right warehouse. Check for the Default marker («По умолчанию»). Verify the selected warehouse when working with an order, receipt, or transfer.'],
          notes: ['Adding a warehouse creates a storage location. Use inventory movements to record initial quantities and later changes.'],
        },
      ],
      related: ['detailing-stock-balances', 'detailing-stock-movements', 'detailing-stock-order-reserves'],
    },
  ],
}
