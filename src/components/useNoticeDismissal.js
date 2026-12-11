import { useEffect, useEffectEvent, useState } from 'react'
import './notice-motion.css'

const exitDuration = 200

export default function useNoticeDismissal(onDismiss) {
  const [leaving, setLeaving] = useState(false)
  const finish = useEffectEvent(onDismiss)

  useEffect(() => {
    if (!leaving) return
    const timer = window.setTimeout(() => finish(), exitDuration)
    return () => window.clearTimeout(timer)
  }, [leaving])

  function dismiss(animate) {
    if (leaving) return
    if (animate && !window.matchMedia('(prefers-reduced-motion: reduce)').matches) setLeaving(true)
    else onDismiss()
  }

  return { leaving, dismiss, reset: () => setLeaving(false) }
}
