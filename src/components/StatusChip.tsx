import { Check, Clock3, FilePenLine, TriangleAlert } from 'lucide-react'
import type { ReactNode } from 'react'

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
  return (
    <span className={`status-chip status-chip--${status} ${className}`}>
      <span className="status-chip__label">
        <Icon aria-hidden="true" />
        {children}
      </span>
    </span>
  )
}
