import { Check, Clock3, FilePenLine, TriangleAlert } from 'lucide-react'
import { useState, type ReactNode } from 'react'

export function StatusChip({
  status,
  children,
  className = '',
}: {
  status: string
  children: ReactNode
  className?: string
}) {
  const Icon =
    status === 'paid' ? Check : status === 'overdue' ? TriangleAlert : status === 'draft' ? FilePenLine : Clock3
  const [previousStatus, setPreviousStatus] = useState(status)
  const [changed, setChanged] = useState(false)
  if (previousStatus !== status) {
    setPreviousStatus(status)
    setChanged(true)
  }
  return (
    <span className={`status-chip status-chip--${status} ${className}`}>
      <span className="status-chip__label">
        <Icon key={status} className={changed ? 'status-chip__changed-icon' : undefined} aria-hidden="true" />
        {children}
      </span>
    </span>
  )
}
