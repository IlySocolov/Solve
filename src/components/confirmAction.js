import { createContext, useContext } from 'react'

export const ConfirmActionContext = createContext(null)

export function useConfirmAction() {
  const confirm = useContext(ConfirmActionContext)
  if (!confirm) throw new Error('Action confirmations require ConfirmActionProvider.')
  return confirm
}
