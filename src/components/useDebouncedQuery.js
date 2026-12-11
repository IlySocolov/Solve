import { useEffect, useState } from 'react'

export default function useDebouncedQuery(value, delay = 150) {
  const [settled, setSettled] = useState(value)
  const pending = Boolean(value && value !== settled && delay > 0)

  useEffect(() => {
    if (!pending) return undefined
    const timer = setTimeout(() => setSettled(value), delay)
    return () => clearTimeout(timer)
  }, [value, delay, pending])

  return [pending ? settled : value, pending, (next = value) => setSettled(next)]
}
