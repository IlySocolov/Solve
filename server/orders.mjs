import { createHash, randomUUID } from 'node:crypto';
import { parseCalendarTime } from '../shared/calendar-time.mjs';
import { detailingClientIssue, detailingIntakeIssue, detailingPercentageRules, detailingTeamPayBasis, readDetailingDefects, readDetailingPerformers } from '../shared/detailing-intake.mjs';
import { serviceBookingStart, serviceBookingTimeAllowed } from '../shared/service-booking.mjs';
import { serviceInvoiceMethod, serviceUsesInvoicePayment } from '../shared/service-payments.mjs';
import { readServiceInspectionChecklistResults } from '../shared/service-inspection-checklist.mjs';
import { serviceDiscountKopecks, serviceLineKopecks } from '../shared/service-order-money.mjs';
import { serviceOrderRecommendationsLimit } from '../shared/service-order-recommendations.mjs';
import { estimateServiceReadiness, serviceWorkMinutes, serviceWorkStart } from '../shared/service-readiness.mjs';
import { serviceStartAssignmentIssue } from '../shared/service-start-assignments.mjs';
import { washQuickBookingMinutes } from '../shared/wash-booking.mjs';
import { selectableWashCategories } from '../shared/wash-catalog.mjs';
import { washCheckoutTotals, washRequiresServiceAssignments, washServiceNeedsAssignee } from '../shared/wash-checkout.mjs';
import { hasWashIntakePhone } from '../shared/wash-intake.mjs';
import { pendingWashSplitPayment, washPaymentBalanceKopecks } from '../shared/wash-payment.mjs';

export class RequestError extends Error {
  constructor(status, message, code, action) {
    super(message);
    this.status = status;
    if (code) this.code = code;
    if (action) this.action = action;
  }
}

export function requireText(value, label, maxLength = 160) {
  const result = optionalText(value, label, maxLength);
  if (!result) throw new RequestError(400, `Укажите ${label}.`);
  return result;
}

export function optionalText(value, label, maxLength = 2000) {
  if (value === null || value === undefined) return '';
  if (typeof value !== 'string' || value.trim().length > maxLength) {
    throw new RequestError(400, `Проверьте поле «${label}».`);
  }
  return value.trim();
}

export function positiveAmount(value, label, { allowZero = false } = {}) {
  if (typeof value !== 'number' || !Number.isFinite(value) || value < 0 || value > 100_000_000) {
    throw new RequestError(400, `Проверьте сумму в поле «${label}».`);
  }
  const rounded = Math.round(value * 100) / 100;
  if (rounded === 0 && !allowZero) throw new RequestError(400, `Поле «${label}» должно быть больше нуля.`);
  return rounded;
}

export function optionalCostPrice(value) {
  return value == null ? null : positiveAmount(value, 'Закупка за единицу', { allowZero: true });
}

export function serviceItemKind(value) {
  if (!['service', 'part', 'consumable'].includes(value)) {
    throw new RequestError(400, 'Проверьте вид позиции.');
  }
  return value;
}

export function storedDurationMinutes(value) {
  return Number.isInteger(value) && value >= 0 && value <= 10080 ? value : 0;
}

export function durationMinutes(value, action) {
  if (storedDurationMinutes(value) !== value) {
    throw new RequestError(400, 'Укажите длительность в минутах, от 0 до 10 080.', undefined, action);
  }
  return value;
}

export function plateKey(plate) {
  const lookalikes = { А: 'A', В: 'B', Е: 'E', К: 'K', М: 'M', Н: 'H', О: 'O', Р: 'P', С: 'C', Т: 'T', У: 'Y', Х: 'X' };
  return plate.toUpperCase().replace(/[\s-]/g, '').replace(/[АВЕКМНОРСТУХ]/g, (letter) => lookalikes[letter]);
}

export function normalizedPlate(value) {
  const plate = requireText(value, 'госномер', 32).replace(/\s+/g, ' ').toUpperCase();
  if (!plateKey(plate) || !/[\p{L}\d]/u.test(plate)) {
    throw new RequestError(400, 'Введите буквы или цифры госномера.');
  }
  return plate;
}

export function vinKey(value) {
  const vin = optionalText(value, 'VIN', 17);
  if (vin && !/^[A-HJ-NPR-Z0-9]{17}$/i.test(vin)) {
    throw new RequestError(400, 'VIN должен содержать 17 латинских букв или цифр без I, O и Q.');
  }
  return vin.toUpperCase();
}

export function readProductionYear(value) {
  const year = typeof value === 'string' && /^\d{4}$/.test(value.trim()) ? Number(value.trim()) : value;
  return Number.isInteger(year) && year >= 1000 && year <= 9999 ? year : null;
}

export function productionYearField(value) {
  if (value == null || (typeof value === 'string' && !value.trim())) return null;
  const year = readProductionYear(value);
  if (year === null) throw new RequestError(400, 'Введите четырёхзначный год выпуска.');
  return year;
}

function dateString(value, label) {
  if (value === '' || value === null) return null;
  const time = parseCalendarTime(value);
  if (!Number.isFinite(time)) {
    throw new RequestError(400, `Проверьте дату в поле «${label}».`);
  }
  return new Date(time).toISOString();
}

function sameVisitTime(first, second) {
  return (first ?? null) === (second ?? null) || Date.parse(first) === Date.parse(second);
}

function updateServiceReadiness(order, existing, input, profile, scheduledChanged) {
  const explicitMode = Object.hasOwn(input, 'readinessMode');
  const promisedChanged = !sameVisitTime(order.promisedAt, existing?.promisedAt);
  if (explicitMode) {
    if (!['auto', 'manual'].includes(input.readinessMode)) {
      throw new RequestError(400, 'Выберите способ расчёта готовности.', undefined, { field: 'promisedAt' });
    }
    order.readinessMode = input.readinessMode;
  } else if (existing?.readinessMode && promisedChanged) order.readinessMode = 'manual';

  if (order.readinessMode !== 'auto' || !['scheduled', 'queued', 'in_progress', 'waiting'].includes(order.status)) return;
  const workMinutes = serviceWorkMinutes(order.items);
  const start = serviceWorkStart(order);
  if (existing?.readinessMode === 'auto' && !scheduledChanged && !promisedChanged &&
    start === serviceWorkStart(existing) && workMinutes === serviceWorkMinutes(existing.items)) return;
  const readiness = estimateServiceReadiness(start, workMinutes, profile);
  order.promisedAt = readiness === null ? null : new Date(readiness).toISOString();
}

function readItems(value, previous, buildItem) {
  if (!Array.isArray(value) || value.length > 100) {
    throw new RequestError(400, 'В заказе может быть до 100 позиций.');
  }
  const ids = new Set();
  const previousItems = new Map(previous.map(item => [item.id, item]));
  return value.map((item) => {
    if (typeof item !== 'object' || item === null || Array.isArray(item)) {
      throw new RequestError(400, 'Проверьте позиции заказа.');
    }
    const id = item.id ? requireText(item.id, 'номер позиции', 100) : randomUUID();
    if (ids.has(id)) throw new RequestError(400, 'В заказе есть дублирующиеся позиции.');
    ids.add(id);
    return buildItem(item, id, previousItems.get(id));
  });
}

function serviceItems(value, previous, catalog, now, isArchivedBodyPart, defaultNewApproval, detailing, teamPay) {
  return readItems(value, previous, (item, id, prior) => {
    const kind = serviceItemKind(item.kind ?? prior?.kind ?? 'service');
    let approval = item.approval ?? (prior ? prior.approval ?? 'approved' : defaultNewApproval);
    if (!['approved', 'pending', 'declined', 'deferred'].includes(approval)) {
      throw new RequestError(400, 'Проверьте согласование позиции.', undefined, { field: 'approval', itemIds: [id] });
    }
    const quantity = positiveAmount(item.quantity ?? 1, 'Количество');
    if (quantity > 10_000) throw new RequestError(400, 'Количество позиции превышает 10 000.');
    const line = {
      id,
      name: requireText(item.name, 'название позиции'),
      price: positiveAmount(item.price, 'Цена', { allowZero: true }),
      quantity,
      kind,
    };
    const previousValue = (field) => Object.hasOwn(item, field) ? item[field] : prior?.[field];
    let catalogService;
    if (detailing && kind === 'service') {
      const serviceId = optionalText(previousValue('serviceId'), 'услуга', 100);
      catalogService = serviceId && catalog.services.find(({ id }) => id === serviceId);
      if (serviceId && serviceId !== prior?.serviceId && !catalogService) {
        throw new RequestError(400, 'Выберите услугу из каталога детейлинга.', undefined, { field: 'items', itemIds: [id] });
      }
      let duration;
      if (serviceId) {
        line.serviceId = serviceId;
        duration = serviceId === prior?.serviceId ? prior.duration ?? catalogService?.duration : catalogService?.duration;
      } else {
        duration = Object.hasOwn(item, 'duration')
          ? durationMinutes(item.duration ?? 0, { field: 'items', itemIds: [id] }) : prior?.duration;
      }
      if (Number.isInteger(duration) && duration > 0) line.duration = duration;
    } else if (kind === 'service') {
      if (Object.hasOwn(item, 'duration')) {
        line.duration = durationMinutes(item.duration, { field: 'duration', itemIds: [id] });
      } else {
        const source = prior ?? (item.serviceId && catalog.services.find(({ id, kind }) => id === item.serviceId && (kind ?? 'service') === 'service'));
        line.duration = storedDurationMinutes(source?.duration);
      }
    }
    const approvalReason = optionalText(previousValue('approvalReason'), 'причина дополнительных работ', 1500);
    const approvalPhotoId = optionalText(previousValue('approvalPhotoId'), 'фото дефекта', 100);
    const confirmedNow = approval === 'approved' && item.confirmApproval === true;
    let approvedBy = optionalText(confirmedNow ? item.approvedBy : previousValue('approvedBy'), 'кто подтвердил работы', 160);
    if (prior?.approvedAt && approval === 'approved' && !confirmedNow &&
      (line.name !== prior.name || line.price !== prior.price || line.quantity !== prior.quantity)) {
      approval = 'pending';
      approvedBy = '';
    }
    const newWorkInProgress = !prior && defaultNewApproval === 'pending';
    if (approval === 'pending' && !approvalReason && prior?.approval !== 'pending' && !newWorkInProgress) {
      throw new RequestError(400, 'Укажите причину дополнительных работ, которые ждут согласования.', undefined,
        { field: 'approvalReason', itemIds: [id] });
    }
    if (approval === 'approved' && (confirmedNow || prior?.approval === 'pending') && !approvedBy) {
      throw new RequestError(400, 'Укажите, кто подтвердил дополнительные работы.', undefined,
        { field: 'approvedBy', itemIds: [id] });
    }
    line.approval = approval;
    if (approvalReason) line.approvalReason = approvalReason;
    if (approvalPhotoId) line.approvalPhotoId = approvalPhotoId;
    if (approval === 'approved' && approvedBy) {
      line.approvedBy = approvedBy;
      line.approvedAt = !confirmedNow && prior?.approvedAt && prior.approvedBy === approvedBy ? prior.approvedAt : now;
    }
    if (!confirmedNow && prior?.decisionAt && line.approval === prior.approval) {
      line.decisionAt = prior.decisionAt;
      line.decisionBy = prior.decisionBy;
      line.decisionSource = prior.decisionSource;
    }
    const bodyPartId = optionalText(previousValue('bodyPartId'), 'папка каталога', 100);
    if (bodyPartId) {
      if (catalog.bodyParts?.some(({ id }) => id === bodyPartId)) {
        line.bodyPartId = bodyPartId;
      } else if (!isArchivedBodyPart?.(bodyPartId)) {
        throw new RequestError(400, 'Папку следует выбрать из каталога автосервиса.');
      } else if (bodyPartId === prior?.bodyPartId) {
        line.bodyPartId = bodyPartId;
      }
    }
    const stockProductId = optionalText(previousValue('stockProductId'), 'позиция склада', 100);
    const stockWarehouseId = optionalText(previousValue('stockWarehouseId'), 'склад списания', 100);
    if (Boolean(stockProductId) !== Boolean(stockWarehouseId) || (stockProductId && kind === 'service')) {
      throw new RequestError(400, 'Для заказа со склада укажите запчасть или расходник и склад списания.', undefined,
        { field: 'stock', itemIds: [id] });
    }
    if (stockProductId) Object.assign(line, { stockProductId, stockWarehouseId });
    const costPrice = !prior && !Object.hasOwn(item, 'costPrice') ? catalogService?.costPrice : previousValue('costPrice');
    line.costPrice = stockProductId ? null : optionalCostPrice(costPrice);
    const teamService = teamPay && kind === 'service';
    const employeeId = teamService ? '' : optionalText(previousValue('employeeId'), 'исполнитель позиции', 100);
    if (employeeId && employeeId !== prior?.employeeId && !catalog.employees.some(({ id }) => id === employeeId)) {
      throw new RequestError(400, 'Исполнителя позиции следует выбрать из списка сотрудников.', undefined,
        { field: 'employeeId', itemIds: [id] });
    }
    line.employeeId = employeeId || null;
    if (kind === 'service') line.pieceworkAccrued = teamService ? null : optionalCostPrice(previousValue('pieceworkAccrued'));
    if (kind !== 'service' && !stockProductId) {
      const supplierId = optionalText(previousValue('supplierId'), 'поставщик', 100);
      line.supplier = optionalText(previousValue('supplier'), 'склад или поставщик', supplierId ? 320 : 160);
      if (supplierId) line.supplierId = supplierId;
      line.procurementStatus = previousValue('procurementStatus') || null;
      if (line.procurementStatus !== null && !['ordered', 'received', 'issued', 'cancelled'].includes(line.procurementStatus)) {
        throw new RequestError(400, 'Проверьте статус закупки.', undefined, { field: 'procurement', itemIds: [id] });
      }
      line.procurementEta = optionalText(previousValue('procurementEta'), 'срок поставки', 10) || null;
    }
    return line;
  });
}

function selectWashDiscount(value, previous, catalog) {
  const id = optionalText(value, 'скидка', 100);
  if (!id) return null;
  if (previous?.id === id) return previous;
  const discount = catalog.washCheckoutSettings?.discounts.find(entry => entry.id === id);
  if (!discount) throw new RequestError(400, 'Выберите скидку из действующего списка.');
  return { ...discount };
}

function washStockLine(item, id, prior, catalog, selectedStock) {
  const productId = optionalText(item.stockProductId ?? prior?.stockProductId, 'позиция склада', 100);
  const warehouseId = optionalText(item.stockWarehouseId ?? prior?.stockWarehouseId, 'склад', 100);
  if (!productId || !warehouseId || !catalog.washStockProduct || item.serviceId) {
    throw new RequestError(400, 'Выберите товар и склад для позиции.');
  }
  if (prior && (prior.stockProductId !== productId || prior.stockWarehouseId !== warehouseId)) {
    throw new RequestError(400, 'Товар из другого склада добавьте отдельной позицией.');
  }
  const key = JSON.stringify([productId, warehouseId]);
  if (selectedStock.has(key)) throw new RequestError(400, 'Укажите каждый товар со склада одной позицией.');
  selectedStock.add(key);
  const quantity = Object.hasOwn(item, 'quantity') ? item.quantity : prior?.quantity ?? 1;
  const hundredths = typeof quantity === 'number' ? Math.round(quantity * 100) : NaN;
  if (!Number.isSafeInteger(hundredths) || hundredths < 1 ||
    hundredths > 1_000_000 || Math.abs(quantity * 100 - hundredths) > 0.000001) {
    throw new RequestError(400, 'Количество товара должно быть от 0,01 до 10 000 с точностью до сотых.');
  }
  const product = prior ?? catalog.washStockProduct(productId);
  return {
    ...prior, id, name: product.name, price: product.price, quantity: hundredths / 100, kind: product.kind,
    stockProductId: productId, stockWarehouseId: warehouseId, stockUnit: product.stockUnit ?? product.unit,
    approval: 'approved',
  };
}

function washRetailItems(items, catalog) {
  const selectedStock = new Set();
  const selected = readItems(items, [], (item, id) => {
    if (Object.keys(item).some((field) => !['stockProductId', 'stockWarehouseId', 'quantity'].includes(field))) {
      throw new RequestError(400, 'Добавьте в продажу только товары со склада.');
    }
    return washStockLine(item, id, null, catalog, selectedStock);
  });
  if (!selected.length) throw new RequestError(400, 'Добавьте хотя бы один товар.');
  return selected;
}

function washItemQuantity(quantity, service) {
  if (!Number.isInteger(quantity) || quantity < 1 || quantity > 10_000) {
    throw new RequestError(400, 'Укажите целое количество услуги от 1 до 10 000.');
  }
  if (service.repeatable !== true && quantity !== 1) {
    throw new RequestError(400, `Услуга «${service.name}» добавляется один раз.`);
  }
  return quantity;
}

function washItems(value, previous, catalog, categoryId, categoryChanged, orderEmployeeId, newServiceEmployeeId) {
  const selectedServices = new Set();
  const selectedStock = new Set();
  const availableServices = new Map(catalog.services.filter((service) => service.vehicleCategoryId === categoryId)
    .map((service) => [service.id, service]));
  return readItems(value, previous, (item, id, prior) => {
    const assignment = {};
    const stockItem = prior?.stockProductId || item.stockProductId || item.stockWarehouseId;
    if (Object.hasOwn(item, 'employeeId')) {
      const employeeId = optionalText(item.employeeId, 'исполнитель услуги', 100) || null;
      if (employeeId && employeeId !== (prior?.employeeId ?? orderEmployeeId) &&
          !catalog.employees.some(employee => employee.id === employeeId && !employee.dismissed)) {
        throw new RequestError(400, 'Выберите действующего исполнителя услуги.');
      }
      assignment.employeeId = employeeId;
    } else if (Object.hasOwn(prior ?? {}, 'employeeId')) assignment.employeeId = prior.employeeId;
    else if (!prior && !stockItem && newServiceEmployeeId !== undefined) assignment.employeeId = newServiceEmployeeId;
    else if (orderEmployeeId) assignment.employeeId = orderEmployeeId;
    if (Object.hasOwn(item, 'washDiscountId')) {
      assignment.washDiscount = selectWashDiscount(item.washDiscountId, prior?.washDiscount, catalog);
    } else if (prior?.washDiscount) assignment.washDiscount = prior.washDiscount;
    if (stockItem) {
      return { ...washStockLine(item, id, prior, catalog, selectedStock), ...assignment };
    }
    const serviceId = optionalText(item.serviceId, 'услуга', 100) || prior?.serviceId;
    if (prior && serviceId !== prior.serviceId) {
      throw new RequestError(400, 'Добавьте другую услугу отдельной позицией из прайса.');
    }
    if (prior && !serviceId) {
      const approval = item.approval ?? prior.approval;
      if (!['approved', 'pending', 'declined'].includes(approval)) throw new RequestError(400, 'Проверьте согласование позиции.');
      return { ...prior, ...assignment, approval };
    }
    if (prior && categoryChanged) throw new RequestError(400, 'При смене категории выберите услуги из её прайса заново.');
    const service = prior ?? availableServices.get(serviceId);
    if (!service) throw new RequestError(400, 'Выберите услугу из прайса категории машины.');
    if (selectedServices.has(serviceId)) throw new RequestError(400, 'Укажите каждую услугу одной позицией.');
    selectedServices.add(serviceId);
    const quantity = washItemQuantity(Object.hasOwn(item, 'quantity') ? item.quantity : prior?.quantity ?? 1, service);
    const repeatable = service.repeatable === true;
    return {
      id, serviceId, name: service.name, price: service.price, duration: service.duration, repeatable,
      quantity, kind: 'service', approval: 'approved', ...assignment,
    };
  });
}

function setWashOrderServices(order, existing, input, catalog) {
  const previousCategory = existing?.vehicleCategoryId ?? null;
  const category = 'vehicleCategoryId' in input ? optionalText(input.vehicleCategoryId, 'категория машины', 100) || null : previousCategory;
  const categoryChanged = category !== previousCategory;
  const quickBooking = input.quickWashBooking === true;
  if (quickBooking) {
    if (existing || input.status !== 'scheduled' || (input.items !== undefined &&
      (!Array.isArray(input.items) || input.items.length))) {
      throw new RequestError(400, 'Быстрая запись создаётся без услуг.');
    }
    if (order.phone && !hasWashIntakePhone(order.phone)) {
      throw new RequestError(400, 'Укажите полный телефон клиента.');
    }
    order.bookingHoldMinutes = washQuickBookingMinutes;
  }
  if (!quickBooking && !category && (!existing || previousCategory)) throw new RequestError(400, 'Выберите категорию машины.');
  if (category && (!existing || categoryChanged) && !selectableWashCategories(catalog.vehicleCategories).some(({ id }) => id === category)) {
    throw new RequestError(400, 'Выберите действующий класс или подкласс автомобиля.');
  }
  if (category) order.vehicleCategoryId = category;
  if ('items' in input) {
    // The order-level assignee may be a summary of existing lines rather than a choice for new work.
    const explicitOrderAssignee = 'employeeId' in input ? order.employeeId : null;
    const newServiceEmployeeId = washRequiresServiceAssignments(existing?.status) ? explicitOrderAssignee : undefined;
    order.items = washItems(input.items, order.items, catalog, category, categoryChanged,
      existing?.employeeId ?? order.employeeId, newServiceEmployeeId);
  } else if (categoryChanged && order.items.some(({ serviceId }) => serviceId)) {
    throw new RequestError(400, 'При смене категории выберите услуги из её прайса заново.');
  }
  if (!quickBooking && (!existing || (categoryChanged && previousCategory)) && !order.items.some(({ serviceId }) => serviceId)) {
    throw new RequestError(400, 'Добавьте хотя бы одну услугу из прайса.');
  }
  if ('discount' in input && positiveAmount(input.discount, 'Скидка', { allowZero: true }) !== order.discount) {
    throw new RequestError(400, 'Стоимость услуг автомойки берётся из прайса.');
  }
  if ('employeeId' in input) {
    if (order.employeeId && order.employeeId !== existing?.employeeId &&
        !catalog.employees.some(employee => employee.id === order.employeeId && !employee.dismissed)) {
      throw new RequestError(400, 'Выберите действующего исполнителя.');
    }
    if (!Array.isArray(input.items) || !input.items.some(item => Object.hasOwn(item, 'employeeId'))) {
      order.items = order.items.map(item => ({ ...item, employeeId: order.employeeId }));
    }
  }
  if (order.items.some(item => Object.hasOwn(item, 'employeeId'))) {
    const ids = new Set(order.items.map(item => Object.hasOwn(item, 'employeeId') ? item.employeeId : order.employeeId));
    order.employeeId = ids.size === 1 ? ids.values().next().value : null;
  }
  if ('washDiscountId' in input) {
    order.washDiscount = selectWashDiscount(input.washDiscountId, existing?.washDiscount, catalog);
  } else if (order.items.some(item => item.washDiscount) || existing?.items?.some(item => item.washDiscount)) {
    order.washDiscount ??= null;
  }
  if (order.washDiscount && order.items.some(item => item.washDiscount)) {
    throw new RequestError(400, 'Примените скидку к каждой услуге или ко всему заказу.');
  }
}

function subtotalOf(items, repair) {
  const subtotalCents = items
    .filter((item) => item.approval === 'approved')
    .reduce((total, item) => total + (repair ? serviceLineKopecks(item.price, item.quantity)
      : Math.round(item.price * item.quantity * 100)), 0);
  if (subtotalCents > 10_000_000_000) throw new RequestError(400, 'Итоговая сумма заказа превышает допустимый предел.');
  return subtotalCents;
}

function savedServicePricingApplies(previous, order) {
  if (!Number.isFinite(previous?.total) || !Number.isFinite(previous.discount) ||
      (previous.discountMode ?? 'rubles') !== (order.discountMode ?? 'rubles') ||
      (previous.discountValue ?? previous.discount) !== (order.discountValue ?? order.discount)) return false;
  const saved = new Map((previous.items ?? []).filter(({ approval }) => approval === 'approved').map((item) => [item.id, item]));
  const current = order.items.filter(({ approval }) => approval === 'approved');
  return saved.size === current.length && current.every(({ id, price, quantity }) => {
    const item = saved.get(id);
    return item && item.price === price && item.quantity === quantity;
  });
}

function orderAmounts(order, input, repair, existing) {
  const subtotalCents = subtotalOf(order.items, repair);
  if (!repair && Object.hasOwn(order, 'washDiscount')) {
    const totals = washCheckoutTotals(order.items, order.washDiscount);
    order.discount = totals.discount;
    return totals.total;
  }
  if (repair && ('discountMode' in input || order.discountMode === 'percent')) {
    const mode = input.discountMode ?? order.discountMode;
    if (!['rubles', 'percent'].includes(mode)) throw new RequestError(400, 'Выберите вид скидки.', undefined, { field: 'discount' });
    const value = positiveAmount(input.discountValue ?? order.discountValue ?? order.discount, 'Скидка', { allowZero: true });
    if (mode === 'percent' && value > 100) {
      throw new RequestError(400, 'Процент скидки должен быть от 0 до 100.', undefined, { field: 'discount' });
    }
    order.discountMode = mode;
    order.discountValue = value;
    order.discount = mode === 'percent' ? serviceDiscountKopecks(subtotalCents, value) / 100 : value;
  } else if ('discount' in input) {
    order.discount = positiveAmount(input.discount, 'Скидка', { allowZero: true });
    if (repair && order.discountMode === 'rubles') order.discountValue = order.discount;
  }
  // A note or status edit cannot create a new balance on a previously priced order.
  if (repair && savedServicePricingApplies(existing, order)) {
    order.discount = existing.discount;
    return existing.total;
  }
  const discount = order.discount;
  const discountCents = Math.round(discount * 100);
  if (discountCents > subtotalCents) {
    throw new RequestError(400, 'Скидка превышает сумму согласованных работ.', undefined, repair ? { field: 'discount' } : undefined);
  }
  return (subtotalCents - discountCents) / 100;
}

export function paidAmount(payments) {
  return payments.reduce((sum, payment) => sum + Math.round(payment.amount * 100), 0) / 100;
}

export function netPaidAmount(payments, refunds = []) {
  return (Math.round(paidAmount(payments ?? []) * 100) - Math.round(paidAmount(refunds) * 100)) / 100;
}

const transitions = {
  scheduled: ['queued', 'in_progress', 'cancelled'],
  queued: ['scheduled', 'in_progress', 'cancelled'],
  in_progress: ['waiting', 'ready', 'cancelled'],
  waiting: ['in_progress', 'ready', 'cancelled'],
  ready: ['in_progress', 'delivered', 'cancelled'],
};

export function storedOrderStatus(order) {
  if (order.status === 'cancelled') return 'cancelled';
  return order.status === 'closed' || order.deliveredAt ? 'delivered' : order.status;
}

function detailingPay(order, input, employees, schemes, canEdit, teamPay) {
  const performers = readDetailingPerformers(input);
  const byId = new Map(employees.map((employee) => [employee.id, employee]));
  const action = { field: 'detailPerformers' };
  if (!performers || performers.some(({ employeeId }) => !byId.has(employeeId))) {
    throw new RequestError(400, 'Проверьте исполнителей и проценты начисления от 0 до 100%.', undefined, action);
  }
  const previous = new Map((order?.detailPerformers ?? []).map((member) => [member.employeeId, member]));
  const updated = performers.map(({ rateOverrides, ...member }) => {
    const prior = previous.get(member.employeeId);
    if (teamPay && !canEdit && !prior && member.percent === 0) member.payMode = 'motivation';
    const priorRates = prior?.rateOverrides;
    const rates = member.payMode === 'motivation' ? rateOverrides ?? priorRates : undefined;
    if (rates && Object.keys(rates).length) return { ...member, rateOverrides: rates };
    return member;
  });
  if (!canEdit) {
    const protectedRates = (members) => new Map(members
      .filter(({ percent, rateOverrides }) => percent > 0 || rateOverrides)
      .map(({ employeeId, percent, rateOverrides }) => [employeeId, JSON.stringify([percent, rateOverrides])]));
    const existing = protectedRates([...previous.values()]);
    const next = protectedRates(updated);
    const switchedMode = teamPay && updated.some(({ employeeId, payMode }) =>
      previous.has(employeeId) && previous.get(employeeId).payMode !== payMode);
    if (switchedMode || existing.size !== next.size || [...existing].some(([id, rate]) => next.get(id) !== rate)) {
      throw new RequestError(403, 'Проценты начисления может менять владелец или управляющий.', 'DETAILING_SHARE_FORBIDDEN', action);
    }
  }
  for (const { employeeId, rateOverrides } of updated) {
    const priorRates = previous.get(employeeId)?.rateOverrides;
    const changed = Object.entries(rateOverrides ?? {}).filter(([rule, amount]) => priorRates?.[rule] !== amount);
    if (!changed.length) continue;
    const rates = new Set(detailingPercentageRules(byId.get(employeeId), schemes, order?.motivationSnapshots, { team: teamPay })
      .map(({ id }) => id));
    if (changed.some(([rule]) => !rates.has(rule))) {
      throw new RequestError(400, 'Укажите процент для действующего процентного правила мотивации исполнителя.',
        'DETAILING_MOTIVATION_RATE_UNKNOWN', action);
    }
  }
  return updated;
}

export function validatedInspectionChecklist(input, template, existing = []) {
  const rows = readServiceInspectionChecklistResults(input);
  if (!rows) throw new RequestError(400, 'Проверьте результаты осмотра.', undefined, { field: 'inspectionChecklist' });
  const labels = new Map([...template, ...existing].map(({ id, label }) => [id, label]));
  return rows.map(({ id, status, note }) => {
    const label = labels.get(id);
    if (label === undefined) {
      throw new RequestError(409, 'Список пунктов осмотра изменился. Откройте актуальный осмотр.',
        undefined, { field: 'inspectionChecklist' });
    }
    return { id, label, status, note: note.trim() };
  });
}

export function saveOrderFields(existing, input, enterprise, catalog, now, {
  allowClosedEdit = false, customerApprovalDecision = false, serviceProfile, actor, isArchivedBodyPart,
  detailing = false, canEditDetailShares = true, detailMotivations, allowIncompleteDetailingContact = false,
  inspectionEnabled = detailing, serviceInspectionHandoff = false,
} = {}) {
  const retailSale = enterprise === 'wash' && (existing?.washRetailSale === true || (!existing && input.washRetailSale === true));
  const previousStatus = existing ? storedOrderStatus(existing) : retailSale ? 'ready' : 'queued';
  if (retailSale && existing &&
      (!['delivered', 'cancelled'].includes(input.status) || Object.keys(input).some((field) =>
        !['enterprise', 'status', 'expectedUpdatedAt'].includes(field)))) {
    throw new RequestError(400, 'В продаже можно только принять оплату, завершить или отменить продажу.');
  }
  const serviceClosed = enterprise === 'service' && previousStatus === 'delivered';
  const editingClosed = serviceClosed && allowClosedEdit;
  if (serviceClosed && !editingClosed) {
    throw new RequestError(403, 'Подтвердите редактирование завершённого наряда.', 'ORDER_CLOSED_EDIT_REQUIRED');
  }
  if (!Object.hasOwn(transitions, previousStatus) && !editingClosed) {
    throw new RequestError(409, 'Закрытый заказ доступен для просмотра.');
  }
  const order = {
    id: randomUUID(),
    enterprise,
    plate: '',
    vehicle: '',
    clientName: '',
    phone: '',
    clientNote: '',
    notes: '',
    bayId: null,
    employeeId: null,
    scheduledAt: null,
    promisedAt: null,
    createdAt: now,
    startedAt: null,
    completedAt: null,
    deliveredAt: null,
    notifiedAt: null,
    inspection: '',
    diagnosis: '',
    waitReason: '',
    approvalNote: '',
    discount: 0,
    items: [],
    payments: [],
    ...(retailSale && { washRetailSale: true }),
    ...(enterprise === 'service' ? { refunds: [] } : {}),
    estimateHistory: [],
    ...existing,
    status: previousStatus,
    updatedAt: now,
  };
  const textFields = {
    plate: ['госномер', 32],
    vehicle: ['марка и модель', 120],
    clientName: ['имя клиента', 160],
    phone: ['телефон', 48],
    clientNote: ['заметка о машине', 2000],
    notes: ['комментарий', 4000],
    inspection: ['осмотр', 4000],
    intakeEquipment: ['комплектность при приёмке', 2000],
    diagnosis: ['диагностика', 4000],
    waitReason: ['причина ожидания', 1500],
    approvalNote: ['подтверждение клиента', 4000],
  };
  for (const [field, [label, length]] of Object.entries(textFields)) {
    if (field in input) order[field] = optionalText(input[field], label, length);
  }
  const repair = enterprise === 'service';
  if (repair && !detailing) {
    if (Object.hasOwn(input, 'recommendations')) {
      order.recommendations = optionalText(input.recommendations, 'рекомендации', serviceOrderRecommendationsLimit);
    }
    if (Object.hasOwn(input, 'urgentRecommendations')) {
      const previousText = optionalText(input.urgentRecommendations, 'рекомендации', 4000);
      if (previousText) order.urgentRecommendations = previousText;
      else delete order.urgentRecommendations;
    }
  }
  if (repair) {
    order.vin = vinKey(Object.hasOwn(input, 'vin') ? input.vin : order.vin);
    const changedKnownVin = existing?.vin && order.vin && existing.vin !== order.vin;
    order.productionYear = Object.hasOwn(input, 'productionYear')
      ? productionYearField(input.productionYear)
      : changedKnownVin ? null : readProductionYear(order.productionYear);
    const mileage = Object.hasOwn(input, 'mileage') ? input.mileage : order.mileage;
    if (mileage != null && (!Number.isInteger(mileage) || mileage < 0 || mileage > 999_999_999)) {
      throw new RequestError(400, 'Укажите пробег целым числом от 0 до 999 999 999 км.', undefined, { field: 'mileage' });
    }
    order.mileage = mileage ?? null;
    for (const [field, label] of [['pieceworkCost', 'Сдельные выплаты'], ['contractorCost', 'Услуги подрядчиков']]) {
      if (Object.hasOwn(input, field)) order[field] = positiveAmount(input[field], label, { allowZero: true });
    }
  }
  if (repair && inspectionEnabled && Object.hasOwn(input, 'detailDefects')) {
    const defects = readDetailingDefects(input.detailDefects);
    if (!defects) {
      throw new RequestError(400, 'Проверьте отметки и фотографии осмотра автомобиля.', undefined, { field: 'detailDefects' });
    }
    order.detailDefects = defects;
  }
  if (repair && !detailing && Array.isArray(serviceProfile?.inspectionChecklistItems) && Object.hasOwn(input, 'inspectionChecklist')) {
    order.inspectionChecklist = validatedInspectionChecklist(input.inspectionChecklist,
      serviceProfile.inspectionChecklistItems, existing?.inspectionChecklist);
  }
  if (detailing && Object.hasOwn(input, 'detailPayBasis')) {
    if (input.detailPayBasis !== detailingTeamPayBasis) {
      throw new RequestError(400, 'Проверьте способ распределения прибыли.', undefined, { field: 'detailPerformers' });
    }
    if (!existing?.motivationSnapshots?.length && !existing?.motivationAccruals?.length) {
      order.detailPayBasis = detailingTeamPayBasis;
    }
  }
  const teamPay = detailing && order.detailPayBasis === detailingTeamPayBasis;
  const updatesDetailTeam = detailing && Object.hasOwn(input, 'detailPerformers');
  if (updatesDetailTeam) {
    const performers = detailingPay(existing, input.detailPerformers, catalog.employees, detailMotivations, canEditDetailShares, teamPay);
    order.detailPerformers = performers;
    order.employeeId = performers[0]?.employeeId ?? null;
  } else if (teamPay && !order.detailPerformers && order.employeeId) {
    order.detailPerformers = [{ employeeId: order.employeeId, percent: 0, payMode: 'motivation' }];
  }
  const next = 'status' in input ? input.status : order.status;
  const partialIntake = input.partialDetailingIntake === true;
  if ((Object.hasOwn(input, 'partialDetailingIntake') && typeof input.partialDetailingIntake !== 'boolean') ||
      (partialIntake && (!(detailing || serviceInspectionHandoff) || next !== 'queued' || !['scheduled', 'queued'].includes(previousStatus) ||
        existing?.detailIntakeCompletedAt || input.completeDetailingIntake === true))) {
    const message = repair && inspectionEnabled && !detailing ? 'Сохраните неполный наряд через «Передать на устройство».'
      : 'Сохранить неполную приёмку можно до начала работ в детейлинге.';
    throw new RequestError(400, message, 'DETAILING_PARTIAL_INTAKE_INVALID', { field: 'status' });
  }
  if (partialIntake && detailing) order.detailIntakePending = true;
  const startsPendingIntake = detailing && order.detailIntakePending && next === 'in_progress';
  if (order.detailIntakePending && next === 'queued' && input.completeDetailingIntake !== true && !allowIncompleteDetailingContact) {
    const issue = detailingClientIssue(order);
    if (issue) throw new RequestError(400, issue.message, 'DETAILING_INTAKE_INCOMPLETE', { field: issue.field });
  }
  const allowsIncompleteServiceInspection = serviceInspectionHandoff || (order.serviceInspectionPending && next === 'cancelled');
  const allowsMissingPlate = allowsIncompleteServiceInspection || (detailing && (order.detailIntakePending || next === 'scheduled' ||
    (next === 'cancelled' && ['scheduled', 'cancelled'].includes(previousStatus))));
  if ((!allowsMissingPlate && !retailSale) || order.plate) {
    if ((detailing || order.serviceInspectionPending) && !order.plate) {
      throw new RequestError(400, 'Укажите госномер автомобиля.', undefined, { field: 'plate' });
    }
    order.plate = normalizedPlate(order.plate);
  }
  if (serviceInspectionHandoff && !order.plate) order.serviceInspectionPending = true;
  else if (order.serviceInspectionPending && order.plate) delete order.serviceInspectionPending;
  if (detailing && next === 'scheduled' && (!existing || previousStatus !== next ||
    ['vehicle', 'clientName', 'phone', 'plate'].some((field) => order[field] !== existing[field]))) {
    const issue = detailingIntakeIssue(order, { clientOnly: true, requirePlate: false });
    if (issue) throw new RequestError(400, issue.message, 'DETAILING_BOOKING_INCOMPLETE', { field: issue.field });
  }
  for (const [field, entries, label] of [['bayId', catalog.bays, 'Пост'], ['employeeId', catalog.employees, 'Исполнитель']]) {
    if (field in input && !(field === 'employeeId' && (updatesDetailTeam || teamPay))) {
      order[field] = optionalText(input[field], label, 100) || null;
    }
    if (order[field] && !entries.some(({ id }) => id === order[field])) {
      throw new RequestError(400, `${label} следует выбрать из списка предприятия.`, undefined, repair ? { field } : undefined);
    }
  }
  if ('scheduledAt' in input) order.scheduledAt = dateString(input.scheduledAt, 'Время записи');
  if ('promisedAt' in input) order.promisedAt = dateString(input.promisedAt, 'Срок готовности');
  if (retailSale) {
    if (!existing) order.items = washRetailItems(input.items, catalog);
  } else if (!repair) {
    setWashOrderServices(order, existing, input, catalog);
  } else if ('items' in input) {
    const defaultNewApproval = previousStatus === 'in_progress' ? 'pending' : 'approved';
    order.items = serviceItems(input.items, order.items, catalog, now, isArchivedBodyPart, defaultNewApproval, detailing, teamPay);
  } else if (teamPay && existing?.detailPayBasis !== detailingTeamPayBasis) {
    order.items = order.items.map((item) => (!item.kind || item.kind === 'service')
      ? { ...item, employeeId: null, pieceworkAccrued: null } : item);
  }
  if (repair && !order.employeeId) {
    const unassigned = order.items.filter(({ employeeId, pieceworkAccrued }) => !employeeId && pieceworkAccrued > 0);
    if (unassigned.length) {
      throw new RequestError(400, 'Назначьте исполнителя работы, для которой указано начисление.', undefined,
        { field: 'employeeId', itemIds: unassigned.map(({ id }) => id) });
    }
  }
  order.total = orderAmounts(order, input, repair, existing);
  if (retailSale && order.total <= 0) throw new RequestError(400, 'Укажите цену продажи товара на складе.');
  order.paid = netPaidAmount(order.payments, order.refunds);
  if (order.total < order.paid) {
    throw new RequestError(409, 'Сумма заказа не может быть меньше принятой оплаты.', undefined,
      repair ? { field: 'payments' } : undefined);
  }

  if (next !== order.status && !transitions[order.status]?.includes(next)) {
    throw new RequestError(409, 'Этот переход для текущего статуса недоступен.');
  }
  const resolvingLegacyReadyOrder = customerApprovalDecision && next === 'ready' && previousStatus === 'ready';
  if (repair && ['ready', 'delivered'].includes(next) && !resolvingLegacyReadyOrder) {
    const itemIds = order.items.filter(({ approval }) => approval === 'pending').map(({ id }) => id);
    if (itemIds.length) {
      const action = next === previousStatus ? 'сохранением наряда' : next === 'ready' ? 'завершением работ' : 'выдачей автомобиля';
      throw new RequestError(409, `Перед ${action} подтвердите, отклоните или отложите позиции, ожидающие согласования.`,
        'ORDER_APPROVALS_PENDING', { field: 'approval', itemIds });
    }
  }
  if (next === 'scheduled' && !order.scheduledAt) {
    throw new RequestError(400, 'Для записи укажите дату и время.', undefined, repair ? { field: 'scheduledAt' } : undefined);
  }
  if (next === 'waiting' && !order.waitReason) {
    throw new RequestError(400, 'Укажите причину ожидания.', undefined, repair ? { field: 'waitReason' } : undefined);
  }
  const startsWashWork = !repair && next === 'in_progress' && previousStatus !== 'in_progress';
  if (startsWashWork && !order.bayId) {
    throw new RequestError(400, 'Назначьте бокс перед началом мойки.', 'WASH_BAY_REQUIRED');
  }
  if (repair && !detailing && next === 'in_progress' && previousStatus !== 'in_progress') {
    const issue = serviceStartAssignmentIssue(order, catalog);
    if (issue) {
      const { code, message, ...action } = issue;
      throw new RequestError(code === 'SERVICE_POST_INACTIVE' ? 409 : 400, message, code, action);
    }
  }
  const deliveringService = repair && next === 'delivered' && previousStatus === 'ready';
  if (!retailSale && !startsPendingIntake && (['in_progress', 'ready'].includes(next) || deliveringService) && !order.items.some(({ approval, stockProductId }) =>
    approval === 'approved' && (repair || !stockProductId))) {
    throw new RequestError(400, repair ? 'Добавьте хотя бы одну согласованную работу или материал.' : 'Добавьте хотя бы одну согласованную работу.',
      undefined, repair ? { field: 'items' } : undefined);
  }
  const finishesWashWork = next === 'ready' && previousStatus !== 'ready';
  const editsWashAssignments = washRequiresServiceAssignments(next) && ('items' in input || 'employeeId' in input);
  if (!repair && (startsWashWork || finishesWashWork || editsWashAssignments) &&
      order.items.some((item) => washServiceNeedsAssignee(item, order.employeeId))) {
    throw new RequestError(400, 'Назначьте исполнителя для каждой услуги.', 'WASH_SERVICE_ASSIGNEE_REQUIRED');
  }
  if (next === 'delivered' && !repair && (order.paid !== order.total || order.items.some(({ approval }) => approval === 'pending'))) {
    throw new RequestError(409, 'Для выдачи закройте согласование позиций и остаток по оплате.');
  }
  if (!repair && next === 'ready' && order.items.some(({ approval }) => approval === 'pending')) {
    throw new RequestError(409, 'Подтвердите или отклоните каждую ожидающую согласования позицию.');
  }
  if (next === 'cancelled' && order.paid > 0) {
    throw new RequestError(409, 'В заказе уже зарегистрирована оплата.', undefined, repair ? { field: 'payments' } : undefined);
  }
  if (!repair && order.status === 'ready' && next === 'in_progress' && order.paid > 0) {
    throw new RequestError(409, 'После оплаты заказ нельзя вернуть в работу.', 'WASH_ORDER_ALREADY_PAID');
  }

  const isReceived = next === 'queued' || next === 'in_progress';
  if (isReceived && !order.receivedAt && (existing?.status === 'scheduled' || (repair && !existing))) {
    order.receivedAt = now;
  }
  if (next === 'in_progress' && !order.startedAt) order.startedAt = now;
  if (!retailSale && next === 'ready' && !order.completedAt) order.completedAt = now;
  if (repair && input.payment != null) {
    if (next !== 'delivered' || order.status !== 'ready') throw new RequestError(409, 'Оплату можно записать при выдаче автомобиля.');
    const savedOrganization = order.organizationId ?? null;
    const organizationId = Object.hasOwn(input, 'organizationId') ? optionalText(input.organizationId, 'организация заказчика', 100) || null : savedOrganization;
    const buyer = organizationId === savedOrganization ? order : { organizationId };
    Object.assign(order, recordPayment(order, input.payment, now, {
      actor, deliveryFingerprint: deliveryPaymentFingerprint(input), invoiceOnly: serviceUsesInvoicePayment(buyer),
    }));
  }
  if (next === 'delivered' && !order.deliveredAt) order.deliveredAt = now;
  if (order.status === 'ready' && next === 'in_progress') {
    order.completedAt = null;
    order.notifiedAt = null;
  }
  if ('notifiedAt' in input) {
    const notifiedAt = input.notifiedAt === true ? now : dateString(input.notifiedAt === false ? null : input.notifiedAt, 'Уведомление клиента');
    if (notifiedAt && !['ready', 'delivered'].includes(next)) {
      throw new RequestError(409, 'Уведомление о готовности доступно после завершения работ.');
    }
    order.notifiedAt = notifiedAt;
  }
  order.status = next;
  if (repair && detailing) {
    const timingChanged = !sameVisitTime(order.promisedAt, existing?.promisedAt) ||
      !sameVisitTime(order.scheduledAt, existing?.scheduledAt);
    if (serviceProfile && next === 'scheduled' && (previousStatus !== 'scheduled' || timingChanged)) {
      if (!serviceBookingTimeAllowed(order.scheduledAt, serviceProfile)) {
        throw new RequestError(400, 'Выберите время записи в рабочие часы филиала.', 'SERVICE_BOOKING_OUTSIDE_HOURS',
          { field: 'scheduledAt' });
      }
      if (order.promisedAt && !serviceBookingTimeAllowed(order.promisedAt, serviceProfile, { closingAllowed: true })) {
        throw new RequestError(400, 'Укажите время готовности в рабочие часы филиала.', 'SERVICE_BOOKING_OUTSIDE_HOURS',
          { field: 'promisedAt' });
      }
    }
    if (timingChanged && order.promisedAt) {
      const end = Date.parse(order.promisedAt);
      if (end <= serviceBookingStart(order) || end <= Date.parse(order.scheduledAt)) {
        throw new RequestError(400, 'Время готовности должно быть позже начала записи или работ.', undefined,
          { field: 'promisedAt' });
      }
    }
  } else if (repair) {
    const scheduledChanged = !sameVisitTime(order.scheduledAt, existing?.scheduledAt);
    updateServiceReadiness(order, existing, input, serviceProfile, scheduledChanged);
    const promisedChanged = !sameVisitTime(order.promisedAt, existing?.promisedAt);
    if (serviceProfile && scheduledChanged && order.scheduledAt && !serviceBookingTimeAllowed(order.scheduledAt, serviceProfile)) {
      throw new RequestError(400, 'Выберите время записи в рабочие часы автосервиса.', 'SERVICE_BOOKING_OUTSIDE_HOURS',
        { field: 'scheduledAt' });
    }
    if (serviceProfile && promisedChanged && order.promisedAt && !serviceBookingTimeAllowed(order.promisedAt, serviceProfile, { closingAllowed: true })) {
      throw new RequestError(400, 'Укажите время готовности в рабочие часы автосервиса.', 'SERVICE_BOOKING_OUTSIDE_HOURS',
        { field: 'promisedAt' });
    }
    if ((scheduledChanged || promisedChanged) && order.promisedAt) {
      const end = Date.parse(order.promisedAt);
      const respectScheduledStart = order.readinessMode !== 'auto' || !order.startedAt;
      if (end <= serviceBookingStart(order) || (respectScheduledStart && end <= Date.parse(order.scheduledAt))) {
        throw new RequestError(400, 'Время готовности должно быть позже начала записи или работ.', undefined,
          { field: 'promisedAt' });
      }
    }
  }
  return order;
}

export function withEstimateSnapshot(order, now) {
  const history = order.estimateHistory;
  const last = history.at(-1);
  if (!last && !order.items.length) return history;
  if (last?.discount === order.discount && (last.discountMode ?? 'rubles') === (order.discountMode ?? 'rubles')
    && (last.discountValue ?? last.discount) === (order.discountValue ?? order.discount)
    && (last.approvalNote ?? '') === order.approvalNote && estimateItemsKey(last.items) === estimateItemsKey(order.items)) return history;
  return [...history, {
    version: (last?.version ?? 0) + 1,
    createdAt: now,
    items: order.items,
    discount: order.discount,
    discountMode: order.discountMode,
    discountValue: order.discountValue,
    total: order.total,
    approvalNote: order.approvalNote,
  }];
}

function estimateItemsKey(items) {
  return JSON.stringify(items?.map(({ duration, ...item }) => (item.kind ?? 'service') === 'service'
    ? { ...item, duration: storedDurationMinutes(duration) } : item));
}

function requirePaymentMethod(method, allowInvoice = false) {
  if (!['cash', 'card', 'transfer', 'sbp'].includes(method) && !(allowInvoice && method === serviceInvoiceMethod)) {
    throw new RequestError(400, 'Выберите способ оплаты.');
  }
  return method;
}

function paymentDetails(input, allowInvoice) {
  const requestId = requireText(input.requestId, 'номер операции', 100);
  const amount = positiveAmount(input.amount, 'Оплата');
  return { requestId, amount, method: requirePaymentMethod(input.method, allowInvoice) };
}

function deliveryPaymentFingerprint(input) {
  const { editToken, expectedUpdatedAt, payment, ...fields } = input;
  const canonical = JSON.stringify(fields, (_, value) => {
    if (!value || typeof value !== 'object' || Array.isArray(value)) return value;
    const entries = Object.entries(value).sort(([left], [right]) => {
      if (left === right) return 0;
      return left < right ? -1 : 1;
    });
    return Object.fromEntries(entries);
  });
  return createHash('sha256').update(canonical).digest('hex');
}

function hasRecordedPayment(order, { requestId, amount, method }, deliveryFingerprint, split = null) {
  const active = order.payments?.find((payment) => payment.requestId === requestId);
  const previous = active ?? order.voidedPayments?.find((payment) => payment.requestId === requestId);
  if (!previous) return false;
  if (previous.amount !== amount || (previous.recordedMethod ?? previous.method) !== method ||
      (previous.deliveryFingerprint ?? null) !== deliveryFingerprint ||
      (previous.splitPart ?? null) !== (split?.splitPart ?? null) ||
      (previous.splitFrom ?? null) !== (split?.splitFrom ?? null)) {
    throw new RequestError(409, 'Номер операции уже использован для другой оплаты.', 'PAYMENT_REQUEST_CONFLICT');
  }
  if (!active) throw new RequestError(409, 'Этот платёж уже отменён.', 'PAYMENT_VOIDED');
  return true;
}

export function isDeliveryPaymentRetry(order, input) {
  return hasRecordedPayment(order, paymentDetails(input.payment, order.enterprise === 'service'), deliveryPaymentFingerprint(input));
}

function washSplitDetails(input) {
  const { splitPart, splitFrom, expectedBalanceKopecks } = input;
  if (!['splitPart', 'splitFrom', 'expectedBalanceKopecks'].some((key) => Object.hasOwn(input, key))) return null;
  if (!['first', 'remainder'].includes(splitPart) || !Number.isSafeInteger(expectedBalanceKopecks) || expectedBalanceKopecks <= 0 ||
      (splitPart === 'first' && Object.hasOwn(input, 'splitFrom'))) {
    throw new RequestError(400, 'Проверьте параметры смежного платежа.');
  }
  return {
    splitPart,
    splitFrom: splitPart === 'remainder' ? requireText(splitFrom, 'первый платёж', 100) : null,
    expectedBalanceKopecks,
  };
}

function requireWashSplitPayment(order, split, amount) {
  const pending = pendingWashSplitPayment(order);
  if (pending && split?.splitPart !== 'remainder') {
    throw new RequestError(409, 'Сначала примите остаток смежного платежа.', 'WASH_PAYMENT_SPLIT_PENDING');
  }
  if (!split) return;
  const balance = washPaymentBalanceKopecks(order);
  if (split.expectedBalanceKopecks !== balance) {
    throw new RequestError(409, 'Остаток по заказу изменился. Обновите данные и повторите оплату.', 'WASH_PAYMENT_BALANCE_CHANGED');
  }
  const cents = Math.round(amount * 100);
  if (split.splitPart === 'first') {
    if (cents >= balance) throw new RequestError(400, 'Первая часть должна быть меньше остатка по заказу.');
    return;
  }
  if (pending?.id !== split.splitFrom) {
    throw new RequestError(409, 'Смежный платёж изменился. Обновите данные и повторите оплату.', 'WASH_PAYMENT_SPLIT_CHANGED');
  }
  if (cents !== balance) throw new RequestError(400, 'Вторая часть должна равняться остатку по заказу.');
}

export function recordPayment(order, input, now, { afterDelivery = false, actor = null, deliveryFingerprint = null,
  invoiceOnly = serviceUsesInvoicePayment(order),
} = {}) {
  const service = order.enterprise === 'service';
  const details = paymentDetails(input, service);
  const wash = order.enterprise === 'wash';
  const split = wash ? washSplitDetails(input) : null;
  if (hasRecordedPayment(order, details, deliveryFingerprint, split)) return order;
  const status = storedOrderStatus(order);
  if (afterDelivery && (order.enterprise !== 'service' || status !== 'delivered')) {
    throw new RequestError(409, 'Запишите оплату при выдаче автомобиля.');
  }
  if (!afterDelivery && !Object.hasOwn(transitions, status)) {
    throw new RequestError(409, 'Заказ закрыт, добавить оплату нельзя.');
  }
  if (service && (details.method === serviceInvoiceMethod) !== invoiceOnly) {
    throw new RequestError(400, invoiceOnly ? 'Для организации запишите оплату по счёту.' : 'Оплата по счёту доступна для организации заказчика.',
      invoiceOnly ? 'SERVICE_PAYMENT_INVOICE_REQUIRED' : 'SERVICE_PAYMENT_INVOICE_REQUIRES_ORGANIZATION');
  }
  if (wash) requireWashSplitPayment(order, split, details.amount);
  const payment = { id: randomUUID(), ...details, createdAt: now, ...(actor ? { actor } : {}),
    ...(split && { splitPart: split.splitPart, ...(split.splitFrom && { splitFrom: split.splitFrom }) }),
    ...(deliveryFingerprint ? { deliveryFingerprint } : {}) };
  const payments = [...order.payments, payment];
  const paid = netPaidAmount(payments, order.refunds);
  if (paid > order.total) throw new RequestError(409, 'Оплата превышает остаток по заказу.');
  return { ...order, payments, paid, updatedAt: now };
}

export function changeWashPaymentMethod(order, paymentId, method, now) {
  if (order.enterprise !== 'wash') throw new RequestError(404, 'Платёж автомойки не найден.');
  if (storedOrderStatus(order) !== 'delivered') {
    throw new RequestError(409, 'Способ оплаты можно изменить в закрытом заказе.');
  }
  const payment = order.payments?.find(({ id }) => id === paymentId);
  if (!payment) throw new RequestError(404, 'Платёж не найден.');
  requirePaymentMethod(method);
  if (payment.method === method) return order;
  const payments = order.payments.map((entry) => entry === payment
    ? { ...payment, method, recordedMethod: payment.recordedMethod ?? payment.method } : entry);
  return { ...order, payments, updatedAt: now, postDeliveryEditedAt: now };
}

const washCorrectionFields = new Set(['id', 'serviceId', 'quantity']);

function washServicePosition(item) {
  return !item.stockProductId && !item.stockWarehouseId && (!item.kind || item.kind === 'service');
}

function washCorrectionLine(item) {
  return { quantity: item.quantity ?? 1, price: item.price };
}

export function correctDeliveredWashServices(order, value, catalog, now) {
  if (order.enterprise !== 'wash') throw new RequestError(404, 'Заказ автомойки не найден.');
  if (order.washRetailSale) throw new RequestError(409, 'В продаже со склада нет услуг для корректировки.');
  if (storedOrderStatus(order) !== 'delivered') {
    throw new RequestError(409, 'Корректировка услуг доступна после выдачи автомобиля.');
  }
  const saved = order.items ?? [];
  const services = saved.filter(washServicePosition);
  const savedIds = new Set(saved.map(({ id }) => id));
  const savedServiceIds = new Set(services.map(({ serviceId }) => serviceId).filter(Boolean));
  const retained = new Map();
  const additions = [];
  readItems(value, services, (item, id, prior) => {
    if (Object.keys(item).some((field) => !washCorrectionFields.has(field))) {
      throw new RequestError(400, 'В выданном заказе можно изменить только состав и количество услуг.');
    }
    const serviceId = optionalText(item.serviceId, 'услуга', 100) || prior?.serviceId;
    if (!prior) {
      if (savedIds.has(id) || savedServiceIds.has(serviceId)) {
        throw new RequestError(400, 'Выберите исходную позицию услуги или добавьте другую услугу из прайса.');
      }
      additions.push({ id, serviceId, quantity: item.quantity ?? 1, employeeId: null });
      return;
    }
    if (serviceId !== prior.serviceId) {
      throw new RequestError(400, 'Добавьте другую услугу отдельной позицией из прайса.');
    }
    const previousQuantity = prior.quantity ?? 1;
    const quantity = item.quantity ?? previousQuantity;
    retained.set(id, quantity === previousQuantity ? prior : { ...prior, quantity: washItemQuantity(quantity, prior) });
  });

  const newServices = washItems(additions, [], catalog, order.vehicleCategoryId, false, null);
  const changes = [];
  const items = saved.flatMap((item) => {
    if (!washServicePosition(item)) return [item];
    const next = retained.get(item.id);
    if (!next) {
      changes.push({ kind: 'removed', name: item.name, before: washCorrectionLine(item) });
      return [];
    }
    if (next !== item) changes.push({
      kind: 'changed', name: item.name, before: washCorrectionLine(item), after: washCorrectionLine(next),
    });
    return [next];
  });
  for (const item of newServices) {
    items.push(item);
    changes.push({ kind: 'added', name: item.name, after: washCorrectionLine(item) });
  }
  if (items.length > 100) throw new RequestError(400, 'В заказе может быть до 100 позиций.');
  if (!changes.length) return { order, changes };

  const legacyDiscount = !Object.hasOwn(order, 'washDiscount') && !saved.some((item) => item.washDiscount)
    ? order.washLegacyDiscount ?? order.discount ?? 0 : 0;
  const totals = washCheckoutTotals(items, order.washDiscount, legacyDiscount);
  if (totals.subtotal > 100_000_000) throw new RequestError(400, 'Итоговая сумма заказа превышает допустимый предел.');
  const discount = Math.min(totals.subtotal, totals.discount);
  const originalEmployees = saved.length
    ? saved.map((item) => item.employeeId === undefined ? order.employeeId : item.employeeId)
    : [order.employeeId];
  const postDeliveryEmployeeIds = order.postDeliveryEmployeeIds ?? [...new Set(originalEmployees.filter(Boolean))];
  const updated = {
    ...order, items, discount, total: Math.max(0, totals.total), updatedAt: now,
    postDeliveryEditedAt: now, postDeliveryEmployeeIds,
  };
  // Retain a legacy flat discount's original value when there is too little to apply it fully.
  if (legacyDiscount > discount) updated.washLegacyDiscount = legacyDiscount;
  else delete updated.washLegacyDiscount;
  return { order: updated, changes };
}

export function voidPayment(order, paymentId, now, actor) {
  if (order.enterprise !== 'service') throw new RequestError(404, 'Платёж автосервиса не найден.');
  const id = requireText(paymentId, 'отменяемый платёж', 100);
  const voidedPayments = order.voidedPayments ?? [];
  if (voidedPayments.some((payment) => payment.id === id)) return order;
  const payment = order.payments?.find((entry) => entry.id === id);
  if (!payment) throw new RequestError(404, 'Исходный платёж не найден.');
  if (order.refunds?.some((refund) => refund.paymentId === id)) {
    throw new RequestError(409, 'Платёж с зарегистрированным возвратом нельзя отменить.', 'PAYMENT_HAS_REFUNDS');
  }
  const payments = order.payments.filter((entry) => entry.id !== id);
  return {
    ...order,
    payments,
    voidedPayments: [...voidedPayments, { ...payment, voidedAt: now, voidedBy: actor }],
    paid: netPaidAmount(payments, order.refunds),
    updatedAt: now,
  };
}

export function recordRefund(order, input, now, actor) {
  const paymentId = requireText(input.paymentId, 'исходный платёж', 100);
  const requestId = requireText(input.requestId, 'номер операции', 100);
  const amount = positiveAmount(input.amount, 'Возврат');
  const reason = requireText(input.reason, 'причина возврата', 1000);
  const payment = order.payments?.find(({ id }) => id === paymentId);
  if (!payment) throw new RequestError(404, 'Исходный платёж не найден.');
  const refunds = order.refunds ?? [];
  const retry = refunds.find(({ id }) => id === requestId);
  if (retry) {
    if (retry.paymentId === paymentId && retry.amount === amount && retry.reason === reason) return order;
    throw new RequestError(409, 'Номер операции уже использован.');
  }
  const refundable = Math.round(payment.amount * 100) - Math.round(paidAmount(refunds.filter((entry) => entry.paymentId === paymentId)) * 100);
  if (Math.round(amount * 100) > refundable) throw new RequestError(409, 'Возврат превышает остаток исходного платежа.');
  const result = [...refunds, { id: requestId, paymentId, amount, reason, method: payment.method, actor, createdAt: now }];
  return { ...order, refunds: result, paid: netPaidAmount(order.payments, result), updatedAt: now };
}
