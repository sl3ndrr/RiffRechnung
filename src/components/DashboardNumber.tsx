import { useLayoutEffect, useRef, type CSSProperties } from 'react'
import { useReducedMotion } from '../hooks/useReducedMotion'
import { animateScreen } from '../lib/screenMotion'

export function DashboardNumber({ value, display }: { value: number; display: string }) {
  const ref = useRef<HTMLElement>(null)
  const previous = useRef(value)
  const reduced = useReducedMotion()
  useLayoutEffect(() => {
    const changed = previous.current !== value
    previous.current = value
    if (!changed || reduced || !ref.current) return
    const animation = animateScreen(ref.current, [{ opacity: 0.78 }, { opacity: 1 }], '--motion-normal')
    return () => animation?.cancel()
  }, [value, reduced])
  return (
    <strong ref={ref} className="dashboard-stat__value numeric" style={{ '--chars': display.length } as CSSProperties}>
      {display}
    </strong>
  )
}
