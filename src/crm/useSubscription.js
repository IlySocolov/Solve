import { useEffect, useState } from 'react'
import { api } from './data.js'

export default function useSubscription(enabled = true) {
  const [data, setData] = useState(null)
  const [error, setError] = useState('')
  const [revision, setRevision] = useState(0)

  useEffect(() => {
    if (!enabled) return
    const controller = new AbortController()
    api('/subscription', { signal: controller.signal })
      .then((result) => {
        if (controller.signal.aborted) return
        setError('')
        setData(result)
      })
      .catch((reason) => { if (reason.name !== 'AbortError') setError(reason.message) })
    return () => controller.abort()
  }, [enabled, revision])

  function retry() {
    setError('')
    setRevision((previous) => previous + 1)
  }

  return { data, setData, error, retry }
}
