import { ChevronDown } from 'lucide-react'
import { useId, useRef, useState, type ReactNode } from 'react'
import { useMotionPresence } from '../hooks/useMotionPresence'

export function OptionalFields({
  title,
  expanded,
  error,
  children,
}: {
  title: string
  expanded: boolean
  error?: string | null
  children: ReactNode
}) {
  const [open, setOpen] = useState(expanded || Boolean(error))
  const [previous, setPrevious] = useState({ expanded, error })
  const [immediate, setImmediate] = useState(Boolean(error))
  if (previous.expanded !== expanded || previous.error !== error) {
    setPrevious({ expanded, error })
    if (error && error !== previous.error) {
      setOpen(true)
      setImmediate(true)
    } else if (expanded && !previous.expanded) {
      setOpen(true)
      setImmediate(false)
    }
  }
  const id = useId()
  const trigger = useRef<HTMLButtonElement>(null)
  const panel = useRef<HTMLDivElement>(null)
  const present = useMotionPresence(open, panel)
  return (
    <div className="optional-fields">
      <button
        className="optional-fields__trigger"
        type="button"
        ref={trigger}
        aria-expanded={open}
        aria-controls={id}
        onClick={() => {
          if (open && panel.current?.contains(document.activeElement)) trigger.current?.focus()
          setImmediate(false)
          setOpen(!open)
        }}
      >
        <ChevronDown aria-hidden="true" />
        {title}
      </button>
      <div
        className="optional-fields__panel"
        id={id}
        ref={panel}
        hidden={!present}
        inert={!open}
        aria-hidden={!open || undefined}
        data-motion={open ? (immediate ? 'ready' : 'enter') : present ? 'exit' : undefined}
      >
        <div className="optional-fields__body">{children}</div>
      </div>
    </div>
  )
}
