import { useCallback, useState } from 'react'
import CrmLoading from '../components/CrmLoading.jsx'
import './order-photos.css'

export default function OrderPhotoPreview({ url, hasPreview, name, alt = name }) {
  const [pending, setPending] = useState(true)
  const [showOriginal, setShowOriginal] = useState(false)
  const showPreview = hasPreview && !showOriginal
  const image = useCallback((element) => {
    if (element?.complete && element.naturalWidth) setPending(false)
  }, [])

  return (
    <a className="crm-order-photo-preview" href={url} target="_blank" rel="noreferrer" aria-label={`Открыть фото ${name}`}>
      <img ref={image} src={showPreview ? `${url}?preview=1` : url} alt={alt} width={320} height={240} loading="lazy" decoding="async"
        onLoad={() => setPending(false)} onError={() => {
          if (showPreview) setShowOriginal(true)
          else setPending(false)
        }} />
      {pending && <span className="crm-order-photo-preview-loader" aria-hidden="true"><CrmLoading mode="inline" /></span>}
    </a>
  )
}
