import type { CSSProperties } from 'react'
import { euro } from '../lib/utils'

export function DashboardNumber({ value, money = false }: { value: number; money?: boolean }) {
  const display = money ? euro.format(value / 100) : String(value)
  return (
    <strong className="dashboard-stat__value" style={{ '--chars': display.length } as CSSProperties}>
      {display}
    </strong>
  )
}
