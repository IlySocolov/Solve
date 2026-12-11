export const VEHICLE_TYPES = {
  sedan: 'Седан',
  suv: 'Джип',
  pickup: 'Пикап',
}

export const washClassCategoryId = (id) => 'wash-class-' + id

export function selectableWashCategories(categories = []) {
  return categories.filter(category => category.selectable !== false)
}

export function vehicleCategoryLabel({ type, typeName, name }) {
  const typeLabel = typeName || VEHICLE_TYPES[type]
  return !typeLabel || typeLabel.toLocaleLowerCase('ru-RU') === name.toLocaleLowerCase('ru-RU')
    ? name : `${typeLabel} · ${name}`
}
