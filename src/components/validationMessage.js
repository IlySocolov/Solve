export function validationMessage(field) {
  if (field.validity.valueMissing) {
    if (field.tagName === 'SELECT') return 'Выберите один из пунктов списка.'
    if (field.type === 'checkbox') return 'Отметьте этот пункт.'
    return 'Заполните это поле.'
  }
  if (field.validity.typeMismatch && field.type === 'email') return 'Введите адрес электронной почты в формате name@company.ru.'
  if (field.validity.patternMismatch && field.dataset.validationMessage) return field.dataset.validationMessage
  return field.validationMessage
}
