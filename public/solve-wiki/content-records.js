export const recordArticles = {
  ru: [
    {
      id: 'detailing-stock-balances',
      group: 'detail-stock',
      title: 'Остатки',
      summary: 'Проверьте наличие по складам, заведите позицию и сверяйте учётный запас с фактическим.',
      sections: [
        {
          id: 'find-stock',
          title: 'Проверьте наличие',
          steps: [
            'В меню «Склад» откройте «Остатки». Выберите конкретный склад или «Все склады», чтобы увидеть суммарный остаток.',
            'Введите название или артикул в поле «Название или артикул». Сверьте единицу измерения в строке позиции, например мл, л, м² или шт.',
            'Смотрите «Остаток» для общего количества, «В резерве» для количества под наряды и «Доступно» для свободного количества. Например, из 10 л при резерве 3 л свободны 7 л.',
          ],
          notes: ['При финансовом доступе видна колонка «Себестоимость за ед.». «Цена продажи» берётся из карточки позиции.'],
          images: [{ src: './media/manual-stock-balances.webp', width: 1359, height: 517, alt: 'Поиск по остаткам и колонки «Доступно / резерв» и «Остаток».', caption: 'Поиск по остаткам и колонки «Доступно / резерв» и «Остаток».' }],
        },
        {
          id: 'edit-stock-item',
          title: 'Добавьте или измените позицию',
          steps: [
            'Нажмите «Добавить позицию». Укажите «Название», при наличии «Артикул», «Тип» и «Единица измерения». Для своей единицы выберите «Своя единица» и заполните «Обозначение единицы».',
            'Заполните поле «Цена продажи». Поле «Закупочная цена за единицу» можно заполнить заранее, чтобы цена подставилась при оформлении прихода. Нажмите «Сохранить».',
            'Для правки нажмите строку позиции или значок карандаша. После первого складского движения тип и единица измерения закреплены, название, артикул и цены можно править.',
          ],
        },
        {
          id: 'reconcile-stock',
          title: 'Сверьте фактическое количество',
          steps: [
            'Выберите конкретный склад и сравните пересчитанное количество с колонкой «Остаток». Зарезервированные единицы входят в этот остаток, пока их не выдали.',
            'Зафиксируйте излишек через «Приход», а недостачу свободного остатка через «Списание». Запишите причину в поле «Комментарий» и после проведения проверьте новую цифру на странице «Остатки».',
          ],
          notes: ['Создание позиции и изменение её карточки не меняют количество на складе. Для пополнения новой позиции оформите «Приход».'],
        },
      ],
      related: ['detailing-stock-movements', 'detailing-stock-order-reserves', 'detailing-settings-warehouses'],
    },
    {
      id: 'detailing-stock-movements',
      group: 'detail-stock',
      title: 'Движения',
      summary: 'Оформите приход, списание или перемещение и найдите запись операции в журнале.',
      sections: [
        {
          id: 'receipt',
          title: 'Оформите приход',
          steps: [
            'В «Склад» → «Движения» нажмите «Приход». Выберите склад назначения и существующую позицию. Если позиции ещё нет, сначала нажмите «Добавить позицию» на странице склада.',
            'Введите количество в единицах позиции и фактическую закупочную цену за единицу. Если открывается «Поставщик из справочника», выберите организацию. Для ручного ввода оставьте «Ввести вручную» и заполните «Поставщик».',
            'При необходимости добавьте «Комментарий» и нажмите «Провести». Проверьте запись и новый остаток выбранного склада.',
          ],
        },
        {
          id: 'write-off',
          title: 'Спишите свободный остаток',
          steps: [
            'Нажмите «Списание». Выберите склад и позицию. В форме доступны позиции со свободным остатком на выбранном складе.',
            'Укажите количество в пределах доступного остатка и запишите причину в «Комментарий». Нажмите «Провести». В журнале у списания будет знак минус.',
          ],
          notes: ['Материалы для конкретного наряда выдавайте кнопкой «Выдать со склада» в строке наряда. Так движение будет связано с заказом.'],
        },
        {
          id: 'transfer',
          title: 'Переместите позицию между складами',
          steps: [
            'Нажмите «Перемещение». Заполните «Склад-отправитель» и «Склад назначения». Для операции нужны два разных склада и свободный остаток на складе-отправителе.',
            'Выберите позицию, укажите количество и нажмите «Провести». В журнале склад-отправитель и склад назначения показаны в одной строке со стрелкой.',
            'Проверьте, что количество уменьшилось на складе-отправителе и увеличилось на складе назначения на одну и ту же величину.',
          ],
          images: [{ src: './media/manual-stock-transfer.webp', width: 768, height: 546, alt: 'Выбор складов, позиции и количества в форме перемещения.', caption: 'Выбор складов, позиции и количества в форме перемещения.' }],
        },
        {
          id: 'movement-log',
          title: 'Найдите запись в журнале',
          paragraphs: [
            'Журнал показывает дату и время, «Операция», позицию, склад, количество и примечание. В фильтре «Операция» доступны «Приход», «Списание», «Перемещение», «Выдача по наряду», «Возврат по наряду», «Резерв по наряду» и «Снятие резерва».',
            'Сузьте список по складу и типу операции. Через поиск найдите наименование, артикул, поставщика, примечание или номер наряда. Нажмите номер наряда в записи, чтобы открыть его.',
            'Резерв и его снятие меняют свободное количество, выдача и возврат меняют остаток на складе.',
          ],
          images: [{ src: './media/manual-stock-movements.webp', width: 1359, height: 492, alt: 'В журнале движений видны резервы и номера связанных нарядов.', caption: 'В журнале движений видны резервы и номера связанных нарядов.' }],
        },
      ],
      related: ['detailing-stock-balances', 'detailing-stock-order-reserves', 'detailing-clients-organizations'],
    },
    {
      id: 'detailing-stock-procurements',
      group: 'detail-stock',
      title: 'Закупки',
      summary: 'Найдите поставку по наряду и проверьте её историю и этап выдачи.',
      sections: [
        {
          id: 'procurement-log',
          title: 'Найдите поставку в журнале',
          steps: [
            'Откройте «Склад» → «Закупки». Введите название позиции, поставщика или номер наряда. При необходимости выберите «Статус закупки».',
            'Сверьте колонки «Ожидается», «Статус» и «Количество». В колонке «Изменение» видны дата и время записи. Если есть сведения об авторе или правке данных, они появятся там же.',
            'Нажмите номер в колонке «Наряд», чтобы открыть заказ. Для одной позиции в журнале может быть несколько строк, по одной на каждое зафиксированное изменение.',
          ],
          notes: ['Финансовый доступ открывает «Закупка за ед.» и «Маржа до скидки». «Продажа за ед.» показывает цену позиции в наряде.'],
        },
        {
          id: 'procurement-statuses',
          title: 'Как читать статусы',
          paragraphs: [
            '«Заказано» означает, что поставщику заказали согласованную с клиентом позицию и указали срок поставки. «Получено» фиксируют после поставки с фактической закупочной ценой. «Выдано в работу» означает, что полученную позицию передали для выполнения работ.',
            '«Отменено» фиксирует отмену закупки. При её возобновлении появляется новая запись «Заказано» или «Получено».',
            'В детейлинге эта вкладка показывает историю закупок, привязанных к нарядам. Когда поставку приняли на склад, оприходуйте её через «Движения» → «Приход». В форме приёмки складские позиции добавляют через «Материалы».',
          ],
        },
      ],
      related: ['detailing-stock-movements', 'detailing-stock-order-reserves', 'detailing-clients-organizations'],
    },
    {
      id: 'detailing-stock-order-reserves',
      group: 'detail-stock',
      title: 'Резерв и выдача по наряду',
      summary: 'Зарезервируйте расходники в наряде и проведите выдачу, когда мастер заберёт их со склада.',
      sections: [
        {
          id: 'reserve-for-order',
          title: 'Зарезервируйте материал',
          steps: [
            'В наряде откройте «Услуги и материалы», нажмите «Материалы» и подберите позицию в окне «Со склада». Сверьте склад, единицу измерения и свободное количество.',
            'Нажмите «+» у материала, проверьте количество в блоке «Выбрано» и нажмите «Добавить в наряд». Сохраните изменения наряда.',
            'В строке материала проверьте «В резерве», а в «Склад» → «Остатки» убедитесь, что уменьшилось «Доступно».',
          ],
        },
        {
          id: 'issue-for-order',
          title: 'Выдайте материал в работу',
          steps: [
            'После начала работ откройте сохранённый наряд и нажмите «Выдать со склада» у зарезервированной позиции. Проверьте название в окне «Выдать позицию со склада?» и подтвердите кнопкой «Выдать».',
            'Проверьте количество «Выдано» в строке наряда и запись «Выдача по наряду» в журнале склада. Остаток уменьшается на выданное количество.',
          ],
          notes: ['Выдайте зарезервированные позиции перед завершением работ. Изменение количества или удаление позиции при сохранении наряда может создать запись о снятии резерва или возврате уже выданного.'],
        },
      ],
      related: ['detailing-stock-balances', 'detailing-stock-movements', 'detailing-main-intake'],
    },
    {
      id: 'detailing-clients-cars',
      group: 'detail-clients',
      title: 'Клиенты и автомобили',
      summary: 'Найдите автомобиль или владельца, откройте историю визитов и начните наряд из карточки.',
      sections: [
        {
          id: 'find-client',
          title: 'Найдите карточку',
          steps: [
            'Откройте «Клиенты» → «Клиенты и автомобили». Введите данные в поиск «Имя, телефон, госномер или VIN». Можно вводить часть имени, номера или VIN.',
            'Выберите строку в справочнике. В карточке показаны имя клиента, телефон и данные автомобиля, включая VIN, если он указан.',
            'Если у клиента несколько автомобилей, выберите нужный по госномеру или названию автомобиля в переключателе карточки.',
          ],
          images: [{ src: './media/manual-customers-demo.webp', width: 1359, height: 441, alt: 'Поиск в списке клиентов и кнопка «Добавить клиента».', caption: 'Поиск в списке клиентов и кнопка «Добавить клиента».' }],
        },
        {
          id: 'client-history-and-actions',
          title: 'Посмотрите визиты и начните новый наряд',
          steps: [
            'Под данными автомобиля прочитайте заметку, если она есть. В блоке «История визитов» проверьте номера, даты, статусы и суммы. Отметка «Остаток» показывает непогашенную сумму по наряду.',
            'Нажмите строку визита, чтобы открыть наряд. Закрытые, выданные и отменённые наряды открываются из истории для просмотра.',
            'Нажмите «Новый наряд», чтобы начать приёмку с данными выбранного автомобиля и клиента. Если подключена телефония и в карточке есть подходящий номер, используйте «Позвонить».',
          ],
          images: [{ src: './media/manual-customer-card.webp', width: 768, height: 470, alt: 'Карточка клиента с автомобилями и историей нарядов.', caption: 'Карточка клиента с автомобилями и историей нарядов.' }],
        },
      ],
      related: ['detailing-clients-edit-cars', 'detailing-clients-organizations', 'detailing-main-intake'],
    },
    {
      id: 'detailing-clients-edit-cars',
      group: 'detail-clients',
      title: 'Добавление клиента и автомобиля',
      summary: 'Создайте карточку, добавьте вторую машину тому же владельцу или исправьте сохранённые данные.',
      sections: [
        {
          id: 'new-client-card',
          title: 'Заведите нового клиента',
          steps: [
            'Сначала поищите клиента по телефону или по госномеру. Если карточки ещё нет, нажмите «Добавить клиента».',
            'В форме «Новый клиент» заполните «Имя клиента» и «Госномер». При наличии добавьте «Телефон», «VIN», «Марка и модель» и «Год выпуска».',
            'В поле «Заметка по машине» оставьте сведения, которые нужны на следующих визитах. Нажмите «Сохранить» и проверьте открытую карточку.',
          ],
        },
        {
          id: 'add-car-to-client',
          title: 'Добавьте автомобиль существующему владельцу',
          steps: [
            'Откройте карточку владельца, найдите «Добавить автомобиль». В форме «Новый автомобиль клиента» имя и телефон подставляются из карточки владельца.',
            'Заполните «Госномер» и данные новой машины. После «Сохранить» используйте переключатель автомобилей в карточке владельца.',
          ],
          notes: ['Для автомобилей юридического лица используйте «Автомобили организации» в справочнике «Организации».'],
        },
        {
          id: 'edit-client-card',
          title: 'Исправьте данные в карточке',
          steps: [
            'В карточке выберите нужную машину и нажмите «Редактировать». Уточните госномер, VIN, год выпуска, телефон или заметку, затем нажмите «Сохранить».',
            'Если карточка содержит только контакт, доступны имя и телефон. Для добавления машины используйте действие «Добавить автомобиль», когда оно доступно в карточке владельца.',
          ],
          notes: ['Госномер и VIN не должны повторяться в другой карточке. После исправления госномера прежний номер сохраняется для поиска и связи с историей.'],
        },
      ],
      related: ['detailing-clients-cars', 'detailing-clients-organizations'],
    },
    {
      id: 'detailing-clients-organizations',
      group: 'detail-clients',
      title: 'Организации',
      summary: 'Ведите реквизиты организаций, назначайте роли клиента и поставщика и связывайте автомобили с заказчиком.',
      sections: [
        {
          id: 'organization-directory',
          title: 'Найдите или создайте организацию',
          steps: [
            'Откройте «Клиенты» → «Организации». Используйте фильтры «Все», «Клиенты», «Поставщики» и поиск по названию, ИНН или телефону.',
            'Чтобы назначить обе роли, начните с фильтра «Все» и нажмите «Добавить организацию». Заполните «Название организации» и известные реквизиты в полях «ИНН», «КПП», «ОГРН / ОГРНИП», «Адрес» и «Телефон».',
            'В «Роли организации» отметьте «Клиент», «Поставщик» или обе роли и нажмите «Сохранить». Если добавляете организацию из списка «Клиенты» или «Поставщики», роль берётся из текущего фильтра. Для изменений откройте карточку и нажмите «Редактировать».',
          ],
          images: [{ src: './media/manual-organizations.webp', width: 1384, height: 741, alt: 'Организации можно искать и фильтровать по ролям.', caption: 'Организации можно искать и фильтровать по ролям.' }],
        },
        {
          id: 'link-company-car',
          title: 'Привяжите автомобиль организации',
          steps: [
            'Откройте карточку организации с ролью «Клиент» и найдите блок «Автомобили организации».',
            'В списке «Выберите автомобиль» найдите машину, которая ещё не связана с организацией, и нажмите «Привязать». Проверьте госномер и модель в списке привязанных.',
            'Чтобы перевести автомобиль в другую организацию, сначала нажмите значок крестика у машины в прежней организации, затем привяжите её в новой.',
          ],
        },
        {
          id: 'supplier-in-stock',
          title: 'Используйте карточку поставщика',
          paragraphs: [
            'Организации с ролью «Поставщик» доступны в поле «Поставщик из справочника» при оформлении «Приход» на складе. Выбор из справочника связывает операцию с карточкой. При ручном вводе сохраняется имя поставщика.',
            'В журнале «Закупки» поставщик указан в отдельной колонке. По его имени можно найти связанные с нарядами поставки.',
          ],
        },
      ],
      related: ['detailing-clients-company-invoice', 'detailing-clients-cars', 'detailing-stock-procurements'],
    },
    {
      id: 'detailing-clients-company-invoice',
      group: 'detail-clients',
      title: 'Счёт для организации',
      summary: 'Перенесите корпоративного заказчика из карточки машины в наряд и проверьте реквизиты счёта.',
      sections: [
        {
          id: 'attach-buyer',
          title: 'Укажите корпоративного заказчика',
          steps: [
            'В «Организации» сверьте название и реквизиты заказчика и привяжите автомобиль к карточке с ролью «Клиент».',
            'Начните наряд через «Новый наряд» в карточке привязанного автомобиля или выберите этот автомобиль из подсказок в блоке «Клиент и автомобиль» во время приёмки. Сохраните наряд, чтобы данные заказчика попали в документы.',
          ],
          notes: ['Если вручную изменить имя клиента в приёмке, привязка организации сбрасывается. Чтобы снова использовать организацию, выберите привязанный автомобиль из подсказок и сохраните изменения.'],
        },
        {
          id: 'preview-company-invoice',
          title: 'Проверьте и оформите счёт',
          steps: [
            'Откройте в сохранённом наряде «Документы» → «Счёт». В предпросмотре сверьте организацию-покупателя, реквизиты исполнителя, позиции и сумму.',
            'Если не хватает реквизитов исполнителя, заполните их в настройках предприятия и вернитесь к документу. Когда данные верны, используйте «Сохранить версию» или «Печать / PDF».',
          ],
        },
      ],
      related: ['detailing-clients-organizations', 'detailing-orders-documents', 'detailing-settings-organization'],
    },
  ],
  en: [
    {
      id: 'detailing-stock-balances',
      group: 'detail-stock',
      title: 'Stock balances',
      summary: 'Check stock by location, create an item, and reconcile recorded and counted quantities.',
      sections: [
        {
          id: 'find-stock',
          title: 'Check availability',
          steps: [
            'Open Inventory («Склад») → Stock balances («Остатки»). Select a warehouse or use All warehouses («Все склады») for the combined total.',
            'Search by item name or SKU in «Название или артикул». Check the unit shown for the item, such as mL, L, m², or pieces.',
            'Read «Остаток» for the total, «В резерве» for the amount reserved for work orders, and «Доступно» for the free stock. For example, 10 L in stock with 3 L reserved leaves 7 L available.',
          ],
          notes: ['Users with financial access can see the unit cost («Себестоимость за ед.»). The selling price («Цена продажи») comes from the item record.'],
          images: [{ src: './media/manual-stock-balances.webp', width: 1359, height: 517, alt: 'Stock search and the Available / reserved and Balance columns.', caption: 'Stock search and the Available / reserved and Balance columns.' }],
        },
        {
          id: 'edit-stock-item',
          title: 'Create or edit an item',
          steps: [
            'Select Add item («Добавить позицию»). Enter a name («Название»), SKU («Артикул») if available, item type («Тип»), and unit of measure («Единица измерения»). Choose «Своя единица» and enter the abbreviation to use a custom unit.',
            'Enter the selling price («Цена продажи»). You can also enter a purchase price per unit («Закупочная цена за единицу») to prefill it on receipts. Select Save («Сохранить»).',
            'Select the item row or pencil icon to edit it. The item type and unit are locked after the first stock movement. You can still update the name, SKU, and prices.',
          ],
        },
        {
          id: 'reconcile-stock',
          title: 'Reconcile the physical count',
          steps: [
            'Select one warehouse and compare the counted quantity with the Stock column («Остаток»). Reserved units remain in this total until they are issued.',
            'Record a surplus with a Receipt («Приход») or a shortage within the available stock with a Write-off («Списание»). Enter the reason in «Комментарий» and check the new balance after posting.',
          ],
          notes: ['Creating or editing an item record leaves the quantity unchanged. Post a Receipt («Приход») to put stock into a newly created item.'],
        },
      ],
      related: ['detailing-stock-movements', 'detailing-stock-order-reserves', 'detailing-settings-warehouses'],
    },
    {
      id: 'detailing-stock-movements',
      group: 'detail-stock',
      title: 'Stock movements',
      summary: 'Post receipts, write-offs, and transfers, then review them in the movement log.',
      sections: [
        {
          id: 'receipt',
          title: 'Post a receipt',
          steps: [
            'Go to Inventory («Склад») → Movements («Движения») and select Receipt («Приход»). Choose the destination warehouse and an existing item. If the item is missing, select «Добавить позицию» on the inventory page first.',
            'Enter the received quantity and actual purchase price per unit. If the supplier directory field («Поставщик из справочника») appears, select the organization. To enter a name yourself, leave «Ввести вручную» selected and fill in «Поставщик».',
            'Add a comment («Комментарий») if needed and select Post («Провести»). Check the log entry and the new balance for that warehouse.',
          ],
        },
        {
          id: 'write-off',
          title: 'Write off available stock',
          steps: [
            'Select Write-off («Списание»). Choose the warehouse and item. The form offers items with free stock at that warehouse.',
            'Enter a quantity within the available balance, record the reason in «Комментарий», and select Post («Провести»). The log shows a minus sign for the write-off.',
          ],
          notes: ['When materials are used on a specific work order, use «Выдать со склада» on the work order line to link the stock movement to that order.'],
        },
        {
          id: 'transfer',
          title: 'Transfer stock between warehouses',
          steps: [
            'Select Transfer («Перемещение»). Fill in the source («Склад-отправитель») and destination («Склад назначения»). The operation requires two different warehouses and free stock at the source.',
            'Select the item, enter the quantity, and choose Post («Провести»). The log shows both warehouses with an arrow between them.',
            'Check both warehouse balances. The source goes down by the transferred amount, and the destination goes up by the same amount.',
          ],
          images: [{ src: './media/manual-stock-transfer.webp', width: 768, height: 546, alt: 'Warehouse, item, and quantity fields in the transfer form.', caption: 'Warehouse, item, and quantity fields in the transfer form.' }],
        },
        {
          id: 'movement-log',
          title: 'Find an entry in the movement log',
          paragraphs: [
            'The log shows a timestamp, operation, item, warehouse, quantity, and note. In the Operation filter («Операция»), choose receipt («Приход»), write-off («Списание»), transfer («Перемещение»), work order issue («Выдача по наряду»), work order return («Возврат по наряду»), reserve («Резерв по наряду»), or reserve release («Снятие резерва»).',
            'Filter by warehouse and operation, or search for the item name, SKU, supplier, comment, or work order number. Select the work order number on an entry to open that order.',
            'Reserving and releasing stock change its availability. Issuing and returning stock change the balance itself.',
          ],
          images: [{ src: './media/manual-stock-movements.webp', width: 1359, height: 492, alt: 'Reservations and their work order numbers in the movements log.', caption: 'Reservations and their work order numbers in the movements log.' }],
        },
      ],
      related: ['detailing-stock-balances', 'detailing-stock-order-reserves', 'detailing-clients-organizations'],
    },
    {
      id: 'detailing-stock-procurements',
      group: 'detail-stock',
      title: 'Purchasing',
      summary: 'Find a delivery linked to a work order and check its purchasing history.',
      sections: [
        {
          id: 'procurement-log',
          title: 'Find a purchase in the log',
          steps: [
            'Open Inventory («Склад») → Purchasing («Закупки»). Search for an item, supplier, or work order number. Use the purchase status filter («Статус закупки») if needed.',
            'Check the expected delivery («Ожидается»), status («Статус»), and quantity («Количество»). The change column («Изменение») shows the timestamp, the author when recorded, and «Изменены данные» when purchase details were updated.',
            'Select the number in the Work order column («Наряд») to open it. An item can have several rows in the log, one for each recorded change.',
          ],
          notes: ['Financial access reveals the purchase price per unit («Закупка за ед.») and margin before discount («Маржа до скидки»). «Продажа за ед.» shows the selling price per unit on the work order.'],
        },
        {
          id: 'procurement-statuses',
          title: 'Understand the purchase statuses',
          paragraphs: [
            'Ordered («Заказано») records an item approved by the customer, with a supplier and expected date. Received («Получено») records the physical delivery and its actual purchase price. Issued to work («Выдано в работу») records that the received item was handed over after work started.',
            'Canceled («Отменено») records a canceled purchase. If the purchase resumes, a new Ordered or Received entry appears.',
            'In the detailing workspace, this tab shows purchase history linked to work orders. When a delivery arrives, record it under Movements («Движения») → Receipt («Приход»). In the check-in form, use Materials («Материалы») to add stock items.',
          ],
        },
      ],
      related: ['detailing-stock-movements', 'detailing-stock-order-reserves', 'detailing-clients-organizations'],
    },
    {
      id: 'detailing-stock-order-reserves',
      group: 'detail-stock',
      title: 'Reserve and issue work order stock',
      summary: 'Set aside materials on a work order and issue them when the technician takes them from stock.',
      sections: [
        {
          id: 'reserve-for-order',
          title: 'Reserve a material',
          steps: [
            'On the work order, open Services and materials («Услуги и материалы»), select Materials («Материалы»), and find the item in the stock picker («Со склада»). Check the warehouse, unit, and available stock.',
            'Select «+» next to the item, review the quantity under «Выбрано», and choose «Добавить в наряд». Save the work order changes.',
            'Check the reserved quantity («В резерве») on the work order line. Under Inventory → Stock balances, verify that the available stock («Доступно») went down.',
          ],
        },
        {
          id: 'issue-for-order',
          title: 'Issue the material to work',
          steps: [
            'After work starts, open the saved work order and select Issue from stock («Выдать со склада») on the reserved line. Check the item in «Выдать позицию со склада?» and confirm with «Выдать».',
            'Check the issued quantity («Выдано») on the line and the work order issue entry («Выдача по наряду») in the movement log. The stock balance goes down by the issued quantity.',
          ],
          notes: ['Issue reserved lines before completing work. Saving a reduced quantity or removing a line can release reserved stock or return units that were already issued.'],
        },
      ],
      related: ['detailing-stock-balances', 'detailing-stock-movements', 'detailing-main-intake'],
    },
    {
      id: 'detailing-clients-cars',
      group: 'detail-clients',
      title: 'Customers and vehicles',
      summary: 'Find a customer or vehicle, review previous visits, and start an order from the record.',
      sections: [
        {
          id: 'find-client',
          title: 'Find a record',
          steps: [
            'Open Customers («Клиенты») → Customers and vehicles («Клиенты и автомобили»). Search for a name, phone number, plate, or VIN. You can enter part of the name, plate, or VIN.',
            'Choose a row in the directory. The record shows the customer name, phone number, and vehicle details, including the VIN if available.',
            'If the customer has several vehicles, use the plate or model in the vehicle switcher to choose the one you need.',
          ],
          images: [{ src: './media/manual-customers-demo.webp', width: 1359, height: 441, alt: 'Search and Add customer in the customer directory.', caption: 'Search and Add customer in the customer directory.' }],
        },
        {
          id: 'client-history-and-actions',
          title: 'Review visits and start a work order',
          steps: [
            'Read the vehicle note below the record details if it is present. Under Visit history («История визитов»), check the work order numbers, dates, statuses, and totals. «Остаток» shows an amount still due.',
            'Select a visit to open its work order. Closed, handed-over, and canceled work orders open in view mode from visit history.',
            'Select New work order («Новый наряд») to start intake with the selected vehicle and customer details. If telephony is connected and the record has a callable number, select Call («Позвонить»).',
          ],
          images: [{ src: './media/manual-customer-card.webp', width: 768, height: 470, alt: 'A customer profile with vehicles and work order history.', caption: 'A customer profile with vehicles and work order history.' }],
        },
      ],
      related: ['detailing-clients-edit-cars', 'detailing-clients-organizations', 'detailing-main-intake'],
    },
    {
      id: 'detailing-clients-edit-cars',
      group: 'detail-clients',
      title: 'Add a customer or vehicle',
      summary: 'Create a record, add another car to the same owner, or correct saved details.',
      sections: [
        {
          id: 'new-client-card',
          title: 'Create a customer',
          steps: [
            'Search by phone or license plate first. If there is no existing record, select Add customer («Добавить клиента»).',
            'In «Новый клиент», enter the customer name («Имя клиента») and license plate («Госномер»). Add the phone number, VIN, make and model, and production year if available.',
            'Use Vehicle note («Заметка по машине») for information worth keeping for future visits. Select Save («Сохранить») and review the new record.',
          ],
        },
        {
          id: 'add-car-to-client',
          title: 'Add a car to an existing owner',
          steps: [
            'Open the owner’s record and select Add vehicle («Добавить автомобиль»). The new vehicle form («Новый автомобиль клиента») fills in the owner’s name and phone number.',
            'Enter the license plate («Госномер») and new vehicle details. After saving, use the vehicle switcher on the owner’s record to change cars.',
          ],
          notes: ['For company vehicles, use «Автомобили организации» in the Organizations directory.'],
        },
        {
          id: 'edit-client-card',
          title: 'Correct details on a saved record',
          steps: [
            'Choose the vehicle in the customer record and select Edit («Редактировать»). Correct the plate, VIN, year, phone, or note, and select Save («Сохранить»).',
            'For a contact-only record, you can edit the name and phone number. Use Add vehicle («Добавить автомобиль») when it is offered on the owner’s record.',
          ],
          notes: ['A license plate or VIN must be unique to the vehicle record. If you correct a plate, the previous number is kept for search and visit history.'],
        },
      ],
      related: ['detailing-clients-cars', 'detailing-clients-organizations'],
    },
    {
      id: 'detailing-clients-organizations',
      group: 'detail-clients',
      title: 'Organizations',
      summary: 'Maintain company details, assign customer and supplier roles, and link vehicles to a company.',
      sections: [
        {
          id: 'organization-directory',
          title: 'Find or create an organization',
          steps: [
            'Open Customers («Клиенты») → Organizations («Организации»). Filter by «Все», «Клиенты», or «Поставщики» and search by name, tax ID, or telephone.',
            'To assign both roles, start with All («Все») and select Add organization («Добавить организацию»). Fill in the name («Название организации») and any available tax ID, registration codes, address, and phone number.',
            'Under Organization roles («Роли организации»), choose customer («Клиент»), supplier («Поставщик»), or both, and select Save («Сохранить»). Adding from the Customers or Suppliers filter uses that role. To change it later, open the record and select Edit («Редактировать»).',
          ],
          images: [{ src: './media/manual-organizations.webp', width: 1384, height: 741, alt: 'Search the organization directory and filter by role.', caption: 'Search the organization directory and filter by role.' }],
        },
        {
          id: 'link-company-car',
          title: 'Link a vehicle to a company',
          steps: [
            'Open an organization with the customer role («Клиент») and find its vehicles («Автомобили организации»).',
            'In «Выберите автомобиль», find a vehicle with no linked organization and choose Link («Привязать»). Verify the plate and model in the linked list.',
            'To move a car to another company, select the remove icon next to the vehicle in its current company and link it on the new company’s record.',
          ],
        },
        {
          id: 'supplier-in-stock',
          title: 'Use a supplier record',
          paragraphs: [
            'Organizations with the supplier role («Поставщик») appear in the supplier directory field («Поставщик из справочника») on a stock receipt. Selecting one links the receipt to that record. Typing a supplier manually records its name.',
            'The Purchasing log («Закупки») includes a supplier column. Search by its name to find the corresponding deliveries linked to work orders.',
          ],
        },
      ],
      related: ['detailing-clients-company-invoice', 'detailing-clients-cars', 'detailing-stock-procurements'],
    },
    {
      id: 'detailing-clients-company-invoice',
      group: 'detail-clients',
      title: 'Invoice a company',
      summary: 'Carry the company customer from the vehicle record to the work order and verify the invoice details.',
      sections: [
        {
          id: 'attach-buyer',
          title: 'Set the company as the customer',
          steps: [
            'Under Organizations («Организации»), verify the customer name and details and link the car to a record with the customer role («Клиент»).',
            'Start a new work order («Новый наряд») from the linked car, or pick that car from suggestions under Customer and vehicle («Клиент и автомобиль») during intake. Save the work order so the customer appears on its documents.',
          ],
          notes: ['Editing the customer name by hand clears the organization link. To use the organization again, select its linked car from suggestions and save the changes.'],
        },
        {
          id: 'preview-company-invoice',
          title: 'Verify and produce the invoice',
          steps: [
            'In the saved work order, open Documents («Документы») → Invoice («Счёт»). Check the buyer, provider details, line items, and total in the preview.',
            'If the provider details are incomplete, fill them in under company settings and return to the document. Once everything is correct, select Save version («Сохранить версию») or Print / PDF («Печать / PDF»).',
          ],
        },
      ],
      related: ['detailing-clients-organizations', 'detailing-orders-documents', 'detailing-settings-organization'],
    },
  ],
}
