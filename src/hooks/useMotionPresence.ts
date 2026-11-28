import { useLayoutEffect, useState, type RefObject } from 'react'
import { useReducedMotion } from './useReducedMotion'

function milliseconds(value: string) {
  return parseFloat(value) * (value.trim().endsWith('ms') ? 1 : 1000) || 0
}

// Keep one element for its CSS exit, bounded by the computed duration even
// when animationend is lost. Reopening cancels both completion paths.
export function useMotionPresence(open: boolean, ref: RefObject<HTMLElement | null>) {
  const reduced = useReducedMotion()
  const [retained, setRetained] = useState(open)
  const present = open || (!reduced && retained)

  useLayoutEffect(() => {
    if (open) {
      setRetained(true)
      return
    }
    const element = ref.current
    if (reduced || !element) {
      setRetained(false)
      return
    }
    const style = getComputedStyle(element)
    const [name] = style.animationName.split(',').map((value) => value.trim())
    const duration =
      milliseconds(style.animationDuration.split(',')[0]) + milliseconds(style.animationDelay.split(',')[0])
    if (duration <= 0 || name === 'none') {
      setRetained(false)
      return
    }
    const finish = () => {
      window.clearTimeout(timer)
      element.removeEventListener('animationend', onEnd)
      setRetained(false)
    }
    const onEnd = (event: AnimationEvent) => {
      if (event.target === element && !event.pseudoElement && event.animationName === name) finish()
    }
    element.addEventListener('animationend', onEnd)
    const timer = window.setTimeout(finish, duration)
    return () => {
      window.clearTimeout(timer)
      element.removeEventListener('animationend', onEnd)
    }
  }, [open, reduced, ref])

  return present
}
