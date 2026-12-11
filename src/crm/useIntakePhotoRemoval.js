import { useEffect, useRef, useState } from 'react'
import { useConfirmAction } from '../components/confirmAction.js'
import { api } from './data.js'

export default function useIntakePhotoRemoval({ endpoint, orderId, orderVersion, onPhotoDeleted, onBusyChange }) {
  const confirm = useConfirmAction()
  const request = useRef(null)
  const [removingId, setRemovingId] = useState(null)
  const [removeError, setRemoveError] = useState('')

  useEffect(() => () => request.current?.abort(), [])

  async function removePhoto(photoId) {
    if (!endpoint || (orderId && !orderVersion) || request.current) return
    const controller = new AbortController()
    request.current = controller
    try {
      const approved = await confirm({ title: 'Удалить фотографию?', danger: true, confirmLabel: 'Удалить' })
      if (!approved || controller.signal.aborted) return
      setRemoveError('')
      setRemovingId(photoId)
      onBusyChange?.(true)
      const result = await api(`${endpoint}/${encodeURIComponent(photoId)}`, {
        method: 'DELETE', signal: controller.signal,
        ...(orderId && { body: { expectedUpdatedAt: orderVersion } }),
      })
      if (!controller.signal.aborted) onPhotoDeleted?.(result)
    } catch (reason) {
      if (!controller.signal.aborted) setRemoveError(reason.message || 'Не удалось удалить фотографию.')
    } finally {
      request.current = null
      if (!controller.signal.aborted) setRemovingId(null)
      onBusyChange?.(false)
    }
  }

  return { removingId, removePhoto, removeError, clearRemoveError: () => setRemoveError('') }
}
