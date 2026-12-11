const escape = (value) => String(value ?? '').replace(/[&<>"']/g, (character) => ({
  '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
})[character]);

const part = (value) => encodeURIComponent(String(value ?? ''));
const companyPath = (company) => `/lite/t/${part(company.slug)}`;
const branchPath = (company, branch) => `${companyPath(company)}/b/${part(branch.id)}`;

const hidden = (name, value) => `<input type="hidden" name="${escape(name)}" value="${escape(value)}">`;
const csrfInput = (csrf) => hidden('csrf', csrf);

function option(value, label, selected) {
  return `<option value="${escape(value)}"${String(value) === String(selected ?? '') ? ' selected' : ''}>${escape(label)}</option>`;
}

function textField({ name, label, value, type = 'text', required = false, max, autocomplete, placeholder }) {
  return `<label class="field">${escape(label)}
    <input name="${escape(name)}" type="${escape(type)}"${type === 'password' ? '' : ` value="${escape(value)}"`}${required ? ' required' : ''}${max ? ` maxlength="${escape(max)}"` : ''}${autocomplete ? ` autocomplete="${escape(autocomplete)}"` : ''}${placeholder ? ` placeholder="${escape(placeholder)}"` : ''}>
  </label>`;
}

function selectField(name, label, choices, selected, { placeholder = 'Выберите', required = false } = {}) {
  return `<label class="field">${escape(label)}
    <select name="${escape(name)}"${required ? ' required' : ''}>
      ${option('', placeholder, selected)}
      ${choices.map(({ id, name, label: choiceLabel }) => option(id, name ?? choiceLabel, selected)).join('')}
    </select>
  </label>`;
}

function loginView({ csrf, email, returnTo }) {
  return `<section class="panel sign-in">
    <h1>Вход в сервис SOLVE</h1>
    <p class="muted">Упрощённый интерфейс для старых браузеров.</p>
    <form method="post" action="/lite/login">
      ${csrfInput(csrf)}
      ${returnTo ? hidden('returnTo', returnTo) : ''}
      ${textField({ name: 'email', label: 'Электронная почта', value: email, type: 'email', required: true, max: 254, autocomplete: 'username' })}
      ${textField({ name: 'password', label: 'Пароль', type: 'password', required: true, max: 256, autocomplete: 'current-password' })}
      <button class="button primary fill" type="submit">Войти</button>
    </form>
  </section>`;
}

function companiesView({ companies }) {
  const rows = companies.map((company) => `<li><a href="${escape(companyPath(company))}">${escape(company.name)}</a></li>`);
  return `<section class="panel">
    <h1>Компании</h1>
    ${rows.length ? `<ul class="choices">${rows.join('')}</ul>` : '<p class="muted">Нет доступных рабочих пространств.</p>'}
  </section>`;
}

function branchesView({ company, branches }) {
  const rows = branches.map((branch) => `<li><a href="${escape(branchPath(company, branch))}">${escape(branch.name)}${branch.address ? `<span>${escape(branch.address)}</span>` : ''}</a></li>`);
  return `<a class="back" href="/lite">Все компании</a>
    <section class="panel">
      <h1>${escape(company.name)}</h1>
      <h2>Филиалы автомойки</h2>
      ${rows.length ? `<ul class="choices">${rows.join('')}</ul>` : '<p class="muted">Для этого аккаунта нет доступных филиалов автомойки.</p>'}
    </section>`;
}

function orderCard(order, workspacePath, { csrf, canWrite, bays, employees }) {
  const details = [order.timeLabel, order.bayName, order.vehicle].filter(Boolean).map(escape).join(' · ');
  const choices = order.statusOptions ?? [];
  const form = canWrite && choices.length ? `
    <form class="status-form" method="post" action="${escape(`${workspacePath}/orders/${part(order.id)}/status`)}">
      ${csrfInput(csrf)}
      ${hidden('expectedUpdatedAt', order.expectedUpdatedAt ?? order.updatedAt)}
      ${selectField('status', 'Новый статус', choices, '', { required: true })}
      ${order.showStartFields ? `<div class="fields-row">
        ${selectField('bayId', 'Бокс', bays, order.bayId, { placeholder: 'Выберите бокс' })}
        ${selectField('employeeId', 'Сотрудник', employees, order.employeeId, { placeholder: 'Выберите сотрудника' })}
      </div>` : ''}
      <button class="button secondary" type="submit">Изменить статус</button>
    </form>` : '';
  return `<li class="order">
    <div><h3>${escape(order.plate || 'Без госномера')}</h3>${order.number == null ? '' : `<span class="order-number">№ ${escape(order.number)}</span>`}</div>
    ${details ? `<p class="muted">${details}</p>` : ''}
    <p class="order-status">${escape(order.statusLabel)}</p>
    ${form}
  </li>`;
}

function workspaceView({ company, branch, dateLabel, orders, csrf, canWrite, bays, employees }) {
  const path = branchPath(company, branch);
  const rows = orders.map((order) => orderCard(order, path, { csrf, canWrite, bays, employees }));
  return `<a class="back" href="${escape(companyPath(company))}">Филиалы компании</a>
    <section class="panel">
      <p class="muted">${escape(company.name)}</p>
      <h1>${escape(branch.name)}</h1>
      ${dateLabel ? `<p class="muted">${escape(dateLabel)}</p>` : ''}
      ${canWrite ? `<p class="toolbar"><a class="button primary" href="${escape(`${path}/new`)}">Создать заказ</a></p>` : '<p class="muted">Доступен просмотр заказов.</p>'}
      <h2>Записи на сегодня</h2>
      ${rows.length ? `<ul class="order-list">${rows.join('')}</ul>` : '<p class="muted">Сегодня записей нет.</p>'}
    </section>`;
}

function newOrderView({ company, branch, form, csrf, submission, services, bays, employees }) {
  const path = branchPath(company, branch);
  const serviceChoices = services.map((service) => ({
    id: `${service.categoryId}:${service.id}`, name: [service.categoryName, service.name].filter(Boolean).join(' · '),
  }));
  return `<a class="back" href="${escape(path)}">К записям филиала</a>
    <section class="panel">
      <p class="muted">${escape(branch.name)}</p>
      <h1>Новый заказ</h1>
      <form method="post" action="${escape(`${path}/orders`)}">
        ${csrfInput(csrf)}
        ${hidden('submission', submission)}
        <div class="fields-row">
          ${textField({ name: 'plate', label: 'Госномер', value: form.plate, required: true, max: 32 })}
          ${textField({ name: 'vehicle', label: 'Автомобиль', value: form.vehicle, max: 120 })}
        </div>
        <div class="fields-row">
          ${textField({ name: 'clientName', label: 'Имя клиента', value: form.clientName, max: 120 })}
          ${textField({ name: 'phone', label: 'Телефон', value: form.phone, type: 'tel', max: 48, autocomplete: 'tel' })}
        </div>
        ${selectField('serviceChoice', 'Категория автомобиля и услуга', serviceChoices, form.serviceChoice, { required: true })}
        <div class="fields-row">
          ${selectField('bayId', 'Бокс', bays, form.bayId, { placeholder: 'Выберите бокс' })}
          ${selectField('employeeId', 'Сотрудник', employees, form.employeeId, { placeholder: 'Без назначения' })}
        </div>
        <div class="fields-row">
          ${textField({ name: 'scheduledDate', label: 'Дата записи', value: form.scheduledDate, type: 'date', placeholder: 'ГГГГ-ММ-ДД' })}
          ${textField({ name: 'scheduledTime', label: 'Время записи', value: form.scheduledTime, type: 'time', placeholder: 'ЧЧ:ММ' })}
        </div>
        <p class="muted booking-help">Для записи укажите дату, время и бокс. Для заказа на сегодня без записи оставьте дату и время пустыми.</p>
        <label class="field">Примечание
          <textarea name="notes" rows="3" maxlength="2000">${escape(form.notes)}</textarea>
        </label>
        <button class="button primary" type="submit">Сохранить заказ</button>
      </form>
    </section>`;
}

const views = {
  login: loginView,
  companies: companiesView,
  branches: branchesView,
  workspace: workspaceView,
  new: newOrderView,
};

const titles = {
  login: 'Вход', companies: 'Компании', branches: 'Филиалы', workspace: 'Записи на сегодня', new: 'Новый заказ',
};

export function renderLegacyPage({ mode, error, success, notice, csrf, signedIn, ...data }) {
  const view = Object.hasOwn(views, mode) ? views[mode] : null;
  const content = view ? view({ companies: [], branches: [], orders: [], form: {}, services: [], bays: [], employees: [],
    ...data, csrf }) : '<section class="panel"><h1>Страница недоступна</h1><a href="/lite">Перейти в сервис SOLVE</a></section>';
  const logout = signedIn ?? ['companies', 'branches', 'workspace', 'new'].includes(mode);
  return `<!doctype html>
<html lang="ru">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <meta name="color-scheme" content="dark">
  <meta name="theme-color" content="#232221">
  <title>${escape(Object.hasOwn(titles, mode) ? titles[mode] : 'Страница недоступна')} — SOLVE</title>
  <link rel="icon" href="/icons/solve-tab-32.png">
  <link rel="stylesheet" href="/legacy-crm.css">
</head>
<body>
  <header class="top">
    <div class="wrap top-inner">
      <a class="brand" href="/lite"><img src="/brand/solve-logo-dark.svg" width="106" height="34" alt="SOLVE"></a>
      ${logout ? `<form class="logout" method="post" action="/lite/logout">${csrfInput(csrf)}<button class="button secondary" type="submit">Выйти</button></form>` : ''}
    </div>
  </header>
  <main class="wrap main">
    ${notice ? `<p class="notice">${escape(notice)}</p>` : ''}
    ${error ? `<p class="notice error" role="alert">${escape(error)}</p>` : ''}
    ${success ? `<p class="notice success" role="status">${escape(success)}</p>` : ''}
    ${content}
  </main>
</body>
</html>`;
}
