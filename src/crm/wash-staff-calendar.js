const weekdays = ['Пн', 'Вт', 'Ср', 'Чт', 'Пт', 'Сб', 'Вс']
const monthLabel = new Intl.DateTimeFormat('ru-RU', { timeZone: 'UTC', month: 'long', year: 'numeric' })
const dayLabel = new Intl.DateTimeFormat('ru-RU', { timeZone: 'UTC', dateStyle: 'full' })

export function calendarDate(key) {
  return new Date(key + 'T00:00:00Z')
}

export function dateKey(date) {
  return date.toISOString().slice(0, 10)
}

export function moveDays(key, days) {
  const date = calendarDate(key)
  date.setUTCDate(date.getUTCDate() + days)
  return dateKey(date)
}

function daysFromMonday(key) {
  return (calendarDate(key).getUTCDay() + 6) % 7
}

export function moveMonths(key, months) {
  const date = calendarDate(key)
  const day = date.getUTCDate()
  date.setUTCDate(1)
  date.setUTCMonth(date.getUTCMonth() + months)
  const last = new Date(date)
  last.setUTCMonth(last.getUTCMonth() + 1, 0)
  date.setUTCDate(Math.min(day, last.getUTCDate()))
  return dateKey(date)
}

export function createDateCalendar(initialDay, container) {
  let today = initialDay
  const dialog = document.createElement('dialog')
  dialog.className = 'staff-calendar'
  dialog.id = 'staff-date-calendar'
  dialog.setAttribute('aria-labelledby', 'staff-calendar-title')
  dialog.innerHTML =
    '<header class="staff-calendar-header"><h2 class="staff-calendar-title" id="staff-calendar-title">Выбор даты</h2>' +
      '<button class="staff-calendar-close" type="button" aria-label="Закрыть календарь"></button></header>' +
    '<div class="staff-calendar-nav">' +
      '<button class="staff-calendar-prev" type="button" aria-label="Предыдущий месяц"></button>' +
      '<strong class="staff-calendar-month" aria-live="polite"></strong>' +
      '<button class="staff-calendar-next" type="button" aria-label="Следующий месяц"></button></div>' +
    '<div class="staff-calendar-weekdays" aria-hidden="true">' + weekdays.map(day => '<span>' + day + '</span>').join('') + '</div>' +
    '<div class="staff-calendar-grid" role="group" aria-label="Дни месяца"></div>' +
    '<footer class="staff-calendar-footer"><button class="staff-calendar-today" type="button">Сегодня</button></footer>'
  container.append(dialog)

  const title = dialog.querySelector('.staff-calendar-title')
  const monthHeading = dialog.querySelector('.staff-calendar-month')
  const grid = dialog.querySelector('.staff-calendar-grid')
  let selection
  let focusedDay = today

  function focusDay() {
    grid.querySelector('[tabindex="0"]')?.focus({ preventScroll: true })
  }

  function renderMonth(focus = false) {
    const month = focusedDay.slice(0, 7)
    const first = month + '-01'
    const start = moveDays(first, -daysFromMonday(first))
    const { value, interval } = selection
    const caption = monthLabel.format(calendarDate(first))
    if (monthHeading.textContent !== caption) monthHeading.textContent = caption
    grid.innerHTML = Array.from({ length: 42 }, (_, index) => {
      const key = moveDays(start, index)
      const date = calendarDate(key)
      const isToday = key === today
      const isInRange = interval && key >= interval.from && key <= interval.to
      return '<button type="button" data-date="' + key + '" tabindex="' + (key === focusedDay ? 0 : -1) +
        '" aria-label="' + dayLabel.format(date) + '" aria-pressed="' + (key === value) + '"' +
        (key.slice(0, 7) === month ? '' : ' data-outside') +
        (isToday ? ' data-today aria-current="date"' : '') + (isInRange ? ' data-in-range' : '') +
        '>' + date.getUTCDate() + '</button>'
    }).join('')
    if (focus) focusDay()
  }

  function select(key) {
    selection.onSelect(key)
    dialog.close()
  }

  function navigateMonth(direction) {
    focusedDay = moveMonths(focusedDay, direction)
    renderMonth()
  }

  dialog.querySelector('.staff-calendar-prev').addEventListener('click', () => navigateMonth(-1))
  dialog.querySelector('.staff-calendar-next').addEventListener('click', () => navigateMonth(1))
  dialog.querySelector('.staff-calendar-today').addEventListener('click', () => select(today))
  dialog.querySelector('.staff-calendar-close').addEventListener('click', () => dialog.close())
  grid.addEventListener('click', event => {
    const cell = event.target.closest('[data-date]')
    if (cell) select(cell.dataset.date)
  })
  grid.addEventListener('keydown', event => {
    const cell = event.target.closest('[data-date]')
    if (!cell) return
    const day = cell.dataset.date
    const shift = event.shiftKey ? 12 : 1
    let next
    switch (event.key) {
      case 'ArrowLeft': next = moveDays(day, -1); break
      case 'ArrowRight': next = moveDays(day, 1); break
      case 'ArrowUp': next = moveDays(day, -7); break
      case 'ArrowDown': next = moveDays(day, 7); break
      case 'Home': next = moveDays(day, -daysFromMonday(day)); break
      case 'End': next = moveDays(day, 6 - daysFromMonday(day)); break
      case 'PageUp': next = moveMonths(day, -shift); break
      case 'PageDown': next = moveMonths(day, shift); break
      default: return
    }
    event.preventDefault()
    focusedDay = next
    renderMonth(true)
  })
  dialog.addEventListener('click', event => {
    if (event.target !== dialog) return
    const bounds = dialog.getBoundingClientRect()
    if (event.clientX < bounds.left || event.clientX > bounds.right || event.clientY < bounds.top || event.clientY > bounds.bottom) dialog.close()
  })
  dialog.addEventListener('close', () => {
    if (dialog.open || !selection) return
    const { trigger } = selection
    trigger.setAttribute('aria-expanded', 'false')
    trigger.focus({ preventScroll: true })
    selection = null
  })

  function open(next) {
    if (dialog.open) return
    selection = next
    focusedDay = next.value || today
    title.textContent = next.label
    renderMonth()
    next.trigger.setAttribute('aria-expanded', 'true')
    dialog.showModal()
    focusDay()
  }
  return {
    open,
    setToday(day) {
      if (day === today) return
      today = day
      if (dialog.open) renderMonth(grid.contains(document.activeElement))
    },
    destroy() {
      selection = null
      if (dialog.open) dialog.close()
      dialog.remove()
    },
  }
}
