import { CheckCircle2, Info, TriangleAlert, X } from 'lucide-react'
import { useCallback, useLayoutEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import type { ToastMessage } from '../types'
import { useToastTimer } from '../hooks/useToastTimer'
import { useMotionPresence } from '../hooks/useMotionPresence'
import { useReducedMotion } from '../hooks/useReducedMotion'
import { animateScreen } from '../lib/screenMotion'

interface ToastRegionProps {
  messages: ToastMessage[]
  onDismiss: (id: string) => void
}

function fillSlots(current: ToastMessage[], messages: ToastMessage[]) {
  return [
    ...current.map((item) => messages.find((message) => message.id === item.id) ?? item),
    ...messages.filter((message) => !current.some((item) => item.id === message.id)),
  ].slice(0, 3)
}

function Toast({
  toast,
  open,
  onDismiss,
  onExited,
}: {
  toast: ToastMessage
  open: boolean
  onDismiss: ToastRegionProps['onDismiss']
  onExited: ToastRegionProps['onDismiss']
}) {
  const ref = useRef<HTMLDivElement>(null)
  const present = useMotionPresence(open, ref)
  const dismiss = useCallback(() => onDismiss(toast.id), [onDismiss, toast.id])
  const durationMs = toast.durationMs ?? 4200
  const { paused, pause, claim } = useToastTimer(durationMs, dismiss, open)
  useLayoutEffect(() => {
    if (!present) onExited(toast.id)
  }, [onExited, present, toast.id])
  // The region removes the slot and its inner toast in the same commit, so the
  // remaining slots move only once when their neighbor finishes its exit.
  const Icon = toast.tone === 'success' ? CheckCircle2 : toast.tone === 'error' ? TriangleAlert : Info
  return (
    <div
      ref={ref}
      data-motion={open ? 'enter' : 'exit'}
      inert={!open}
      className={`toast toast--${toast.tone}${toast.action ? ' toast--action' : ''}`}
      onMouseEnter={() => pause('hover', true)}
      onMouseLeave={() => pause('hover', false)}
      onFocusCapture={() => pause('focus', true)}
      onBlurCapture={(event) => {
        if (!event.currentTarget.contains(event.relatedTarget)) pause('focus', false)
      }}
    >
      <Icon aria-hidden="true" />
      <span role={toast.tone === 'error' ? 'alert' : 'status'}>{toast.message}</span>
      {toast.action && (
        <button
          className="toast__action"
          type="button"
          aria-label={toast.action.ariaLabel ?? toast.action.label}
          onClick={() => {
            if (open && claim()) {
              dismiss()
              void toast.action?.onClick()
            }
          }}
        >
          {' '}
          {toast.action.label}{' '}
        </button>
      )}
      <button className="toast__dismiss" type="button" onClick={dismiss} aria-label="Meldung schließen">
        <X aria-hidden="true" />
      </button>
      {toast.action && (
        <div
          className="toast__progress"
          aria-hidden="true"
          style={{ animationDuration: `${durationMs}ms`, animationPlayState: paused ? 'paused' : 'running' }}
        />
      )}
    </div>
  )
}

export function ToastRegion({ messages, onDismiss }: ToastRegionProps) {
  const [previous, setPrevious] = useState(messages)
  const [displayed, setDisplayed] = useState(messages)
  const messagesRef = useRef(messages)
  messagesRef.current = messages
  if (previous !== messages) {
    setPrevious(messages)
    // Retain dismissed nodes for exit without remounting running toast timers.
    // At capacity, the next message enters as soon as the outgoing one exits.
    setDisplayed((current) => fillSlots(current, messages))
  }
  const onExited = useCallback(
    (id: string) =>
      setDisplayed((current) =>
        fillSlots(
          current.filter((item) => item.id !== id),
          messagesRef.current,
        ),
      ),
    [],
  )
  const [host] = useState(() => {
    const element = document.createElement('div')
    element.className = 'toast-host'
    return element
  })
  const region = useRef<HTMLDivElement>(null)
  const positions = useRef(new Map<string, number>())
  const reflows = useRef(new Map<string, Animation>())
  const reduced = useReducedMotion()
  const stopReflow = useCallback(() => {
    reflows.current.forEach((animation) => animation.cancel())
    reflows.current.clear()
  }, [])

  const measureSlots = useCallback(
    (move: boolean) => {
      const slots = [...(region.current?.children ?? [])] as HTMLElement[]
      const measurements = slots.map((slot) => {
        const id = slot.dataset.toastId!
        const animation = reflows.current.get(id)
        const transform = animation?.playState === 'running' ? getComputedStyle(slot).transform : 'none'
        const offset = transform === 'none' ? 0 : new DOMMatrixReadOnly(transform).m42
        const top = slot.getBoundingClientRect().top - offset
        return { id, slot, top, delta: (positions.current.get(id) ?? top) + offset - top }
      })
      stopReflow()
      positions.current = new Map(measurements.map(({ id, top }) => [id, top]))
      if (!move) return
      for (const { id, slot, delta } of measurements) {
        if (Math.abs(delta) < 1) continue
        const animation = animateScreen(
          slot,
          [{ transform: `translateY(${delta}px)` }, { transform: 'translateY(0)' }],
          '--motion-fast',
        )
        if (animation) reflows.current.set(id, animation)
      }
    },
    [stopReflow],
  )
  useLayoutEffect(() => {
    // Keep one portal host (and its running timers) when a modal opens. Inside
    // the top dialog, toast buttons belong to its focus trap and avoid inert.
    const placeHost = () => {
      const dialogs = [...document.querySelectorAll<HTMLElement>('.modal-layer')].filter((dialog) => !dialog.inert)
      const parent = dialogs.at(-1) ?? document.body
      if (host.parentElement !== parent) {
        parent.append(host)
        stopReflow()
        measureSlots(false)
      }
    }
    placeHost()
    const observer = new MutationObserver(placeHost)
    observer.observe(document.body, { childList: true, subtree: true, attributes: true, attributeFilter: ['inert'] })
    return () => {
      observer.disconnect()
      stopReflow()
      host.remove()
    }
  }, [host, measureSlots, stopReflow])
  // Timer and hover state belong to each Toast, so only slot order and preference affect positions.
  const slotOrder = JSON.stringify(displayed.map(({ id }) => id))
  useLayoutEffect(() => {
    measureSlots(!reduced)
  }, [slotOrder, reduced, measureSlots])
  return createPortal(
    <div ref={region} className="toast-region" aria-live="polite" aria-atomic="false">
      {displayed.map((toast) => (
        <div className="toast-slot" data-toast-id={toast.id} key={toast.id}>
          <Toast
            toast={toast}
            open={messages.some((message) => message.id === toast.id)}
            onDismiss={onDismiss}
            onExited={onExited}
          />
        </div>
      ))}
    </div>,
    host,
  )
}
