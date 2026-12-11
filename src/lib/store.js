import { createContext, useContext, useEffect, useRef, useState } from 'react'

export const AppContext = createContext(null)
export const useApp = () => useContext(AppContext)

/** True once the element has scrolled into view (and stays true). Used to hold
    entrance animations of lower rows until the reader actually reaches them. */
export function useInView(options = { rootMargin: '0px 0px -12% 0px' }) {
  const ref = useRef(null)
  const [seen, setSeen] = useState(() => typeof window !== 'undefined' && !('IntersectionObserver' in window))
  const opts = useRef(options)
  useEffect(() => {
    const el = ref.current
    if (!el || seen) return undefined
    const io = new IntersectionObserver((entries) => {
      if (entries.some((e) => e.isIntersecting)) {
        setSeen(true)
        io.disconnect()
      }
    }, opts.current)
    io.observe(el)
    return () => io.disconnect()
  }, [seen])
  return [ref, seen]
}

export const prefersReducedMotion = () =>
  typeof window !== 'undefined' && window.matchMedia?.('(prefers-reduced-motion: reduce)').matches

const isMac = typeof navigator !== 'undefined' && /Mac|iPhone|iPad/.test(navigator.platform || navigator.userAgent)
export const shortcutLabel = isMac ? '⌘K' : 'Ctrl K'
