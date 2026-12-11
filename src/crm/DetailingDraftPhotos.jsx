import { useEffect, useRef } from 'react'
import Icon from '../components/Icon.jsx'

function DraftPreview({ photo }) {
  const image = useRef(null)
  useEffect(() => {
    const url = URL.createObjectURL(new Blob([photo.bytes], { type: photo.fileType }))
    image.current.src = url
    return () => URL.revokeObjectURL(url)
  }, [photo.bytes, photo.fileType])
  return <div className="crm-order-photo-preview">
    <img ref={image} alt={photo.name} width={320} height={240} loading="lazy" decoding="async" />
  </div>
}

export default function DetailingDraftPhotos({ draft, defectId = null, offline, readOnly, disabled, onError }) {
  if (!draft) return null
  const photos = draft.photos.filter((photo) => photo.defectId === defectId && (offline || !photo.photoId))
  return <>
    {!defectId && draft.error && <p className="crm-order-error" role="alert">{draft.error}</p>}
    {photos.length > 0 && <ul className="crm-order-photo-gallery" aria-label="Фотографии на устройстве">
      {photos.map((photo) => <li key={photo.id}>
        <DraftPreview photo={photo} />
        <div className="detail-intake-photo-caption">
          <strong>{photo.name}</strong>
          <span>{photo.photoId ? 'Сохранено в приёмке' : 'В черновике на устройстве'}</span>
          {!readOnly && !photo.photoId && <div>
            <button type="button" className="btn ghost" disabled={disabled || draft.busy || offline}
              onClick={() => draft.send(photo.id)?.catch((reason) => onError?.(reason.message))}>Отправить</button>
            <button type="button" className="icon-btn sm" aria-label={`Убрать из черновика: ${photo.name}`}
              disabled={disabled || draft.busy} onClick={() => draft.discard(photo.id).catch((reason) => onError?.(reason.message))}>
              <Icon name="trash" size={16} />
            </button>
          </div>}
        </div>
        {photo.error && <p className="crm-order-note" role="status">{photo.error}</p>}
      </li>)}
    </ul>}
  </>
}
