import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import ConfirmActionProvider from '../components/ConfirmActionProvider.jsx'
import CrmLoading from '../components/CrmLoading.jsx'
import Icon from '../components/Icon.jsx'
import { useConfirmAction } from '../components/confirmAction.js'
import { requestCrm } from './data.js'
import './branch-workplaces.css'

const rowLimit = 500
const nameLimit = 160
const posts = { title: 'Посты', item: 'пост', plural: 'постов', added: 'Добавить пост', empty: 'В филиале пока нет постов.' }
const boxes = { title: 'Боксы', item: 'бокс', plural: 'боксов', added: 'Добавить бокс', empty: 'В филиале пока нет боксов.' }

const draftRows = (rows) => rows.map((row) => ({ ...row, key: row.id }))
const idsEqual = (first, second) => first.length === second.length && first.every((id, index) => id === second[index])
const rowsEqual = (draft, base) => draft.length === base.length && draft.every(({ id, name, active, removed }, index) =>
  !removed && id === base[index].id && name === base[index].name && active === base[index].active)

function requireSnapshot(result) {
  if (!Array.isArray(result?.workplaces) || typeof result.revision !== 'string' || typeof result.canWrite !== 'boolean') {
    throw new Error('Сервер не вернул актуальный список рабочих мест.')
  }
  return result
}

function rebaseDraft(base, draft, latest, canRemove) {
  const before = new Map(base.map((row) => [row.id, row]))
  const remote = new Map(latest.map((row) => [row.id, row]))
  const vanished = draft.filter(({ id }) => id && !remote.has(id))
  if (!canRemove && vanished.length) {
    throw new Error('Из списка на сервере исчезли рабочие места. Ваши правки остались в форме.')
  }
  const collisions = new Map()
  const contestedRemovals = []
  const localRows = draft.flatMap((row) => {
    if (!row.id) return [row]
    const original = before.get(row.id)
    const current = remote.get(row.id)
    if (!current) return []
    const merged = { ...row }
    const values = {}
    for (const field of ['name', 'active']) {
      if (row[field] === original[field]) merged[field] = current[field]
      else if (current[field] !== original[field] && current[field] !== row[field]) values[field] = current[field]
    }
    if (Object.keys(values).length) collisions.set(row.key, values)
    if (row.removed && (current.name !== original.name || current.active !== original.active)) {
      merged.removed = false
      contestedRemovals.push(current.name)
    }
    return [merged]
  })
  const originalOrder = base.flatMap(({ id }) => remote.has(id) ? [id] : [])
  const localOrder = localRows.flatMap(({ id }) => id ? [id] : [])
  const remoteOrder = latest.flatMap(({ id }) => before.has(id) ? [id] : [])
  const localReordered = !idsEqual(originalOrder, localOrder)
  const lastSavedRow = localRows.findLastIndex(({ id }) => id)
  const localInsertedBetween = localRows.slice(0, lastSavedRow + 1).some(({ id }) => !id)
  const rowsById = new Map(localRows.filter(({ id }) => id).map((row) => [row.id, row]))
  const rows = localReordered || localInsertedBetween
    ? [...localRows, ...draftRows(latest.filter(({ id }) => !before.has(id)))]
    : [...latest.map((row) => rowsById.get(row.id) ?? { ...row, key: row.id }), ...localRows.filter(({ id }) => !id)]
  return { rows, collisions, vanished, contestedRemovals,
    orderConflict: localReordered && !idsEqual(originalOrder, remoteOrder) && !idsEqual(localOrder, remoteOrder) }
}

function validate(rows, labels) {
  const activeNames = new Set()
  for (const row of rows) {
    if (row.removed) continue
    const name = row.name.trim()
    if (!name) return { message: 'Укажите название.', key: row.key }
    const key = name.toLocaleLowerCase('ru')
    if (row.active && activeNames.has(key)) return { message: `Названия действующих ${labels.plural} должны различаться.`, key: row.key }
    if (row.active) activeNames.add(key)
  }
}

function isRevisionConflict(error) {
  return error.status === 409 && (typeof error.conflict?.revision === 'string' || /(?:WORKPLACES|SERVICE_POSTS|WASH_BOXES)_(?:CHANGED|STALE)$/.test(error.code ?? ''))
}

function MoveButton({ up, disabled, item, onClick }) {
  const label = `Переместить ${item} ${up ? 'выше' : 'ниже'}`
  return <button type="button" className="branch-workplaces-button branch-workplaces-icon" disabled={disabled}
    title={label} aria-label={label} data-up={up || undefined} onClick={onClick}><Icon name="chevDown" size={17} /></button>
}

function WorkplacesEditor({ endpoint, onSaved, compact, showHeading, onSessionLost, searchTarget, readOnly }) {
  const confirm = useConfirmAction()
  const [snapshot, setSnapshot] = useState(null)
  const [draft, setDraft] = useState([])
  const [problem, setProblem] = useState(null)
  const [merge, setMerge] = useState(null)
  const [notice, setNotice] = useState('')
  const [work, setWork] = useState('')
  const [attempt, setAttempt] = useState(0)
  const request = useRef(null)
  const sequence = useRef(0)
  const focusKey = useRef('')
  const form = useRef(null)
  const searchId = searchTarget?.id
  const labels = snapshot?.enterprise === 'wash' ? boxes : posts
  const canRemove = ['service', 'detailing'].includes(snapshot?.enterprise)
  const removedIds = draft.filter(({ removed }) => removed).map(({ id }) => id)
  const dirty = Boolean(snapshot && !rowsEqual(draft, snapshot.workplaces))
  const writable = !readOnly && snapshot?.canWrite === true
  const busy = Boolean(work)
  const blockedPost = problem?.bayId && snapshot?.workplaces.find(({ id }) => id === problem.bayId)

  useEffect(() => {
    const controller = new AbortController()
    requestCrm(endpoint, { signal: controller.signal, cache: 'no-store' }).then(requireSnapshot).then((result) => {
      if (controller.signal.aborted) return
      setSnapshot(result)
      setDraft(draftRows(result.workplaces))
      setProblem(null)
    }).catch((error) => {
      if (controller.signal.aborted) return
      setProblem({ message: error.message })
      if (error.status === 401) onSessionLost?.(error)
    })
    return () => controller.abort()
  }, [endpoint, attempt, onSessionLost])
  useEffect(() => () => request.current?.abort(), [])

  useLayoutEffect(() => {
    if (!searchId) return
    const target = form.current?.elements.namedItem(searchId)
    target?.focus({ preventScroll: true })
    target?.scrollIntoView({ block: 'nearest' })
  }, [snapshot, searchId])

  useLayoutEffect(() => {
    if (!focusKey.current || !form.current) return
    form.current.elements.namedItem(focusKey.current)?.focus()
    focusKey.current = ''
  }, [draft, problem])

  function changeDraft(next) {
    setDraft(next)
    setNotice('')
    setProblem((previous) => previous?.stale ? previous : null)
  }

  function updateRow(key, field, value) {
    changeDraft(draft.map((row) => row.key === key ? { ...row, [field]: value } : row))
  }

  function keepPost() {
    const next = draft.map((row) => row.id === blockedPost.id ? { ...row, active: blockedPost.active, removed: false } : row)
    changeDraft(next)
    setNotice(rowsEqual(next, snapshot.workplaces) ? 'Пост оставлен в списке.'
      : 'Пост оставлен в списке. Остальные изменения можно сохранить.')
  }

  function add() {
    const key = `new-${++sequence.current}`
    focusKey.current = key
    changeDraft([...draft, { key, name: '', active: true }])
  }

  function move(index, offset) {
    const next = [...draft]
    const other = index + offset
    const row = next[index]
    next[index] = next[other]
    next[other] = row
    changeDraft(next)
  }

  async function rebase() {
    if (request.current) return
    const controller = new AbortController()
    request.current = controller
    setWork('rebase')
    try {
      const current = requireSnapshot(await requestCrm(endpoint, { signal: controller.signal, cache: 'no-store' }))
      const reconciled = rebaseDraft(snapshot.workplaces, draft, current.workplaces, canRemove)
      setSnapshot(current)
      setDraft(reconciled.rows)
      setMerge(reconciled)
      setProblem(null)
      setNotice(reconciled.vanished.length || reconciled.contestedRemovals.length
        ? 'Список обновился. Проверьте правки перед сохранением.' : 'Список обновился. Ваши правки остались в форме.')
    } catch (error) {
      if (!controller.signal.aborted) {
        setProblem({ message: error.message, stale: true, bySave: true })
        if (error.status === 401) onSessionLost?.(error)
      }
    } finally {
      request.current = null
      if (!controller.signal.aborted) setWork('')
    }
  }

  async function save(event) {
    event.preventDefault()
    if (!writable || busy || !dirty || problem?.stale || request.current) return
    const issue = validate(draft, labels)
    if (issue) {
      focusKey.current = issue.key
      setProblem(issue)
      return
    }
    if (!await confirm({ title: `Сохранить настройки ${labels.plural}?`, confirmLabel: 'Сохранить',
      ...(removedIds.length > 0 && { message: `К удалению отмечено постов — ${removedIds.length}.`,
        confirmLabel: 'Сохранить и удалить', danger: true }),
    })) return
    const controller = new AbortController()
    request.current = controller
    setWork('save')
    setProblem(null)
    setNotice('')
    let saved
    try {
      saved = requireSnapshot(await requestCrm(endpoint, {
        method: 'PUT', signal: controller.signal,
        body: { revision: snapshot.revision,
          workplaces: draft.filter(({ removed }) => !removed).map(({ id, name, active }) => ({ ...(id && { id }), name: name.trim(), active })),
          ...(removedIds.length > 0 && { removedIds }),
        },
      }))
      setSnapshot(saved)
      setDraft(draftRows(saved.workplaces))
      setMerge(null)
      setNotice('Изменения сохранены.')
    } catch (error) {
      if (!controller.signal.aborted) {
        setProblem({ message: error.message, stale: isRevisionConflict(error), bySave: true,
          ...(error.code === 'SERVICE_POST_HAS_BOOKINGS' && { bayId: error.conflict?.bayId }),
        })
        if (error.status === 401) onSessionLost?.(error)
      }
    } finally {
      request.current = null
      if (!controller.signal.aborted) setWork('')
    }
    if (saved && !controller.signal.aborted) onSaved?.(saved)
  }

  if (!snapshot) return problem
    ? <div className="branch-workplaces-error" role="alert">
      <p>{problem.message}</p>
      <button type="button" className="branch-workplaces-button" onClick={() => { setProblem(null); setAttempt((value) => value + 1) }}>Повторить</button>
    </div>
    : <CrmLoading label="Загрузка рабочих мест" showLabel />

  const failureAtFooter = canRemove && problem?.bySave
  const failure = problem && <div className="branch-workplaces-error" role="alert">
    <p>{failureAtFooter && !problem.stale ? `Не удалось сохранить изменения. ${problem.message}` : problem.message}</p>
    {problem.stale && <button type="button" className="branch-workplaces-button" disabled={busy} onClick={rebase}>
      {work === 'rebase' ? 'Проверяем…' : 'Сверить с актуальным списком'}
    </button>}
    {blockedPost && writable && <button type="button" className="branch-workplaces-button" disabled={busy} onClick={keepPost}>
      Оставить пост
    </button>}
  </div>

  return <form ref={form} onSubmit={save} className="branch-workplaces" data-compact={compact || undefined}
    aria-label={labels.title} aria-busy={busy || undefined} data-branch-workplaces data-wash-update-blocked={dirty}>
    {showHeading && <h2>{labels.title}</h2>}
    {!writable && <p className="branch-workplaces-note">Доступен просмотр рабочих мест.</p>}
    {!failureAtFooter && failure}
    {notice && <p className="branch-workplaces-note" role="status">{notice}</p>}
    {merge?.orderConflict && <p className="branch-workplaces-note">Порядок менялся и на другом устройстве. Проверьте порядок перед сохранением.</p>}
    {merge?.vanished.length > 0 && <p className="branch-workplaces-note" role="status">
      Удалено на другом устройстве — {merge.vanished.map(({ name }) => `«${name.trim()}»`).join(', ')}.
    </p>}
    {merge?.contestedRemovals.length > 0 && <p className="branch-workplaces-note" role="status">
      Посты изменились на другом устройстве. Проверьте их перед удалением — {merge.contestedRemovals.map((name) => `«${name}»`).join(', ')}.
    </p>}
    {draft.length ? <ol className="branch-workplaces-list">
      {draft.map(({ key, id, name, active, removed }, index) => {
        const collision = merge?.collisions.get(key)
        const item = name.trim() ? `${labels.item} «${name.trim()}»` : `${labels.item} № ${index + 1}`
        const removeLabel = removed ? `Отменить удаление поста ${name.trim() ? `«${name.trim()}»` : `№ ${index + 1}`}` : `Удалить ${item}`
        return <li key={key} className="branch-workplaces-row" data-inactive={!active || undefined}
          data-conflict={Boolean(collision) || undefined} data-removing={removed || undefined}>
          <label className="branch-workplaces-field">
            <span className="branch-workplaces-visually-hidden">Название, {labels.item} № {index + 1}</span>
            <input name={key} type="text" value={name} maxLength={nameLimit} placeholder="Название"
              readOnly={!writable || removed} disabled={busy} aria-invalid={problem?.key === key || undefined}
              onChange={(event) => updateRow(key, 'name', event.target.value)} />
          </label>
          <div className="branch-workplaces-actions">
            {writable && !removed && <>
              <MoveButton up item={item} disabled={busy || index === 0} onClick={() => move(index, -1)} />
              <MoveButton item={item} disabled={busy || index === draft.length - 1} onClick={() => move(index, 1)} />
              <button type="button" className="branch-workplaces-button branch-workplaces-toggle" disabled={busy}
                aria-label={`${active ? 'Отключить' : 'Включить'} ${item}`} onClick={() => updateRow(key, 'active', !active)}>
                {active ? 'Отключить' : 'Включить'}
              </button>
              {!id && <button type="button" className="branch-workplaces-button branch-workplaces-icon"
                aria-label={`Убрать новый ${item}`} title="Убрать из черновика" disabled={busy}
                onClick={() => changeDraft(draft.filter((row) => row.key !== key))}><Icon name="close" size={17} /></button>}
            </>}
            {removed && <span className="branch-workplaces-note">Будет удалён</span>}
            {!writable && !removed && <span className="branch-workplaces-note">{active ? 'Включён' : 'Отключён'}</span>}
            {writable && canRemove && id && <button type="button" className="branch-workplaces-button branch-workplaces-icon branch-workplaces-remove"
              aria-label={removeLabel} title={removeLabel} disabled={busy} onClick={() => updateRow(key, 'removed', !removed)}>
              <Icon name={removed ? 'close' : 'trash'} size={17} />
            </button>}
          </div>
          {collision && <p className="branch-workplaces-note branch-workplaces-collision">
            На сервере {[Object.hasOwn(collision, 'name') && `«${collision.name}»`, Object.hasOwn(collision, 'active') &&
              (collision.active ? 'включён' : 'отключён')].filter(Boolean).join(', ')}.
          </p>}
        </li>
      })}
    </ol> : <p className="branch-workplaces-note">{labels.empty}</p>}
    {failureAtFooter && failure}
    {writable && <div className="branch-workplaces-footer">
      <button type="button" className="branch-workplaces-button" onClick={add} disabled={busy || draft.length >= rowLimit}>
        <Icon name="plus" size={17} />{labels.added}
      </button>
      {canRemove && dirty && <span className="branch-workplaces-note" role="status">Есть несохранённые изменения</span>}
      <button type="submit" className="branch-workplaces-button branch-workplaces-save" disabled={busy || !dirty || problem?.stale}>
        {work === 'save' ? 'Сохраняем…' : 'Сохранить'}
      </button>
    </div>}
  </form>
}

export default function BranchWorkplaces({ endpoint, onSaved, compact = false, showHeading = true, onSessionLost, searchTarget, readOnly = false }) {
  return <ConfirmActionProvider key={endpoint}>
    <WorkplacesEditor endpoint={endpoint} onSaved={onSaved} compact={compact} showHeading={showHeading} readOnly={readOnly}
      onSessionLost={onSessionLost} searchTarget={searchTarget} />
  </ConfirmActionProvider>
}
