import { useEffect, useState, type ReactNode } from 'react'

export function OptionalFields({
  title,
  expanded,
  children,
}: {
  title: string
  expanded: boolean
  children: ReactNode
}) {
  const [open, setOpen] = useState(expanded)
  useEffect(() => {
    if (expanded) setOpen(true)
  }, [expanded])
  return (
    <details className="optional-fields" open={open} onToggle={(event) => setOpen(event.currentTarget.open)}>
      <summary>{title}</summary>
      {children}
    </details>
  )
}
