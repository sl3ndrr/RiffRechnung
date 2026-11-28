import { useId, useLayoutEffect, useRef, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { X } from 'lucide-react'
import { useMotionPresence } from '../hooks/useMotionPresence'

interface ModalProps {
  open: boolean
  title: string
  eyebrow?: string
  onClose: () => void
  children: ReactNode
  footer?: ReactNode
  size?: 'small' | 'medium' | 'large'
  role?: 'dialog' | 'alertdialog'
  describedBy?: string
  initialFocus?: 'first' | 'title'
  returnFocusTo?: () => HTMLElement | null
}

// The existing dialog foundation uses an explicit inert stack so it follows
// the W3C modal contract without Chromium's nested native-top-layer issue.
const dialogStack: HTMLDivElement[] = []
const dialogReturnTargets = new WeakMap<HTMLDivElement, HTMLElement | null>()
const dialogFallbackTargets = new WeakMap<HTMLDivElement, HTMLElement | null>()
let appRootWasInert = false
let focusOnRelease: (() => HTMLElement | null) | undefined

function synchronizeModalState() {
  const appRoot = document.getElementById('root')
  if (appRoot) appRoot.inert = dialogStack.length > 0 ? true : appRootWasInert
  dialogStack.forEach((dialog, index) => {
    dialog.inert = index !== dialogStack.length - 1
  })
  document.body.classList.toggle('modal-open', dialogStack.length > 0)
}

function focusableElements(dialog: HTMLElement) {
  const selector =
    'a[href], button, input:not([type="hidden"]), select, textarea, summary, [contenteditable="true"], [tabindex]:not([tabindex="-1"])'
  return [...dialog.querySelectorAll<HTMLElement>(selector)].filter(
    (element) =>
      !element.matches(':disabled') && !element.closest('[hidden], [inert]') && element.getClientRects().length > 0,
  )
}

function returnFocus(dialog: HTMLDivElement, target: HTMLElement | null) {
  const visited = new Set<HTMLElement>()
  let candidate = target
  while (candidate && (!candidate.isConnected || Boolean(candidate.closest('[hidden], [inert]')))) {
    if (visited.has(candidate)) return
    visited.add(candidate)
    const owner = candidate.closest<HTMLDivElement>('.modal-layer')
    candidate = owner ? (dialogReturnTargets.get(owner) ?? null) : (dialogFallbackTargets.get(dialog) ?? null)
  }
  candidate?.focus()
}

export function Modal({
  open,
  title,
  eyebrow,
  onClose,
  children,
  footer,
  size = 'medium',
  role = 'dialog',
  describedBy,
  initialFocus = 'first',
  returnFocusTo,
}: ModalProps) {
  const dialogRef = useRef<HTMLDivElement>(null)
  const present = useMotionPresence(open, dialogRef)
  const content = useRef({ title, eyebrow, children, footer, size, role, describedBy, initialFocus })
  if (open || !present) content.current = { title, eyebrow, children, footer, size, role, describedBy, initialFocus }
  const displayed = content.current
  const previousFocus = useRef<HTMLElement | null>(null)
  const preferredFocus = useRef(returnFocusTo)
  preferredFocus.current = returnFocusTo
  const onCloseRef = useRef(onClose)
  onCloseRef.current = () => {
    if (open) onClose()
  }
  const titleId = useId()
  const panelRef = useRef<HTMLElement>(null)

  useLayoutEffect(() => {
    const dialog = dialogRef.current
    if (!present || !dialog) return

    previousFocus.current = document.activeElement instanceof HTMLElement ? document.activeElement : null
    if (dialogStack.length === 0) appRootWasInert = document.getElementById('root')?.inert ?? false
    dialogReturnTargets.set(dialog, previousFocus.current)
    const owner = previousFocus.current?.closest<HTMLDivElement>('.modal-layer')
    dialogFallbackTargets.set(
      dialog,
      owner ? (dialogFallbackTargets.get(owner) ?? dialogReturnTargets.get(owner) ?? null) : previousFocus.current,
    )
    dialogStack.push(dialog)
    synchronizeModalState()
    // Native bubbling also reaches buttons in the stable toast portal host.
    const handleKeyDown = (event: KeyboardEvent) => {
      if (dialogStack.at(-1) !== dialog) return
      if (event.key === 'Escape') {
        event.preventDefault()
        onCloseRef.current()
        return
      }
      if (event.key !== 'Tab') return
      const focusable = focusableElements(dialog)
      const first = focusable.at(0)
      const last = focusable.at(-1)
      if (!first || !last) {
        event.preventDefault()
        return
      }
      if (!focusable.includes(document.activeElement as HTMLElement)) {
        event.preventDefault()
        const destination = event.shiftKey ? last : first
        destination.focus()
        return
      }
      if (event.shiftKey && document.activeElement === first) {
        event.preventDefault()
        last.focus()
      }
      if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault()
        first.focus()
      }
    }
    dialog.addEventListener('keydown', handleKeyDown)

    return () => {
      dialog.removeEventListener('keydown', handleKeyDown)
      const index = dialogStack.lastIndexOf(dialog)
      const wasTop = index === dialogStack.length - 1
      if (index >= 0) dialogStack.splice(index, 1)
      synchronizeModalState()
      if (preferredFocus.current) focusOnRelease = preferredFocus.current
      let finalTarget: HTMLElement | null = null
      if (dialogStack.length === 0) {
        finalTarget = focusOnRelease?.() ?? null
        focusOnRelease = undefined
      }
      if (finalTarget) finalTarget.focus()
      else if (wasTop) returnFocus(dialog, previousFocus.current)
    }
  }, [present])

  useLayoutEffect(() => {
    const dialog = dialogRef.current
    if (open && dialog && dialogStack.at(-1) === dialog) {
      panelRef.current?.removeAttribute('data-interacting')
      const target = dialog.querySelector<HTMLElement>('[data-dialog-initial-focus]') ?? focusableElements(dialog).at(0)
      target?.focus()
    }
  }, [open])

  const stopPanelMotion = (target: EventTarget) => {
    if (open && target instanceof Element && target.closest('input, select, textarea, [contenteditable="true"]')) {
      panelRef.current?.setAttribute('data-interacting', '')
    }
  }

  if (!present) return null

  return createPortal(
    <div
      ref={dialogRef}
      className="modal-layer"
      data-motion={open ? 'enter' : 'exit'}
      role={displayed.role}
      aria-labelledby={titleId}
      aria-describedby={displayed.describedBy}
      aria-modal="true"
      onMouseDown={(event) => {
        if (open && event.target === event.currentTarget && dialogStack.at(-1) === event.currentTarget) onClose()
      }}
      onClickCapture={(event) => {
        if (!open) {
          event.preventDefault()
          event.stopPropagation()
        }
      }}
      onSubmitCapture={(event) => {
        if (!open) {
          event.preventDefault()
          event.stopPropagation()
        }
      }}
    >
      <section
        ref={panelRef}
        className={`modal modal--${displayed.size}`}
        role="document"
        onFocusCapture={(event) => stopPanelMotion(event.target)}
        onPointerDownCapture={(event) => stopPanelMotion(event.target)}
      >
        <header className="modal__header">
          <div>
            {displayed.eyebrow && <p className="eyebrow">{displayed.eyebrow}</p>}
            <h2
              id={titleId}
              tabIndex={displayed.initialFocus === 'title' ? -1 : undefined}
              data-dialog-initial-focus={displayed.initialFocus === 'title' ? '' : undefined}
            >
              {displayed.title}
            </h2>
          </div>
          <button className="icon-button" type="button" onClick={onClose} aria-label="Dialog schließen">
            <X aria-hidden="true" />
          </button>
        </header>
        <div className="modal__body">{displayed.children}</div>
        {displayed.footer && <footer className="modal__footer">{displayed.footer}</footer>}
      </section>
    </div>,
    document.body,
  )
}
