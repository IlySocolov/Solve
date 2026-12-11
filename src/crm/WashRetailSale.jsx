import { useRef, useState } from 'react'
import WashStockPicker from './WashStockPicker.jsx'

export default function WashRetailSale({ inventory, onCreate, onClose }) {
  const request = useRef(null)
  const saving = useRef(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  async function create(selection) {
    if (saving.current) return
    const items = selection.map(({ stockProductId, stockWarehouseId, quantity }) => ({
      stockProductId, stockWarehouseId, quantity,
    }))
    const signature = JSON.stringify(items)
    if (request.current?.signature !== signature) request.current = { signature, id: crypto.randomUUID() }
    saving.current = true
    setBusy(true)
    setError('')
    try {
      await onCreate(items, request.current.id)
      onClose()
    } catch (reason) {
      setError(reason.message || 'Не удалось оформить продажу.')
    } finally {
      saving.current = false
      setBusy(false)
    }
  }

  return <WashStockPicker inventory={inventory} onClose={onClose} onConfirm={create} compact
    canManageCosts={false} sale={{ busy, error }} />
}
