export const washVehicleCategories = [
  { id: 'wash-sedan-economy', type: 'sedan', name: 'Эконом' },
  { id: 'wash-sedan-business', type: 'sedan', name: 'Бизнес' },
  { id: 'wash-suv', type: 'suv', name: 'Джип' },
  { id: 'wash-pickup', type: 'pickup', name: 'Пикап' },
];

export function washServiceId(serviceId, categoryId) {
  return categoryId === washVehicleCategories[0].id ? serviceId : `${serviceId}-${categoryId}`;
}

export const enterprises = {
  wash: {
    bays: [
      { id: 'wash-1', name: 'Пост 1' },
      { id: 'wash-2', name: 'Пост 2' },
      { id: 'wash-3', name: 'Пост 3' },
    ],
    employees: [
      { id: 'wash-oleg', name: 'Олег М.' },
      { id: 'wash-irina', name: 'Ирина П.' },
      { id: 'wash-nikita', name: 'Никита С.' },
    ],
    services: [
      { id: 'wash-complex', name: 'Комплексная мойка', price: 1800, duration: 60 },
      { id: 'wash-body', name: 'Мойка кузова', price: 950, duration: 30 },
      { id: 'wash-interior', name: 'Уборка салона', price: 700, duration: 25 },
      { id: 'wash-wax', name: 'Твёрдый воск', price: 1600, duration: 45 },
      { id: 'wash-underbody', name: 'Мойка днища', price: 650, duration: 30 },
      { id: 'wash-engine', name: 'Мойка двигателя', price: 1300, duration: 40 },
    ],
  },
  service: {
    bays: [
      { id: 'service-1', name: 'Подъёмник 1' },
      { id: 'service-2', name: 'Подъёмник 2' },
      { id: 'service-3', name: 'Кузовной пост' },
    ],
    employees: [
      { id: 'service-maxim', name: 'Максим В.' },
      { id: 'service-anton', name: 'Антон К.' },
      { id: 'service-anna', name: 'Анна Р.' },
    ],
    services: [
      { id: 'service-diagnostic', name: 'Диагностика подвески', price: 1700 },
      { id: 'service-oil', name: 'Замена масла и фильтра', price: 1600 },
      { id: 'service-brakes', name: 'Замена тормозных колодок', price: 2800 },
      { id: 'service-paint', name: 'Покраска детали', price: 12500 },
      { id: 'service-electric', name: 'Диагностика электрики', price: 2400 },
      { id: 'service-film', name: 'Оклейка защитной плёнкой', price: 7800 },
    ],
  },
};

export const serviceBodyParts = [
  ['hood', 'Капот'],
  ['trunk', 'Крышка багажника'],
  ['front-bumper', 'Передний бампер'],
  ['rear-bumper', 'Задний бампер'],
  ['left-front-door', 'Левая передняя дверь'],
  ['right-front-door', 'Правая передняя дверь'],
  ['left-rear-door', 'Левая задняя дверь'],
  ['right-rear-door', 'Правая задняя дверь'],
  ['left-front-fender', 'Левое переднее крыло'],
  ['right-front-fender', 'Правое переднее крыло'],
  ['left-rear-fender', 'Левое заднее крыло'],
  ['right-rear-fender', 'Правое заднее крыло'],
  ['roof', 'Крыша'],
  ['left-sill', 'Левый порог'],
  ['right-sill', 'Правый порог'],
].map(([id, name]) => ({ id, name }));

const bodyOperations = {
  painting: { name: 'Покраска', price: 12500 },
  straightening: { name: 'Рихтовка', price: 6500 },
  pdr: { name: 'Удаление вмятины без покраски (PDR)', price: 4500 },
  polishing: { name: 'Полировка', price: 2900 },
  plastic: { name: 'Ремонт пластика', price: 5800 },
  removal: { name: 'Снять и установить', price: 2400 },
};

export const serviceBodyOperations = serviceBodyParts.flatMap(({ id: bodyPartId }) => {
  let operations = ['painting', 'straightening', 'pdr', 'polishing'];
  if (bodyPartId.endsWith('-bumper')) operations = ['painting', 'plastic', 'polishing', 'removal'];
  else if (bodyPartId.endsWith('-sill')) operations = ['painting', 'straightening', 'polishing'];
  else if (bodyPartId !== 'roof' && !bodyPartId.endsWith('-rear-fender')) operations.push('removal');
  return operations.map(operation => ({
    id: `body-${bodyPartId}-${operation}`,
    bodyPartId,
    ...bodyOperations[operation],
  }));
});

function ago(minutes) {
  return new Date(Date.now() - minutes * 60_000).toISOString();
}

export function demoData(enterprise) {
  const { services } = enterprises[enterprise];
  const item = (index, approval = 'approved') => {
    const { name, price, duration } = services[index];
    return { name, price, kind: 'service', approval, quantity: 1, ...(duration === undefined ? {} : { duration }) };
  };

  if (enterprise === 'wash') {
    const [economy, business, suv] = washVehicleCategories.map(({ id }) => id);
    const washItems = (categoryId, ...indices) => indices.map((index) => ({ serviceId: washServiceId(services[index].id, categoryId) }));
    return {
      expenses: [{ name: 'Закупка автохимии', amount: 4800 }],
      orders: [
        { plate: 'М217КР797', vehicle: 'Kia Sportage', vehicleCategoryId: suv, clientName: 'Сергей', phone: '+7 900 000-01-01', items: washItems(suv, 1), status: 'delivered', bayId: 'wash-2', employeeId: 'wash-nikita', createdAt: ago(172), completedAt: ago(142), deliveredAt: ago(135), payment: { amount: 950, method: 'card', createdAt: ago(137) } },
        { plate: 'У812ХВ777', vehicle: 'BMW X3', vehicleCategoryId: suv, clientName: 'Алина', phone: '+7 900 000-01-02', items: washItems(suv, 0), status: 'ready', bayId: 'wash-2', employeeId: 'wash-irina', createdAt: ago(76), completedAt: ago(12), notifiedAt: ago(10), payment: { amount: 1800, method: 'card', createdAt: ago(8) } },
        { plate: 'А452МР750', vehicle: 'Toyota Camry', vehicleCategoryId: business, clientName: 'Владимир', phone: '+7 900 000-01-03', items: washItems(business, 0, 3), status: 'in_progress', bayId: 'wash-1', employeeId: 'wash-oleg', createdAt: ago(32), startedAt: ago(27), notes: 'Добавили воск после приёмки' },
        { plate: 'С309ЕС799', vehicle: 'Skoda Octavia', vehicleCategoryId: economy, items: washItems(economy, 1, 2), status: 'queued', createdAt: ago(22) },
        { plate: 'С411ВН77', vehicle: 'Volvo XC60', vehicleCategoryId: suv, clientName: 'Борис', phone: '+7 900 000-01-04', items: washItems(suv, 0), status: 'scheduled', bayId: 'wash-1', createdAt: ago(16), scheduledAt: ago(-50) },
        { plate: '285 AAB 02', vehicle: 'Hyundai Tucson', vehicleCategoryId: suv, clientName: 'Марат', items: washItems(suv, 1), status: 'scheduled', bayId: 'wash-3', createdAt: ago(10), scheduledAt: ago(-95) },
      ],
    };
  }

  return {
    expenses: [{ name: 'Поставка расходников', amount: 7600 }],
    orders: [
      { plate: 'Е314ТК790', vehicle: 'Hyundai Solaris', clientName: 'Марина', phone: '+7 900 000-02-01', items: [item(1)], status: 'delivered', bayId: 'service-1', employeeId: 'service-maxim', createdAt: ago(230), completedAt: ago(180), deliveredAt: ago(167), payment: { amount: 1600, method: 'sbp', createdAt: ago(169) } },
      { plate: 'К480УС197', vehicle: 'Ford Focus', clientName: 'Михаил', phone: '+7 900 000-02-02', items: [item(4)], status: 'ready', bayId: 'service-2', employeeId: 'service-anton', createdAt: ago(115), completedAt: ago(22), diagnosis: 'Сбой в разъёме датчика, контакт восстановлен' },
      { plate: 'М168ТС777', vin: 'JTMBFREV00D123456', vehicle: 'Toyota RAV4', clientName: 'Алексей', phone: '+7 900 000-02-03', items: [item(0), item(2), { name: 'Передние тормозные колодки', kind: 'part', price: 4100, quantity: 1 }], status: 'waiting', bayId: 'service-1', employeeId: 'service-maxim', createdAt: ago(84), startedAt: ago(75), inspection: 'Пробег 91 400 км. Два ключа.', diagnosis: 'Износ передних тормозных колодок', waitReason: 'Ждём доставку запчастей', notes: 'Посторонний звук при торможении' },
      { plate: 'А593МН799', vehicle: 'Volkswagen Tiguan', clientName: 'Елена', phone: '+7 900 000-02-04', items: [item(3)], status: 'in_progress', bayId: 'service-3', employeeId: 'service-anna', inspection: 'Вмятина на переднем крыле, фото приложит приёмщик.', clientNote: 'Секретка в нише под полом багажника', createdAt: ago(65), startedAt: ago(58) },
      { plate: 'С101ВЕ750', vehicle: 'Lada Vesta', clientName: 'Николай', items: [item(1)], status: 'scheduled', bayId: 'service-2', createdAt: ago(12), scheduledAt: ago(-125) },
    ],
  };
}
