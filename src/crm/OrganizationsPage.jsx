import { useEffect, useRef, useState } from 'react'
import Hero from '../components/Hero.jsx'
import Icon from '../components/Icon.jsx'
import ConfirmActionProvider from '../components/ConfirmActionProvider.jsx'
import CrmErrorNotice from '../components/CrmErrorNotice.jsx'
import CrmLoading from '../components/CrmLoading.jsx'
import { useConfirmAction } from '../components/confirmAction.js'
import PhoneInput from './PhoneInput.jsx'
import './organizations.css'

const roleLabels = { customer: 'Клиент', supplier: 'Поставщик' }
const emptyParty = { inn: '', kpp: '', ogrn: '', name: '', address: '', phone: '' }
const partyFields = ['name', 'inn', 'kpp', 'ogrn', 'address', 'phone']

function carTitle(client) {
  return [client.plate, client.vehicle, client.name].filter(Boolean).join(' · ')
}

function Roles({ kinds }) {
  return <span className="crm-organization-roles">{kinds.map((kind) => (
    <span key={kind} className={'crm-badge ' + (kind === 'customer' ? 'blue' : 'green')}>{roleLabels[kind]}</span>
  ))}</span>
}

function OrganizationEditor({ initial, fixedKind, onSave, onDone, onClose }) {
  const dialog = useRef(null)
  const [fields, setFields] = useState({ ...emptyParty, kinds: [fixedKind || 'customer'], ...initial })
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState(null)

  useEffect(() => {
    const element = dialog.current
    element.showModal()
    return () => element.close()
  }, [])

  function edit(event) {
    const { name, value } = event.target
    setFields((previous) => ({ ...previous, [name]: value }))
    if (name === 'inn') setError(null)
  }

  function editRole(kind, checked) {
    setFields((previous) => ({
      ...previous, kinds: checked ? [...previous.kinds, kind] : previous.kinds.filter((item) => item !== kind),
    }))
  }

  async function submit(event) {
    event.preventDefault()
    if (busy) return
    if (!fields.kinds.length) {
      setError('Выберите хотя бы одну роль организации.')
      return
    }
    setBusy(true)
    setError(null)
    try {
      const details = Object.fromEntries(partyFields.map((field) => [field, fields[field].trim()]))
      onDone(await onSave({ ...details, kinds: fields.kinds }, initial?.id))
    } catch (reason) {
      setError(reason.message || 'Не удалось сохранить организацию.')
    } finally {
      setBusy(false)
    }
  }

  return (
    <dialog ref={dialog} className="crm-client-dialog crm-organization-dialog" aria-labelledby="organization-editor-title"
      onCancel={(event) => { event.preventDefault(); if (!busy) onClose() }}>
      <div className="crm-panel crm-client-dialog-content crm-loading-region">
        <div className="crm-panel-heading">
          <h2 id="organization-editor-title">{initial ? 'Редактировать организацию' : 'Новая организация'}</h2>
          <button type="button" className="btn ghost" aria-label="Закрыть" onClick={onClose} disabled={busy}>
            <Icon name="close" size={18} />
          </button>
        </div>
        <form className="crm-organization-form" onSubmit={submit}>
          <fieldset disabled={busy}>
            <label className="crm-organization-wide">ИНН
              <input name="inn" inputMode="numeric" autoComplete="off" maxLength={12} value={fields.inn} onChange={edit} autoFocus />
            </label>
            <label className="crm-organization-wide">Название организации
              <input name="name" maxLength={320} value={fields.name} onChange={edit} required />
            </label>
            <label>КПП<input name="kpp" maxLength={9} value={fields.kpp} onChange={edit} autoCapitalize="characters" /></label>
            <label>ОГРН / ОГРНИП<input name="ogrn" inputMode="numeric" maxLength={15} value={fields.ogrn} onChange={edit} /></label>
            <label className="crm-organization-wide">Адрес
              <input name="address" maxLength={500} value={fields.address} onChange={edit} />
            </label>
            <label className="crm-organization-wide">Телефон
              <PhoneInput name="phone" maxLength={48} value={fields.phone} onChange={edit} />
            </label>
            {!fixedKind && <fieldset className="crm-organization-role-editor crm-organization-wide">
              <legend>Роли организации</legend>
              {Object.entries(roleLabels).map(([kind, label]) => (
                <label key={kind}><input type="checkbox" checked={fields.kinds.includes(kind)}
                  onChange={(event) => editRole(kind, event.target.checked)} />{label}</label>
              ))}
            </fieldset>}
          </fieldset>
          <CrmErrorNotice message={error} onDismiss={() => setError(null)} />
          <div className="crm-organization-form-actions">
            <button type="button" className="btn ghost" onClick={onClose} disabled={busy}>Отмена</button>
            <button type="submit" className="btn solid" disabled={busy}>Сохранить</button>
          </div>
        </form>
        {busy && <CrmLoading mode="overlay" label="Сохранение организации" />}
      </div>
    </dialog>
  )
}

function OrganizationCars({ party, clients, onLinkCar }) {
  const [selected, setSelected] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const attached = clients.filter(({ organizationId }) => organizationId === party.id)
  const available = clients.filter(({ organizationId }) => !organizationId)
  const shownSelection = available.some(({ id }) => id === selected) ? selected : ''

  async function link(clientId, organizationId) {
    if (busy || !clientId) return
    setBusy(true)
    setError('')
    try {
      await onLinkCar(clientId, organizationId)
      setSelected('')
    } catch (reason) {
      setError(reason.message || 'Не удалось обновить привязку автомобиля.')
    } finally {
      setBusy(false)
    }
  }

  return (
    <section className="crm-organization-cars crm-loading-region" aria-labelledby="organization-cars-title">
      <h3 id="organization-cars-title">Автомобили организации</h3>
      {attached.length > 0 ? (
        <ul className="crm-organization-car-list">
          {attached.map((client) => (
            <li key={client.id}>
              <span>{carTitle(client)}</span>
              <button type="button" className="btn ghost" aria-label={`Отвязать автомобиль ${client.plate || client.vehicle}`}
                onClick={() => link(client.id, null)} disabled={busy}><Icon name="close" size={16} /></button>
            </li>
          ))}
        </ul>
      ) : <p className="crm-organization-status">Автомобили пока не привязаны.</p>}
      {party.kinds.includes('customer') && onLinkCar && (
        <div className="crm-organization-car-actions">
          <label className="crm-field crm-select">
            <select aria-label="Добавить автомобиль организации" value={shownSelection} onChange={(event) => setSelected(event.target.value)}
              disabled={busy || !available.length}>
              <option value="">{available.length ? 'Выберите автомобиль' : 'Нет свободных автомобилей'}</option>
              {available.map((client) => <option key={client.id} value={client.id}>{carTitle(client)}</option>)}
            </select>
            <Icon name="chevDown" size={15} />
          </label>
          <button type="button" className="btn ghost" onClick={() => link(shownSelection, party.id)} disabled={!shownSelection || busy}>Привязать</button>
        </div>
      )}
      <CrmErrorNotice message={error} onDismiss={() => setError('')} />
      {busy && <CrmLoading mode="overlay" label="Обновление списка автомобилей организации" />}
    </section>
  )
}

function Organizations({ organizations = [], clients = [], onSave, onDelete, onLinkCar, searchTarget }) {
  const confirm = useConfirmAction()
  const [role, setRole] = useState('')
  const [query, setQuery] = useState('')
  const [selected, setSelected] = useState(() => searchTarget?.kind === 'organization' ? searchTarget.id : '')
  const [editor, setEditor] = useState(null)
  const [deleting, setDeleting] = useState(false)
  const [deleteError, setDeleteError] = useState('')
  const landedOrganization = useRef(null)
  useEffect(() => {
    landedOrganization.current?.scrollIntoView({ block: 'nearest', inline: 'nearest' })
  }, [])
  const term = query.trim().toLocaleLowerCase('ru-RU')
  const visible = organizations.filter((party) => (!role || party.kinds.includes(role)) && (
    !term || [party.name, party.inn, party.kpp, party.phone].some((field) => field?.toLocaleLowerCase('ru-RU').includes(term))
  )).sort((first, second) => first.name.localeCompare(second.name, 'ru'))
  const current = visible.find(({ id }) => id === selected) ?? visible[0]

  function done(party) {
    setSelected(party.id)
    setRole((currentRole) => currentRole && !party.kinds.includes(currentRole) ? '' : currentRole)
    setQuery('')
    setEditor(null)
  }

  async function remove() {
    if (!current || !onDelete || deleting) return
    if (!await confirm({ title: 'Удалить организацию?', message: current.name, confirmLabel: 'Удалить', danger: true })) return
    setDeleteError('')
    setDeleting(true)
    try {
      await onDelete(current.id)
      setSelected(id => id === current.id ? '' : id)
    } catch (reason) {
      setDeleteError(reason.message || 'Не удалось удалить организацию.')
    } finally {
      setDeleting(false)
    }
  }

  return (
    <div className="crm-organizations">
      <Hero title="Организации" actions={<button type="button" className="btn solid" aria-haspopup="dialog"
        onClick={() => setEditor({ fixedKind: role })} disabled={deleting}><Icon name="plus" size={17} />Добавить организацию</button>} />
      <div className="crm-organizations-layout">
        <section className="crm-panel crm-organizations-directory" aria-label="Справочник организаций">
          <div className="crm-segments crm-organization-filters" role="group" aria-label="Роли организаций">
            {[['', 'Все'], ['customer', 'Клиенты'], ['supplier', 'Поставщики']].map(([id, title]) => (
              <button key={id} type="button" aria-pressed={role === id} onClick={() => setRole(id)}>{title}</button>
            ))}
          </div>
          <label className="crm-field crm-search">
            <Icon name="search" size={17} />
            <input type="search" placeholder="Название, ИНН или телефон" aria-label="Поиск по организациям"
              value={query} onChange={(event) => setQuery(event.target.value)} />
          </label>
          <ul className="crm-organizations-list">
            {visible.map((party) => (
              <li key={party.id}>
                <button type="button" aria-pressed={current?.id === party.id}
                  ref={searchTarget?.kind === 'organization' && searchTarget.id === party.id ? landedOrganization : undefined}
                  onClick={() => setSelected(party.id)}>
                  <strong>{party.name}</strong>
                  {party.inn && <small>{`ИНН ${party.inn}`}{party.kpp && ` · КПП ${party.kpp}`}</small>}
                  <Roles kinds={party.kinds} />
                </button>
              </li>
            ))}
          </ul>
          {!visible.length && <p className="crm-empty">{organizations.length ? 'Организации по запросу не найдены.' : 'В справочнике пока нет организаций.'}</p>}
        </section>
        {current && (
          <section className="crm-panel crm-organization-details" aria-labelledby="organization-selected-title" aria-busy={deleting}>
            <header className="crm-panel-heading">
              <div>
                <h2 id="organization-selected-title">{current.name}</h2>
                <Roles kinds={current.kinds} />
              </div>
              <span className="crm-organization-form-actions">
                <button type="button" className="btn ghost" aria-haspopup="dialog" onClick={() => setEditor({ initial: current })} disabled={deleting}>
                  <Icon name="pencil" size={17} />Редактировать
                </button>
                {onDelete && <button type="button" className="btn ghost" aria-haspopup="dialog" onClick={remove} disabled={deleting}>
                  <Icon name="trash" size={17} />{deleting ? 'Удаляем…' : 'Удалить'}
                </button>}
              </span>
            </header>
            <dl className="crm-organization-requisites">
              {[['ИНН', current.inn], ['КПП', current.kpp], ['ОГРН / ОГРНИП', current.ogrn], ['Телефон', current.phone], ['Адрес', current.address]]
                .filter(([, value]) => value).map(([label, value]) => <div key={label}><dt>{label}</dt><dd>{value}</dd></div>)}
            </dl>
            {(current.kinds.includes('customer') || clients.some(({ organizationId }) => organizationId === current.id)) && (
              <OrganizationCars key={current.id} party={current} clients={clients} onLinkCar={onLinkCar} />
            )}
          </section>
        )}
      </div>
      {editor && <OrganizationEditor initial={editor.initial} fixedKind={editor.fixedKind}
        onSave={onSave} onDone={done} onClose={() => setEditor(null)} />}
      <CrmErrorNotice message={deleteError} onDismiss={() => setDeleteError('')} />
    </div>
  )
}

export default function OrganizationsPage(props) {
  return <ConfirmActionProvider><Organizations {...props} /></ConfirmActionProvider>
}
