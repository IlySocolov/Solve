import { useId, useLayoutEffect, useRef, useState } from 'react'
import Icon from '../components/Icon.jsx'
import { catalogCurrentPosition, catalogDestinations, catalogMove, catalogNeighbors } from './wash-catalog-move.js'

function deletionImpact(setup, source) {
  if (source.kind === 'class') {
    return setup.subclasses.some(({ classId }) => classId === source.id)
      ? 'Будут удалены класс, его подклассы и их тарифы.'
      : 'Будут удалены класс и его тарифы.'
  }
  if (source.kind === 'subclass') return 'Будут удалены подкласс и его тарифы.'
  if (source.kind === 'service') return 'Услуга и её тарифы исчезнут из каталога. Позиции в существующих заказах сохранятся.'
  const { parentId } = setup.folders.find(({ id }) => id === source.id) ?? {}
  const parent = setup.folders.find(({ id }) => id === parentId)
  const hasServices = setup.services.some(({ folderId }) => folderId === source.id)
  const hasChildren = setup.folders.some((folder) => folder.parentId === source.id)
  if (!hasServices && !hasChildren) return 'Будет удалена только пустая папка.'
  return [
    hasServices && (parent ? `Услуги перейдут в папку «${parent.name}».` : 'Услуги перейдут в раздел «Без папки».'),
    hasChildren && 'Подпапки станут папками верхнего уровня.',
    'Услуги и их тарифы сохранятся.',
  ].filter(Boolean).join(' ')
}

export default function WashCatalogAction({ setup, source, mode, busy, error, onSubmit, onClose }) {
  const titleId = useId()
  const dialog = useRef(null)
  const back = useRef(null)
  const deleting = mode === 'delete'
  const current = deleting ? null : catalogCurrentPosition(setup, source)
  const [position, setPosition] = useState(() => current)
  const folders = deleting ? [] : catalogDestinations(setup, source)
  const neighbors = deleting ? [] : catalogNeighbors(setup, source, position.destination)
  const change = deleting
    ? { action: source.kind + '-delete', id: source.id }
    : catalogMove(setup, source, position.destination, position.beforeId)
  const label = source.kind === 'folder' ? 'Папка назначения' : 'Папка услуги'

  useLayoutEffect(() => {
    const element = dialog.current
    element.showModal()
    back.current?.focus({ preventScroll: true })
    return () => { if (element.open) element.close() }
  }, [])

  function chooseDestination(destination) {
    setPosition({ destination, beforeId: destination === current.destination ? current.beforeId : null })
  }

  return <dialog ref={dialog} className="wash-catalog-dialog" aria-labelledby={titleId}
    onCancel={(event) => { event.preventDefault(); if (!busy) onClose() }}>
    <form className="wash-catalog-dialog-content" onSubmit={(event) => {
      event.preventDefault()
      if (!busy && change) onSubmit(change)
    }}>
      <button ref={back} type="button" className="btn ghost wash-catalog-dialog-back" onClick={onClose} disabled={busy}>
        <Icon name="chevLeft" size={17} />Назад
      </button>
      <h2 id={titleId}>{deleting ? `Удалить «${source.name}»?` : `Переместить «${source.name}»`}</h2>
      {deleting ? <p>{deletionImpact(setup, source)}</p> : <>
        <label>{label}
          <select value={position.destination ?? ''} disabled={busy}
            onChange={(event) => chooseDestination(event.target.value || null)}>
            <option value="">{source.kind === 'folder' ? 'Верхний уровень' : 'Без папки'}</option>
            {folders.map(({ id, name, parentId }) => <option key={id} value={id}>
              {[setup.folders.find((folder) => folder.id === parentId)?.name, name].filter(Boolean).join(' / ')}
            </option>)}
          </select>
        </label>
        <label>Место в списке
          <select value={position.beforeId ?? ''} disabled={busy}
            onChange={(event) => setPosition((previous) => ({ ...previous, beforeId: event.target.value || null }))}>
            {neighbors.map(({ id, name }) => <option key={id} value={id}>Перед «{name}»</option>)}
            <option value="">В конец списка</option>
          </select>
        </label>
      </>}
      {error && <p className="wash-setup-error" role="alert">{error}</p>}
      <div className="wash-setup-actions wash-catalog-dialog-actions">
        <button type="submit" className={'btn solid' + (deleting ? ' wash-catalog-delete' : '')} disabled={busy || !change}>
          {deleting ? 'Удалить' : 'Переместить'}
        </button>
      </div>
    </form>
  </dialog>
}
