/* eslint no-unused-vars: ["error", { "caughtErrorsIgnorePattern": "^_" }] -- Safari 9 requires a catch binding. */

function enableProductTabs(controls) {
  var tabs = Array.prototype.slice.call(controls.querySelectorAll('.product-tab'))
  var panels = tabs.map(function (tab) {
    return document.getElementById(tab.getAttribute('data-panel'))
  })

  function activate(index, focus) {
    tabs.forEach(function (tab, position) {
      var selected = index === position
      tab.setAttribute('aria-selected', String(selected))
      tab.tabIndex = selected ? 0 : -1
      panels[position].hidden = !selected
    })
    if (focus) tabs[index].focus()
  }

  controls.setAttribute('role', 'tablist')
  tabs.forEach(function (tab, index) {
    tab.setAttribute('role', 'tab')
    tab.setAttribute('aria-controls', panels[index].id)
    panels[index].setAttribute('role', 'tabpanel')
    panels[index].setAttribute('aria-labelledby', tab.id)
    panels[index].tabIndex = 0
    tab.addEventListener('click', function () { activate(index) })
    tab.addEventListener('keydown', function (event) {
      var targets = {
        ArrowLeft: (index - 1 + tabs.length) % tabs.length,
        ArrowRight: (index + 1) % tabs.length,
        Home: 0,
        End: tabs.length - 1,
      }
      var next = targets[event.key]
      if (typeof next !== 'number') return
      event.preventDefault()
      activate(next, true)
    })
  })

  activate(0)
  controls.hidden = false
}

function enableCallbackForm(form) {
  var submit = form.querySelector('button[type="submit"]')
  var status = form.querySelector('.callback-status')
  var name = form.elements.namedItem('name')
  var phone = form.elements.namedItem('phone')
  var consent = form.elements.namedItem('consentVersion')
  var unavailable = 'Сейчас форма недоступна. Позвоните или напишите нам.'

  if (!consent) return

  function showStatus(message, state) {
    status.textContent = message
    status.setAttribute('data-state', state || '')
  }

  function finish(message, state) {
    showStatus(message, state)
    submit.disabled = false
    submit.textContent = 'Жду звонка'
  }

  form.addEventListener('submit', function (event) {
    event.preventDefault()
    if (submit.disabled) return
    if (!phone.value.trim()) {
      showStatus('Укажите телефон для обратного звонка.', 'error')
      phone.focus()
      return
    }
    if (!consent.checked) {
      showStatus('Подтвердите согласие на обработку персональных данных.', 'error')
      consent.focus()
      return
    }

    submit.disabled = true
    submit.textContent = 'Отправляем…'
    showStatus('')

    function networkError() { finish(unavailable, 'error') }

    try {
      var request = new XMLHttpRequest()
      request.open('POST', form.action, true)
      request.timeout = 15000
      request.setRequestHeader('Content-Type', 'application/json')
      request.onload = function () {
        var result
        try { result = JSON.parse(request.responseText) } catch (_error) { result = null }
        if (request.status >= 200 && request.status < 300 && result && result.ok === true) {
          form.reset()
          finish('Заявка принята. Перезвоним по указанному номеру.', 'success')
          return
        }
        var showServerError = (request.status === 400 || request.status === 429) && result && typeof result.error === 'string'
        finish(showServerError ? result.error : unavailable, 'error')
      }
      request.onerror = networkError
      request.ontimeout = networkError
      request.onabort = networkError
      request.send(JSON.stringify({ name: name.value, phone: phone.value, consentVersion: consent.value }))
    } catch (_error) {
      networkError()
    }
  })

  form.hidden = false
}

var landingTabs = document.querySelector('.product-controls')
if (landingTabs) enableProductTabs(landingTabs)

var landingCallback = document.querySelector('.callback-form')
if (landingCallback && window.XMLHttpRequest) enableCallbackForm(landingCallback)
