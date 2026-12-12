import { useEffect, useId, useRef, useState } from 'react'
import Icon from '../components/Icon.jsx'
import WashCatalogAction from './WashCatalogAction.jsx'
import WashDurationFields from './WashDurationFields.jsx'
import useWashCatalogDrag from './useWashCatalogDrag.js'
import { formatWashDuration } from '../../shared/wash-booking.mjs'
import { washClassCategoryId } from '../../shared/wash-catalog.mjs'
import './wash-catalog-settings.css'

const searchKey = (value) => value.toLocaleLowerCase('ru').replace(/ё/gu, 'е').trim()
const formValue = (form, key) => String(form.get(key) ?? '').trim()
const folderPath = (folders, id) => {
  const folder = folders.find((entry) => entry.id === id)
  const parent = folder?.parentId && folders.find((entry) => entry.id === folder.parentId)
  return [parent?.name, folder?.name].filter(Boolean).join(' / ')
}

function BackButton({ children, onClick }) {
  return <button type="button" className="btn ghost" onClick={onClick}><Icon name="chevLeft" size={17} />{children}</button>
}

function AddButton({ children, onClick, disabled, primary = false }) {
  return (
    <button type="button" className={primary ? 'btn solid' : 'btn ghost'} onClick={onClick} disabled={disabled}>
      <Icon name="plus" size={17} />{children}
    </button>
  )
}

function Editor({ title, label, onCancel, onSubmit, busy, children }) {
  const heading = useId()
  return (
    <form className="wash-setup-editor" aria-labelledby={heading} onSubmit={(event) => {
      event.preventDefault()
      onSubmit?.(new FormData(event.currentTarget))
    }}>
      <h3 id={heading}>{title}</h3>
      <fieldset disabled={busy || !onSubmit}>{children}</fieldset>
      {onSubmit && <div className="wash-setup-actions">
        <button type="button" className="btn ghost" onClick={onCancel} disabled={busy}>Отмена</button>
        <button type="submit" className="btn solid" disabled={busy}>{label}</button>
      </div>}
    </form>
  )
}

function ListButton({ name, icon, onClick, active, expanded }) {
  return (
    <button type="button" className="wash-setup-list-button" onClick={onClick} aria-pressed={active} aria-expanded={expanded}>
      <Icon name={icon} size={17} /><span>{name}</span><Icon name="chevRight" size={16} />
    </button>
  )
}

function FolderEditor({ folders, parentId, nested, onCancel, save, busy }) {
  const label = nested ? 'Добавить подпапку' : 'Добавить папку'
  return (
    <Editor title={label} label={label} busy={busy} onCancel={onCancel} onSubmit={(form) => save({
      action: 'folder-add', name: formValue(form, 'name'), parentId: formValue(form, 'parentId') || null,
    }, onCancel)}>
      {nested && <label>Папка<select name="parentId" defaultValue={parentId} required>
        {folders.filter((folder) => !folder.parentId).map((folder) => <option key={folder.id} value={folder.id}>{folder.name}</option>)}
      </select></label>}
      <label>{nested ? 'Название подпапки' : 'Название папки'}<input name="name" maxLength={50} required /></label>
    </Editor>
  )
}

function ServiceEditor({ folders, service, source, selected, onCancel, save, busy }) {
  const edited = service || source
  const currentFolder = folders.find((folder) => folder.id === (edited ? edited.folderId : selected))
  const unfiled = Boolean(edited && !currentFolder)
  const [parent, setParent] = useState(currentFolder?.parentId || currentFolder?.id || '')
  const foldersAtRoot = folders.filter((folder) => !folder.parentId)
  const title = service ? 'Редактирование услуги' : source ? 'Копия услуги' : 'Новая услуга'
  return (
    <Editor title={title} label={service ? 'Сохранить услугу' : source ? 'Создать копию' : 'Добавить услугу'}
      busy={busy} onCancel={onCancel} onSubmit={(form) => save({
        action: 'service-save', id: service?.id, sourceId: source?.id, name: formValue(form, 'name'),
        folderId: formValue(form, 'subfolder') || formValue(form, 'folder'),
        duration: Number(formValue(form, 'durationHours')) * 60 + Number(formValue(form, 'durationMinutes')),
      }, onCancel)}>
      <label>Название<input name="name" maxLength={80} required defaultValue={service?.name || (source ? source.name.slice(0, 72) + ' (копия)' : '')} /></label>
      <label>Папка<select name="folder" value={parent} onChange={(event) => setParent(event.target.value)} required={!unfiled}>
        <option value="" disabled={!unfiled}>{unfiled ? 'Без папки' : 'Выберите папку'}</option>
        {foldersAtRoot.map((folder) => <option key={folder.id} value={folder.id}>{folder.name}</option>)}
      </select></label>
      <label>Подпапка<select key={parent} name="subfolder" defaultValue={currentFolder?.parentId === parent ? currentFolder.id : ''} disabled={!parent}>
        <option value="">Без подпапки</option>
        {folders.filter((folder) => folder.parentId === parent).map((folder) => <option key={folder.id} value={folder.id}>{folder.name}</option>)}
      </select></label>
      <WashDurationFields minutes={service?.duration ?? source?.duration ?? 15} max={Math.max(1440, service?.duration || 0)} />
    </Editor>
  )
}

function ServiceCatalog({ setup, save, busy, searchTarget }) {
  const { folders, services } = setup
  const initialService = searchTarget?.kind === 'wash-service' ? services.find(({ id }) => id === searchTarget.id) : null
  const initialFolder = folders.find(({ id }) => id === (initialService?.folderId || (searchTarget?.kind === 'wash-folder' && searchTarget.id)))
  const [selected, setSelected] = useState(() => initialFolder?.id || '')
  const [expanded, setExpanded] = useState(() => initialFolder ? [initialFolder.parentId || initialFolder.id] : [])
  const [query, setQuery] = useState(() => initialService?.name || '')
  const [exactService, setExactService] = useState(() => initialService?.id || '')
  const [editor, setEditor] = useState(null)
  const [action, setAction] = useState(null)
  const [actionError, setActionError] = useState('')
  const result = useRef(null)
  const rootFolders = folders.filter((folder) => !folder.parentId)
  const current = folders.find((folder) => folder.id === selected)
  const term = searchKey(query)
  const records = services.filter((service) => {
    if (exactService) return service.id === exactService
    if (term) return searchKey(service.name + ' ' + folderPath(folders, service.folderId)).includes(term)
    if (!current) return true
    return service.folderId === current.id || folders.some((folder) => folder.id === service.folderId && folder.parentId === current.id)
  })
  useEffect(() => {
    result.current?.focus({ preventScroll: true })
    result.current?.scrollIntoView({ block: 'nearest' })
  }, [])

  function chooseFolder(id, isGroup = false) {
    setSelected(id)
    setQuery('')
    setExactService('')
    setEditor(null)
    if (isGroup) setExpanded((list) => list.includes(id) ? list.filter((value) => value !== id) : [...list, id])
  }

  const closeEditor = () => setEditor(null)
  const drag = useWashCatalogDrag(setup, busy || !save, (change) => save?.(change), (source) => showAction('move', source))

  function showAction(mode, source) {
    setActionError('')
    setAction({ mode, source })
  }

  function submitAction(change) {
    setActionError('')
    save(change, () => {
      if (change.action === 'folder-delete') {
        if (selected === change.id) setSelected(folders.find(({ id }) => id === change.id)?.parentId || '')
        setExpanded((list) => list.filter((id) => id !== change.id))
      }
      if (change.action === 'service-delete' && exactService === change.id) {
        setExactService('')
        setQuery('')
      }
      setAction(null)
    }, setActionError)
  }

  function folderRow(folder, open, hasChildren) {
    const source = { kind: 'folder', id: folder.id, name: folder.name }
    return <div key={folder.id} className="wash-catalog-folder-row" {...drag.row('folder', folder.id)}>
      {save && <button type="button" className="btn ghost wash-catalog-grip" disabled={busy} {...drag.grip(source)}>
        <Icon name="grip" size={17} />
      </button>}
      <ListButton name={folder.name} icon="folder" active={folder.id === selected && !term}
        expanded={hasChildren ? open : undefined} onClick={() => chooseFolder(folder.id, !folder.parentId)} />
      {save && <button type="button" className="btn ghost wash-catalog-icon-action" disabled={busy} aria-haspopup="dialog"
        aria-label={`Удалить папку «${folder.name}»`} onClick={() => showAction('delete', source)}>
        <Icon name="trash" size={17} />
      </button>}
    </div>
  }

  return (
    <div className="wash-setup-catalog">
      <nav className="wash-setup-folders crm-panel" aria-label="Папки услуг">
        <h2>Папки</h2>
        <div className="wash-catalog-root" {...drag.row('root')}>
          <ListButton name="Все услуги" icon="layers" active={!current && !term} onClick={() => chooseFolder('')} />
        </div>
        {rootFolders.map((folder) => {
          const children = folders.filter((child) => child.parentId === folder.id)
          const open = expanded.includes(folder.id)
          return (
            <div key={folder.id}>
              {folderRow(folder, open, children.length > 0)}
              {open && children.length > 0 && <div className="wash-setup-subfolders">
                {children.map((child) => folderRow(child, false, false))}
              </div>}
            </div>
          )
        })}
        {save && <div className="wash-setup-actions">
          <AddButton onClick={() => setEditor({ kind: 'folder' })}>Папка</AddButton>
          <AddButton disabled={!rootFolders.length} onClick={() => setEditor({ kind: 'subfolder' })}>Подпапка</AddButton>
        </div>}
      </nav>
      <section className="wash-setup-pane crm-panel" aria-label="Услуги каталога">
        <div className="wash-setup-heading">
          <h2>{term ? 'Результаты поиска' : current?.name || 'Все услуги'}</h2>
          {save && !editor && <AddButton primary disabled={!rootFolders.length} onClick={() => setEditor({ kind: 'service' })}>Услуга</AddButton>}
        </div>
        {editor && (editor.kind === 'folder' || editor.kind === 'subfolder'
          ? <FolderEditor key={editor.kind} folders={folders} nested={editor.kind === 'subfolder'}
              parentId={current?.parentId || current?.id || rootFolders[0]?.id} onCancel={closeEditor} save={save} busy={busy} />
          : <ServiceEditor key={editor.service?.id || editor.source?.id || 'new'} folders={folders} service={editor.service} source={editor.source}
              selected={selected} onCancel={closeEditor} save={save} busy={busy} />)}
        {!editor && <>
          <label className="wash-setup-search">
            <Icon name="search" size={18} />
            <input type="search" aria-label="Поиск услуг и папок" placeholder="Поиск услуг и папок" value={query}
              onChange={(event) => { setExactService(''); setQuery(event.target.value) }} />
          </label>
          {records.length ? <ul className="wash-setup-records">{records.map((service) => {
            const source = { kind: 'service', id: service.id, name: service.name }
            return (
            <li key={service.id} className="wash-setup-service" ref={service.id === exactService ? result : undefined}
              tabIndex={service.id === exactService ? -1 : undefined} {...drag.row('service', service.id)}>
              {save && <button type="button" className="btn ghost wash-catalog-grip" disabled={busy} {...drag.grip(source)}>
                <Icon name="grip" size={17} />
              </button>}
              <span><strong>{service.name}</strong><small>{[folderPath(folders, service.folderId) || 'Без папки', formatWashDuration(service.duration)].join(' · ')}</small></span>
              {save && <div className="wash-setup-actions">
                <button type="button" className="btn ghost" aria-pressed={service.repeatable} disabled={busy}
                  aria-label={`Повторять услугу «${service.name}»`} onClick={() => save({ action: 'service-repeat', id: service.id, repeatable: !service.repeatable })}>
                  {service.repeatable ? 'Повторяется' : 'Один раз'}
                </button>
                <button type="button" className="btn ghost" aria-label={`Изменить услугу «${service.name}»`}
                  onClick={() => setEditor({ kind: 'service', service })}><Icon name="pencil" size={17} /></button>
                <button type="button" className="btn ghost" aria-label={`Дублировать услугу «${service.name}»`}
                  onClick={() => setEditor({ kind: 'service', source: service })}><Icon name="copy" size={17} /></button>
                <button type="button" className="btn ghost wash-catalog-icon-action" disabled={busy} aria-haspopup="dialog"
                  aria-label={`Удалить услугу «${service.name}»`} onClick={() => showAction('delete', source)}>
                  <Icon name="trash" size={17} />
                </button>
              </div>}
            </li>
          )})}</ul> : <p className="crm-empty">{term ? 'Услуги не найдены.' : 'Услуг пока нет.'}</p>}
        </>}
      </section>
      {action && <WashCatalogAction setup={setup} source={action.source} mode={action.mode} busy={busy} error={actionError}
        onSubmit={submitAction} onClose={() => setAction(null)} />}
    </div>
  )
}

function RatesEditor({ setup, category, group, save, busy, back }) {
  const current = new Map(setup.rates.filter(({ subclassId }) => subclassId === category.id).map(({ serviceId, amount }) => [serviceId, amount]))
  function submit(form) {
    const rates = setup.services.flatMap(({ id }) => {
      const value = formValue(form, 'rate-' + id)
      const amount = value === '' ? null : Number(value)
      return amount === (current.get(id) ?? null) ? [] : [{ serviceId: id, amount }]
    })
    save({ action: 'rates-save', subclassId: category.id, ...(!category.classOnly && { name: formValue(form, 'name') }), rates })
  }
  return (
    <Editor title={category.classOnly ? 'Тарифы класса «' + group.name + '»' : group.name + ' · ' + category.name}
      label="Сохранить тарифы" busy={busy} onCancel={back} onSubmit={save ? submit : undefined}>
      {category.classOnly ? <p className="wash-setup-hint">Эти цены применяются к автомобилю без подкласса.</p>
        : <label>Название подкласса<input name="name" maxLength={60} required defaultValue={category.name} /></label>}
      {setup.services.length > 0 && <p className="wash-setup-hint">Услуга без тарифа недоступна для выбранной категории.</p>}
      {setup.services.map((service) => <div className="wash-setup-rate" key={service.id}>
        <span><strong>{service.name}</strong><small>{folderPath(setup.folders, service.folderId)}</small></span>
        <label>Тариф, ₽<input type="number" min={0} max={100000000} step={0.01} placeholder="—" name={'rate-' + service.id}
          aria-label={`Тариф услуги «${service.name}», ₽`} defaultValue={current.get(service.id) ?? ''} /></label>
      </div>)}
    </Editor>
  )
}

function VehicleClasses({ setup, save, busy, searchTarget }) {
  const [classId, setClassId] = useState(() => searchTarget?.kind === 'wash-class' ? searchTarget.id : searchTarget?.classId || '')
  const [subclassId, setSubclassId] = useState(() => searchTarget?.kind === 'wash-subclass' ? searchTarget.id : '')
  const [editor, setEditor] = useState(null)
  const [deleting, setDeleting] = useState(null)
  const [deleteError, setDeleteError] = useState('')
  const group = setup.classes.find(({ id }) => id === classId)
  const subclasses = setup.subclasses.filter((entry) => entry.classId === classId)
  const classRateId = group && washClassCategoryId(group.id)
  const canSetClassRate = Boolean(group && subclasses.length === 0)
  const category = canSetClassRate && subclassId === classRateId ? { id: classRateId, name: group.name, classOnly: true }
    : subclasses.find(({ id }) => id === subclassId)
  const renamingClass = editor?.kind === 'rename'
  const namingSubclass = editor?.kind === 'subclass'
  const editorTitle = renamingClass ? 'Переименовать класс' : namingSubclass ? 'Добавить подкласс' : 'Добавить класс'
  const records = group ? subclasses : setup.classes
  const kind = group ? 'subclass' : 'class'
  const kindLabel = group ? 'подкласс' : 'класс'
  const goBack = () => {
    if (editor) setEditor(null)
    else if (category) setSubclassId('')
    else setClassId('')
  }

  function saveName(form) {
    const change = renamingClass ? { action: 'class-edit', id: editor.id }
      : namingSubclass ? { action: 'subclass-add', classId } : { action: 'class-add' }
    save({ ...change, name: formValue(form, 'name') }, () => setEditor(null))
  }

  return (
    <section className="wash-setup-pane crm-panel" aria-label="Классы и тарифы">
      {(group || editor) && <div className="wash-setup-heading">
        <BackButton onClick={goBack}>{category || (group && editor) ? 'К подклассам' : 'К классам'}</BackButton>
      </div>}
      {category && <RatesEditor key={category.id} setup={setup} group={group} category={category} save={save} busy={busy} back={goBack} />}
      {!category && editor && <Editor title={editorTitle} label={renamingClass ? 'Сохранить' : editorTitle}
        busy={busy} onCancel={goBack} onSubmit={saveName}>
        <label>{namingSubclass ? 'Название подкласса' : 'Название класса'}
          <input name="name" defaultValue={editor.name} maxLength={namingSubclass ? 60 : 50} required />
        </label>
      </Editor>}
      {!category && !editor && <>
        <div className="wash-setup-heading">
          <h2>{group ? group.name : 'Классы автомобилей'}</h2>
          {save && <AddButton primary onClick={() => setEditor({ kind: group ? 'subclass' : 'class' })}>{group ? 'Добавить подкласс' : 'Добавить класс'}</AddButton>}
        </div>
        <ul className="wash-setup-records" aria-label={group ? 'Подклассы' : 'Классы автомобилей'}>
          {canSetClassRate && <li><ListButton name="Тарифы класса без подкласса" icon="layers" onClick={() => setSubclassId(classRateId)} /></li>}
          {records.map(({ id, name }) => <li key={id} className="wash-catalog-class-row">
            <ListButton name={name} icon="layers" onClick={() => group ? setSubclassId(id) : setClassId(id)} />
            {save && <div className="wash-setup-actions">
              {!group && <button type="button" className="btn ghost wash-catalog-icon-action" disabled={busy}
                aria-label={`Переименовать класс «${name}»`} title="Переименовать класс"
                onClick={() => setEditor({ kind: 'rename', id, name })}>
                <Icon name="pencil" size={17} />
              </button>}
              <button type="button" className="btn ghost wash-catalog-icon-action" disabled={busy} aria-haspopup="dialog"
                aria-label={`Удалить ${kindLabel} «${name}»`} onClick={() => {
                  setDeleteError('')
                  setDeleting({ kind, id, name })
                }}>
                <Icon name="trash" size={17} />
              </button>
            </div>}
          </li>)}
        </ul>
        {!records.length && <p className="crm-empty">{group ? 'В этом классе пока нет подклассов.' : 'Классов автомобилей пока нет.'}</p>}
      </>}
      {deleting && <WashCatalogAction setup={setup} source={deleting} mode="delete" busy={busy} error={deleteError}
        onSubmit={(change) => {
          setDeleteError('')
          save(change, () => setDeleting(null), setDeleteError)
        }} onClose={() => setDeleting(null)} />}
    </section>
  )
}

export default function WashCatalogSettings({ section, state, onSave, searchTarget }) {
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const saving = useRef(false)
  const setup = state.washSetup
  async function save(change, onSuccess, onFailure) {
    if (saving.current) return
    saving.current = true
    setBusy(true)
    setError('')
    try {
      const result = await onSave({ ...change, version: setup.version })
      onSuccess?.(result)
    } catch (failure) {
      const message = failure instanceof Error ? failure.message : 'Не удалось сохранить изменения.'
      if (onFailure) onFailure(message)
      else setError(message)
    } finally {
      saving.current = false
      setBusy(false)
    }
  }

  if (!setup) return <p className="crm-empty">Настройки каталога недоступны.</p>
  return (
    <div className="wash-setup" data-read-only={!onSave || undefined}>
      {error && <p className="wash-setup-error" role="alert">{error}</p>}
      {section === 'services' ? <ServiceCatalog setup={setup} save={onSave ? save : undefined} busy={busy} searchTarget={searchTarget} />
        : <VehicleClasses setup={setup} save={onSave ? save : undefined} busy={busy} searchTarget={searchTarget} />}
    </div>
  )
}
